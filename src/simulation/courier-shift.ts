import { talents, effects } from './talents';
import { deliveryReward, milestoneBonus } from './rewards';
import { HOMES, GROVES, LANDMARKS } from '../shared/neighbourhood';
import { CHAPTER_ANCHORS } from '../shared/first-lift';
import { ROUNDS, DISTRICTS, EQUIPMENT, TOTAL, kindAt, roundAt } from './campaign';
import { PARCEL_STOPS } from './parcel-shift';

export interface CourierPoint { readonly x: number; readonly z: number }
type Stop = typeof PARCEL_STOPS[number]['id'];
type Loose = CourierPoint & { count: number };
type Parking = CourierPoint & { yaw: number; gear: number; count: number; doors?: boolean };
type SavedShift = {
  prestige?: number; laps?: number; staff?: number[]; wages?: number; savedAt?: number;
  day?: number; daily?: number; autoLoad?: boolean;
  oldFreight?: boolean;
  company?: string; theme?: number;
  parked?: Parking | null; ranks?: number[]; split?: number;
  streak?: number; rep?: number[]; reach?: number; strength?: number; handling?: number;
  loose?: Loose | null; sorted?: boolean; sortedLoads?: number; version?: number; cash?: number; trips?: number; employees?: number; level?: number; boost?: number; timer?: number; elapsed?: number; auto?: number; assignment?: number; delivered?: number; gear?: number; carrying?: number; x?: number; z?: number };

const PILE = { x: 5.3, z: 6.75 };
const START = { x: 10, z: 10.4 };
const PICKUP_RADIUS = 7.5;
const DELIVERY_RADIUS = 5;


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
  { left: 3.2, right: 7.1, back: 1.1, front: 4.16 },
  ...buildings,
  ...LANDMARKS.map(({x,z,radius:r}) => ({left:x-r,right:x+r,back:z-r,front:z+r})),
  { left: 9.7, right: 12.3, back: -16.5, front: -7 },
  { left: 16.1, right: 29.4, back: -16.5, front: -7 },
  { left: 12, right: 17, back: -16.5, front: -15.5 },
  { left: -29.8, right: -13.1, back: -8.1, front: -3.3 },
  ...DISTRICTS.map(({ x,z }) => ({ left: x - 2.7, right: x + 2.7, back: z - 5.2, front: z - .75 })),
  ...HOMES.map(({ x, z }) => ({ left: x - 2.6, right: x + 2.6, back: z - 2.25, front: z + 2.4 })),
  { left: 46, right: 56.3, back: -69.3, front: -64.7 },
  ...Array.from({length:6}, (_,i) => {
    const x = -55 + i%3*3.6, z = -70 + Math.floor(i/3)*3.5;
    return { left:x-.3, right:x+.3, back:z-.3, front:z+.3 };
  }),
  ...GROVES.flatMap(({ points }) => points.map(([x, z]) => ({
    left: x - .55, right: x + .55, back: z - .55, front: z + .55,
  }))),
  { left: -5.85, right: -4.55, back: -.4, front: .95 },

];

export function behindBuilding(x: number, z: number) {
  return obstacles.some(o => x > o.left - .45 && x < o.right + .45 && z > o.back - .45 && z < o.front + .45);
}

function canStand(x: number, z: number): boolean {
  return Number.isFinite(x) && Number.isFinite(z) && x >= (z >= -31 ? -91 : -74) && x <= 76 && z >= -73 && (z <= 11.25 || (Math.abs(x) < 3.05 && z <= 40) || Math.hypot(x, z - 40) < 8.6) &&
    !obstacles.some(({ left, right, back, front }) => x > left && x < right && z > back && z < front);
}

function integer(value: number | undefined, maximum: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= maximum ? value : 0;
}

