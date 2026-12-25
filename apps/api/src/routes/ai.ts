import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { redisRateLimit } from '../http/rateLimit.js';
import { encryptSecret } from '../lib/crypto.js';
import { prisma } from '../lib/infra.js';
import { aiFor, keyCheck, LANGUAGES, languageSchema, writeDraft } from '../services/ai.js';
import { recordAudit } from '../services/audit.js';
import { draftHtml, writeReply } from '../services/replyDraft.js';
import { htmlToText } from '../lib/html.js';

const router = Router();

/** Whether AI works for this workspace and whose key it uses. The key itself never leaves the server. */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const [ai, user] = await Promise.all([
      aiFor(req.userId!),
      prisma.user.findUnique({ where: { id: req.userId! }, select: { aiKeySetAt: true } }),
    ]);
    res.json({
      enabled: Boolean(ai),
      source: ai?.source ?? null,
      keySetAt: user?.aiKeySetAt ?? null,
      languages: LANGUAGES,
    });
  }),
);

const keyLimit = redisRateLimit({
  bucket: 'ai-key',
  limit: 5,
  windowMs: 60_000,
  subject: (req) => req.userId ?? 'anonymous',
});

/** Stores the workspace's own Anthropic key after Anthropic accepts it. Admins only (lib/roles.ts). */
router.put(
  '/key',
  keyLimit,
  asyncHandler(async (req, res) => {
    const { apiKey } = z
      .object({ apiKey: z.string().trim().min(20).max(300).regex(/^\S+$/, 'No spaces') })
      .parse(req.body);
    const result = await keyCheck.verify(apiKey);
    if (result === 'rejected') {
      throw new HttpError(422, 'Anthropic did not accept this key.', 'AI_KEY_REJECTED');
    }
    if (result === 'unavailable') {
      throw new HttpError(502, 'Anthropic could not be reached to check the key. Try again.');
    }
    const keySetAt = new Date();
    await prisma.user.update({
      where: { id: req.userId! },
      data: { aiKey: encryptSecret(apiKey), aiKeySetAt: keySetAt },
    });
    await recordAudit(req, 'ai.key_set', { last4: apiKey.slice(-4) });
    res.json({ enabled: true, source: 'workspace', keySetAt });
  }),
);

router.delete(
  '/key',
  asyncHandler(async (req, res) => {
    await prisma.user.update({
      where: { id: req.userId! },
      data: { aiKey: null, aiKeySetAt: null },
    });
    await recordAudit(req, 'ai.key_removed');
    const ai = await aiFor(req.userId!);
    res.json({ enabled: Boolean(ai), source: ai?.source ?? null, keySetAt: null });
  }),
);

router.use(
  redisRateLimit({
    bucket: 'ai-draft',
    limit: 10,
    windowMs: 60_000,
    subject: (req) => req.userId ?? 'anonymous',
  }),
);

router.post(
  '/sequence',
  asyncHandler(async (req, res) => {
    const { offer, audience, step, language } = z
      .object({
        offer: z.string().trim().min(10).max(2000),
        audience: z.string().trim().max(500).default(''),
        step: z.number().int().min(1).max(20).default(1),
        language: languageSchema,
      })
      .parse(req.body);
    const kind = step === 1 ? 'the first email' : `follow-up number ${step - 1}`;
    const task = `Write ${kind} of an outreach sequence.\nOffer: ${offer}\nAudience: ${audience || 'not given'}`;
    res.json(draftHtml(await writeDraft(req.userId!, task, undefined, language)));
  }),
);

/** A new wording of one step, for an A/B test. The user reviews it like any draft. */
router.post(
  '/variant',
  asyncHandler(async (req, res) => {
    const { subject, body, step, language, angle } = z
      .object({
        subject: z.string().max(998).default(''),
        body: z.string().min(1).max(100_000),
        step: z.number().int().min(1).max(40).default(1),
        language: languageSchema,
        angle: z.string().trim().max(300).default(''),
      })
      .parse(req.body);
    const text = htmlToText(body).slice(0, 6000);
    if (!text.trim())
      throw new HttpError(422, 'Write the first wording before you ask for another.');
    const task = [
      `Write a different wording of this email (step ${step} of a sequence) for an A/B test.`,
      'Keep the same offer and facts. Change the opening, the angle and the call to action.',
      subject
        ? 'Write a new subject too.'
        : 'Leave the subject empty: the step replies in the same thread.',
      angle ? `Angle to try: ${angle}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const draft = await writeDraft(req.userId!, task, `Subject: ${subject}\n\n${text}`, language);
    res.json(draftHtml(subject ? draft : { ...draft, subject: '' }));
  }),
);

router.post(
  '/reply',
  asyncHandler(async (req, res) => {
    const { threadId, note } = z
      .object({ threadId: z.string().cuid(), note: z.string().trim().max(1000).default('') })
      .parse(req.body);
    res.json(await writeReply(req.userId!, threadId, note));
  }),
);

export default router;
