import { describe, expect, it } from 'vitest';
import { systemMailRoute } from './systemMail.js';

const ethereal = {
  DELIVERY_TRANSPORT: 'smtp',
  ETHEREAL_HOST: 'smtp.ethereal.email',
  ETHEREAL_USER: 'demo@ethereal.email',
};
const login = {
  SYSTEM_SMTP_HOST: 'smtp.example.com',
  SYSTEM_SMTP_USER: 'no-reply@example.com',
  SYSTEM_SMTP_PASSWORD: 'x',
};

describe('how account mail leaves the server', () => {
  it('has no way out when the shared server only captures mail', () => {
    expect(systemMailRoute(ethereal)).toBeNull();
    expect(systemMailRoute({ ...ethereal, SYSTEM_MAIL_FROM: 'a@example.com' })).toBeNull();
    expect(
      systemMailRoute({ ...ethereal, DELIVERY_TRANSPORT: 'stream', ETHEREAL_HOST: 'smtp.x.com' }),
    ).toBeNull();
  });

  it('uses its own login when one is set, with SYSTEM_MAIL_FROM first', () => {
    expect(systemMailRoute({ ...ethereal, ...login })).toEqual({
      own: true,
      from: 'no-reply@example.com',
    });
    expect(
      systemMailRoute({ ...ethereal, ...login, SYSTEM_MAIL_FROM: 'help@example.com' }),
    ).toEqual({ own: true, from: 'help@example.com' });
  });

  it('ignores a login that is only half set', () => {
    expect(systemMailRoute({ ...ethereal, ...login, SYSTEM_SMTP_PASSWORD: undefined })).toBeNull();
  });

  it('uses the shared server when that one really delivers', () => {
    expect(
      systemMailRoute({
        ...ethereal,
        ETHEREAL_HOST: 'smtp.example.com',
        ETHEREAL_USER: 'me@x.com',
      }),
    ).toEqual({ own: false, from: 'me@x.com' });
  });
});
