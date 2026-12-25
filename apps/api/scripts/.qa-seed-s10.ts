// Throwaway QA data for the S10 browser check on the demo database. Not committed.
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

if (!/\/ri_demo\?/.test(process.env.DATABASE_URL ?? '')) throw new Error('Demo database only.');
const prisma = new PrismaClient();
const HOUR = 3_600_000;

async function main() {
  const user = await prisma.user.findFirstOrThrow({ where: { email: 'qa-s9@example.com' } });
  const sender = await prisma.sender.findFirstOrThrow({ where: { userId: user.id } });
  for (const [name, count, replies] of [
    ['Spring founders', 40, 6],
    ['Agency owners', 25, 2],
  ] as const) {
    const campaign = await prisma.campaign.create({
      data: {
        userId: user.id,
        idempotencyKey: randomUUID(),
        payloadHash: 'qa',
        name,
        kind: 'SEQUENCE',
        status: 'ACTIVE',
        launchedAt: new Date(Date.now() - 5 * 24 * HOUR),
      },
    });
    for (let index = 0; index < count; index += 1) {
      const sentAt = new Date(Date.now() - ((index % 5) + 1) * 24 * HOUR);
      await prisma.email.create({
        data: {
          userId: user.id,
          senderId: sender.id,
          campaignId: campaign.id,
          recipient: `${name.split(' ')[0]!.toLowerCase()}${index}@lead.example`,
          subject: 'Hi',
          scheduledAt: sentAt,
          sentAt,
          status: 'SENT',
          idempotencyKey: randomUUID(),
          openedAt: index % 2 ? sentAt : null,
          repliedAt: index < replies ? new Date(+sentAt + HOUR) : null,
        },
      });
    }
  }
  await prisma.website.upsert({
    where: { userId_domain: { userId: user.id, domain: 'qa.example' } },
    update: {},
    create: { userId: user.id, domain: 'qa.example' },
  });
}

main().finally(() => prisma.$disconnect());
