import { describe, expect, it } from 'vitest';
import { toAccount } from './csv';

describe('toAccount', () => {
  it('fills the default ports and the login from the email', () => {
    const account = toAccount({
      email: ' a@example.com ',
      firstname: 'Ada',
      lastname: 'Berg',
      smtphost: 'smtp.example.com',
      smtppassword: ' keep spaces ',
      imaphost: 'imap.example.com',
      imapport: '143',
    });
    expect(account).toEqual({
      email: 'a@example.com',
      displayName: 'Ada Berg',
      smtp: {
        host: 'smtp.example.com',
        port: 587,
        user: 'a@example.com',
        password: ' keep spaces ',
      },
      imap: { host: 'imap.example.com', port: 143, user: 'a@example.com', password: '' },
    });
  });

  it('leaves out a server without a host', () => {
    const { smtp, imap } = toAccount({ email: 'a@example.com', smtpport: '25' });
    expect([smtp, imap]).toEqual([undefined, undefined]);
  });
});
