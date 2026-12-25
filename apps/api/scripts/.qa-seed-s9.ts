// Throwaway QA data for a browser check on the demo database. Not committed.
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/lib/password.js';

if (!/\/ri_demo\?/.test(process.env.DATABASE_URL ?? '')) throw new Error('Demo database only.');
const prisma = new PrismaClient();
const EMAIL = 'qa-s9@example.com';

async function main() {
  await prisma.user.deleteMany({ where: { email: EMAIL } });
  const user = await prisma.user.create({
    data: {
      email: EMAIL,
      name: 'QA Person',
      passwordHash: await hashPassword(process.env.QA_PASSWORD!),
      settings: { calendarUrl: 'https://cal.example.com/qa' },
    },
  });
  const sender = await prisma.sender.create({
    data: { userId: user.id, email: 'qa-box@example.com' },
  });
  const lead = await prisma.lead.create({
    data: {
      userId: user.id,
      email: 'dana@acme.example',
      firstName: 'Dana',
      lastName: 'Ruiz',
      company: 'Acme',
    },
  });
  const fact = await prisma.knowledgeEntry.create({
    data: {
      userId: user.id,
      kind: 'FAQ',
      title: 'How much does it cost?',
      body: 'Plans start at 49 euros per month, billed yearly.',
    },
  });
  await prisma.knowledgeEntry.create({
    data: {
      userId: user.id,
      kind: 'PAGE',
      title: 'Security',
      body: 'All data is stored in the EU.',
    },
  });
  const make = async (contact: string, name: string, text: string, leadId: string | null) => {
    const thread = await prisma.thread.create({
      data: {
        userId: user.id,
        senderId: sender.id,
        contactEmail: contact,
        contactName: name,
        subject: 'Re: Quick question',
        preview: text,
        lastDirection: 'INBOUND',
        lastMessageAt: new Date(),
        leadId,
        tag: leadId ? 'Interested' : null,
      },
    });
    await prisma.message.create({
      data: {
        threadId: thread.id,
        userId: user.id,
        direction: 'INBOUND',
        messageId: `<${thread.id}@qa.example>`,
        fromEmail: contact,
        fromName: name,
        toEmail: sender.email,
        subject: 'Re: Quick question',
        text,
        sentAt: new Date(),
      },
    });
    return thread;
  };
  const priced = await make(
    'dana@acme.example',
    'Dana Ruiz',
    'Sounds good. What does it cost per month?',
    lead.id,
  );
  await prisma.replyDraft.create({
    data: {
      userId: user.id,
      threadId: priced.id,
      status: 'PENDING',
      body: '<p>Hi Dana, plans start at 49 euros per month, billed yearly.</p><p>You can pick a time here: <a href="https://cal.example.com/qa">https://cal.example.com/qa</a></p>',
      sources: [
        {
          id: fact.id,
          title: fact.title,
          quote: 'Plans start at 49 euros per month, billed yearly.',
        },
      ],
    },
  });
  await prisma.deal.create({
    data: {
      userId: user.id,
      threadId: priced.id,
      leadId: lead.id,
      name: 'Dana Ruiz · Acme',
      stage: 'Interested',
      value: 1200,
    },
  });
  const saml = await make('sam@beta.example', 'Sam Lee', 'Do you support SAML login?', null);
  await prisma.replyDraft.create({
    data: { userId: user.id, threadId: saml.id, status: 'HANDOFF', handoffReason: 'SAML login' },
  });
  await prisma.deal.create({
    data: {
      userId: user.id,
      name: 'Northwind',
      stage: 'Proposal',
      value: 5000,
      status: 'WON',
      closedAt: new Date(),
    },
  });
  console.log('seeded', user.id);
}
main().finally(() => prisma.$disconnect());
