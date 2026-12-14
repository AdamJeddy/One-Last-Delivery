import { deliveryReward, milestoneBonus } from './rewards';
import { HOMES, GROVES } from '../shared/neighbourhood';
import { CHAPTER_ANCHORS } from '../shared/first-lift';
import { ROUNDS, DISTRICTS, EQUIPMENT, TOTAL, kindAt, roundAt } from './campaign';
import { PARCEL_STOPS } from './parcel-shift';

export interface CourierPoint { readonly x: number; readonly z: number }
type Stop = typeof PARCEL_STOPS[number]['id'];
type Loose = CourierPoint & { count: number };
type SavedShift = {
  streak?: number; rep?: number[]; reach?: number; strength?: number; handling?: number;
  loose?: Loose | null; sorted?: boolean; sortedLoads?: number; version?: number; cash?: number; trips?: number; employees?: number; level?: number; boost?: number; timer?: number; elapsed?: number; auto?: number; assignment?: number; delivered?: number; gear?: number; carrying?: number; x?: number; z?: number };

const PILE = { x: 5.3, z: 6.75 };
const START = { x: 10, z: 10.4 };
const PICKUP_RADIUS = 7.5;
const DELIVERY_RADIUS = 2.1;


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
  { left: 9.7, right: 12.3, back: -16.5, front: -7 },
  { left: 16.1, right: 29.4, back: -16.5, front: -7 },
  { left: 12, right: 17, back: -16.5, front: -15.5 },
  { left: -29.8, right: -13.1, back: -8.1, front: -3.3 },
  ...DISTRICTS.map(({ x,z }) => ({ left: x - 2.7, right: x + 2.7, back: z - 5.2, front: z - .75 })),
  ...HOMES.map(({ x, z }) => ({ left: x - 2.6, right: x + 2.6, back: z - 2.25, front: z + 2.4 })),
  ...GROVES.flatMap(({ points }) => points.map(([x, z]) => ({
    left: x - .55, right: x + .55, back: z - .55, front: z + .55,
  }))),
  { left: -5.85, right: -4.55, back: -.4, front: .95 },
  { left: 3.15, right: 5.7, back: 1.1, front: 3.1 },
  { left: 8.05, right: 8.75, back: 3.7, front: 4.5 },
];

function canStand(x: number, z: number): boolean {
  return Number.isFinite(x) && Number.isFinite(z) && x >= -45 && x <= 64 && z >= -52 && (z <= 11.25 || (Math.abs(x) < 2.25 && z <= 40) || Math.hypot(x, z - 40) < 8.6) &&
    !obstacles.some(({ left, right, back, front }) => x > left && x < right && z > back && z < front);
}

function integer(value: number | undefined, maximum: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= maximum ? value : 0;
}

