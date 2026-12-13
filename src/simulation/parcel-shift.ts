import type { ChapterLeg, StopId, VehicleKind } from '../shared/first-lift';
import { parcelTrip } from './chapter';

export const PARCEL_TOTAL = 300;
export const PARCEL_STOPS = [
  { id: 'fish-market', name: 'Fish Market', through: 24 },
  { id: 'bakery', name: 'Market Bakery', through: 60 },
  { id: 'lighthouse', name: 'Lighthouse Point', through: 120 },
  { id: 'chandlery', name: 'Chandlery', through: 160 },
  { id: 'general-store', name: 'General Store', through: 220 },
  { id: 'post-office', name: 'Post Office', through: PARCEL_TOTAL },
] as const satisfies readonly { id: StopId; name: string; through: number }[];

export const PARCEL_GEAR = [
  { name: 'On foot', capacity: 1, unlock: 0, vehicle: 'handcart' },
  { name: 'Handcart', capacity: 6, unlock: 3, vehicle: 'handcart' },
  { name: 'Cargo bike', capacity: 20, unlock: 24, vehicle: 'bike' },
] as const satisfies readonly { name: string; capacity: number; unlock: number; vehicle: VehicleKind }[];

export function parcelStopFor(delivered: number) {
  return PARCEL_STOPS.find(({ through }) => delivered < through) ?? PARCEL_STOPS[PARCEL_STOPS.length - 1];
}

export function createParcelShift(saved?: unknown) {
  let delivered = 0;
  let gear = 0;
  let elapsed = 0;
  let run: { count: number; outbound: ChapterLeg; inbound: ChapterLeg } | null = null;

  function plan(stop: StopId) {
    const { vehicle, capacity } = PARCEL_GEAR[gear];
    return {
      count: Math.min(capacity, parcelStopFor(delivered).through - delivered),
      outbound: parcelTrip('depot', stop, vehicle),
      inbound: parcelTrip(stop, 'depot', vehicle),
    };
  }

  let next = plan(parcelStopFor(delivered).id);
  function refresh() { next = plan(parcelStopFor(delivered).id); }
  function start() {
    if (run || delivered >= PARCEL_TOTAL) return;
    run = next;
    elapsed = 0;
  }

  if (saved && typeof saved === 'object' && 'delivered' in saved && 'gear' in saved &&
      typeof saved.delivered === 'number' && Number.isInteger(saved.delivered) && saved.delivered >= 0 && saved.delivered <= PARCEL_TOTAL &&
      typeof saved.gear === 'number' && Number.isInteger(saved.gear) && PARCEL_GEAR[saved.gear]?.unlock <= saved.delivered) {
    delivered = saved.delivered;
    gear = saved.gear;
    refresh();
    if ('elapsed' in saved && typeof saved.elapsed === 'number' && Number.isFinite(saved.elapsed) && saved.elapsed >= 0 &&
        saved.elapsed < next.outbound.durationMs + next.inbound.durationMs && delivered < PARCEL_TOTAL) {
      start();
      elapsed = saved.elapsed;
    }
  }

  return {
    start,
    upgrade() {
      if (run || delivered >= PARCEL_TOTAL || !(PARCEL_GEAR[gear + 1]?.unlock <= delivered)) return;
      gear += 1;
      refresh();
    },
    tick(delta: number) {
      if (!run) return;
      elapsed += delta;
      if (elapsed >= run.outbound.durationMs + run.inbound.durationMs) {
        delivered += run.count;
        run = null;
        refresh();
      }
    },
    snapshot() {
      const stop = parcelStopFor(delivered);
      const outbound = run !== null && elapsed < run.outbound.durationMs;
      const arrived = run && !outbound ? run.count : 0;
      const leg = run ? (outbound ? run.outbound : run.inbound) : null;
      const progress = run && leg ? (outbound ? elapsed : elapsed - run.outbound.durationMs) / leg.durationMs : 0;
      return {
        stop, gear: PARCEL_GEAR[gear], nextGear: PARCEL_GEAR[gear + 1] as typeof PARCEL_GEAR[number] | undefined,
        walking: gear === 0,
        count: next.count,
        delivered: delivered + arrived,
        stock: PARCEL_TOTAL - delivered - (run?.count ?? 0),
        activity: run ? (outbound ? 'travel' : 'return') : delivered === PARCEL_TOTAL ? 'complete' : 'idle',
        leg, progress, preview: next.outbound,
      } as const;
    },
    serialize() {
      return { delivered, gear, elapsed: run ? elapsed : null };
    },
  };
}
