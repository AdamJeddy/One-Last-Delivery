import { ROUNDS, TOTAL } from './campaign';
import { courierRoute, streetAim } from '../shared/neighbourhood';
import { deliveryDoor } from '../scene/chapter-markers';
import { describe, expect, it } from 'vitest';
import { createCourierShift } from './courier-shift';

const fishDoor = () => ({ x: -33, z: 5.3 });

describe('first-person courier', () => {
  it('shares the wide depot range across pickup, returns and shopping', () => {
    const game = createCourierShift(fishDoor, { x: 13, z: 6.75 });
    expect(game.snapshot()).toMatchObject({ nearby: false, atShop: false });
    game.interact();
    expect(game.snapshot().carrying).toBe(0);
    game.move(-1, 0, .1);
    expect(game.snapshot()).toMatchObject({ nearby: true, atShop: true });
    game.interact();
    expect(game.snapshot()).toMatchObject({ carrying: 1, canReturn: true });
    const door = createCourierShift(fishDoor, { x: -27.9, z: 5.3, carrying: 1 });
    door.interact();
    expect(door.snapshot()).toMatchObject({ nearby: false, delivered: 0 });
  });

  it.each([0, 3, 5, 6])('offers and accepts a handoff at five metres with gear %i', gear => {
    const game = createCourierShift(fishDoor, { x: -28, z: 5.3, gear, carrying: 1 });
    expect(game.snapshot().nearby).toBe(true);
    game.interact();
    expect(game.snapshot()).toMatchObject({ delivered: 1, carrying: 0 });
  });

  it('allows pickup at spawn and requires walking to the door', () => {
    const game = createCourierShift(fishDoor, undefined);
    expect(game.snapshot().nearby).toBe(true);
    game.interact();
    expect(game.snapshot()).toMatchObject({ carrying: 1, stock: 9999, delivered: 0 });
    game.interact();
    expect(game.snapshot().delivered).toBe(0);

    for (let step = 0; step < 100; step += 1) game.move(-1, 0, .1);
    for (let step = 0; step < 12; step += 1) game.move(0, -1, .1);
    game.interact();
    expect(game.snapshot()).toMatchObject({ carrying: 0, stock: 9999, delivered: 1 });
    game.interact();
    expect(game.snapshot().delivered).toBe(1);
  });

  it('restores a carried load and only upgrades at the depot between trips', () => {
    const game = createCourierShift(fishDoor, { delivered: 3, x: 5.3, z: 7.1, carrying: 1 });
    game.upgrade();
    const restored = createCourierShift(fishDoor, game.serialize());
    expect(restored.snapshot()).toMatchObject({ carrying: 1, canUpgrade: false, gear: { capacity: 1 } });
    const empty = createCourierShift(fishDoor, { delivered: 3, x: 5.3, z: 7.1 });
    expect(empty.snapshot().canUpgrade).toBe(true);
    empty.upgrade();
    empty.interact();
    expect(empty.snapshot()).toMatchObject({ carrying: 4, stock: 9993 });
  });

  it('keeps the player out of the water and warehouse', () => {
    const game = createCourierShift(fishDoor, { x: -4, z: 1 });
    for (let step = 0; step < 10; step += 1) game.move(0, -1, .1);
    expect(game.snapshot().z).toBeGreaterThanOrEqual(-.55);
    for (let step = 0; step < 40; step += 1) game.move(0, 1, .1);
    expect(game.snapshot().z).toBeLessThanOrEqual(11.25);
  });
});

it('conserves parcels through partial delivery, reload and unloading at the depot', () => {
  const game = createCourierShift(fishDoor, { delivered: 3, gear: 1, x: 5.3, z: 7 });
  game.interact();
  game.returnLoad();
  expect(game.snapshot()).toMatchObject({ carrying: 0, stock: 9997 });
  game.interact(true);
  expect(game.snapshot().carrying).toBe(1);
  const atDoor = createCourierShift(fishDoor, { ...game.serialize(), carrying: 6, x: -33, z: 6 });
  atDoor.interact(true);
  atDoor.returnLoad();
  expect(atDoor.snapshot()).toMatchObject({ delivered: 4, carrying: 5, stock: 9991 });
  const restored = createCourierShift(fishDoor, atDoor.serialize());
  restored.interact();
  expect(restored.snapshot()).toMatchObject({ delivered: 9, carrying: 0, stock: 9991 });
});

it('allows a complete shift using the signed streets in both directions', () => {
  const game = createCourierShift(deliveryDoor, { x: 5.3, z: 6.75 });
  function walk(points: ReturnType<typeof courierRoute>) {
    for (const point of points) {
      for (let i = 0; i < 150; i++) {
        const state = game.snapshot();
        const dx = point.x - state.x;
        const dz = point.z - state.z;
        const distance = Math.hypot(dx, dz);
        if (distance < .4) break;
        game.move(dx / distance, dz / distance, .04);
      }
      const { x, z } = game.snapshot();
      expect(Math.hypot(point.x - x, point.z - z), JSON.stringify({point,x,z})).toBeLessThan(.4);
    }
  }
  for (const stop of ROUNDS) {
    const route = courierRoute(stop.id, 'x' in stop ? stop : deliveryDoor(stop.id));
    while (game.snapshot().delivered < stop.through) {
      game.upgrade();
      game.interact();
      expect(game.snapshot().carrying).toBeGreaterThan(0);
      walk(route);
      game.interact();
      expect(game.snapshot().carrying).toBe(0);
      walk([...route].reverse());
    }
  }
  expect(game.snapshot()).toMatchObject({ delivered: TOTAL, complete: true, stock: 0 });
});

