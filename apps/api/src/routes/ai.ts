import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { redisRateLimit } from '../http/rateLimit.js';
import { escapeHtml } from '../lib/html.js';
import { prisma } from '../lib/infra.js';
import { aiEnabled, type Draft, writeDraft } from '../services/ai.js';

const router = Router();
router.get('/', (_req, res) => res.json({ enabled: aiEnabled }));
router.use(
  redisRateLimit({
    bucket: 'ai-draft',
    limit: 10,
    windowMs: 60_000,
    subject: (req) => req.userId ?? 'anonymous',
  }),
);

const toHtml = ({ subject, paragraphs }: Draft) => ({
  subject: subject.replace(/[\r\n]+/g, ' ').trim(),
  body: paragraphs.map((text) => `<p>${escapeHtml(text)}</p>`).join(''),
});

router.post(
  '/sequence',
  asyncHandler(async (req, res) => {
    const { offer, audience, step } = z
      .object({
        offer: z.string().trim().min(10).max(2000),
        audience: z.string().trim().max(500).default(''),
        step: z.number().int().min(1).max(20).default(1),
      })
      .parse(req.body);
    const kind = step === 1 ? 'the first email' : `follow-up number ${step - 1}`;
    const task = `Write ${kind} of an outreach sequence.\nOffer: ${offer}\nAudience: ${audience || 'not given'}`;
    res.json(toHtml(await writeDraft(task)));
  }),
);

router.post(
  '/reply',
  asyncHandler(async (req, res) => {
    const { threadId, note } = z
      .object({ threadId: z.string().cuid(), note: z.string().trim().max(1000).default('') })
      .parse(req.body);
    const thread = await prisma.thread.findFirst({
      where: { id: threadId, userId: req.userId! },
      include: { messages: { orderBy: { sentAt: 'desc' }, take: 5 } },
    });
    if (!thread) throw new HttpError(404, 'Conversation not found');
    const history = [...thread.messages]
      .reverse()
      .map((row) => `From ${row.fromEmail}:\n${row.text.slice(0, 4000)}`)
      .join('\n\n');
    const task = `Write a reply to the last message. Leave the subject empty.${note ? `\nWhat I want to say: ${note}` : ''}`;
    res.json(toHtml(await writeDraft(task, history)));
  }),
);

export default router;
