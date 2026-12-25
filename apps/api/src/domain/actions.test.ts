import { describe, expect, it } from 'vitest';
import { scopeNeeded, sendsEmail } from '../lib/roles.js';
import { ACTIONS, actionNamed, toApiCall } from './actions.js';

const ID = 'ckxxxxxxxxxxxxxxxxxxxxxxx';

describe('agent actions', () => {
  it('turns input into the API call, path values out of the body or query', () => {
    expect(toApiCall(actionNamed('launch_campaign')!, { campaignId: ID })).toEqual({
      method: 'POST',
      path: `/api/campaigns/${ID}/launch`,
      body: {},
    });
    expect(toApiCall(actionNamed('list_campaigns')!, { status: 'ACTIVE', q: 'a b' })).toEqual({
      method: 'GET',
      path: '/api/campaigns?status=ACTIVE&q=a+b',
    });
    expect(() => toApiCall(actionNamed('get_campaign')!, { campaignId: ID, extra: 1 })).toThrow();
    expect(() => toApiCall(actionNamed('get_campaign')!, { campaignId: '../x' })).toThrow();
  });

  it('gives a reply the same idempotency key for the same text, so a retry sends once', () => {
    const reply = actionNamed('reply_to_thread')!;
    const first = toApiCall(reply, { threadId: ID, body: 'Hello' });
    expect(toApiCall(reply, { threadId: ID, body: 'Hello' })).toEqual(first);
    expect(toApiCall(reply, { threadId: ID, body: 'Hi' }).body!.idempotencyKey).not.toBe(
      first.body!.idempotencyKey,
    );
  });

  it('marks exactly the actions that the API treats as sending', () => {
    for (const action of ACTIONS) {
      const call = toApiCall(action, sample(action.name));
      const path = call.path.split('?')[0]!;
      expect([action.name, sendsEmail(call.method, path, call.body)]).toEqual([
        action.name,
        Boolean(action.sends),
      ]);
      expect([action.name, scopeNeeded(call.method, path, call.body)]).toEqual([
        action.name,
        action.method === 'GET' ? 'READ' : action.sends ? 'SEND' : 'WRITE',
      ]);
    }
    expect(sendsEmail('POST', '/api/campaigns/bulk', { action: 'resume' })).toBe(true);
    expect(sendsEmail('POST', '/api/campaigns/bulk', { action: 'pause' })).toBe(false);
    expect(sendsEmail('POST', `/api/campaigns/${ID}/leads/move`)).toBe(true);
    expect(sendsEmail('POST', `/api/campaigns/${ID}/test`)).toBe(true);
  });
});

/** A valid input for each action. */
function sample(name: string): Record<string, unknown> {
  const values: Record<string, Record<string, unknown>> = {
    create_campaign: { name: 'X' },
    add_leads_to_campaign: { campaignId: ID, listId: ID },
    create_lead: { email: 'a@b.example' },
    tag_thread: { threadId: ID, tag: 'Interested' },
    reply_to_thread: { threadId: ID, body: 'Hello' },
    search_knowledge: { q: 'price' },
    block_entries: { entries: ['spam.example'] },
  };
  if (values[name]) return values[name]!;
  const action = actionNamed(name)!;
  const keys = Object.keys(action.input.shape).filter((key) => /Id$/.test(key));
  return Object.fromEntries(keys.slice(0, 1).map((key) => [key, ID]));
}
