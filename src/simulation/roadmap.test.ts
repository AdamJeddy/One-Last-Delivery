import { describe, expect, it } from 'vitest';
import { deliveryDoor } from '../scene/chapter-markers';
import { TOTAL } from './campaign';
import { createCourierShift } from './courier-shift';

type Shift = ReturnType<typeof createCourierShift>;
type LooseLoad = { count: number; x: number; z: number };

/**
 * A clear stretch of the quay road: no obstacle, no quay edge and far enough
 * from the depot pile that the shift starts with empty hands.
 */
const OPEN_ROAD = { version: 2, gear: 1, x: 0, z: 6.75 } as const;

/** Backpack gear starts here with a full load of four parcels. */
function loadedShift(): Shift {
  const shift = createCourierShift(deliveryDoor, OPEN_ROAD);
  shift.interact();
  expect(shift.snapshot().carrying).toBe(4);
  return shift;
}

function looseLoad(shift: Shift): LooseLoad {
  const { loose } = shift.snapshot();
  expect(loose, 'expected snapshot().loose to describe the dropped load').not.toBeNull();
  if (loose === null) throw new Error('Expected a loose load on the road.');
  return loose;
}

/** Every parcel must be delivered, carried, loose or still in stock. */
function parcelTotal(shift: Shift): number {
  const { delivered, carrying, stock, loose } = shift.snapshot();
  return delivered + carrying + stock + (loose?.count ?? 0);
}

describe('roadside loose loads', () => {
  it('sets the whole carried load down as a loose snapshot', () => {
    const shift = loadedShift();
    expect(shift.snapshot().loose).toBeNull();
    const before = shift.snapshot();

    shift.drop();

    const dropped = shift.snapshot();
    expect(dropped.carrying).toBe(0);
    expect(dropped.delivered).toBe(before.delivered);
    const loose = looseLoad(shift);
    expect(loose).toEqual({
      count: before.carrying,
      x: expect.any(Number),
      z: expect.any(Number),
    });
    expect(loose.x).toBeCloseTo(before.x, 6);
    expect(loose.z).toBeCloseTo(before.z, 6);
  });

  it('recovers the loose load only from within three metres', () => {
    const shift = loadedShift();
    shift.drop();
    const loose = looseLoad(shift);

    for (let step = 0; step < 8; step += 1) shift.move(1, 0, 0.1);
    const away = shift.snapshot();
    expect(Math.hypot(away.x - loose.x, away.z - loose.z)).toBeGreaterThan(3);

    shift.recover();
    expect(shift.snapshot().carrying).toBe(0);
    expect(looseLoad(shift)).toMatchObject({ count: 4 });

    for (let step = 0; step < 8; step += 1) shift.move(-1, 0, 0.1);
    const back = shift.snapshot();
    expect(Math.hypot(back.x - loose.x, back.z - loose.z)).toBeLessThanOrEqual(3);

    shift.recover();
    expect(shift.snapshot()).toMatchObject({ carrying: 4, loose: null });
  });

  it('conserves parcels and keeps loose loads out of stock', () => {
    const shift = createCourierShift(deliveryDoor, OPEN_ROAD);
    expect(shift.snapshot()).toMatchObject({ carrying: 0, loose: null, stock: TOTAL });
    expect(parcelTotal(shift)).toBe(TOTAL);

    shift.interact();
    const loaded = shift.snapshot();
    expect(loaded).toMatchObject({ carrying: 4, stock: TOTAL - 4 });
    expect(parcelTotal(shift)).toBe(TOTAL);

    shift.drop();
    expect(shift.snapshot()).toMatchObject({ carrying: 0, stock: loaded.stock });
    expect(looseLoad(shift).count).toBe(4);
    expect(parcelTotal(shift)).toBe(TOTAL);

    shift.recover();
    expect(shift.snapshot()).toMatchObject({ carrying: 4, loose: null, stock: loaded.stock });
    expect(parcelTotal(shift)).toBe(TOTAL);
  });

  it('persists a loose load through serialize and restore', () => {
    const shift = loadedShift();
    shift.drop();
    const dropped = looseLoad(shift);

    const restored = createCourierShift(deliveryDoor, JSON.parse(JSON.stringify(shift.serialize())));
    expect(restored.snapshot().loose).toEqual(dropped);
    expect(restored.snapshot().carrying).toBe(0);
    expect(parcelTotal(restored)).toBe(TOTAL);

    restored.recover();
    expect(restored.snapshot()).toMatchObject({ carrying: 4, loose: null });
    expect(parcelTotal(restored)).toBe(TOTAL);

    const reloaded = createCourierShift(deliveryDoor, JSON.parse(JSON.stringify(restored.serialize())));
    expect(reloaded.snapshot()).toMatchObject({ carrying: 4, loose: null });
  });

  it('prevents staff from delivering the loose load', () => {
    const delivered = TOTAL - 11;
    const shift = createCourierShift(deliveryDoor, {
      version: 2,
      delivered,
      carrying: 10,
      gear: 6,
      employees: 5,
      level: 3,
      x: 55,
      z: -27,
    });
    shift.drop();
    expect(shift.snapshot()).toMatchObject({
      delivered,
      carrying: 0,
      stock: TOTAL - delivered - 10,
    });
    expect(looseLoad(shift).count).toBe(10);

    shift.tick(60_000);

    expect(shift.snapshot().delivered).toBe(delivered);
    expect(looseLoad(shift).count).toBe(10);
    expect(shift.snapshot().stock).toBe(TOTAL - delivered - 10);
    expect(parcelTotal(shift)).toBe(TOTAL);

    shift.recover();
    expect(shift.snapshot()).toMatchObject({ carrying: 10, loose: null });
    expect(parcelTotal(shift)).toBe(TOTAL);
  });

  it('ignores a drop with nothing in hand', () => {
    const shift = createCourierShift(deliveryDoor, undefined);
    expect(shift.snapshot()).toMatchObject({ carrying: 0, loose: null, stock: TOTAL });

    expect(() => shift.drop()).not.toThrow();

    expect(shift.snapshot()).toMatchObject({ carrying: 0, loose: null, stock: TOTAL });
    expect(parcelTotal(shift)).toBe(TOTAL);
  });
});
