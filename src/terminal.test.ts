import { describe, expect, it } from 'vitest';
import { DEFAULT_TERMINAL, loadTerminal, saveTerminal, terminal, onTerminal } from './terminal';

// Tests run in Node, which has no localStorage: a small stand-in.
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };

describe('what this tablet is for', () => {
  it('starts as an everything tablet and remembers a change', () => {
    localStorage.removeItem('smartpos.terminal');
    expect(loadTerminal()).toEqual(DEFAULT_TERMINAL);
    let told = 0;
    const off = onTerminal(() => told++);
    saveTerminal({ job: 'commissary', name: 'Commissary' });
    off();
    expect(told).toBe(1);
    expect(terminal().job).toBe('commissary');
    expect(loadTerminal()).toEqual({ job: 'commissary', name: 'Commissary' });
  });
});
