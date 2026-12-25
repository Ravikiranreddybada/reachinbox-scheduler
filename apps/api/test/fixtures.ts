import { randomUUID } from 'node:crypto';
import { prisma } from '../src/lib/infra.js';

export async function createTenant(label = 'tenant') {
  const suffix = randomUUID().slice(0, 8);
  const user = await prisma.user.create({
    data: { googleId: `g-${suffix}`, email: `${label}-${suffix}@example.com`, name: label },
  });
  const sender = await prisma.sender.create({
    data: { userId: user.id, email: `sender-${suffix}@example.com` },
  });
  return { user, sender };
}

export async function createCampaign(
  tenant: Awaited<ReturnType<typeof createTenant>>,
  recipients: number,
  options: { scheduledAt?: Date; hourlyLimit?: number } = {},
) {
  const campaign = await prisma.campaign.create({
    data: {
      userId: tenant.user.id,
      idempotencyKey: randomUUID(),
      payloadHash: randomUUID(),
      hourlyLimit: options.hourlyLimit,
      subject: 'Integration',
      body: 'Hello from the integration suite.',
      preview: 'Hello from the integration suite.',
      recipientCount: recipients,
    },
  });
  const scheduledAt = options.scheduledAt ?? new Date();
  await prisma.email.createMany({
    data: Array.from({ length: recipients }, (_, index) => ({
      userId: tenant.user.id,
      senderId: tenant.sender.id,
      campaignId: campaign.id,
      recipient: `r${index}@example.com`,
      subject: 'Integration',
      scheduledAt,
      idempotencyKey: randomUUID(),
    })),
  });
  const emails = await prisma.email.findMany({ where: { campaignId: campaign.id } });
  return { campaign, emails };
}

const ALWAYS_OPEN = {
  timezone: 'UTC',
  days: [0, 1, 2, 3, 4, 5, 6],
  from: '00:00',
  to: '23:59',
  gapMinutes: 0,
};

/** A two-step draft campaign with `leads` leads and an always-open window. */
export async function createSequence(
  leads: number,
  overrides: { schedule?: object; options?: object; waitDays?: number } = {},
) {
  const tenant = await createTenant('sequence');
  const campaign = await prisma.campaign.create({
    data: {
      userId: tenant.user.id,
      idempotencyKey: randomUUID(),
      payloadHash: 'sequence',
      name: 'Sequence',
      kind: 'SEQUENCE',
      status: 'DRAFT',
      schedule: { ...ALWAYS_OPEN, ...overrides.schedule },
      options: overrides.options ?? {},
      senders: { create: { senderId: tenant.sender.id } },
      steps: {
        create: [
          {
            position: 0,
            waitDays: 0,
            variants: {
              create: { position: 0, subject: 'Hi {{firstName}}', body: '<p>One {{company}}</p>' },
            },
          },
          {
            position: 1,
            waitDays: overrides.waitDays ?? 2,
            variants: { create: { position: 0, subject: '', body: '<p>Two</p>' } },
          },
        ],
      },
      leads: {
        create: Array.from({ length: leads }, (_, index) => ({
          lead: {
            create: {
              userId: tenant.user.id,
              email: `lead${index}@corp${index}.example`,
              firstName: `Lead${index}`,
              company: 'Acme',
            },
          },
        })),
      },
    },
  });
  return { ...tenant, campaign };
}

/** A mailbox with its own login, which may send from its address. */
export async function connectMailbox(userId: string, email: string) {
  return prisma.sender.create({
    data: { userId, email, smtpUser: email, smtpPassword: 'not-used-by-the-stream-transport' },
  });
}
