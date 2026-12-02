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
    // A rolling hour every 15 minutes: the readings at each full hour cover the day once, so they add up to the orders.
    expect(v.rate).toHaveLength(68);
    expect(v.rate.filter((_, i) => i % 4 === 3).reduce((a, b) => a + b, 0)).toBe(v.orders);
    expect(v.peak!.perHour).toBeGreaterThan(v.avgPerHour);
    expect(v.prevOrders).toBeGreaterThan(0);
    const w = await heatmap('2026-11-23');
    expect(w.labels).toHaveLength(24); // closed hours too
    expect(w.openHours).toBe(17);
    const col = w.days.indexOf(day);
    expect(w.orders[col].reduce((a, b) => a + b, 0)).toBe(h.kpi.orders);
    expect(w.sales[col].reduce((a, b) => a + b, 0)).toBe(sales.kpi.gross);
  }, 60_000);

  it('order speed on a running day stops at now and compares with the same time the day before', async () => {
    const now = new Date(2026, 11, 1, 23, 40).getTime();
    await loadDemo(now);
    const v = await velocity('2026-12-01', 15, now);
    expect(v.running).toBe(true);
    expect(v.rate).toHaveLength(v.nowIndex! + 1);
    expect(v.perHourNow).toBeGreaterThan(0);
    expect(v.prevAtSameTime).not.toBeNull();
  }, 60_000);
});
