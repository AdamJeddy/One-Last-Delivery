import { describe, expect, it } from 'vitest';
import { createParcelShift, PARCEL_TOTAL } from './parcel-shift';

describe('parcel shift', () => {
  it('starts on foot, increases capacity, and clears all six stops', () => {
    const shift = createParcelShift();
    expect(shift.snapshot()).toMatchObject({ walking: true, count: 1, stock: PARCEL_TOTAL });
    shift.upgrade();
    expect(shift.snapshot().walking).toBe(true);
    const capacities = new Set<number>();
    const stops = new Set<string>();
    let trips = 0;
    while (shift.snapshot().activity !== 'complete' && trips < PARCEL_TOTAL) {
      shift.upgrade();
      const next = shift.snapshot();
      capacities.add(next.gear.capacity);
      stops.add(next.stop.id);
      shift.start();
      expect(shift.snapshot().stock).toBe(PARCEL_TOTAL - next.delivered - next.count);
      shift.tick(60_000);
      trips += 1;
    }
    expect([...capacities]).toEqual([1, 6, 20]);
    expect([...stops]).toEqual(['fish-market', 'bakery', 'lighthouse', 'chandlery', 'general-store', 'post-office']);
    expect(shift.snapshot()).toMatchObject({ delivered: PARCEL_TOTAL, stock: 0, activity: 'complete' });
  });

  it('restores a return trip without counting the carried parcel twice', () => {
    const shift = createParcelShift();
    shift.start();
    shift.tick(shift.snapshot().preview.durationMs + 100);
    expect(shift.snapshot()).toMatchObject({ delivered: 1, stock: 299, activity: 'return' });
    const restored = createParcelShift(shift.serialize());
    expect(restored.snapshot()).toMatchObject({ delivered: 1, stock: 299, activity: 'return' });
    restored.tick(60_000);
    expect(restored.snapshot()).toMatchObject({ delivered: 1, stock: 299, activity: 'idle' });
  });
});
