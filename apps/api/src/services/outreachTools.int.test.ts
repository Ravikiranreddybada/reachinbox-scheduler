import type { Job } from 'bullmq';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSequence, createTenant } from '../../test/fixtures.js';
import { signedIn, startApp } from '../../test/http.js';
import { prisma, redis } from '../lib/infra.js';
import { hashPassword } from '../lib/password.js';
import { signToken } from '../lib/tracking.js';
import { type DeliveryJobData, emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { processDelivery } from '../workers/emailWorker.js';
import { webhookQueue } from './activity.js';
import { attachmentsForEmail } from './attachmentCache.js';
import { deliveryInclude } from './campaignGate.js';
import { fillSystemBody, resetToken } from './passwordReset.js';
import { activateCampaign } from './sequence.js';

let server: Server;
let origin: string;

async function deliver(emailId: string): Promise<number | null> {
  let delayedTo: number | null = null;
  const job = {
    data: { emailId } as DeliveryJobData,
    attemptsMade: 0,
    opts: { attempts: 5 },
    updateData: async (data: DeliveryJobData) => void (job.data = data),
    moveToDelayed: async (at: number) => void (delayedTo = at),
  };
  await processDelivery(job as unknown as Job<DeliveryJobData, void, 'deliver'>).catch((error) => {
    if (error?.name !== 'DelayedError') throw error;
  });
  return delayedTo;
}
const emailsOf = (campaignId: string) =>
  prisma.email.findMany({
    where: { campaignId },
    orderBy: [{ stepPosition: 'asc' }, { recipient: 'asc' }],
  });
const domain = (name: string, provider: string) => ({
  domain: name,
  provider,
  hasMx: provider !== 'none',
  checkedAt: new Date(),
});
/** The facts are stored first, so no test asks a real DNS server. */
const knowDomains = (rows: Array<ReturnType<typeof domain>>) =>
  prisma.mailDomain.createMany({ data: rows, skipDuplicates: true });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${origin}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

beforeAll(() => {
  ({ server, origin } = startApp());
});
beforeEach(async () => {
  await redis.flushdb();
  await prisma.mailDomain.deleteMany();
});
afterAll(async () => {
  server.close();
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

describe('conditional follow-ups', () => {
  /** Step two needs an open. Step three always goes out. */
  async function sent() {
    const seed = await createSequence(1, { waitDays: 0, options: { openTracking: true } });
    await prisma.sequenceStep.updateMany({
      where: { campaignId: seed.campaign.id, position: 1 },
      data: { condition: 'OPENED' },
    });
    await prisma.sequenceStep.create({
      data: {
        campaignId: seed.campaign.id,
        position: 2,
        waitDays: 0,
        variants: { create: { position: 0, subject: '', body: '<p>Three</p>' } },
      },
    });
    await activateCampaign(seed.campaign.id);
    await deliver((await emailsOf(seed.campaign.id))[0]!.id);
    await redis.flushdb();
    return seed;
  }

  it('leaves out an unmet step and plans the next one in the same conversation', async () => {
    const { campaign } = await sent();
    const [first, second] = await emailsOf(campaign.id);
    await Promise.all([deliver(second!.id), deliver(second!.id)]);
    const emails = await emailsOf(campaign.id);
    expect(emails.map((row) => [row.stepPosition, row.status])).toEqual([
      [0, 'SENT'],
      [1, 'CANCELLED'],
      [2, 'SCHEDULED'],
    ]);
    expect(emails[2]).toMatchObject({
      subject: 'Re: Hi Lead0',
      inReplyTo: first!.providerMessageId,
    });
    await redis.flushdb();
    await deliver(emails[2]!.id);
    expect((await emailsOf(campaign.id))[2]!.status).toBe('SENT');
    expect(await prisma.campaign.findUnique({ where: { id: campaign.id } })).toMatchObject({
      status: 'COMPLETED',
    });
  });

  it('sends the step after an open', async () => {
    const { campaign } = await sent();
    const [first, second] = await emailsOf(campaign.id);
    await prisma.email.update({ where: { id: first!.id }, data: { openedAt: new Date() } });
    await deliver(second!.id);
    expect((await emailsOf(campaign.id))[1]!.status).toBe('SENT');
  });

  it('refuses a launch when the needed tracking is off', async () => {
    const { user, campaign } = await createSequence(1, { options: { openTracking: false } });
    await prisma.sequenceStep.updateMany({
      where: { campaignId: campaign.id, position: 1 },
      data: { condition: 'OPENED' },
    });
    const api = await signedIn(origin, user.id);
    const launch = await api('POST', `/campaigns/${campaign.id}/launch`);
    expect(launch.status).toBeGreaterThanOrEqual(400);
    expect(launch.status).toBeLessThan(500);
    expect(await emailsOf(campaign.id)).toHaveLength(0);
  });
});

describe('mail domains', () => {
  it('gives a lead an account of the same provider and skips dead domains', async () => {
    const seed = await createSequence(4, {
      options: { matchProvider: true, skipUndeliverable: true },
    });
    const [google, microsoft] = await Promise.all(
      ['g', 'm'].map((name) =>
        prisma.sender.create({
          data: {
            userId: seed.user.id,
            email: `me@${name}-${seed.campaign.id}.example`,
            campaigns: { create: { campaignId: seed.campaign.id } },
          },
        }),
      ),
    );
    await knowDomains([
      domain('example.com', 'other'),
      domain(google!.email.split('@')[1]!, 'google'),
      domain(microsoft!.email.split('@')[1]!, 'microsoft'),
      domain('corp0.example', 'google'),
      domain('corp1.example', 'microsoft'),
      domain('corp2.example', 'none'),
      domain('corp3.example', 'google'),
    ]);
    await activateCampaign(seed.campaign.id);
    const emails = await emailsOf(seed.campaign.id);
    expect(emails.map((row) => [row.recipient, row.senderId])).toEqual([
      ['lead0@corp0.example', google!.id],
      ['lead1@corp1.example', microsoft!.id],
      ['lead3@corp3.example', google!.id],
    ]);
    const skipped = await prisma.campaignLead.findFirstOrThrow({
      where: { campaignId: seed.campaign.id, lead: { email: 'lead2@corp2.example' } },
      include: { lead: true },
    });
    expect(skipped).toMatchObject({ status: 'STOPPED', lead: { emailCheck: 'INVALID' } });
  });

  it('checks only the leads of the signed-in user', async () => {
    const mine = await createSequence(2);
    const other = await createSequence(1);
    await knowDomains([domain('corp0.example', 'google'), domain('corp1.example', 'none')]);
    const leads = await prisma.lead.findMany({
      where: { userId: { in: [mine.user.id, other.user.id] } },
    });
    const api = await signedIn(origin, mine.user.id);
    const result = await api('POST', '/leads/check', { ids: leads.map((lead) => lead.id) });
    expect(result.body).toEqual({ ok: 1, risky: 0, invalid: 1, unknown: 0 });
    expect(
      await prisma.lead.count({ where: { userId: other.user.id, emailCheck: { not: null } } }),
    ).toBe(0);
  });
});

describe('daily limits', () => {
  it('keeps the last places of a day for first emails', async () => {
    const options = { dailyLimit: 2, prioritizeNewLeads: true };
    const { campaign } = await createSequence(2, { waitDays: 0, options });
    await activateCampaign(campaign.id);
    const [first, waiting] = await emailsOf(campaign.id);
    await deliver(first!.id);
    await redis.flushdb();
    const followUp = (await emailsOf(campaign.id)).find((row) => row.stepPosition === 1)!;
    // One place is left and one first email waits for it.
    expect(await deliver(followUp.id)).toBeGreaterThan(Date.now());
    await redis.flushdb();
    await deliver(waiting!.id);
    expect((await emailsOf(campaign.id)).map((row) => [row.stepPosition, row.status])).toEqual([
      [0, 'SENT'],
      [0, 'SENT'],
      [1, 'SCHEDULED'],
      [1, 'SCHEDULED'],
    ]);
  });

  it('uses the lower limit of a slow start', async () => {
    const { campaign, sender } = await createSequence(2);
    await prisma.sender.update({
      where: { id: sender.id },
      data: { dailyLimit: 50, rampStartedAt: new Date(), rampStart: 1, rampStep: 5 },
    });
    await activateCampaign(campaign.id);
    const [first, second] = await emailsOf(campaign.id);
    await deliver(first!.id);
    await redis.flushdb();
    await deliver(second!.id);
    const states = (await emailsOf(campaign.id)).filter((row) => row.stepPosition === 0);
    expect(states.map((row) => row.status)).toEqual(['SENT', 'SCHEDULED']);
  });
});

describe('password reset', () => {
  async function account() {
    const { user } = await createTenant('reset');
    return prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword('old-password-1') },
    });
  }

  it('changes the password one time and ends old sessions', async () => {
    const user = await account();
    const api = await signedIn(origin, user.id);
    expect((await api('GET', '/campaigns')).status).toBe(200);
    const token = await resetToken(user);
    const body = { token, password: 'new-password-1' };
    const answers = await Promise.all([post('/auth/reset', body), post('/auth/reset', body)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400]);
    expect((await api('GET', '/campaigns')).status).toBe(401);
    const login = (password: string) => post('/auth/login', { email: user.email, password });
    expect((await login('old-password-1')).status).toBe(401);
    // A login right after the reset must work.
    const cookie = (await login('new-password-1')).headers.get('set-cookie')!.split(';')[0]!;
    const me = await fetch(`${origin}/auth/me`, { headers: { cookie } });
    expect(me.status).toBe(200);
  });

  it('rejects a session token and a changed token', async () => {
    const user = await account();
    const token = await resetToken(user);
    for (const bad of [`${token}x`, signToken({ sub: user.id, use: 'password-reset' })]) {
      expect((await post('/auth/reset', { token: bad, password: 'new-password-1' })).status).toBe(
        400,
      );
    }
  });

  it('puts the link in the email only at the moment of sending', async () => {
    const user = await account();
    const html = await fillSystemBody({ recipient: user.email }, '<a href="{{resetLink}}">x</a>');
    const token = /reset-password#([^"]+)"/.exec(html)![1]!;
    expect((await post('/auth/reset', { token, password: 'new-password-1' })).status).toBe(200);
  });
});

