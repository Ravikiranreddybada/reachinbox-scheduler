import { PrismaClient, type Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { hashPassword } from '../src/lib/password.js';

/**
 * Fills one local demo account with sample rows, so every screen has content.
 * It writes to PostgreSQL only: it queues nothing and sends nothing.
 * Run: DEMO_PASSWORD=... pnpm --filter @reachinbox/api seed:demo
 */
const EMAIL = 'demo@example.com';
const DAY = 86_400_000;
const password = process.env.DEMO_PASSWORD ?? '';
if (password.length < 8) throw new Error('Set DEMO_PASSWORD (8 or more characters).');
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '')) {
  throw new Error('The demo seed runs against a local database only.');
}

const prisma = new PrismaClient();
const ago = (days: number, hour = 10) =>
  new Date(Date.now() - days * DAY + (hour - 12) * 3_600_000);
const FIRST = ['Maya', 'Leo', 'Ines', 'Tomas', 'Aiko', 'Noah', 'Priya', 'Omar', 'Elena', 'Jonas'];
const LAST = ['Lindqvist', 'Moreau', 'Castell', 'Novak', 'Tanabe', 'Berg'];
const TITLES = ['Head of Sales', 'Founder', 'Marketing Manager', 'CTO', 'Growth Lead'];
const CITIES = ['Stockholm', 'Berlin', 'Lisbon', 'Bengaluru', 'Toronto'];