export function createCourierShift(doorFor: (id: Stop) => CourierPoint, saved: unknown) {
  const data: SavedShift = saved && typeof saved === 'object' ? { ...saved } : {};
  let company = typeof data.company === 'string' ? data.company.trim().slice(0,18) || 'Quay Post' : 'Quay Post';
  let theme = integer(data.theme, 2);
  let delivered = integer(data.delivered, TOTAL);
  const legacy = data.version !== 2;
  const previous = integer(data.gear, legacy ? 2 : EQUIPMENT.length - 1);
  let gear = legacy ? [0, 2, 3][previous] : previous;
  let cash = legacy ? delivered * 10 : integer(data.cash, 1_000_000);
  let employees = integer(data.employees, 5);
  const today = () => Math.floor(Date.now() / 86400000);
  let day = today();
  let daily = data.day === day ? integer(data.daily, 12) : 0;
  let autoLoad = data.autoLoad === true;
  const prestige = integer(data.prestige, 20);
  const laps = integer(data.laps, 100000);
  const staff = Array.from({length:5}, (_, i) => integer(data.staff?.[i], 3));
  let wages = integer(data.wages, 10000000);
  let level = integer(data.level, 3);
  let boost = integer(data.boost, 3);
  let trips = integer(data.trips, TOTAL);
  let auto = integer(data.auto, delivered);
  let streak = integer(data.streak, TOTAL);
  let reach = integer(data.reach, 3);
  let strength = integer(data.strength, 3);
  let handling = integer(data.handling, 3);
  const oldMap = data.rep?.length === 12;
  const rep = ROUNDS.map((_, i) => {
    if (oldMap && (i === 10 || i === 11)) return 0;
    return integer(data.rep?.[oldMap && i >= 12 ? i - 2 : i], TOTAL);
  });
  let oldFreight = delivered >= 5000 && delivered < 8000 &&
    (data.oldFreight === true || (oldMap && !!(data.carrying || data.loose || data.parked?.count)));
  const primaryStop = () => oldFreight ? roundAt(8000) : roundAt(delivered);
  const districtIndex = () => ROUNDS.indexOf(primaryStop());
  const ranks = Array.from({ length: 5 }, (_, i) => integer(data.ranks?.[i], 6));
  let perks = effects(ranks);
  const pickupRadius = () => PICKUP_RADIUS + 1.5 * reach + perks.radius;
  const maxLoad = (index = gear) => EQUIPMENT[index].capacity + (index ? strength * Math.ceil(EQUIPMENT[index].capacity / 5) + Math.ceil(EQUIPMENT[index].capacity * perks.capacity) : 0);
  let assignment = integer(data.assignment, 2);
  let carrying = integer(data.carrying, Math.min(maxLoad(), primaryStop().through - delivered));
  const savedLoose = data.loose;
  let loose: Loose | null = !carrying && savedLoose && canStand(savedLoose.x, savedLoose.z)
    && integer(savedLoose.count, Math.min(maxLoad(), primaryStop().through - delivered))
    ? { ...savedLoose } : null;
  const savedPark = data.parked;
  const free = Math.min(maxLoad(), primaryStop().through - delivered) - carrying - (loose?.count ?? 0);
  let parked: Parking | null = gear >= 2 && savedPark && canStand(savedPark.x, savedPark.z) && Number.isFinite(savedPark.yaw)
    ? { x: savedPark.x, z: savedPark.z, gear, yaw: savedPark.yaw, doors: gear >= 5 && savedPark.doors !== false, count: integer(savedPark.count, free) } : null;
  const reserved = () => carrying + (loose?.count ?? 0) + (parked?.count ?? 0);
  let split = delivered < TOTAL - 1 ? integer(data.split, reserved()) : 0;
  const currentStop = () => split ? ROUNDS[(districtIndex() + 1) % 6] : primaryStop();
  const beside = () => !!parked && Math.hypot(x - parked.x, z - parked.z) <= (gear >= 5 ? 4.9 : 3.6);
  const atPile = () => Math.hypot(x - PILE.x, z - PILE.z) <= pickupRadius();
  const handLimit = () => Math.min(4 + strength, capacity() - (parked?.count ?? 0));
  const manualPickup = () => !!parked && !loose && !split && atPile() && handLimit() > carrying && !inReach();
  let blocked = false;
  const vehicleObstructions = (px: number, pz: number, heading: number) => {
    let obstructed = 0;
    const width = gear >= 5 ? .86 : .31;
    const length = gear === 6 ? 2.35 : gear === 5 ? 1.94 : .78;
    const dx = Math.sin(heading), dz = -Math.cos(heading);
    for (const side of [-width,width]) for (const end of [-length,0,length]) {
      if (!canStand(px + dx * end - dz * side, pz + dz * end + dx * side)) obstructed++;
    }
    return obstructed;
  };
  const staffPeriod = () => [18000, 12000, 8000, 5000][level] / (1 + perks.automation);
  let timer = integer(data.timer, 86_400_000);
  let elapsed = integer(data.elapsed, 86_400_000);
  let speed = 0;
  let forklift: { progress:number; raised:boolean } | null = null;
  let sorted = data.sorted === true;
  let sortedLoads = integer(data.sortedLoads, TOTAL);
  const atWarehouse = () => x >= 12.3 && x <= 16.1 && z >= -15.5 && z <= -5;
  let { x, z } = typeof data.x === 'number' && typeof data.z === 'number' && canStand(data.x, data.z)
    ? { x: data.x, z: data.z } : START;

  function clearOfVehicle(px:number,pz:number) {
    if (!parked) return true;
    const dx = px - parked.x, dz = pz - parked.z;
    const lateral = dx * Math.cos(parked.yaw) + dz * Math.sin(parked.yaw);
    const forward = dx * Math.sin(parked.yaw) - dz * Math.cos(parked.yaw);
    return Math.abs(lateral) > (parked.gear >= 5 ? 1.12 : .52) ||
      Math.abs(forward) > (parked.gear === 6 ? 2.84 : parked.gear === 5 ? 2.45 : 1.1);
  }

  function target() {
    if (loose) return loose;
    if (!carrying) return parked ?? PILE;
    const stop = currentStop();
    return 'x' in stop ? stop : doorFor(stop.id);
  }

  function distance() {
    const point = target();
    return Math.hypot(x - point.x, z - point.z);
  }

  function inReach() {
    if (parked && !carrying && !loose) return false;
    return distance() <= (loose ? 3 : carrying ? DELIVERY_RADIUS : pickupRadius());
  }

  function atShop() {
    return !parked && !loose && !carrying && delivered < TOTAL && (inReach() || atWarehouse());
  }

  function capacity() {
    const kind = kindAt(delivered, trips);
    const limit = (kind === 'Heavy' && gear < 2) || (kind === 'Oversized' && gear < 4) ? 1 : maxLoad();
    return Math.min(limit, primaryStop().through - delivered);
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
    if (!throwing && manualPickup()) {
      if (!reserved()) timer = 0;
      carrying = single ? carrying + 1 : handLimit();
      return;
    }
    if (parked && !carrying) return;
    if (!parked && !throwing && carrying && Math.hypot(x - PILE.x, z - PILE.z) <= pickupRadius()) {
      if (carrying < capacity()) carrying = single ? carrying + 1 : capacity();
      return;
    }
    if (delivered === TOTAL || (throwing ? distance() > 6 : !inReach())) return;
    const kind = kindAt(delivered, trips);
    if (throwing && (!carrying || ['Fragile', 'Heavy', 'Oversized', 'Last parcel'].includes(kind))) return;
    if (!carrying) {
      if (level >= 2 && !sorted) { sorted = true; sortedLoads++; }
      carrying = single ? 1 : capacity();
      timer = 0;
      return;
    }
    const count = single ? 1 : Math.min(split || carrying, carrying);
    let rate = 10;
    if (kind === 'Express' && timer <= 15000) rate = 18;
    if (kind === 'Fragile') rate = 15;
    if (kind === 'Golden') rate = 30;
    if (kind === 'Mystery') rate = 10 + Math.floor(Math.random() * 16);
    const index = ROUNDS.indexOf(currentStop());
    const personal = delivered - auto;
    const chain = kind === 'Express' && timer > 15000 ? 0 : streak + 1;
    cash += Math.round(deliveryReward(rate + (sorted ? 5 : 0), count, chain, rep[index]) * (1 + perks.reward + prestige * .05 + (split ? .2 : 0)))
      + milestoneBonus(personal, personal + count);
    if (day !== today()) { day = today(); daily = 0; }
    if (daily < 12) {
      daily = Math.min(12, daily + count);
      if (daily === 12) cash += 60;
    }
    rep[index] += count;
    delivered += count;
    carrying -= count;
    split = Math.max(0, split - count);
    if (!reserved()) {
      oldFreight = false;
      streak = chain;
      sorted = false;
      trips++;
    }
  }

  function dispatch(ms:number) {
    if (!employees || delivered >= TOTAL - 1) return;
    elapsed += ms;
    const period = staffPeriod();
    const runs = Math.floor(elapsed / period);
    if (!runs) return;
    elapsed %= period;
    const district = delivered < 300 ? 0 : delivered < 3000 ? 1 : 2;
    const available = Math.min(TOTAL - 1, primaryStop().through) - delivered - reserved();
    const crew = staff.slice(0, employees).reduce((sum, rank) => sum + 1 + rank, 0);
    const count = Math.max(0, Math.min(available, runs * crew * (1 + level) * (assignment === district ? 3 : 1)));
    auto += count;
    delivered += count;
    wages += count;
    cash += count * 5;
  }

  return {
    offline(now: number) {
      const previous = data.savedAt;
      if (typeof previous !== 'number' || !Number.isFinite(previous) || previous >= now) return 0;
      data.savedAt = now;
      const before = auto;
      dispatch(Math.min(3600000, now - previous));
      return auto - before;
    },
    toggleForklift() {
      if (forklift) { forklift = null; return; }
      if (atWarehouse() && level >= 2 && gear >= 2 && !reserved() && !parked && delivered < TOTAL - 1)
        forklift = { progress:0, raised:false };
    },
    liftPallet() {
      if (!forklift) return;
      if (forklift.progress === 0) forklift.raised = true;
      if (forklift.progress !== 1 || !forklift.raised) return;
      if (!sorted) sortedLoads++;
      sorted = true;
      carrying = capacity();
      timer = 0;
      forklift = null;
    },
    toggleLoading() {
      if (level === 3 && atShop()) autoLoad = !autoLoad;
    },
    promote(i: number) {
      if (!atShop() || !Number.isInteger(i) || i < 0 || i >= employees || staff[i] >= 3) return false;
      const price = 250 * (staff[i] + 1);
      if (cash < price) return false;
      cash -= price;
      staff[i]++;
      return true;
    },
    nextCampaign(keepEquipment: boolean) {
      if (delivered !== TOTAL) return null;
      const common = {version:2, day, daily, company, theme, laps:laps+1};
      return keepEquipment
        ? {...common, prestige, gear, cash, staff, employees, level, boost, reach, strength, handling, ranks}
        : {...common, prestige: Math.min(20, prestige + 1)};
    },
    brand(name:string, color:number) {
      company = name.trim().slice(0,18) || 'Quay Post';
      theme = integer(color, 2);
    },
    train(branch: number) {
      const offer = talents(ranks)[branch];
      if (!atShop() || !offer?.available || cash < offer.price) return false;
      cash -= offer.price;
      ranks[branch]++;
      perks = effects(ranks);
      return true;
    },
    plan() {
      if (!atShop() || capacity() < 2 || delivered >= TOTAL - 1) return;
      interact();
      split = Math.floor(carrying / 2);
    },
    resetRide() {
      if (parked || forklift || gear < 3 || loose || delivered === TOTAL) return false;
      x = 9.5; z = 7.5; speed = 0; blocked = false;
      return true;
    },
    toggleDoors() {
      if (parked && gear >= 5 && beside()) parked.doors = !parked.doors;
    },
    park(yaw: number, assist = false) {
      if (forklift || gear < 2 || loose || !Number.isFinite(yaw)) return;
      if (parked) {
        if (!beside()) return;
        x = parked.x; z = parked.z;
        carrying += parked.count;
        parked = null;
      } else {
        const exits = [yaw + Math.PI / 2, yaw - Math.PI / 2, yaw + Math.PI, yaw];
        if (assist && gear >= 5) exits.unshift(yaw + Math.PI);
        for (const [index,angle] of exits.entries()) {
          const radius = index === 0 && exits.length === 5 ? 4.2 : 3.4;
          const px = x + Math.sin(angle) * radius, pz = z - Math.cos(angle) * radius;
          if (!canStand(px, pz)) continue;
          parked = { x, z, yaw, gear, count: carrying, doors: gear >= 5 };
          x = px; z = pz; carrying = 0;
          break;
        }
      }
      speed = 0;
    },
    transfer(single = false) {
      if (!parked || loose || !beside() || (gear >= 5 && !parked.doors)) return;
      if (single && carrying) { parked.count++; carrying--; return; }
      if (carrying) { parked.count += carrying; carrying = 0; }
      else if (parked.count) {
        carrying = Math.min(parked.count, split || parked.count, single ? 1 : 4 + strength);
        parked.count -= carrying;
      }
    },
    sort() {
      if (!atWarehouse() || parked || loose || carrying || sorted || delivered === TOTAL) return;
      sorted = true;
      sortedLoads++;
      cash += 15;
    },
    move(east: number, south: number, seconds: number, sprint = false, heading?: number) {
      blocked = false;
      const dt = Math.min(.1, Math.max(0, seconds));
      if (forklift) {
        if (forklift.raised) forklift.progress = Math.max(0,Math.min(1,forklift.progress - south * dt * .48));
        speed = 0;
        return;
      }
      const magnitude = Math.hypot(east, south);
      const startX = x, startZ = z;
      const maximum = EQUIPMENT[parked ? 0 : gear].speed * (1 + boost * .12 + perks.speed) * (sprint && (parked || gear < 2) ? 1.55 : 1);
      speed = Math.min(maximum, magnitude * maximum);
      const load = carrying / Math.max(1,maxLoad());
      const weight = kindAt(delivered,trips) === 'Heavy' ? .25 : .09;
      const drag = 1 - Math.min(1,load)*weight;
      speed *= drag;
      const steps = Math.max(1, Math.ceil(speed * dt / .3));
      const scale = dt * maximum * drag / Math.max(1, magnitude) / steps;
      for (let i = 0; i < steps; i++) {
        if (heading !== undefined && !parked && gear >= 3 && magnitude) {
          const nx = x+east*scale, nz = z+south*scale;
          // Let old saves and turns that start in contact move out of overlap.
          if (!canStand(nx, nz) ||
              vehicleObstructions(nx, nz, heading) > vehicleObstructions(x, z, heading)) {
            blocked = true;
            break;
          }
          x=nx; z=nz;
          continue;
        }
        if (canStand(x + east * scale, z) && clearOfVehicle(x + east * scale,z)) x += east * scale;
        if (canStand(x, z + south * scale) && clearOfVehicle(x,z + south * scale)) z += south * scale;
      }
      speed = dt ? Math.hypot(x - startX, z - startZ) / dt : 0;
    },
    tick(ms: number) {
      if (delivered >= TOTAL || !Number.isFinite(ms) || ms <= 0) return;
      if (reserved()) timer += ms;
      if (!forklift) dispatch(ms);
      if (!forklift && autoLoad && level === 3 && gear >= 2 && !parked && !loose && !carrying &&
          delivered < TOTAL - 1 && Math.hypot(x-14,z+5) < 2.4) {
        sorted = true;
        sortedLoads++;
        carrying = capacity();
        timer = 0;
      }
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
          if (!canStand(px, pz) || !clearOfVehicle(px,pz)) break;
          loose = { x: px, z: pz, count: carrying };
        }
      }
      carrying = 0;
    },
    recover,
    returnLoad() {
      if (!parked && !loose && Math.hypot(x - PILE.x, z - PILE.z) <= pickupRadius()) { carrying = 0; split = 0; oldFreight = false; }
    },
    interact,
    purchase,
    upgrade() { purchase('gear'); },
    snapshot() {
      const complete = delivered === TOTAL;
      const nextGear = EQUIPMENT[gear + 1];
      const next = nextGear && (strength || perks.capacity) ? { ...nextGear, capacity: maxLoad(gear + 1) } : nextGear;
      return {
        forklift, daily, autoLoad, prestige, laps, staff, wages, staffProgress: elapsed / staffPeriod(), workStop:primaryStop(),
        blocked, manualPickup: manualPickup(), handLimit: handLimit(),
        company, theme, ranks, parked, split, beside: beside(), activeGear: parked ? 0 : gear,
        reach, strength, handling, streak, reputation: rep[districtIndex()], pickupRadius: pickupRadius(), maxLoad: maxLoad(),
        x, z, delivered, carrying, complete, nearby: !complete && inReach(),
        next, target: target(), stop: currentStop(), gear: EQUIPMENT[gear], gearIndex: gear,
        canUpgrade: atShop() && !!next && cash >= next.price,
        canTopUp: !parked && carrying > 0 && carrying < capacity() && Math.hypot(x - PILE.x, z - PILE.z) <= pickupRadius(),
        canReturn: !parked && carrying > 0 && Math.hypot(x - PILE.x, z - PILE.z) <= pickupRadius(),
        stock: TOTAL - delivered - reserved(), loose, kind: kindAt(delivered, trips), capacity: capacity(),
        sorted, sortedLoads, atWarehouse: atWarehouse(), cash, level, employees, boost, speed, auto, assignment, timer, trips, prices: prices(), atShop: atShop(),
      };
    },
    serialize() {
      return { version: 2, day, daily, autoLoad, oldFreight, prestige, laps, staff: [...staff], wages, company, theme, parked: parked && { ...parked }, split, ranks: [...ranks], rep: [...rep], reach, strength, handling, streak, loose, sorted, sortedLoads, x, z, delivered, carrying, gear, level, employees, boost, cash, auto, assignment,
        trips, timer: Math.floor(timer), elapsed: Math.floor(elapsed) };
    },
  };
}
