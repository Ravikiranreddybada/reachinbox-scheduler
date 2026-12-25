import { describe, expect, it } from 'vitest';
import { messageIdFor, ownEmailIds } from './mailIdentity.js';

const id = 'cm4abcdefghijklmnopqrstuv';

describe('mail identity', () => {
  it("writes new Message-IDs on the sender's own domain", () => {
    expect(messageIdFor(id, 'ana@acme.example')).toBe(`<sm-${id}@acme.example>`);
  });

  it('finds our IDs in the new form and in both older forms', () => {
    const refs = [
      messageIdFor(id, 'ana@acme.example'),
      '<cm4zyxwvutsrqponmlkjihgfe@reachinbox.local>',
      '<cm4qrstuvwxyzabcdefghijkl@supmail.local>',
    ].join(' ');
    expect(ownEmailIds(refs)).toEqual([
      id,
      'cm4zyxwvutsrqponmlkjihgfe',
      'cm4qrstuvwxyzabcdefghijkl',
    ]);
  });

  it('ignores Message-IDs from other systems', () => {
    expect(ownEmailIds(`<${id}@mail.gmail.com> <abc@imported.local>`)).toEqual([]);
  });
});
