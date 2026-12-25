import { afterAll, describe, expect, it } from 'vitest';
import { createCampaign, createTenant } from '../../test/fixtures.js';
import { prisma, redis } from '../lib/infra.js';
import { emailTimeline, recordEmailEvent } from './emailEvents.js';

afterAll(async () => {
  await prisma.$disconnect();
  await redis.quit();
});

describe('the order of a timeline', () => {
  it('is the order of writing, also when the two clocks disagree', async () => {
    const { emails } = await createCampaign(await createTenant(), 1);
    const id = emails[0]!.id;
    // The app clock runs behind the database clock that stamped the first event.
    await prisma.emailEvent.create({
      data: { emailId: id, kind: 'server_reply', message: '250 ok', at: new Date(0) },
    });
    await prisma.email.update({ where: { id }, data: { status: 'CANCELLED' } });
    await recordEmailEvent(id, 'waiting', 'after the change');

    expect((await emailTimeline(id)).map((event) => event.status ?? event.kind)).toEqual([
      'SCHEDULED',
      'server_reply',
      'CANCELLED',
      'waiting',
    ]);
  });
});