it('protects carried loads from staff and reserves the last parcel for the player', () => {
  const game = createCourierShift(deliveryDoor, {
    version: 2, delivered: 9990, carrying: 4, gear: 6, employees: 5, level: 3,
    x: 55, z: -27,
  });
  game.tick(60000);
  expect(game.snapshot()).toMatchObject({ delivered: 9995, carrying: 4, stock: 1 });
  game.interact();
  game.tick(60000);
  expect(game.snapshot()).toMatchObject({ delivered: 9999, carrying: 0, stock: 1, kind: 'Last parcel' });
  const island = createCourierShift(deliveryDoor, { ...game.serialize(), x: 0, z: 41, carrying: 1 });
  island.interact(true, true);
  expect(island.snapshot().complete).toBe(false);
  island.interact();
  expect(island.snapshot().complete).toBe(true);
});

it('persists purchased equipment and rewards sorting once per load', () => {
  const game = createCourierShift(deliveryDoor, { version: 2, x: 14, z: -6, cash: 30 });
  expect(game.purchase('gear')).toBe(true);
  expect(game.purchase('gear')).toBe(false);
  game.sort();
  game.sort();
  const restored = createCourierShift(deliveryDoor, game.serialize());
  expect(restored.snapshot()).toMatchObject({ gearIndex: 1, cash: 15, sorted: true, sortedLoads: 1 });
});

it('limits sprint to walking gear and stops footsteps at the quay edge', () => {
  for (const gear of [0,1,2,3,6]) {
    const game = createCourierShift(fishDoor, { version: 2, gear, x: 0, z: 8 });
    game.move(1, 0, .1);
    const walking = game.snapshot().speed;
    game.move(1, 0, .1, true);
    expect(game.snapshot().speed).toBeCloseTo(walking * (gear < 2 ? 1.55 : 1));
  }
  const edge = createCourierShift(fishDoor, { x: 10, z: 11.25 });
  edge.move(0, 1, .1, true);
  expect(edge.snapshot().speed).toBe(0);
});

it('loads one at a time or fills the remaining backpack without duplicating stock', () => {
  const game = createCourierShift(fishDoor, { version: 2, gear: 1 });
  game.interact(true);
  game.interact(true);
  expect(game.snapshot()).toMatchObject({ carrying: 2, canTopUp: true, stock: 9998 });
  game.interact();
  game.interact();
  expect(game.snapshot()).toMatchObject({ carrying: 4, canTopUp: false, stock: 9996 });
  game.returnLoad();
  expect(game.snapshot()).toMatchObject({ carrying: 0, stock: 10000 });
});

it('keeps upgraded capacity, reputation and milestone credits across a checkpoint', () => {
  const game = createCourierShift(fishDoor, { version: 2, gear: 1, delivered: 5, cash: 190 });
  expect(game.purchase('reach')).toBe(true);
  expect(game.purchase('strength')).toBe(true);
  expect(game.purchase('handling')).toBe(true);
  game.interact();
  const atDoor = createCourierShift(fishDoor, { ...game.serialize(), ...fishDoor() });
  expect(atDoor.snapshot()).toMatchObject({ carrying: 5, pickupRadius: 9, handling: 1, cash: 0 });
  atDoor.interact();
  const resumed = createCourierShift(fishDoor, atDoor.serialize());
  expect(resumed.snapshot()).toMatchObject({ cash: 85, reputation: 5, delivered: 10, streak: 1 });
});

it('clips a misplaced parcel to the quay and lets the player recover it', () => {
  const game = createCourierShift(fishDoor, { version: 2, x: 10, z: 10, carrying: 1, streak: 4 });
  game.drop(Math.PI, 6);
  expect(game.snapshot().loose!.z).toBeLessThanOrEqual(11.25);
  game.recover();
  expect(game.snapshot()).toMatchObject({ streak: 0, carrying: 1, delivered: 0 });
});

it('directs the player onto the bridge and around the island building in both directions', () => {
  const path = courierRoute('island', { x: 0, z: 40 });
  expect(streetAim(path, { x: 0, z: 15 })).toEqual({ x: 0, z: 20 });
  expect(streetAim(path, { x: 0, z: 34 }).x).toBe(4);
  expect(streetAim(path.reverse(), { x: 0, z: 15 })).toEqual({ x: 0, z: 10 });
});

it('previews strength-adjusted equipment capacity before purchase', () => {
  const game = createCourierShift(fishDoor, { version: 2, gear: 1, strength: 2, cash: 100 });
  expect(game.snapshot().next?.capacity).toBe(14);
  game.upgrade();
  expect(game.snapshot().maxLoad).toBe(14);
});
