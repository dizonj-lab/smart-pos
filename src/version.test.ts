import { describe, expect, it } from 'vitest';
import { describeBuild, isNewer } from './version';

const b = (build: string) => ({ version: '0.2.0', build, builtAt: '2026-11-30T05:00:00Z', sha: 'abc1234' });

describe('versioning', () => {
  it('describes a build with version, time and commit', () => {
    expect(describeBuild(b('x'))).toMatch(/^v0\.2\.0 · built .+ · abc1234$/);
  });
  it('sees a different server build as newer, the same build as current', () => {
    expect(isNewer(b('0.2.0+20261130T0600.def5678'), b('0.2.0+20261130T0500.abc1234'))).toBe(true);
    expect(isNewer(b('same'), b('same'))).toBe(false);
    expect(isNewer(null, b('same'))).toBe(false);
  });
  it('never nags in development', () => {
    expect(isNewer(b('anything'), { version: 'dev', build: 'dev', builtAt: '', sha: '' })).toBe(false);
  });
});

describe('stuck updates', () => {
  it('remembers a tried update so the lock screen does not reload in a loop', async () => {
    const store = new Map<string, string>();
    (globalThis as any).sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
    let went = '';
    (globalThis as any).location = { href: 'http://192.168.1.93:8092/#attendance', replace: (u: string) => { went = u; } };
    const { applyUpdate, updateDidNotTake } = await import('./version');
    const r = b('0.2.0+20261203T1047.330085a');
    expect(updateDidNotTake(r)).toBe(false);
    await applyUpdate({ ...r, sha: '330085a' });
    expect(went).toBe('http://192.168.1.93:8092/?u=330085a#attendance');
    expect(updateDidNotTake(r)).toBe(true);
    expect(updateDidNotTake(b('another'))).toBe(false);
  });
});
