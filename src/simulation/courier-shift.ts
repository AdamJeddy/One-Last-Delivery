import { HOMES, GROVES } from '../shared/neighbourhood';
import { CHAPTER_ANCHORS } from '../shared/first-lift';
import { PARCEL_GEAR, PARCEL_STOPS, PARCEL_TOTAL, parcelStopFor } from './parcel-shift';

export interface CourierPoint { readonly x: number; readonly z: number }
type Stop = typeof PARCEL_STOPS[number]['id'];
type SavedShift = { delivered?: number; gear?: number; carrying?: number; x?: number; z?: number };

const PILE = { x: 5.3, z: 6.75 };
const START = { x: 5.3, z: 9.45 };
const REACH = 2.1;
const SPEEDS = [4.3, 5.7, 9.1];

const buildings = CHAPTER_ANCHORS
  .filter((anchor) => PARCEL_STOPS.some((stop) => stop.id === anchor.id))
  .map(({ id, position }) => ({
    left: position.x - (id === 'lighthouse' ? 1.3 : 1.8),
    right: position.x + (id === 'lighthouse' ? 1.3 : 1.8),
    back: position.z - 1.5,
    front: position.z + (id === 'lighthouse' ? 2.45 : 1.65),
  }));

const obstacles = [
  { left: -4.9, right: 4.1, back: -6.5, front: -.55 },
  { left: 3.2, right: 7.6, back: 3.2, front: 6.1 },
  ...buildings,
  ...HOMES.map(({ x, z }) => ({ left: x - 2.6, right: x + 2.6, back: z - 2.25, front: z + 2.4 })),
  ...GROVES.flatMap(({ points }) => points.map(([x, z]) => ({
    left: x - .55, right: x + .55, back: z - .55, front: z + .55,
  }))),
  { left: -5.85, right: -4.55, back: -.4, front: .95 },
  { left: 3.15, right: 5.7, back: 1.1, front: 3.1 },
  { left: 8.05, right: 8.75, back: 3.7, front: 4.5 },
];

function canStand(x: number, z: number): boolean {
  return Number.isFinite(x) && Number.isFinite(z) && x >= -45 && x <= 43 && z >= -46 && z <= 11.25 &&
    !obstacles.some(({ left, right, back, front }) => x > left && x < right && z > back && z < front);
}

function integer(value: number | undefined, maximum: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= maximum ? value : 0;
}

export function createCourierShift(doorFor: (id: Stop) => CourierPoint, saved: unknown) {
  const data: SavedShift = saved && typeof saved === 'object' ? saved : {};
  let delivered = integer(data.delivered, PARCEL_TOTAL);
  let gear = integer(data.gear, PARCEL_GEAR.length - 1);
  if (PARCEL_GEAR[gear].unlock > delivered) gear = 0;
  let carrying = integer(data.carrying, Math.min(PARCEL_GEAR[gear].capacity, parcelStopFor(delivered).through - delivered));
  let { x, z } = typeof data.x === 'number' && typeof data.z === 'number' && canStand(data.x, data.z)
    ? { x: data.x, z: data.z }
    : START;

  function target() {
    return carrying ? doorFor(parcelStopFor(delivered).id) : PILE;
  }

  function inReach() {
    const point = target();
    return Math.hypot(x - point.x, z - point.z) <= REACH;
  }

  return {
    move(east: number, south: number, seconds: number) {
      const distance = Math.min(.1, Math.max(0, seconds)) * SPEEDS[gear];
      const scale = distance / Math.max(1, Math.hypot(east, south));
      const nextX = x + east * scale;
      const nextZ = z + south * scale;
      if (canStand(nextX, z)) x = nextX;
      if (canStand(x, nextZ)) z = nextZ;
    },
    returnLoad() {
      if (Math.hypot(x - PILE.x, z - PILE.z) <= REACH) carrying = 0;
    },
    interact(single = false) {
      if (!inReach() || delivered === PARCEL_TOTAL) return;
      if (carrying) {
        const quantity = single ? 1 : carrying;
        delivered += quantity;
        carrying -= quantity;
      } else {
        carrying = single ? 1 : Math.min(PARCEL_GEAR[gear].capacity, parcelStopFor(delivered).through - delivered);
      }
    },
    upgrade() {
      const next = PARCEL_GEAR[gear + 1];
      if (!carrying && inReach() && next && delivered >= next.unlock && delivered < PARCEL_TOTAL) gear += 1;
    },
    snapshot() {
      const complete = delivered === PARCEL_TOTAL;
      const nearby = !complete && inReach();
      const next = PARCEL_GEAR[gear + 1] as typeof PARCEL_GEAR[number] | undefined;
      return {
        x, z, delivered, carrying, complete, nearby, next, target: target(),
        stop: parcelStopFor(delivered),
        gear: PARCEL_GEAR[gear],
        canUpgrade: nearby && !carrying && next !== undefined && delivered >= next.unlock,
        canReturn: carrying > 0 && Math.hypot(x - PILE.x, z - PILE.z) <= REACH,
        stock: PARCEL_TOTAL - delivered - carrying,
      };
    },
    serialize() { return { x, z, delivered, carrying, gear }; },
  };
}