export function createCourierShift(doorFor: (id: Stop) => CourierPoint, saved: unknown) {
  const data: SavedShift = saved && typeof saved === 'object' ? saved : {};
  let delivered = integer(data.delivered, TOTAL);
  const legacy = data.version !== 2;
  const previous = integer(data.gear, legacy ? 2 : EQUIPMENT.length - 1);
  let gear = legacy ? [0, 2, 3][previous] : previous;
  let cash = legacy ? delivered * 10 : integer(data.cash, 1_000_000);
  let employees = integer(data.employees, 5);
  let level = integer(data.level, 3);
  let boost = integer(data.boost, 3);
  let trips = integer(data.trips, TOTAL);
  let auto = integer(data.auto, delivered);
  let streak = integer(data.streak, TOTAL);
  let reach = integer(data.reach, 3);
  let strength = integer(data.strength, 3);
  let handling = integer(data.handling, 3);
  const rep = ROUNDS.map((_, i) => integer(data.rep?.[i], TOTAL));
  const districtIndex = () => ROUNDS.indexOf(roundAt(delivered));
  const pickupRadius = () => PICKUP_RADIUS + 1.5 * reach;
  const maxLoad = (index = gear) => EQUIPMENT[index].capacity + (index ? strength * Math.ceil(EQUIPMENT[index].capacity / 5) : 0);
  let assignment = integer(data.assignment, 2);
  let carrying = integer(data.carrying, Math.min(maxLoad(), roundAt(delivered).through - delivered));
  const savedLoose = data.loose;
  let loose: Loose | null = !carrying && savedLoose && canStand(savedLoose.x, savedLoose.z)
    && integer(savedLoose.count, Math.min(maxLoad(), roundAt(delivered).through - delivered))
    ? { ...savedLoose } : null;
  let timer = integer(data.timer, 86_400_000);
  let elapsed = integer(data.elapsed, 86_400_000);
  let speed = 0;
  let sorted = data.sorted === true;
  let sortedLoads = integer(data.sortedLoads, TOTAL);
  const atWarehouse = () => x >= 12.3 && x <= 16.1 && z >= -15.5 && z <= -5;
  let { x, z } = typeof data.x === 'number' && typeof data.z === 'number' && canStand(data.x, data.z)
    ? { x: data.x, z: data.z } : START;

  function target() {
    if (loose) return loose;
    if (!carrying) return PILE;
    const stop = roundAt(delivered);
    return 'x' in stop ? stop : doorFor(stop.id);
  }

  function distance() {
    const point = target();
    return Math.hypot(x - point.x, z - point.z);
  }

  function inReach() {
    return distance() <= (loose ? 3 : carrying ? DELIVERY_RADIUS : pickupRadius());
  }

  function atShop() {
    return !loose && !carrying && delivered < TOTAL && (inReach() || atWarehouse());
  }

  function capacity() {
    const kind = kindAt(delivered, trips);
    const limit = (kind === 'Heavy' && gear < 2) || (kind === 'Oversized' && gear < 4) ? 1 : maxLoad();
    return Math.min(limit, roundAt(delivered).through - delivered);
  }

  function purchase(item: 'reach' | 'strength' | 'handling' | 'gear' | 'employee' | 'warehouse' | 'boost') {
    if (!atShop()) return false;
    const cost = prices()[item];
    if (!cost || cash < cost) return false;
    cash -= cost;
    if (item === 'reach') reach++;
    if (item === 'strength') strength++;
    if (item === 'handling') handling++;
    if (item === 'gear') gear++;
    if (item === 'employee') employees++;
    if (item === 'warehouse') level++;
    if (item === 'boost') boost++;
    return true;
  }

  function prices() {
    return {
      reach: [45, 140, 450, 0][reach],
      strength: gear ? [80, 260, 800, 0][strength] : 0,
      handling: [65, 220, 700, 0][handling],
      gear: EQUIPMENT[gear + 1]?.price,
      employee: employees < 5 ? 500 + employees * 500 : 0,
      warehouse: [350, 1400, 4000, 0][level],
      boost: [60, 250, 600, 0][boost],
    };
  }

  function recover() {
    if (!loose || !inReach()) return;
    carrying = loose.count;
    loose = null;
  }

  function interact(single = false, throwing = false) {
    if (loose) {
      if (!throwing) recover();
      return;
    }
    if (!throwing && carrying && Math.hypot(x - PILE.x, z - PILE.z) <= pickupRadius()) {
      if (carrying < capacity()) carrying = single ? carrying + 1 : capacity();
      return;
    }
    if (delivered === TOTAL || (throwing ? distance() > 6 : !inReach())) return;
    const kind = kindAt(delivered, trips);
    if (throwing && (!carrying || ['Fragile', 'Heavy', 'Oversized', 'Last parcel'].includes(kind))) return;
    if (!carrying) {
      carrying = single ? 1 : capacity();
      timer = 0;
      return;
    }
    const count = single ? 1 : carrying;
    let rate = 10;
    if (kind === 'Express' && timer <= 15000) rate = 18;
    if (kind === 'Fragile') rate = 15;
    if (kind === 'Golden') rate = 30;
    if (kind === 'Mystery') rate = 10 + Math.floor(Math.random() * 16);
    const index = districtIndex();
    const personal = delivered - auto;
    const chain = kind === 'Express' && timer > 15000 ? 0 : streak + 1;
    cash += deliveryReward(rate + (sorted ? 5 : 0), count, chain, rep[index])
      + milestoneBonus(personal, personal + count);
    rep[index] += count;
    delivered += count;
    carrying -= count;
    if (!carrying) streak = chain;
    if (!carrying) sorted = false;
    if (!carrying) trips++;
  }

  return {
    sort() {
      if (!atWarehouse() || loose || carrying || sorted || delivered === TOTAL) return;
      sorted = true;
      sortedLoads++;
      cash += 15;
    },
    move(east: number, south: number, seconds: number, sprint = false) {
      const dt = Math.min(.1, Math.max(0, seconds));
      const magnitude = Math.hypot(east, south);
      const startX = x, startZ = z;
      const maximum = EQUIPMENT[gear].speed * (1 + boost * .12) * (sprint && gear < 2 ? 1.55 : 1);
      speed = Math.min(maximum, magnitude * maximum);
      const steps = Math.max(1, Math.ceil(speed * dt / .3));
      const scale = dt * maximum / Math.max(1, magnitude) / steps;
      for (let i = 0; i < steps; i++) {
        if (canStand(x + east * scale, z)) x += east * scale;
        if (canStand(x, z + south * scale)) z += south * scale;
      }
      speed = dt ? Math.hypot(x - startX, z - startZ) / dt : 0;
    },
    tick(ms: number) {
      if (delivered >= TOTAL || !Number.isFinite(ms) || ms <= 0) return;
      if (carrying || loose) timer += ms;
      if (!employees) return;
      elapsed += ms;
      const period = [18000, 12000, 8000, 5000][level];
      if (elapsed < period) return;
      const runs = Math.floor(elapsed / period);
      elapsed %= period;
      const district = delivered < 300 ? 0 : delivered < 3000 ? 1 : 2;
      const available = Math.min(TOTAL - 1, roundAt(delivered).through) - delivered - carrying - (loose?.count ?? 0);
      const count = Math.max(0, Math.min(available, runs * employees * (1 + level) * (assignment === district ? 3 : 1)));
      auto += count;
      delivered += count;
      cash += count * 5;
    },
    assign() {
      if (employees && atShop()) assignment = (assignment + 1) % 3;
    },
    drop(yaw?: number, range = 1.6) {
      if (!carrying) return;
      streak = 0;
      loose = { x, z, count: carrying };
      if (yaw !== undefined) {
        for (let d = .2; d <= Math.min(6, range) + .001; d += .2) {
          const px = x + Math.sin(yaw) * d, pz = z - Math.cos(yaw) * d;
          if (!canStand(px, pz)) break;
          loose = { x: px, z: pz, count: carrying };
        }
      }
      carrying = 0;
    },
    recover,
    returnLoad() {
      if (Math.hypot(x - PILE.x, z - PILE.z) <= pickupRadius()) carrying = 0;
    },
    interact,
    purchase,
    upgrade() { purchase('gear'); },
    snapshot() {
      const complete = delivered === TOTAL;
      const nextGear = EQUIPMENT[gear + 1];
      const next = nextGear && strength ? { ...nextGear, capacity: maxLoad(gear + 1) } : nextGear;
      return {
        reach, strength, handling, streak, reputation: rep[districtIndex()], pickupRadius: pickupRadius(), maxLoad: maxLoad(),
        x, z, delivered, carrying, complete, nearby: !complete && inReach(),
        next, target: target(), stop: roundAt(delivered), gear: EQUIPMENT[gear], gearIndex: gear,
        canUpgrade: atShop() && !!next && cash >= next.price,
        canTopUp: carrying > 0 && carrying < capacity() && Math.hypot(x - PILE.x, z - PILE.z) <= pickupRadius(),
        canReturn: carrying > 0 && Math.hypot(x - PILE.x, z - PILE.z) <= pickupRadius(),
        stock: TOTAL - delivered - carrying - (loose?.count ?? 0), loose, kind: kindAt(delivered, trips), capacity: capacity(),
        sorted, sortedLoads, atWarehouse: atWarehouse(), cash, level, employees, boost, speed, auto, assignment, timer, trips, prices: prices(), atShop: atShop(),
      };
    },
    serialize() {
      return { version: 2, rep: [...rep], reach, strength, handling, streak, loose, sorted, sortedLoads, x, z, delivered, carrying, gear, level, employees, boost, cash, auto, assignment,
        trips, timer: Math.floor(timer), elapsed: Math.floor(elapsed) };
    },
  };
}