describe('API keys', () => {
  it('opens outreach data only, for its own workspace, until it is deleted', async () => {
    const { user, campaign } = await createSequence(1);
    const other = await createSequence(1);
    const api = await signedIn(origin, user.id);
    const { body } = await api('POST', '/api-keys', { name: 'Import' });
    expect(body.key).toMatch(/^ri_/);
    expect(JSON.stringify((await api('GET', '/api-keys')).body)).not.toContain(body.key);
    expect(await prisma.apiKey.count({ where: { hash: body.key } })).toBe(0);

    const call = async (path: string, key = body.key) =>
      (await fetch(`${origin}/api${path}`, { headers: { authorization: `Bearer ${key}` } })).status;
    expect(await call('/leads')).toBe(200);
    expect(await call(`/campaigns/${campaign.id}`)).toBe(200);
    expect(await call(`/campaigns/${other.campaign.id}`)).toBe(404);
    expect(await call('/leads', 'ri_wrong')).toBe(401);
    for (const path of [
      '/senders',
      '/account',
      '/workspaces',
      '/api-keys',
      '/webhooks',
      '/emails',
    ]) {
      expect([path, await call(path)]).toEqual([path, 401]);
    }
    await api('DELETE', `/api-keys/${body.id}`);
    expect(await call('/leads')).toBe(401);
  });

  it('stops when its creator leaves the workspace', async () => {
    const owner = await createTenant('owner');
    const guest = await createTenant('guest');
    const key = 'ri_test-key-of-a-guest';
    const { hashApiKey } = await import('../lib/auth.js');
    await prisma.apiKey.create({
      data: {
        userId: owner.user.id,
        createdById: guest.user.id,
        name: 'Old',
        prefix: 'ri_test',
        hash: hashApiKey(key),
      },
    });
    const answer = await fetch(`${origin}/api/leads`, {
      headers: { authorization: `Bearer ${key}` },
    });
    expect(answer.status).toBe(401);
  });
});

