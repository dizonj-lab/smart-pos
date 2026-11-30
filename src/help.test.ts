import { describe, expect, it } from 'vitest';
import { HELP, helpMessages, searchHelp } from './help';
import { askHelp } from './slm';

describe('help search', () => {
  it('finds the right article for English and Tagalog questions', () => {
    expect(searchHelp('how do I void a sale')[0].id).toBe('void');
    expect(searchHelp('paano mag kansela ng order')[0].id).toBe('void');
    expect(searchHelp('customer paid with gcash')[0].id).toBe('gcash');
    expect(searchHelp('senior citizen discount')[0].id).toBe('senior');
    expect(searchHelp('saan ang sukli')[0].id).toBe('cash');
    expect(searchHelp('half serving')[0].id).toBe('half');
  });
  it('returns nothing for empty or unrelated questions', () => {
    expect(searchHelp('')).toEqual([]);
    expect(searchHelp('how do I')).toEqual([]);
    expect(searchHelp('zzzz qqqq')).toEqual([]);
  });
  it('every article has a unique id and some steps', () => {
    expect(new Set(HELP.map((a) => a.id)).size).toBe(HELP.length);
    for (const a of HELP) expect(a.steps.length).toBeGreaterThan(0);
  });
  it('the model prompt carries only the matched articles and the question', () => {
    const m = helpMessages('void', searchHelp('void'));
    expect(m[0].content).toContain('Void / refund');
    expect(m[0].content).not.toContain('Meal stub');
    expect(m[1].content).toBe('void');
  });
});

describe('askHelp', () => {
  it('without the model on this tablet, gives the articles only', async () => {
    const a = await askHelp('void a sale');
    expect(a.articles[0].id).toBe('void');
    expect(a.text).toBeUndefined();
  });
  it('adds the model answer when it runs, and falls back if it fails', async () => {
    expect((await askHelp('void', async () => '1. Go to Sales.')).text).toBe('1. Go to Sales.');
    const failed = await askHelp('void', async () => { throw new Error('gpu lost'); });
    expect(failed.text).toBeUndefined();
    expect(failed.articles[0].id).toBe('void');
  });
});
