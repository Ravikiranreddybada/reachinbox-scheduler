import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { createSequence } from '../../test/fixtures.js';
import { prisma, redis } from '../lib/infra.js';
import { emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { webhookQueue } from './activity.js';
import { parseMessage } from './imapSync.js';
import { ingestMessage } from './inbox.js';
import { activateCampaign } from './sequence.js';

/** No test calls the real AI service. */
const ai = vi.hoisted(() => ({ askClaude: vi.fn(), sortReply: vi.fn() }));
vi.mock('./ai.js', () => ({ aiEnabledFor: async () => true, ...ai }));

beforeEach(async () => {
  await redis.flushdb();
  ai.askClaude.mockReset().mockResolvedValue({
    needsFacts: false,
    covered: true,
    missing: '',
    paragraphs: ['Thanks <b>you</b>.'],
    uses: [],
  });
  ai.sortReply.mockReset().mockResolvedValue(undefined);
});
afterAll(async () => {
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

async function answered(text: string, options: object, settings: object = {}) {
  const { user, sender, campaign } = await createSequence(1, { options });
  await prisma.user.update({ where: { id: user.id }, data: { settings } });
  await activateCampaign(campaign.id);
  const email = await prisma.email.findFirstOrThrow({ where: { campaignId: campaign.id } });
  await prisma.email.update({
    where: { id: email.id },
    data: { status: 'SENT', sentAt: new Date(Date.now() - 60_000) },
  });
  const message = await parseMessage(
    Buffer.from(
      [
        `From: Lead <${email.recipient}>`,
        `To: ${sender.email}`,
        `Message-ID: <${email.id}@mail.example>`,
        `In-Reply-To: <${email.id}@reachinbox.local>`,
        'Subject: Re: Hi',
        `Date: ${new Date().toUTCString()}`,
        '',
        text,
      ].join('\r\n'),
    ),
  );
  await ingestMessage(sender, message);
  return () => prisma.thread.findFirstOrThrow({ where: { userId: user.id } });
}

it('queues a safe draft for approval after a reply and sends nothing', async () => {
  const thread = await answered('Can you tell me more?', { aiReplyDrafts: true });
  const { id: threadId, userId, draft } = await thread();
  await vi.waitFor(async () => {
    const queued = await prisma.replyDraft.findFirstOrThrow({ where: { threadId } });
    expect(queued).toMatchObject({
      status: 'PENDING',
      body: '<p>Thanks &lt;b&gt;you&lt;/b&gt;.</p>',
    });
  });
  // The person's own draft field stays theirs.
  expect(draft).toBeNull();
  expect(await prisma.email.count({ where: { userId, campaign: { kind: 'REPLY' } } })).toBe(0);
});

it('writes no draft when the option is off or the answer is a clear no', async () => {
  await answered('Can you tell me more?', {});
  ai.sortReply.mockResolvedValue('Not Interested');
  const thread = await answered('No thanks', { aiReplyDrafts: true }, { aiTag: true });
  expect((await thread()).tag).toBe('Not Interested');
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(ai.askClaude).not.toHaveBeenCalled();
});

it('asks AI for a tag only when the user turned it on', async () => {
  await answered('Yes, I am interested', {});
  expect(ai.sortReply).not.toHaveBeenCalled();
  ai.sortReply.mockResolvedValue('Meeting Booked');
  const thread = await answered('See you on Tuesday', {}, { aiTag: true });
  expect((await thread()).tag).toBe('Meeting Booked');
});