describe('step files', () => {
  const file = (userId: string, name: string) =>
    prisma.attachment.create({
      data: {
        userId,
        filename: name,
        contentType: 'text/plain',
        size: 3,
        data: Buffer.from('abc'),
      },
    });
  const step = (attachmentIds: string[]) => ({
    steps: [{ waitDays: 0, variants: [{ subject: 'Hi', body: '<p>One</p>', attachmentIds }] }],
  });

  it('sends the files of the variant, copies them, and removes unused ones', async () => {
    const { user, campaign } = await createSequence(1);
    const stranger = await createTenant('stranger');
    const api = await signedIn(origin, user.id);
    const [one, two, foreign] = await Promise.all([
      file(user.id, 'one.txt'),
      file(user.id, 'two.txt'),
      file(stranger.user.id, 'foreign.txt'),
    ]);
    const save = (ids: string[]) => api('PUT', `/campaigns/${campaign.id}/steps`, step(ids));
    expect((await save([foreign!.id])).status).toBe(422);
    expect((await save([one!.id, two!.id])).status).toBeLessThan(300);
    expect((await save([one!.id])).status).toBeLessThan(300);
    expect(await prisma.attachment.count({ where: { id: two!.id } })).toBe(0);

    const copy = await api('POST', `/campaigns/${campaign.id}/duplicate`);
    const copied = await api('GET', `/campaigns/${copy.body.id}`);
    const [copiedFile] = copied.body.steps[0].variants[0].attachments;
    expect(copiedFile).toMatchObject({ filename: 'one.txt' });
    expect(copiedFile.id).not.toBe(one!.id);

    await activateCampaign(campaign.id);
    const email = await prisma.email.findFirstOrThrow({
      where: { campaignId: campaign.id },
      include: deliveryInclude,
    });
    expect((await attachmentsForEmail(email)).map((item) => item.filename)).toEqual(['one.txt']);
  });
});

