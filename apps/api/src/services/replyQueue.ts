import { HttpError } from '../http/errors.js';
import { prisma } from '../lib/infra.js';
import { sendReply } from './inbox.js';

/**
 * A person approves an AI answer, as written or edited. The claim (PENDING to
 * APPROVED) happens first and only once, and the reply's idempotency key is
 * the draft's id, so two clicks send one email.
 */
export async function approveDraft(
  userId: string,
  accountId: string,
  draftId: string,
  edited?: string,
) {
  const draft = await prisma.replyDraft.findFirst({ where: { id: draftId, userId } });
  if (!draft) throw new HttpError(404, 'Draft not found');
  const body = edited ?? draft.body;
  const claimed = await prisma.replyDraft.updateMany({
    where: { id: draftId, userId, status: 'PENDING' },
    data: { status: 'APPROVED', decidedById: accountId, decidedAt: new Date(), body },
  });
  if (!claimed.count) throw new HttpError(409, 'This draft was already handled.');
  try {
    const sent = await sendReply(userId, draft.threadId, {
      body,
      idempotencyKey: `draft:${draft.id}`,
    });
    await prisma.replyDraft.update({ where: { id: draft.id }, data: { emailId: sent.emailId } });
    return { ...sent, draftId: draft.id };
  } catch (error) {
    // Nothing was sent: put it back in the queue so the person can fix and retry.
    await prisma.replyDraft.update({
      where: { id: draft.id },
      data: { status: 'PENDING', decidedById: null, decidedAt: null },
    });
    throw error;
  }
}

/** Rejects an answer, or dismisses a handoff once a person took the conversation. */
export async function rejectDraft(userId: string, accountId: string, draftId: string) {
  const result = await prisma.replyDraft.updateMany({
    where: { id: draftId, userId, status: { in: ['PENDING', 'HANDOFF'] } },
    data: { status: 'REJECTED', decidedById: accountId, decidedAt: new Date() },
  });
  if (!result.count) throw new HttpError(409, 'This draft was already handled.');
}
