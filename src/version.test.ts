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
