import { describe, expect, it } from 'vitest';
import { heatmap, hourly, velocity } from './dashboard';
import { loadDemo } from './demo';

describe('dashboard numbers', () => {
  it('hour by hour, order speed and the weekly heatmap add up to the same sales', async () => {
    const now = new Date(2026, 11, 1, 16, 0).getTime();
    await loadDemo(now);
    const day = '2026-11-25';
    const h = await hourly(day, 'orders', now);
    expect(h.labels[0]).toBe('7 PM');
    expect(h.labels).toHaveLength(17); // 7 PM to 12 PM
    expect(h.cur.reduce((a, b) => a + b, 0)).toBe(h.kpi.orders);
    expect(h.running).toBe(false);
    const sales = await hourly(day, 'sales', now);
    expect(sales.cur.reduce((a, b) => a + b, 0)).toBe(sales.kpi.gross);
    const v = await velocity(day, 15, now);
    expect(v.cur.reduce((a, b) => a + b, 0)).toBe(v.orders);
    expect(v.prevOrders).toBeGreaterThan(0);
    const w = await heatmap('2026-11-23');
    const col = w.days.indexOf(day);
    expect(w.orders[col].reduce((a, b) => a + b, 0)).toBe(h.kpi.orders);
    expect(w.sales[col].reduce((a, b) => a + b, 0)).toBe(sales.kpi.gross);
  }, 60_000);
});
