import { describe, expect, it } from 'vitest';
import { messageIdFor, ownEmailIds } from './mailIdentity.js';

const id = 'cm4abcdefghijklmnopqrstuv';

describe('mail identity', () => {
  it('writes new Message-IDs on the SupMail domain', () => {
    expect(messageIdFor(id)).toBe(`<${id}@supmail.local>`);
  });

  it('finds our IDs on the new domain and on the pre-rename domain', () => {
    const refs = `<${id}@supmail.local> <cm4zyxwvutsrqponmlkjihgfe@reachinbox.local>`;
    expect(ownEmailIds(refs)).toEqual([id, 'cm4zyxwvutsrqponmlkjihgfe']);
  });

  it('ignores Message-IDs from other systems', () => {
    expect(ownEmailIds(`<${id}@mail.gmail.com> <abc@imported.local>`)).toEqual([]);
  });
});
