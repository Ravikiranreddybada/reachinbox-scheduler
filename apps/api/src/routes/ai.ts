import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { redisRateLimit } from '../http/rateLimit.js';
import { aiEnabled, writeDraft } from '../services/ai.js';
import { draftHtml, writeReply } from '../services/replyDraft.js';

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
    res.json(draftHtml(await writeDraft(task)));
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
