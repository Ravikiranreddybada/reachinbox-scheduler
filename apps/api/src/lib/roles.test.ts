import { describe, expect, it } from 'vitest';
import { auditAction } from '../services/audit.js';
import { atLeast, roleNeeded } from './roles.js';

describe('roleNeeded', () => {
  it('lets every role read', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      expect(roleNeeded(method, '/api/campaigns')).toBe('VIEWER');
    }
  });

  it('needs a member to send or change outreach data', () => {
    expect(roleNeeded('POST', '/api/campaigns/abc/launch')).toBe('MEMBER');
    expect(roleNeeded('POST', '/api/emails')).toBe('MEMBER');
    expect(roleNeeded('DELETE', '/api/leads/abc/')).toBe('MEMBER');
    expect(roleNeeded('POST', '/api/threads/abc/reply')).toBe('MEMBER');
  });

  it('needs an admin for keys and webhooks', () => {
    expect(roleNeeded('POST', '/api/api-keys')).toBe('ADMIN');
    expect(roleNeeded('DELETE', '/api/webhooks/abc')).toBe('ADMIN');
    expect(roleNeeded('PUT', '/api/ai/key')).toBe('ADMIN');
    expect(roleNeeded('POST', '/api/ai/variant')).toBe('MEMBER');
    expect(roleNeeded('POST', '/api/api-keysx')).toBe('MEMBER');
  });

  it('leaves workspace and account routes to their own checks', () => {
    expect(roleNeeded('POST', '/api/workspaces/abc/members')).toBe('VIEWER');
    expect(roleNeeded('PATCH', '/api/account')).toBe('VIEWER');
    expect(roleNeeded('POST', '/api/notifications/read')).toBe('VIEWER');
  });

  it('ranks roles', () => {
    expect(atLeast('OWNER', 'ADMIN')).toBe(true);
    expect(atLeast('MEMBER', 'ADMIN')).toBe(false);
    expect(atLeast('VIEWER', 'VIEWER')).toBe(true);
  });
});

describe('auditAction', () => {
  const id = 'ckv3k2v0f0000abcdefghijkl';
  it('names writes from the path', () => {
    expect(auditAction('campaign', 'POST', '/')).toEqual({
      action: 'campaign.created',
      targetId: null,
    });
    expect(auditAction('campaign', 'PATCH', `/${id}`)).toEqual({
      action: 'campaign.updated',
      targetId: id,
    });
    expect(auditAction('campaign', 'DELETE', `/${id}`)?.action).toBe('campaign.deleted');
    expect(auditAction('campaign', 'POST', `/${id}/leads/remove`)?.action).toBe(
      'campaign.leads.remove',
    );
    expect(auditAction('mailbox', 'POST', `/${id}/steps/${id}`)?.action).toBe('mailbox.steps');
  });

  it('skips reads', () => {
    expect(auditAction('campaign', 'GET', '/')).toBeNull();
  });
});
