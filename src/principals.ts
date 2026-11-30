/**
 * Principals: the companies a concessionaire serves (iQOR today, others later). Each one is data,
 * not code: a profile with the reports it gets, the data it may see and its meal stubs. A store joins
 * a principal with an invite code, reads what will be shared, and agrees. Consent is recorded,
 * versioned, and can be ended by the owner at any time.
 */
export type Share = 'sales' | 'menu' | 'inventory' | 'kitchen' | 'cash' | 'staff';
export const SHARE_TEXT: Record<Share, string> = {
  sales: 'Daily sales totals and payment mix',
  menu: 'Menu plan and prices',
  inventory: 'Inventory counts and waste',
  kitchen: 'Kitchen logs (warm meal refreshes, temperatures)',
  cash: 'Cash drawer checks (over or short)',
  staff: 'Staff hours (attendance)',
};

export interface PrincipalProfile {
  key: string; // stable id, e.g. 'iqor'
  name: string;
  reportEmail?: string;
  shares: Share[];
  stubColors?: string[];
  termsVersion: number;
}
export interface PrincipalLink extends PrincipalProfile {
  status: 'managed' | 'ended';
  joinedAt: number;
  joinedBy?: string;
  endedAt?: number;
  endedBy?: string;
}

/** Principals known to this build. Others join with a code that carries their profile. */
export const KNOWN: Record<string, PrincipalProfile> = {
  'IQOR-PH': { key: 'iqor', name: 'iQOR', shares: ['sales', 'menu', 'inventory', 'kitchen', 'cash'], stubColors: ['Yellow', 'Blue', 'Green', 'Pink'], termsVersion: 1 },
};

const b64url = {
  enc: (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))),
};

/** Makes an invite code a principal hands to its concessionaires (the principal's admin side). */
export function makeInvite(p: PrincipalProfile): string {
  return 'P1.' + b64url.enc(JSON.stringify({ k: p.key, n: p.name, e: p.reportEmail ?? '', s: p.shares, c: p.stubColors ?? [], v: p.termsVersion }));
}

/** Reads an invite code: a known short code like IQOR-PH, or a P1.… code that carries the profile. */
export function parseInvite(code: string): PrincipalProfile {
  const c = code.trim();
  const known = KNOWN[c.toUpperCase()];
  if (known) return known;
  if (!c.startsWith('P1.')) throw new Error('That code is not a principal invite. Check it with the principal.');
  let o: any;
  try { o = JSON.parse(b64url.dec(c.slice(3))); } catch { throw new Error('That invite code is damaged. Ask the principal for a new one.'); }
  const shares = (Array.isArray(o.s) ? o.s : []).filter((x: string) => x in SHARE_TEXT) as Share[];
  if (!o.k || !o.n || !shares.length) throw new Error('That invite code is incomplete. Ask the principal for a new one.');
  return { key: String(o.k), name: String(o.n), reportEmail: o.e || undefined, shares, stubColors: Array.isArray(o.c) ? o.c.map(String) : undefined, termsVersion: Number(o.v) || 1 };
}

/** Adds or renews a link. Joining again with newer terms replaces the old consent. */
export function join(links: PrincipalLink[], p: PrincipalProfile, by?: string, now = Date.now()): PrincipalLink[] {
  const old = links.find((l) => l.key === p.key);
  const rest = links.filter((l) => l.key !== p.key);
  // Keep a report email the store already set if the new profile does not bring one.
  return [...rest, { ...p, reportEmail: p.reportEmail ?? old?.reportEmail, status: 'managed', joinedAt: now, joinedBy: by }];
}

export function endLink(links: PrincipalLink[], key: string, by?: string, now = Date.now()): PrincipalLink[] {
  return links.map((l) => (l.key === key ? { ...l, status: 'ended', endedAt: now, endedBy: by } : l));
}

export const activeLinks = (links: PrincipalLink[] = []) => links.filter((l) => l.status === 'managed');
/** Where the daily report goes: every active principal that wants sales, with an email. */
export const reportEmails = (links: PrincipalLink[] = []) => activeLinks(links).filter((l) => l.shares.includes('sales') && l.reportEmail).map((l) => l.reportEmail!);

/** The links for an outlet. Outlets set up before principals existed are iQOR concessionaires. */
export function linksOf(s: { principals?: PrincipalLink[]; iqorEmail?: string }): PrincipalLink[] {
  if (s.principals) return s.principals;
  return [{ ...KNOWN['IQOR-PH'], reportEmail: s.iqorEmail || undefined, status: 'managed', joinedAt: 0 }];
}
