import { describe, expect, it } from 'vitest';
import { explainLogin } from './loginFailure.js';

describe('explainLogin', () => {
  it('asks for an App Password when Google refuses', () => {
    const { message, code } = explainLogin('SMTP', 'smtp.gmail.com', { code: 'EAUTH' });
    expect(message).toMatch(/16-letter App Password/);
    expect(code).toBe('SMTP_LOGIN_REJECTED');
  });
  it('names the server for other providers', () => {
    expect(explainLogin('IMAP', 'imap.corp.example', { authenticationFailed: true })).toEqual({
      message: 'The IMAP server rejected this login.',
      code: 'IMAP_LOGIN_REJECTED',
    });
  });
  it('does not blame the password when the server is not reachable', () => {
    const result = explainLogin('SMTP', 'smtp.corp.example', { code: 'ETIMEDOUT' });
    expect(result.code).toBe('SMTP_UNREACHABLE');
  });
});
