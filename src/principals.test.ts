import { describe, expect, it } from 'vitest';
import { activeLinks, endLink, join, makeInvite, parseInvite, reportEmails } from './principals';

describe('principals as data', () => {
  it('knows iQOR by its short code', () => {
    const p = parseInvite(' iqor-ph ');
    expect(p.name).toBe('iQOR');
    expect(p.shares).toContain('sales');
  });
  it('any principal can be added with a code that carries its profile', () => {
    const code = makeInvite({ key: 'acme', name: 'Acme Corp', reportEmail: 'food@acme.example', shares: ['sales', 'menu'], termsVersion: 2 });
    const p = parseInvite(code);
    expect(p).toMatchObject({ key: 'acme', name: 'Acme Corp', reportEmail: 'food@acme.example', shares: ['sales', 'menu'], termsVersion: 2 });
  });
  it('rejects codes that are not invites or are damaged', () => {
    expect(() => parseInvite('hello')).toThrow(/not a principal invite/);
    expect(() => parseInvite('P1.@@@')).toThrow(/damaged/);
  });
  it('joining, rejoining with new terms, and ending a link', () => {
    const acme = parseInvite(makeInvite({ key: 'acme', name: 'Acme', reportEmail: 'a@x.example', shares: ['sales'], termsVersion: 1 }));
    let links = join([], parseInvite('IQOR-PH'), 'Joel', 1);
    links = join(links, acme, 'Joel', 2);
    expect(activeLinks(links)).toHaveLength(2);
    expect(reportEmails(links)).toEqual(['a@x.example']); // iQOR has no email until one is set
    links = join(links, { ...acme, termsVersion: 2 }, 'Joel', 3);
    expect(links.filter((l) => l.key === 'acme')).toHaveLength(1);
    expect(links.find((l) => l.key === 'acme')!.termsVersion).toBe(2);
    links = endLink(links, 'acme', 'Joel', 4);
    expect(activeLinks(links).map((l) => l.name)).toEqual(['iQOR']);
  });
  it('rejoining keeps the report email the store set, and old outlets count as iQOR', async () => {
    const { linksOf } = await import('./principals');
    const legacy = linksOf({ iqorEmail: 'ops@iqor.example' });
    expect(legacy[0]).toMatchObject({ name: 'iQOR', status: 'managed', reportEmail: 'ops@iqor.example' });
    const again = join(legacy, parseInvite('IQOR-PH'), 'Joel', 5);
    expect(again[0].reportEmail).toBe('ops@iqor.example');
    expect(again[0].joinedAt).toBe(5);
  });
});