async function main() {
  await prisma.user.deleteMany({ where: { email: EMAIL } });
  const { id: userId } = await prisma.user.create({
    data: { email: EMAIL, name: 'Demo Person', passwordHash: await hashPassword(password) },
  });
  const senders = await Promise.all(
    ['alex@example.com', 'sales@example.org', 'team@example.net'].map((email, index) =>
      prisma.sender.create({
        data: { userId, email, displayName: 'Demo Person', active: index < 2, dailyLimit: 100 },
      }),
    ),
  );
  const leads = await Promise.all(
    Array.from({ length: 48 }, (_, index) => {
      const firstName = FIRST[index % FIRST.length]!;
      const lastName = LAST[index % LAST.length]!;
      return prisma.lead.create({
        data: {
          userId,
          firstName,
          lastName,
          email: `${firstName}.${lastName}${index}@company${index % 12}.example`.toLowerCase(),
          company: `Company ${(index % 12) + 1}`,
          title: TITLES[index % TITLES.length]!,
          location: CITIES[index % CITIES.length]!,
          linkedin:
            index % 3 ? `https://linkedin.example/in/${firstName.toLowerCase()}${index}` : '',
        },
      });
    }),
  );
  for (const [name, start, end] of [
    ['Nordic founders', 0, 20],
    ['Marketing leads', 20, 48],
  ] as const) {
    await prisma.leadList.create({
      data: {
        userId,
        name,
        members: { create: leads.slice(start, end).map((lead) => ({ leadId: lead.id })) },
      },
    });
  }

  const steps: Prisma.SequenceStepCreateWithoutCampaignInput[] = [
    {
      position: 0,
      waitDays: 0,
      variants: {
        create: [
          {
            position: 0,
            subject: 'Question for {{firstName}}',
            body: '<p>Hi {{firstName}},</p><p>How does {{company}} plan outreach today?</p>',
          },
          {
            position: 1,
            subject: 'Idea for {{company}}',
            body: '<p>Hi {{firstName}},</p><p>I have one idea for {{company}}.</p>',
          },
        ],
      },
    },
    {
      position: 1,
      waitDays: 3,
      variants: {
        create: [{ position: 0, subject: '', body: '<p>Did you see my last email?</p>' }],
      },
    },
  ];
  const campaign = (name: string, status: 'DRAFT' | 'PAUSED' | 'COMPLETED', days: number) =>
    prisma.campaign.create({
      data: {
        userId,
        name,
        status,
        kind: 'SEQUENCE',
        idempotencyKey: randomUUID(),
        payloadHash: 'sequence',
        createdAt: ago(days),
        launchedAt: status === 'DRAFT' ? null : ago(days),
        tags: status === 'DRAFT' ? [] : ['Q4'],
        senders: { create: senders.slice(0, 2).map((sender) => ({ senderId: sender.id })) },
        steps: { create: steps },
      },
      include: { steps: { include: { variants: true }, orderBy: { position: 'asc' } } },
    });
  const live = await Promise.all([
    campaign('Nordic founders, autumn', 'COMPLETED', 27),
    campaign('Marketing leads follow-up', 'PAUSED', 12),
  ]);
  await campaign('Partner outreach', 'DRAFT', 1);

  for (const [group, item] of live.entries()) {
    const people = group === 0 ? leads.slice(0, 20) : leads.slice(20, 48);
    for (const [index, lead] of people.entries()) {
      const sender = senders[index % 2]!;
      const sentAt = ago((group === 0 ? 26 : 11) - (index % 9), 9 + (index % 7));
      const opened = index % 3 !== 0;
      const replied = index % 7 === 1;
      const bounced = index === 9;
      const step = item.steps[0]!;
      const member = await prisma.campaignLead.create({
        data: {
          campaignId: item.id,
          leadId: lead.id,
          senderId: sender.id,
          status: replied ? 'REPLIED' : bounced ? 'BOUNCED' : 'COMPLETED',
          stepsSent: 1,
          lastContactedAt: sentAt,
          repliedAt: replied ? new Date(+sentAt + DAY) : null,
          opportunity: replied && index % 2 === 1,
        },
      });
      const text = `Hi ${lead.firstName}`;
      await prisma.email.create({
        data: {
          userId,
          senderId: sender.id,
          campaignId: item.id,
          campaignLeadId: member.id,
          variantId: step.variants[index % 2]!.id,
          stepPosition: 0,
          recipient: lead.email,
          subject: `Question for ${lead.firstName}`,
          body: `<p>${text},</p><p>How does ${lead.company} plan outreach today?</p>`,
          idempotencyKey: `${member.id}:1`,
          status: 'SENT',
          attempts: 1,
          scheduledAt: sentAt,
          sentAt,
          openedAt: opened ? new Date(+sentAt + 3_600_000) : null,
          openCount: opened ? 1 : 0,
          clickedAt: opened && index % 4 === 1 ? new Date(+sentAt + 4_000_000) : null,
          clickCount: opened && index % 4 === 1 ? 1 : 0,
          repliedAt: replied ? new Date(+sentAt + DAY) : null,
          bouncedAt: bounced ? new Date(+sentAt + 60_000) : null,
        },
      });
      if (!replied) continue;
      const answer = ['Yes, let us talk on Thursday.', 'Please send me more details.', 'Not now.'];
      const body = answer[index % answer.length]!;
      await prisma.thread.create({
        data: {
          userId,
          senderId: sender.id,
          campaignId: item.id,
          campaignLeadId: member.id,
          contactEmail: lead.email,
          contactName: `${lead.firstName} ${lead.lastName}`,
          subject: `Re: Question for ${lead.firstName}`,
          preview: body,
          tag: index % 2 ? 'Interested' : null,
          unread: index < 10,
          lastDirection: 'INBOUND',
          lastMessageAt: new Date(+sentAt + DAY),
          messages: {
            create: {
              userId,
              direction: 'INBOUND',
              messageId: `<${randomUUID()}@example>`,
              fromEmail: lead.email,
              fromName: `${lead.firstName} ${lead.lastName}`,
              toEmail: sender.email,
              subject: `Re: Question for ${lead.firstName}`,
              text: body,
              html: `<p>${body}</p>`,
              sentAt: new Date(+sentAt + DAY),
            },
          },
        },
      });
    }
  }
  await prisma.template.create({
    data: {
      userId,
      name: 'Short introduction',
      category: 'Introduction',
      subject: 'Hello {{firstName}}',
      body: '<p>Hi {{firstName}},</p><p>I am writing to {{company}} because…</p>',
    },
  });
  await prisma.signature.create({
    data: { userId, name: 'Default', body: '<p>Demo Person<br>Example Inc.</p>', isDefault: true },
  });
  await prisma.website.create({
    data: {
      userId,
      domain: 'shop.example',
      visits: {
        create: leads.slice(0, 6).map((lead, index) => ({
          visitorId: `demo-visitor-${index}`,
          path: index % 2 ? '/pricing' : '/',
          leadId: index < 4 ? lead.id : null,
          createdAt: ago(index),
        })),
      },
    },
  });
  await prisma.notification.create({
    data: {
      userId,
      type: 'reply',
      title: 'New reply',
      body: `${leads[1]!.firstName} replied to your campaign.`,
      href: '/onebox',
    },
  });
  console.log(`Demo account is ready: ${EMAIL}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
