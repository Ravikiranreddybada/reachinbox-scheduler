import { describe, expect, it } from 'vitest';
import { classifySendFailure } from './sendFailure.js';

const error = (message: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(message), extra);

describe('classifySendFailure', () => {
  it('calls a 5xx reply rejected and a 4xx reply not sent', () => {
    expect(classifySendFailure(error('no such user', { responseCode: 550 }))).toBe('rejected');
    expect(classifySendFailure(error('later', { responseCode: 451, code: 'EMESSAGE' }))).toBe(
      'not_sent',
    );
  });

  it('knows the failures that happen before the message is handed over', () => {
    const before = [
      error('getaddrinfo ENOTFOUND smtp.example', { code: 'EDNS' }),
      error('connect ECONNREFUSED', { code: 'ESOCKET', syscall: 'connect' }),
      error('Invalid login', { code: 'EAUTH' }),
      error('Error initiating TLS', { code: 'ETLS' }),
      error('No recipients defined', { code: 'EENVELOPE' }),
      error('Connection timeout', { code: 'ETIMEDOUT', command: 'CONN' }),
      error('Greeting never received', { code: 'ETIMEDOUT', command: 'CONN' }),
    ];
    for (const failure of before) expect(classifySendFailure(failure)).toBe('not_sent');
  });

  it('treats everything else as unknown', () => {
    const unsure = [
      // Nodemailer labels a socket timeout "CONN" also when it happens after DATA.
      error('Timeout', { code: 'ETIMEDOUT', command: 'CONN' }),
      error('Connection closed unexpectedly', { code: 'ECONNECTION', command: 'CONN' }),
      error('read ECONNRESET', { code: 'ESOCKET', syscall: 'read' }),
      error('Unexpected Response', { code: 'EPROTOCOL' }),
      error('something new'),
      'not an error object',
    ];
    for (const failure of unsure) expect(classifySendFailure(failure)).toBe('unknown');
  });
});
