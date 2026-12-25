import { describe, expect, it } from 'vitest';
import { parseCsv, toLeadRows } from './csv.js';
import { parseSheetLink } from './sheetLink.js';

describe('parseCsv', () => {
  it('reads quotes, commas, line breaks and a BOM', () => {
    const text =
      '\uFEFFEmail,Name,Note\r\na@b.co,"Lind, Maya","said ""hi""\nthen left"\r\n\r\nc@d.co,Ola,\n';
    expect(parseCsv(text)).toEqual({
      headers: ['Email', 'Name', 'Note'],
      rows: [
        { Email: 'a@b.co', Name: 'Lind, Maya', Note: 'said "hi"\nthen left' },
        { Email: 'c@d.co', Name: 'Ola', Note: '' },
      ],
    });
  });

  it('maps known columns and keeps the rest as custom fields', () => {
    const { headers, rows } = parseCsv(
      'E-mail Address,First Name,Organisation,Plan\na@b.co,A,B,pro\n',
    );
    expect(toLeadRows(headers, rows)).toEqual([
      { email: 'a@b.co', firstName: 'A', company: 'B', custom: { Plan: 'pro' } },
    ]);
  });
});

describe('parseSheetLink', () => {
  const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
  it('builds the CSV export address with the tab', () => {
    expect(parseSheetLink(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=42`)).toEqual({
      sheetId: id,
      gid: '42',
      csvUrl: `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=42`,
    });
    expect(
      parseSheetLink(`https://docs.google.com/spreadsheets/d/${id}/edit?usp=sharing`)?.gid,
    ).toBe('0');
  });
  it('refuses other sites', () => {
    expect(parseSheetLink(`https://evil.example/spreadsheets/d/${id}`)).toBeNull();
    expect(parseSheetLink('http://docs.google.com/spreadsheets/d/x')).toBeNull();
    expect(parseSheetLink('not a link')).toBeNull();
  });
});
