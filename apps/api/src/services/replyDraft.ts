import { publishEvent } from '../events/publisher.js';
import { HttpError } from '../http/errors.js';
import { escapeHtml } from '../lib/html.js';
import { prisma } from '../lib/infra.js';
import { type Draft, writeDraft } from './ai.js';

export const draftHtml = ({ subject, paragraphs }: Draft) => ({
  subject: subject.replace(/[\r\n]+/g, ' ').trim(),
  body: paragraphs.map((text) => `<p>${escapeHtml(text)}</p>`).join(''),
});

/** Writes an answer to the last messages of a conversation. It sends nothing. */
export async function writeReply(userId: string, threadId: string, note = '') {
  const thread = await prisma.thread.findFirst({
    where: { id: threadId, userId },
    include: { messages: { orderBy: { sentAt: 'desc' }, take: 5 } },
  });
  if (!thread) throw new HttpError(404, 'Conversation not found');
  const history = [...thread.messages]
    .reverse()
    .map((row) => `From ${row.fromEmail}:\n${row.text.slice(0, 4000)}`)
    .join('\n\n');
  const task = `Write a reply to the last message. Leave the subject empty.${note ? `\nWhat I want to say: ${note}` : ''}`;
  return draftHtml(await writeDraft(userId, task, history));
}

/** Puts a draft in the conversation, but never over text that the user wrote. */
export async function storeReplyDraft(userId: string, threadId: string): Promise<void> {
  const { body } = await writeReply(userId, threadId);
  if (!body) return;
  const saved = await prisma.thread.updateMany({
    where: { id: threadId, userId, draft: null, lastDirection: 'INBOUND' },
    data: { draft: body },
  });
  if (saved.count) publishEvent(userId, { type: 'thread.updated', threadId });
}