describe('unsubscribe choice', () => {
  it('can stop one campaign, and a mail app always stops all', async () => {
    const { user, campaign } = await createSequence(1, {
      options: { unsubscribeScope: 'campaign' },
    });
    await activateCampaign(campaign.id);
    const [email] = await emailsOf(campaign.id);
    const { unsubscribeUrl } = await import('../lib/unsubscribe.js');
    const path = new URL(unsubscribeUrl(email!.id)).pathname;
    const form = (body: string) =>
      fetch(`${origin}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      });
    expect(await (await fetch(`${origin}${path}`)).text()).toContain('value="campaign"');
    expect((await form('scope=campaign')).status).toBe(200);
    expect(await prisma.suppression.count({ where: { userId: user.id } })).toBe(0);
    expect((await emailsOf(campaign.id))[0]!.status).toBe('CANCELLED');
    expect((await form('List-Unsubscribe=One-Click')).status).toBe(200);
    expect(await prisma.suppression.count({ where: { userId: user.id } })).toBe(1);
  });
});

describe('accounts and schedules', () => {
  it('rejects a tracking host that does not reach this server', async () => {
    const { user, sender } = await createTenant('tracking');
    const api = await signedIn(origin, user.id);
    const save = (domain: string | null) =>
      api('PUT', `/senders/${sender.id}/tracking-domain`, { domain });
    expect((await save('track.nothing.invalid')).status).toBeGreaterThanOrEqual(400);
    expect((await save('localhost')).status).toBeGreaterThanOrEqual(400);
    expect((await save(null)).status).toBe(200);
    expect((await prisma.sender.findUnique({ where: { id: sender.id } }))!.trackingDomain).toBe(
      null,
    );
  });

  it('keeps the start day of a slow start when the same numbers are saved again', async () => {
    const { user, sender } = await createTenant('ramp');
    const api = await signedIn(origin, user.id);
    const save = (body: object) => api('PATCH', `/senders/${sender.id}`, body);
    expect((await save({ ramp: { start: 5, step: 5 } })).status).toBe(422);
    await save({ dailyLimit: 50, ramp: { start: 5, step: 5 } });
    const old = new Date(Date.now() - 2 * 86_400_000);
    await prisma.sender.update({ where: { id: sender.id }, data: { rampStartedAt: old } });
    await save({ dailyLimit: 60, ramp: { start: 5, step: 5 } });
    const list = await api('GET', '/senders');
    expect(list.body.items[0]).toMatchObject({ dailyLimit: 60, todayLimit: 15 });
  });

  it('stores schedule templates without dates', async () => {
    const { user } = await createTenant('schedule');
    const api = await signedIn(origin, user.id);
    const schedule = {
      name: 'Mornings',
      startsAt: new Date().toISOString(),
      timezone: 'UTC',
      days: [1, 2],
      from: '08:00',
      to: '11:00',
    };
    await api('POST', '/schedule-templates', { name: 'Mornings', schedule });
    const { items } = (await api('GET', '/schedule-templates')).body;
    expect(items[0].schedule).toMatchObject({ days: [1, 2], from: '08:00' });
    expect(items[0].schedule).not.toHaveProperty('startsAt');
  });
});

describe('test email', () => {
  it('sends step 1 to yourself with a lead filled in, and changes no campaign data', async () => {
    const { user, campaign } = await createSequence(1);
    const call = await signedIn(origin, user.id);

    const stranger = await call('POST', `/campaigns/${campaign.id}/test`, {
      to: 'someone@else.example',
    });
    expect(stranger.status).toBe(422);

    const sent = await call('POST', `/campaigns/${campaign.id}/test`, {});
    expect(sent.status).toBe(202);
    expect(sent.body).toMatchObject({ to: user.email, subject: '[Test] Hi Lead0' });
    const row = await prisma.email.findUniqueOrThrow({
      where: { id: sent.body.id },
      include: { campaign: true },
    });
    expect(row.campaign.kind).toBe('TEST');
    expect(row.body).toBe('<p>One Acme</p>');

    await deliver(row.id);
    expect((await prisma.email.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('SENT');
    // The real campaign is untouched: still a draft, no emails, the lead not contacted.
    expect(await prisma.email.count({ where: { campaignId: campaign.id } })).toBe(0);
    const lead = await prisma.campaignLead.findFirstOrThrow({ where: { campaignId: campaign.id } });
    expect(lead).toMatchObject({ stepsSent: 0, lastContactedAt: null, status: 'PENDING' });
    expect((await call('GET', `/campaigns/${campaign.id}`)).body.status).toBe('DRAFT');
  });
});
