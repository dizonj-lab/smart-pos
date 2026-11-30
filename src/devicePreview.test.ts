import { describe, expect, it } from 'vitest';
import { DEVICES, fitScale } from './screens/DevicePreview';

describe('device preview', () => {
  it('lists common tablets and phones at their screen sizes', () => {
    expect(DEVICES.find((d) => d.id === 'ipad11')).toMatchObject({ w: 1194, h: 834 });
    expect(DEVICES.some((d) => d.kind === 'phone')).toBe(true);
  });
  it('scales a device down to fit, never above 100%', () => {
    expect(fitScale(1194, 834, 3000, 2000)).toBe(1);
    const s = fitScale(1194, 834, 900, 700);
    expect(s).toBeLessThan(1);
    expect((1194 + 36) * s).toBeLessThanOrEqual(900);
  });
});
