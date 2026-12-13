/**
 * One Last Delivery — Phase 2 "The First Lift" chapter simulation.
 *
 * `createChapterGame(saved?: unknown)` is the chapter facade from
 * `src/shared/first-lift.ts`. It owns the authored order sequence, money, the
 * lift, progress and save/restore, and exposes one immutable `ChapterSnapshot`
 * per state change. The Three.js chapter scene and the DOM HUD only read that
 * snapshot; every player intent goes through this facade.
 *
 * Chapter rules implemented here:
 * - Named, authored orders introduce one decision at a time:
 *     1. `first-fish-market`      — the tutorial Fish Market trip.
 *     2. quay batch               — Fish Market + Chandlery as one two-stop run.
 *     3. `market-bakery`          — serve Market Square with the handcart stairs
 *                                   or the cargo bike on the paved road.
 *     4. earning orders           — repeatable market/terrace runs that finance
 *                                   the 120-credit lift kit (after the optional
 *                                   50-credit bike) in the `lift` stage.
 *     5. final orders             — one market (Bakery) and one terrace
 *                                   (Post Office) order, both finishable from
 *                                   either landing.
 * - One active vehicle run at a time. A direct run delivers up to two doors and
 *   then visibly returns to the depot on its own; there is no collect click.
 * - Only doors pay out. Lift runs pay at the final door, never at the transfer.
 * - A lift run is two legs: an explicit lift ride to the chosen landing (the
 *   parcel waits there) and an explicit second dispatch for the last mile. The
 *   chapter is complete only after a complete lift-assisted door delivery.
 * - Both landings serve different districts fastest. `landingOptions` quotes
 *   the end-to-end lift-assisted time from the depot to a representative door in
 *   each district, so the player can compare both landings before placing and
 *   while the free relocation is still available.
 * - The lift may be relocated exactly once, for free, and only before the first
 *   parcel has arrived at a landing.
 * - `serialize()` writes a small JSON-safe record; `createChapterGame(saved)`
 *   validates it and restores the stage, credits, completed order ids, live
 *   run (active leg + elapsed progress) and lift state. Invalid data starts a
 *   fresh shift instead of throwing.
 * - `ChapterSnapshot.scene` is an adapter for the existing `GameSnapshot`
 *   renderer contract: the chapter world is `CHAPTER_ANCHORS`, the cart pose is
 *   interpolated along the active leg, and the route views are derived from the
 *   authored leg polylines. The scene never needs chapter-specific internals.
 *
 * This module is deterministic: `tick(deltaMs)` is the only time source. No DOM,
 * Three.js, wall-clock timers, randomness or network.
 */

import {
  BIKE_PRICE,
  CHAPTER_ANCHORS,
  CHAPTER_ROAD_BENDS,
  LANDINGS,
  LIFT_PRICE,
  STORES,
  type ChapterGame,
  type ChapterLeg,
  type ChapterOrder,
  type ChapterPreview,
  type ChapterSnapshot,
  type ChapterStage,
  type Landing,
  type LandingOption,
  type StopId,
  type TravelMode,
} from '../shared/first-lift';
import {
  type CartView,
  type DeliveryPhaseKind,
  type DeliverySummary,
  type DestinationStatus,
  type DestinationView,
  type GameSnapshot,
  type RouteView,
  type ShiftView,
  type StatusView,
  type Vec3,
  type VehicleKind,
  type WorldAnchor,
  type WorldLayout,
} from '../shared/contract';

/* ------------------------------------------------------------------------- */
/* Authoring constants                                                       */
/* ------------------------------------------------------------------------- */

/** The cargo bike is 40% faster than the handcart on every authored leg. */
const BIKE_TRAVEL_TIME_FACTOR = 0.6;

/** Current chapter save schema version. Bump when the record shape changes. */
const SAVE_VERSION = 1;

/** Two dispatch slots: a batch can serve at most two distinct stops. */
const MAX_BATCH_STOPS = 2;

/** One parcel at a time rides the lift, so a lift run carries exactly one order. */
const MAX_LIFT_ORDERS = 1;

/** Parked cart heading (radians); the model faces +Z while it waits. */
const PARKED_HEADING_RAD = 0;

/** Authored lift ride from the depot up to each landing, in milliseconds. */
const LIFT_RIDE_MS: Readonly<Record<Landing, number>> = Object.freeze({
  market: 5_000,
  terrace: 9_000,
});

/** Representative door per district, used to compare the two lift landings. */
const MARKET_REPRESENTATIVE_STOP: StopId = 'bakery';
const TERRACE_REPRESENTATIVE_STOP: StopId = 'post-office';

/** Sentinel for "no authored route" in the landing comparison (never expected). */
const UNREACHABLE_MS = 99_999;

const DEPOT_ANCHOR_ID = 'depot';

/* ------------------------------------------------------------------------- */
/* World, stores and landings                                                */
/* ------------------------------------------------------------------------- */

const ANCHOR_BY_ID: ReadonlyMap<string, WorldAnchor> = new Map(
  CHAPTER_ANCHORS.map((anchor): [string, WorldAnchor] => [anchor.id, anchor]),
);

function requireAnchor(anchorId: string): WorldAnchor {
  const anchor = ANCHOR_BY_ID.get(anchorId);
  if (anchor === undefined) {
    throw new Error(`Chapter route references unknown chapter anchor "${anchorId}".`);
  }
  return anchor;
}

function anchorPosition(anchorId: string): Vec3 {
  const position = requireAnchor(anchorId).position;
  return Object.freeze({ x: position.x, y: position.y, z: position.z });
}

/** Frozen copy of the shared chapter layout handed to the scene adapter. */
const CHAPTER_WORLD: WorldLayout = (() => {
  const anchors = CHAPTER_ANCHORS.map((anchor): WorldAnchor =>
    Object.freeze({ ...anchor, position: Object.freeze({ ...anchor.position }) }),
  );
  return Object.freeze({ anchors: Object.freeze(anchors) });
})();

type StoreDistrict = 'quay' | 'market' | 'terrace';

interface StoreInfo {
  readonly id: StopId;
  readonly name: string;
  readonly district: StoreDistrict;
  readonly payout: number;
}

const STORE_INFOS: readonly StoreInfo[] = STORES.map(
  (store): StoreInfo => ({
    id: store.id,
    name: store.name,
    district: store.district,
    payout: store.payout,
  }),
);

const STORE_BY_ID: ReadonlyMap<StopId, StoreInfo> = new Map(
  STORE_INFOS.map((store): [StopId, StoreInfo] => [store.id, store]),
);

function requireStore(stopId: StopId): StoreInfo {
  const store = STORE_BY_ID.get(stopId);
  if (store === undefined) {
    throw new Error(`Unknown chapter store "${stopId}".`);
  }
  return store;
}

interface LandingSite {
  readonly id: Landing;
  readonly name: string;
  readonly anchorId: string;
}

const LANDING_SITES: readonly LandingSite[] = LANDINGS.map(
  (landing): LandingSite => ({
    id: landing.id,
    name: landing.name,
    anchorId: landing.anchorId,
  }),
);

const LANDING_BY_ID: ReadonlyMap<Landing, LandingSite> = new Map(
  LANDING_SITES.map((site): [Landing, LandingSite] => [site.id, site]),
);

const LANDING_BY_ANCHOR_ID: ReadonlyMap<string, LandingSite> = new Map(
  LANDING_SITES.map((site): [string, LandingSite] => [site.anchorId, site]),
);

function requireLanding(landing: Landing | null): LandingSite {
  if (landing === null) {
    throw new Error('A lift leg was requested without a placed landing.');
  }
  const site = LANDING_BY_ID.get(landing);
  if (site === undefined) {
    throw new Error(`Unknown lift landing "${landing}".`);
  }
  return site;
}

function landingName(landing: Landing | null): string {
  return landing === null ? 'the lift landing' : requireLanding(landing).name;
}

/* ------------------------------------------------------------------------- */
/* Authored route graph                                                      */
/* ------------------------------------------------------------------------- */

/**
 * Edge kinds are part of the authored chapter design:
 * - `quay`   — the flat waterfront lane, open to both vehicles.
 * - `paved`  — the paved road that climbs through both districts (both vehicles).
 * - `stairs` — pedestrian stairs; the handcart may use them, the bike may not.
 */
type EdgeKind = 'quay' | 'paved' | 'stairs';

interface GraphEdge {
  readonly from: string;
  readonly to: string;
  readonly kind: EdgeKind;
  /** Handcart traversal time; the cargo bike multiplies it by 0.6. */
  readonly handcartMs: number;
}

/**
 * The authored chapter network, anchored to `CHAPTER_ANCHORS`. Every simulation
 * leg is a shortest path over these edges, so the scene roads, the order flow and
 * the stair restriction cannot drift apart.
 */
const GRAPH_EDGES: readonly GraphEdge[] = Object.freeze([
  // Waterfront quay lane.
  { from: 'depot', to: 'quay-bend', kind: 'quay', handcartMs: 4_500 },
  { from: 'quay-bend', to: 'fish-market', kind: 'quay', handcartMs: 5_500 },
  { from: 'quay-bend', to: 'chandlery', kind: 'quay', handcartMs: 1_800 },
  { from: 'fish-market', to: 'chandlery', kind: 'quay', handcartMs: 4_200 },
  // Paved road climbing through the market and terrace districts.
  { from: 'depot', to: 'promenade', kind: 'paved', handcartMs: 4_000 },
  { from: 'promenade', to: 'market-landing', kind: 'paved', handcartMs: 4_500 },
  { from: 'market-landing', to: 'bakery', kind: 'paved', handcartMs: 2_000 },
  { from: 'market-landing', to: 'general-store', kind: 'paved', handcartMs: 3_000 },
  { from: 'market-landing', to: 'terrace-landing', kind: 'paved', handcartMs: 9_000 },
  { from: 'terrace-landing', to: 'post-office', kind: 'paved', handcartMs: 1_600 },
  { from: 'terrace-landing', to: 'lighthouse', kind: 'paved', handcartMs: 2_700 },
  // Pedestrian stairs: quay -> market square and market square -> upper terrace.
  { from: 'depot', to: 'market-landing', kind: 'stairs', handcartMs: 6_000 },
  { from: 'market-landing', to: 'terrace-landing', kind: 'stairs', handcartMs: 7_000 },
]);

interface PathEdge {
  readonly to: string;
  readonly kind: EdgeKind;
  readonly handcartMs: number;
}

const ANCHOR_IDS: readonly string[] = CHAPTER_ANCHORS.map((anchor) => anchor.id);

const OUT_EDGES: ReadonlyMap<string, readonly PathEdge[]> = (() => {
  const adjacency = new Map<string, PathEdge[]>();
  for (const anchorId of ANCHOR_IDS) {
    adjacency.set(anchorId, []);
  }
  for (const edge of GRAPH_EDGES) {
    adjacency.get(edge.from)?.push({ to: edge.to, kind: edge.kind, handcartMs: edge.handcartMs });
    adjacency.get(edge.to)?.push({ to: edge.from, kind: edge.kind, handcartMs: edge.handcartMs });
  }
  for (const list of adjacency.values()) {
    list.sort((left, right) => {
      if (left.to !== right.to) return left.to < right.to ? -1 : 1;
      if (left.kind === right.kind) return 0;
      return left.kind < right.kind ? -1 : 1;
    });
  }
  return adjacency;
})();

const EDGE_KINDS_ALL: ReadonlySet<EdgeKind> = new Set<EdgeKind>(['quay', 'paved', 'stairs']);
const EDGE_KINDS_PAVED_ONLY: ReadonlySet<EdgeKind> = new Set<EdgeKind>(['quay', 'paved']);

function edgeKindsForVehicle(vehicle: VehicleKind): ReadonlySet<EdgeKind> {
  return vehicle === 'handcart' ? EDGE_KINDS_ALL : EDGE_KINDS_PAVED_ONLY;
}

interface AnchorPath {
  readonly nodes: readonly string[];
  readonly kinds: readonly EdgeKind[];
  readonly handcartMs: number;
}

/**
 * Deterministic shortest path over the authored anchor graph. Only edges in
 * `allowedKinds` are traversable; ties resolve to the lexicographically smallest
 * unvisited anchor id so restored saves rebuild exactly the same legs.
 */
function findAnchorPath(
  from: string,
  to: string,
  allowedKinds: ReadonlySet<EdgeKind>,
): AnchorPath | null {
  const distances = new Map<string, number>();
  const previous = new Map<string, { readonly node: string; readonly kind: EdgeKind }>();
  const unvisited = new Set<string>();
  for (const anchorId of ANCHOR_IDS) {
    distances.set(anchorId, Number.POSITIVE_INFINITY);
    unvisited.add(anchorId);
  }
  distances.set(from, 0);

  while (unvisited.size > 0) {
    let current: string | null = null;
    let currentDistance = Number.POSITIVE_INFINITY;
    for (const anchorId of unvisited) {
      const candidate = distances.get(anchorId) ?? Number.POSITIVE_INFINITY;
      if (candidate < currentDistance) {
        current = anchorId;
        currentDistance = candidate;
      }
    }
    if (current === null || !Number.isFinite(currentDistance)) return null;
    unvisited.delete(current);
    if (current === to) break;
    for (const edge of OUT_EDGES.get(current) ?? []) {
      if (!unvisited.has(edge.to)) continue;
      if (!allowedKinds.has(edge.kind)) continue;
      const candidate = currentDistance + edge.handcartMs;
      const existing = distances.get(edge.to) ?? Number.POSITIVE_INFINITY;
      if (candidate < existing) {
        distances.set(edge.to, candidate);
        previous.set(edge.to, { node: current, kind: edge.kind });
      }
    }
  }

  const totalMs = distances.get(to) ?? Number.POSITIVE_INFINITY;
  if (!Number.isFinite(totalMs)) return null;
  const nodes: string[] = [to];
  const kinds: EdgeKind[] = [];
  let cursor = to;
  while (cursor !== from) {
    const step = previous.get(cursor);
    if (step === undefined) return null;
    kinds.unshift(step.kind);
    cursor = step.node;
    nodes.unshift(cursor);
  }
  return { nodes: Object.freeze(nodes), kinds: Object.freeze(kinds), handcartMs: totalMs };
}

function travelTimeMsFor(handcartMs: number, vehicle: VehicleKind): number {
  return vehicle === 'bike' ? Math.round(handcartMs * BIKE_TRAVEL_TIME_FACTOR) : handcartMs;
}

/* ------------------------------------------------------------------------- */
/* Authored orders                                                           */
/* ------------------------------------------------------------------------- */

interface OrderTemplate {
  readonly id: string;
  readonly stopId: StopId;
  readonly name: string;
  readonly parcel: string;
  readonly payout: number;
  /** One-shot gate orders stay completed; repeatable orders respawn at the depot. */
  readonly oneShot: boolean;
}

function makeOrder(
  id: string,
  stopId: StopId,
  name: string,
  parcel: string,
  oneShot: boolean,
): OrderTemplate {
  const store = requireStore(stopId);
  return Object.freeze({ id, stopId, name, parcel, payout: store.payout, oneShot });
}

const ORDER_FIRST_FISH = makeOrder(
  'first-fish-market',
  'fish-market',
  'Fish Market — first order',
  'Fresh haddock for the harbour café',
  true,
);
const ORDER_BATCH_FISH = makeOrder(
  'batch-fish-market',
  'fish-market',
  'Fish Market — quay batch',
  'Crate of mackerel',
  false,
);
const ORDER_BATCH_CHANDLERY = makeOrder(
  'batch-chandlery',
  'chandlery',
  'Chandlery — quay batch',
  'Rope, tar and lamp oil',
  false,
);
const ORDER_MARKET_BAKERY = makeOrder(
  'market-bakery',
  'bakery',
  'Bakery — market order',
  'Bread for the market café',
  true,
);
const ORDER_EARN_MARKET = makeOrder(
  'earning-general-store',
  'general-store',
  'General Store — market run',
  'Shop provisions for the terrace',
  false,
);
const ORDER_EARN_TERRACE = makeOrder(
  'earning-post-office',
  'post-office',
  'Post Office — terrace run',
  'Letters and small parcels',
  false,
);
const ORDER_FINAL_BAKERY = makeOrder(
  'final-bakery',
  'bakery',
  'Bakery — final order',
  'Warm bread order for the last door',
  true,
);
const ORDER_FINAL_POST_OFFICE = makeOrder(
  'final-post-office',
  'post-office',
  'Post Office — final order',
  'Registered mail for the last door',
  true,
);

const ORDER_TEMPLATES: readonly OrderTemplate[] = Object.freeze([
  ORDER_FIRST_FISH,
  ORDER_BATCH_FISH,
  ORDER_BATCH_CHANDLERY,
  ORDER_MARKET_BAKERY,
  ORDER_EARN_MARKET,
  ORDER_EARN_TERRACE,
  ORDER_FINAL_BAKERY,
  ORDER_FINAL_POST_OFFICE,
]);

const ORDER_BY_ID: ReadonlyMap<string, OrderTemplate> = new Map(
  ORDER_TEMPLATES.map((order): [string, OrderTemplate] => [order.id, order]),
);

const FINAL_ORDER_IDS: ReadonlySet<string> = new Set<string>([
  ORDER_FINAL_BAKERY.id,
  ORDER_FINAL_POST_OFFICE.id,
]);

/** Authored order pool for a chapter stage. Completing a gate swaps the pool. */
function poolFor(stage: ChapterStage, landing: Landing | null): readonly OrderTemplate[] {
  switch (stage) {
    case 'first-order':
      return Object.freeze([ORDER_FIRST_FISH]);
    case 'batch':
      return Object.freeze([ORDER_BATCH_FISH, ORDER_BATCH_CHANDLERY]);
    case 'market':
      return Object.freeze([ORDER_MARKET_BAKERY]);
    case 'lift':
      return landing === null
        ? Object.freeze([ORDER_EARN_MARKET, ORDER_EARN_TERRACE])
        : Object.freeze([ORDER_FINAL_BAKERY, ORDER_FINAL_POST_OFFICE]);
    case 'complete':
      return Object.freeze([]);
  }
}

function storeNameFor(anchorOrStopId: string): string {
  const store = STORE_BY_ID.get(anchorOrStopId as StopId);
  if (store !== undefined) return store.name;
  return requireAnchor(anchorOrStopId).name;
}

/* ------------------------------------------------------------------------- */
/* Route plans (previews)                                                    */
/* ------------------------------------------------------------------------- */

type PlanKind = 'stairs' | 'paved' | 'lift';
type LegRole = 'stop' | 'lift' | 'last-mile' | 'return';
type RunKind = 'direct' | 'lift';
type RunPhase = 'travel' | 'transfer' | 'return';

interface RunLegSpec {
  readonly mode: TravelMode;
  readonly from: string;
  readonly to: string;
  readonly points: readonly Vec3[];
  readonly durationMs: number;
  readonly role: LegRole;
  /** Order delivered by a `stop`/`last-mile` leg; null for lift/return legs. */
  readonly orderId: string | null;
}

interface PlanResult {
  readonly id: string;
  readonly kind: PlanKind;
  readonly name: string;
  readonly orderIds: readonly string[];
  /** Every leg the run will travel, in order (including the auto-return leg). */
  readonly legs: readonly RunLegSpec[];
  /** Legs before the return leg; lift runs have no return leg at all. */
  readonly forwardLegCount: number;
  readonly preview: ChapterPreview;
}

const PLAN_KIND_LABEL: Readonly<Record<PlanKind, string>> = Object.freeze({
  stairs: 'Stairs shortcut',
  paved: 'Paved road',
  lift: 'Lift route',
});

function planIdFor(kind: PlanKind, orderIds: readonly string[], landing: Landing | null): string {
  const landingSuffix = kind === 'lift' && landing !== null ? `:${landing}` : '';
  return `plan:${kind}${landingSuffix}:${orderIds.join('>')}`;
}

function planNameFor(
  kind: PlanKind,
  orders: readonly OrderTemplate[],
  landing: Landing | null,
): string {
  const stops = orders.map((order) => requireStore(order.stopId).name).join(' → ');
  if (kind === 'lift') {
    return `Lift to ${landingName(landing)} then last mile to ${stops}`;
  }
  return `${PLAN_KIND_LABEL[kind]}: ${stops}`;
}

function polylineDistanceM(points: readonly Vec3[]): number {
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    total += Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  }
  return total;
}

interface BuiltPathLeg {
  readonly leg: RunLegSpec;
  readonly usedStairs: boolean;
}

const ROAD_BENDS: Readonly<Record<string, readonly Vec3[]>> = {
  'paved:promenade:market-landing': CHAPTER_ROAD_BENDS.promenadeToMarket,
  'paved:market-landing:terrace-landing': CHAPTER_ROAD_BENDS.marketToTerrace,
  'stairs:depot:market-landing': CHAPTER_ROAD_BENDS.stairsToMarket,
};

function buildPathLeg(
  from: string,
  to: string,
  allowedKinds: ReadonlySet<EdgeKind>,
  vehicle: VehicleKind,
  role: LegRole,
  orderId: string | null,
): BuiltPathLeg | null {
  const path = findAnchorPath(from, to, allowedKinds);
  if (path === null) return null;
  const points = [anchorPosition(from)];
  for (const [index, kind] of path.kinds.entries()) {
    const start = path.nodes[index];
    const end = path.nodes[index + 1];
    const reverse = ROAD_BENDS[`${kind}:${end}:${start}`];
    const bends = ROAD_BENDS[`${kind}:${start}:${end}`] ?? (reverse ? [...reverse].reverse() : []);
    points.push(...bends, anchorPosition(end));
  }
  const mode: TravelMode = role === 'lift' ? 'lift' : vehicle;
  const leg: RunLegSpec = Object.freeze({
    mode,
    from,
    to,
    points: Object.freeze(points),
    durationMs: travelTimeMsFor(path.handcartMs, vehicle),
    role,
    orderId,
  });
  return { leg, usedStairs: path.kinds.includes('stairs') };
}

export function parcelTrip(from: string, to: string, vehicle: VehicleKind): ChapterLeg {
  const trip = buildPathLeg(from, to, edgeKindsForVehicle(vehicle), vehicle, 'stop', null);
  if (trip === null) throw new Error(`No delivery path from ${from} to ${to}`);
  return chapterLegView(trip.leg);
}

function buildLiftLeg(landing: Landing, orderId: string): RunLegSpec {
  const site = requireLanding(landing);
  const points = Object.freeze([anchorPosition(DEPOT_ANCHOR_ID), anchorPosition(site.anchorId)]);
  return Object.freeze({
    mode: 'lift',
    from: DEPOT_ANCHOR_ID,
    to: site.anchorId,
    points,
    durationMs: LIFT_RIDE_MS[landing],
    role: 'lift',
    orderId,
  });
}

interface PlanRequest {
  readonly orderIds: readonly string[];
  readonly kind: PlanKind;
  readonly vehicle: VehicleKind;
  readonly landing: Landing | null;
}

/**
 * Builds the ordered itinerary for one dispatch. Returns null when the choice is
 * not possible (bike on stairs, lift without a landing, unknown order, ...), so
 * callers can filter impossible options out of the preview list.
 */
function buildPlan(request: PlanRequest): PlanResult | null {
  const { orderIds, kind, vehicle, landing } = request;
  if (orderIds.length === 0) return null;
  const orders: OrderTemplate[] = [];
  for (const orderId of orderIds) {
    const order = ORDER_BY_ID.get(orderId);
    if (order === undefined) return null;
    orders.push(order);
  }

  if (kind === 'stairs' && vehicle !== 'handcart') return null;
  if (kind === 'lift') {
    if (landing === null || orders.length !== 1) return null;
    if (!FINAL_ORDER_IDS.has(orders[0].id)) return null;
  }

  const legs: RunLegSpec[] = [];
  let usedStairs = false;
  let cursor = DEPOT_ANCHOR_ID;

  if (kind === 'lift') {
    const order = orders[0];
    legs.push(buildLiftLeg(landing as Landing, order.id));
    const lastMile = buildPathLeg(
      requireLanding(landing).anchorId,
      order.stopId,
      edgeKindsForVehicle(vehicle),
      vehicle,
      'last-mile',
      order.id,
    );
    if (lastMile === null) return null;
    legs.push(lastMile.leg);
    cursor = order.stopId;
    // Final lift orders finish the chapter at the door, so there is no return leg.
    const preview = buildPreviewFromLegs(kind, orderIds, orders, landing, legs);
    return Object.freeze({
      id: preview.id,
      kind,
      name: preview.name,
      orderIds: Object.freeze([...orderIds]),
      legs: Object.freeze(legs),
      forwardLegCount: legs.length,
      preview,
    });
  }

  const directKinds = kind === 'stairs' ? EDGE_KINDS_ALL : EDGE_KINDS_PAVED_ONLY;
  for (const order of orders) {
    const built = buildPathLeg(cursor, order.stopId, directKinds, vehicle, 'stop', order.id);
    if (built === null) return null;
    legs.push(built.leg);
    usedStairs = usedStairs || built.usedStairs;
    cursor = order.stopId;
  }
  if (kind === 'stairs' && !usedStairs) return null;

  const returnBuilt = buildPathLeg(
    cursor,
    DEPOT_ANCHOR_ID,
    kind === 'stairs' ? EDGE_KINDS_ALL : EDGE_KINDS_PAVED_ONLY,
    vehicle,
    'return',
    null,
  );
  if (returnBuilt === null) return null;
  legs.push(returnBuilt.leg);

  const preview = buildPreviewFromLegs(kind, orderIds, orders, landing, legs);
  return Object.freeze({
    id: preview.id,
    kind,
    name: preview.name,
    orderIds: Object.freeze([...orderIds]),
    legs: Object.freeze(legs),
    forwardLegCount: legs.length - 1,
    preview,
  });
}

function buildPreviewFromLegs(
  kind: PlanKind,
  orderIds: readonly string[],
  orders: readonly OrderTemplate[],
  landing: Landing | null,
  legs: readonly RunLegSpec[],
): ChapterPreview {
  let durationMs = 0;
  let distanceM = 0;
  for (const leg of legs) {
    durationMs += leg.durationMs;
    distanceM += polylineDistanceM(leg.points);
  }
  const payout = orders.reduce((total, order) => total + order.payout, 0);
  const preview = Object.freeze({
    id: planIdFor(kind, orderIds, landing),
    name: planNameFor(kind, orders, landing),
    durationMs,
    distanceM,
    payout,
    legs: Object.freeze(legs.map(chapterLegView)),
  });
  return preview;
}

function chapterLegView(leg: RunLegSpec): ChapterLeg {
  return Object.freeze({
    mode: leg.mode,
    from: leg.from,
    to: leg.to,
    points: leg.points,
    durationMs: leg.durationMs,
  });
}

/* ------------------------------------------------------------------------- */
/* Simulation state                                                          */
/* ------------------------------------------------------------------------- */

type ChapterActivity = ChapterSnapshot['activity'];

interface RunState {
  readonly kind: RunKind;
  readonly planKind: PlanKind;
  readonly orderIds: readonly string[];
  /** Vehicle the run was dispatched with; switching is blocked until it ends. */
  readonly vehicle: VehicleKind;
  readonly legs: readonly RunLegSpec[];
  readonly forwardLegCount: number;
  legIndex: number;
  legElapsedMs: number;
  phase: RunPhase;
}

interface MutableOrderState {
  readonly id: string;
  status: ChapterOrder['status'];
}

interface ChapterState {
  stage: ChapterStage;
  credits: number;
  delivered: number;
  elapsedMs: number;
  ownsBike: boolean;
  vehicle: VehicleKind;
  landing: Landing | null;
  /** True once the one free relocation has been used. */
  relocated: boolean;
  /** True once a parcel has arrived at a landing; freezes the lift location. */
  liftArrived: boolean;
  completedOrderIds: Set<string>;
  orders: MutableOrderState[];
  selectedIds: string[];
  selectedPlanId: string | null;
  run: RunState | null;
  lastDelivery: DeliverySummary | null;
  notice: string | null;
}

function rebuildOrderPool(state: ChapterState): void {
  state.orders = poolFor(state.stage, state.landing).map(
    (template): MutableOrderState => ({ id: template.id, status: 'waiting' }),
  );
}

function createInitialState(): ChapterState {
  const state: ChapterState = {
    stage: 'first-order',
    credits: 0,
    delivered: 0,
    elapsedMs: 0,
    ownsBike: false,
    vehicle: 'handcart',
    landing: null,
    relocated: false,
    liftArrived: false,
    completedOrderIds: new Set<string>(),
    orders: [],
    selectedIds: [],
    selectedPlanId: null,
    run: null,
    lastDelivery: null,
    notice: null,
  };
  rebuildOrderPool(state);
  return state;
}

function orderStateById(state: ChapterState, orderId: string): MutableOrderState | null {
  for (const order of state.orders) {
    if (order.id === orderId) return order;
  }
  return null;
}

function setOrderStatus(state: ChapterState, orderId: string, status: ChapterOrder['status']): void {
  const order = orderStateById(state, orderId);
  if (order !== null) order.status = status;
}

function activityOf(state: ChapterState): ChapterActivity {
  if (state.stage === 'complete') return 'complete';
  const run = state.run;
  if (run === null) return 'idle';
  if (run.phase === 'transfer') return 'transfer';
  if (run.phase === 'return') return 'return';
  return 'travel';
}

function canPlaceLiftNow(state: ChapterState): boolean {
  return (
    state.stage === 'lift' &&
    state.landing === null &&
    state.run === null &&
    state.credits >= LIFT_PRICE
  );
}

/**
 * Player affordance for the lift panel: the kit is affordable (not yet placed)
 * or the placed lift is built and ready to use. `canPlaceLiftNow` is the
 * stricter "can place it this instant" check used for the actual placement.
 */
function isLiftReady(state: ChapterState): boolean {
  return state.stage === 'lift' && (state.landing !== null || state.credits >= LIFT_PRICE);
}

function canRelocateNow(state: ChapterState): boolean {
  return (
    state.stage === 'lift' &&
    state.landing !== null &&
    state.run === null &&
    !state.relocated &&
    !state.liftArrived
  );
}

function canBuyBikeNow(state: ChapterState): boolean {
  return (
    !state.ownsBike &&
    state.run === null &&
    state.stage !== 'complete' &&
    state.credits >= BIKE_PRICE
  );
}

/* ------------------------------------------------------------------------- */
/* Player-facing status text                                                 */
/* ------------------------------------------------------------------------- */

function idleStatusText(state: ChapterState): string {
  switch (state.stage) {
    case 'first-order':
      return 'First order: select the Fish Market parcel, then dispatch the handcart.';
    case 'batch':
      return state.selectedIds.length === 2
        ? 'Two-stop quay outing ready. Reorder the stops if you like, then dispatch the handcart.'
        : 'The quay is open: bundle the Fish Market and Chandlery orders into one two-stop outing.';
    case 'market': {
      if (state.vehicle === 'bike') {
        return 'Market order ready. The cargo bike must take the paved road; serve Market Square to earn the lift kit.';
      }
      return state.ownsBike
        ? 'Market order ready. Switch to the handcart for the stairs shortcut, or keep the bike on the paved road.'
        : 'Market order ready. The handcart can take the stairs shortcut to Market Square; the cargo bike would need the paved road.';
    }
    case 'lift': {
      if (state.landing !== null) {
        return `Lift at ${landingName(state.landing)}. Pick one final order and dispatch: the parcel rides the lift, then you carry it the last mile. The lift can be moved once for free before its first arrival.`;
      }
      if (state.credits >= LIFT_PRICE) {
        return `Lift kit affordable (${LIFT_PRICE} credits). Choose the Market Square or Upper Terrace landing in the Lift panel.`;
      }
      return `Earning for the lift kit: ${state.credits} of ${LIFT_PRICE} credits. Serve a market or terrace order; buy the cargo bike (${BIKE_PRICE} credits) for faster paved runs.`;
    }
    case 'complete':
      return 'Chapter complete. Begin a fresh shift to play the chapter again.';
  }
}

function buildStatusText(state: ChapterState): string {
  const activity = activityOf(state);
  const run = state.run;
  if (activity === 'complete') {
    const door = state.lastDelivery === null ? 'the final door' : state.lastDelivery.destinationName;
    return `Chapter complete — the parcel reached ${door} after riding the lift. You finished with ${state.credits} credits.`;
  }
  if (run !== null && activity === 'travel') {
    const leg = run.legs[run.legIndex];
    if (leg === undefined) return 'Delivery in progress.';
    if (leg.role === 'lift') {
      return `The parcel is riding the lift to ${landingName(state.landing)}. It is paid only when you carry it to the door.`;
    }
    if (leg.role === 'last-mile') {
      return `Carrying the parcel from ${landingName(state.landing)} to ${storeNameFor(leg.to)}. Payment happens at the door.`;
    }
    return `On the way to ${storeNameFor(leg.to)}.`;
  }
  if (run !== null && activity === 'transfer') {
    const liftedOrder = run.orderIds.length > 0 ? ORDER_BY_ID.get(run.orderIds[0]) : undefined;
    const door = liftedOrder === undefined ? 'the door' : requireStore(liftedOrder.stopId).name;
    return `Parcel waiting at ${landingName(state.landing)}. Dispatch the last mile to ${door}: payment happens at the door.`;
  }
  if (run !== null && activity === 'return') {
    return 'Run complete — returning to the Harbour Depot for the next order.';
  }
  if (state.notice !== null) return state.notice;
  return idleStatusText(state);
}

/* ------------------------------------------------------------------------- */
/* Snapshot builder: chapter view                                            */
/* ------------------------------------------------------------------------- */

interface PlanChoice {
  readonly plans: readonly PlanResult[];
  readonly selected: PlanResult | null;
}

function isMarketDistrictOrder(order: OrderTemplate): boolean {
  return requireStore(order.stopId).district === 'market';
}

function isTerraceDistrictOrder(order: OrderTemplate): boolean {
  return requireStore(order.stopId).district === 'terrace';
}

/**
 * Route options for the current selection. The handcart gets both the stairs
 * shortcut and the paved road where stairs exist; the bike only gets paved roads
 * (a bike cannot be pushed up the stairs). A placed lift replaces everything with
 * the explicit two-leg lift itinerary.
 */
function currentPlanChoice(state: ChapterState): PlanChoice {
  if (state.run !== null || state.stage === 'complete' || state.selectedIds.length === 0) {
    return { plans: Object.freeze([]), selected: null };
  }
  const orders: OrderTemplate[] = [];
  for (const orderId of state.selectedIds) {
    const order = ORDER_BY_ID.get(orderId);
    if (order === undefined) return { plans: Object.freeze([]), selected: null };
    orders.push(order);
  }

  let kinds: readonly PlanKind[];
  if (state.landing !== null) {
    kinds = orders.length === MAX_LIFT_ORDERS ? Object.freeze(['lift' as PlanKind]) : Object.freeze([]);
  } else {
    const hasHillDistrict = orders.some(
      (order) => isMarketDistrictOrder(order) || isTerraceDistrictOrder(order),
    );
    kinds =
      state.vehicle === 'handcart' && hasHillDistrict
        ? Object.freeze(['stairs' as PlanKind, 'paved' as PlanKind])
        : Object.freeze(['paved' as PlanKind]);
  }

  const plans: PlanResult[] = [];
  for (const kind of kinds) {
    const plan = buildPlan({
      orderIds: state.selectedIds,
      kind,
      vehicle: state.vehicle,
      landing: state.landing,
    });
    if (plan !== null) plans.push(plan);
  }
  const frozenPlans = Object.freeze(plans);
  const selected =
    frozenPlans.find((plan) => plan.id === state.selectedPlanId) ?? frozenPlans[0] ?? null;
  return { plans: frozenPlans, selected };
}

function refreshPlanChoice(state: ChapterState): void {
  const choice = currentPlanChoice(state);
  state.selectedPlanId = choice.selected === null ? null : choice.selected.id;
}

function landingOptionFor(landing: Landing, vehicle: VehicleKind): LandingOption {
  const site = requireLanding(landing);
  const allowedKinds = edgeKindsForVehicle(vehicle);
  const lastMileMs = (stopId: StopId): number => {
    const path = findAnchorPath(site.anchorId, stopId, allowedKinds);
    return path === null ? UNREACHABLE_MS : travelTimeMsFor(path.handcartMs, vehicle);
  };
  return Object.freeze({
    id: landing,
    name: site.name,
    marketMs: LIFT_RIDE_MS[landing] + lastMileMs(MARKET_REPRESENTATIVE_STOP),
    terraceMs: LIFT_RIDE_MS[landing] + lastMileMs(TERRACE_REPRESENTATIVE_STOP),
  });
}

function buildLandingOptions(state: ChapterState): readonly LandingOption[] {
  if (state.stage !== 'lift') return Object.freeze([]);
  return Object.freeze(
    LANDING_SITES.map((site) => landingOptionFor(site.id, state.vehicle)),
  );
}

function buildChapterOrder(order: MutableOrderState): ChapterOrder {
  const template = ORDER_BY_ID.get(order.id);
  if (template === undefined) {
    throw new Error(`Snapshot references unknown chapter order "${order.id}".`);
  }
  return Object.freeze({
    id: template.id,
    stopId: template.stopId,
    name: template.name,
    parcel: template.parcel,
    payout: template.payout,
    status: order.status,
  });
}

function buildSnapshot(state: ChapterState): ChapterSnapshot {
  const choice = currentPlanChoice(state);
  const activity = activityOf(state);
  const run = state.run;
  // While a lift parcel waits at the landing, the "active leg" is the explicit
  // last-mile dispatch the player is about to send; the scene can already draw
  // it and the HUD can name it as the next leg.
  const activeLegSpec =
    activity === 'travel' || activity === 'return' || activity === 'transfer'
      ? run === null
        ? null
        : run.legs[run.legIndex]
      : null;
  const activeLeg = activeLegSpec === undefined || activeLegSpec === null
    ? null
    : chapterLegView(activeLegSpec);
  const progress =
    activeLeg !== null && run !== null
      ? clamp01(run.legElapsedMs / Math.max(1, activeLeg.durationMs))
      : activity === 'complete'
        ? 1
        : 0;
  const transferStop =
    activity === 'transfer' && state.landing !== null
      ? requireLanding(state.landing).anchorId
      : null;
  const scene = buildSceneSnapshot(state, choice.selected);

  return Object.freeze({
    stage: state.stage,
    orders: Object.freeze(state.orders.map(buildChapterOrder)),
    selected: Object.freeze([...state.selectedIds]),
    previews: Object.freeze(choice.plans.map((plan) => plan.preview)),
    selectedPlanId: choice.selected === null ? null : choice.selected.id,
    vehicle: state.vehicle,
    ownsBike: state.ownsBike,
    credits: state.credits,
    delivered: state.delivered,
    elapsedMs: state.elapsedMs,
    landing: state.landing,
    liftReady: isLiftReady(state),
    canRelocate: canRelocateNow(state),
    landingOptions: buildLandingOptions(state),
    activity,
    transferStop,
    activeLeg,
    progress,
    status: buildStatusText(state),
    scene,
  });
}

/* ------------------------------------------------------------------------- */
/* Snapshot builder: GameSnapshot scene adapter                              */
/* ------------------------------------------------------------------------- */

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

interface CartPose {
  readonly position: Vec3;
  readonly headingRad: number;
  readonly progress01: number;
}

/** Sample a pose at `progress01` along a polyline using the +Z-forward heading. */
function sampleLegPose(leg: RunLegSpec, progress01: number): CartPose {
  const points = leg.points;
  if (points.length === 0) {
    return { position: anchorPosition(DEPOT_ANCHOR_ID), headingRad: PARKED_HEADING_RAD, progress01: 0 };
  }
  if (points.length === 1) {
    return { position: points[0], headingRad: PARKED_HEADING_RAD, progress01: clamp01(progress01) };
  }
  const lengths: number[] = [];
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    lengths.push(length);
    total += length;
  }
  const target = clamp01(progress01) * total;
  let travelled = 0;
  for (let index = 0; index < lengths.length; index += 1) {
    const segmentLength = lengths[index];
    if (travelled + segmentLength >= target || index === lengths.length - 1) {
      const t = segmentLength <= 0 ? 0 : clamp01((target - travelled) / segmentLength);
      const from = points[index];
      const to = points[index + 1];
      return {
        position: Object.freeze({
          x: from.x + (to.x - from.x) * t,
          y: from.y + (to.y - from.y) * t,
          z: from.z + (to.z - from.z) * t,
        }),
        headingRad: Math.atan2(to.x - from.x, to.z - from.z),
        progress01: clamp01(progress01),
      };
    }
    travelled += segmentLength;
  }
  const last = points[points.length - 1];
  return { position: last, headingRad: PARKED_HEADING_RAD, progress01: 1 };
}

function cartPoseFor(state: ChapterState): CartPose {
  const run = state.run;
  if (run !== null) {
    if (run.phase === 'transfer') {
      const landing = requireLanding(state.landing);
      return {
        position: anchorPosition(landing.anchorId),
        headingRad: PARKED_HEADING_RAD,
        progress01: 1,
      };
    }
    const leg = run.legs[run.legIndex];
    const progress = clamp01(run.legElapsedMs / Math.max(1, leg.durationMs));
    return sampleLegPose(leg, progress);
  }
  if (state.stage === 'complete' && state.lastDelivery !== null) {
    return {
      position: anchorPosition(state.lastDelivery.destinationId),
      headingRad: PARKED_HEADING_RAD,
      progress01: 1,
    };
  }
  return {
    position: anchorPosition(DEPOT_ANCHOR_ID),
    headingRad: PARKED_HEADING_RAD,
    progress01: 0,
  };
}

/** Concatenate the points of a leg list, dropping duplicated joints. */
function combineLegPoints(legs: readonly RunLegSpec[]): readonly Vec3[] {
  const points: Vec3[] = [];
  for (const leg of legs) {
    for (const point of leg.points) {
      const previous = points[points.length - 1];
      if (
        previous !== undefined &&
        Math.abs(previous.x - point.x) < 1e-9 &&
        Math.abs(previous.y - point.y) < 1e-9 &&
        Math.abs(previous.z - point.z) < 1e-9
      ) {
        continue;
      }
      points.push(point);
    }
  }
  return Object.freeze(points);
}

function routeViewFromLegs(
  id: string,
  name: string,
  legs: readonly RunLegSpec[],
  destinationId: string,
): RouteView | null {
  if (legs.length === 0) return null;
  const points = combineLegPoints(legs);
  if (points.length < 2) return null;
  let durationMs = 0;
  let distanceM = 0;
  for (const leg of legs) {
    durationMs += leg.durationMs;
    distanceM += polylineDistanceM(leg.points);
  }
  return Object.freeze({
    id,
    destinationId,
    name,
    points,
    distanceM,
    travelTimeMs: durationMs,
  });
}

function routeViewForPlan(plan: PlanResult): RouteView | null {
  const forwardLegs = plan.legs.slice(0, plan.forwardLegCount);
  const destination = forwardLegs[forwardLegs.length - 1];
  if (destination === undefined) return null;
  return routeViewFromLegs(plan.id, plan.name, forwardLegs, destination.to);
}

function routeViewForRun(run: RunState): RouteView | null {
  const forwardLegs = run.legs.slice(0, run.forwardLegCount);
  const destination = forwardLegs[forwardLegs.length - 1];
  if (destination === undefined) return null;
  const orderNames = run.orderIds
    .map((orderId) => ORDER_BY_ID.get(orderId))
    .filter((order): order is OrderTemplate => order !== undefined)
    .map((order) => requireStore(order.stopId).name)
    .join(' → ');
  return routeViewFromLegs(
    `run:${run.planKind}:${run.orderIds.join('>')}`,
    `${PLAN_KIND_LABEL[run.planKind]}: ${orderNames}`,
    forwardLegs,
    destination.to,
  );
}

function forwardProgressOf(run: RunState): number {
  const forwardLegs = run.legs.slice(0, run.forwardLegCount);
  let total = 0;
  for (const leg of forwardLegs) total += leg.durationMs;
  if (total <= 0) return 1;
  if (run.phase === 'transfer' || run.phase === 'return') return 1;
  if (run.legIndex >= forwardLegs.length) return 1;
  let before = 0;
  for (let index = 0; index < run.legIndex; index += 1) {
    before += forwardLegs[index].durationMs;
  }
  return clamp01((before + run.legElapsedMs) / total);
}

function sceneDestinationStatus(order: MutableOrderState | null, stage: ChapterStage): DestinationStatus {
  if (stage === 'complete') return order !== null && order.status === 'delivered' ? 'delivered' : 'closed';
  if (order === null) return 'closed';
  switch (order.status) {
    case 'waiting':
      return 'available';
    case 'selected':
    case 'in-transit':
    case 'at-landing':
      return 'delivering';
    case 'delivered':
      return 'delivered';
  }
}

function buildSceneDestinations(state: ChapterState, activity: ChapterActivity): readonly DestinationView[] {
  const views: DestinationView[] = [];
  for (const store of STORE_INFOS) {
    let order: MutableOrderState | null = null;
    for (const candidate of state.orders) {
      const template = ORDER_BY_ID.get(candidate.id);
      if (template !== undefined && template.stopId === store.id) {
        order = candidate;
        break;
      }
    }
    const status = sceneDestinationStatus(order, state.stage);
    const selectable =
      state.stage !== 'complete' &&
      state.run === null &&
      order !== null &&
      order.status === 'waiting';
    views.push(
      Object.freeze({
        id: store.id,
        name: store.name,
        anchorId: store.id,
        routeId: null,
        status,
        selectable,
      }),
    );
  }

  for (const site of LANDING_SITES) {
    const isTransfer = activity === 'transfer' && state.landing === site.id;
    const canPlace = canPlaceLiftNow(state);
    const canRelocateHere = canRelocateNow(state) && state.landing !== site.id;
    const selectable = canPlace || canRelocateHere;
    const status: DestinationStatus = isTransfer
      ? 'delivering'
      : selectable || state.landing === site.id
        ? 'available'
        : 'closed';
    views.push(
      Object.freeze({
        id: site.anchorId,
        name: site.name,
        anchorId: site.anchorId,
        routeId: null,
        status,
        selectable,
      }),
    );
  }
  return Object.freeze(views);
}

function buildSceneStatus(state: ChapterState, activity: ChapterActivity): StatusView {
  const detail = buildStatusText(state);
  let kind: DeliveryPhaseKind;
  let headline: string;
  if (activity === 'complete') {
    kind = 'complete';
    headline = 'Chapter complete';
  } else if (activity === 'transfer') {
    kind = 'in-transit';
    headline = 'Parcel at the landing';
  } else if (activity === 'return') {
    kind = 'in-transit';
    headline = 'Returning to the depot';
  } else if (activity === 'travel') {
    kind = 'in-transit';
    headline = 'Delivery in progress';
  } else if (state.selectedIds.length > 0) {
    kind = 'preview';
    headline = 'Route ready';
  } else {
    kind = 'idle';
    headline = state.stage === 'first-order' ? 'Choose the first order' : 'Choose the next order';
  }
  return Object.freeze({ kind, headline, detail });
}

function buildSceneSnapshot(state: ChapterState, selectedPlan: PlanResult | null): GameSnapshot {
  const activity = activityOf(state);
  const run = state.run;
  const pose = cartPoseFor(state);
  const cartProgress01 = run === null ? pose.progress01 : activity === 'transfer' ? 1 : pose.progress01;
  const cart: CartView = Object.freeze({
    phase: activity === 'travel' || activity === 'return' ? 'en-route' : activity === 'transfer' ? 'arrived' : activity === 'complete' ? 'arrived' : 'idle',
    position: pose.position,
    headingRad: pose.headingRad,
    routeId: run === null ? null : `run:${run.planKind}:${run.legIndex}`,
    progress01: clamp01(cartProgress01),
  });

  const previewRoute = selectedPlan === null ? null : routeViewForPlan(selectedPlan);
  const activeRunRoute = run === null ? null : routeViewForRun(run);
  const activeDelivery =
    run === null || activeRunRoute === null
      ? null
      : Object.freeze({ route: activeRunRoute, progress01: forwardProgressOf(run) });

  let selectedDestinationId: string | null = null;
  if (state.selectedIds.length > 0) {
    const firstOrder = ORDER_BY_ID.get(state.selectedIds[0]);
    if (firstOrder !== undefined) selectedDestinationId = firstOrder.stopId;
  } else if (activity === 'transfer' && state.landing !== null) {
    selectedDestinationId = requireLanding(state.landing).anchorId;
  }

  const waitingCount = state.orders.filter((order) => order.status === 'waiting').length;
  const shift: ShiftView = Object.freeze({
    delivered: state.delivered,
    total: state.delivered + waitingCount,
    vehicle: state.vehicle,
    bikeCost: BIKE_PRICE,
    canBuyBike: canBuyBikeNow(state),
    canCollect: false,
    complete: state.stage === 'complete',
  });

  return Object.freeze({
    world: CHAPTER_WORLD,
    credits: state.credits,
    parcelsAtDepot: waitingCount,
    cart,
    destinations: buildSceneDestinations(state, activity),
    selectedDestinationId,
    previewRoute,
    activeDelivery,
    lastDelivery: state.lastDelivery,
    status: buildSceneStatus(state, activity),
    shift,
    elapsedMs: state.elapsedMs,
  });
}

/* ------------------------------------------------------------------------- */
/* Tick / run progression                                                    */
/* ------------------------------------------------------------------------- */

function deliverOrderAtDoor(state: ChapterState, orderId: string): OrderTemplate | null {
  const template = ORDER_BY_ID.get(orderId);
  const order = orderStateById(state, orderId);
  if (template === undefined || order === null || order.status === 'delivered') return null;
  order.status = 'delivered';
  state.credits += template.payout;
  state.delivered += 1;
  if (template.oneShot) state.completedOrderIds.add(template.id);
  state.lastDelivery = Object.freeze({
    deliveryId: `chapter-delivery-${state.delivered}`,
    destinationId: template.stopId,
    destinationName: requireStore(template.stopId).name,
    routeId: template.stopId,
    creditsEarned: template.payout,
    completedAtMs: state.elapsedMs,
  });
  return template;
}

/**
 * Stage gates are applied when the run has returned to the depot, so the order
 * pool, the saved record and the live run never disagree mid-return. The final
 * lift delivery is the one exception: the chapter ends at the door.
 */
function settleStageAfterRun(state: ChapterState, run: RunState): void {
  if (state.stage === 'first-order' && state.completedOrderIds.has(ORDER_FIRST_FISH.id)) {
    state.stage = 'batch';
    return;
  }
  if (state.stage === 'batch') {
    let deliveredInRun = 0;
    for (const orderId of run.orderIds) {
      const order = orderStateById(state, orderId);
      if (order !== null && order.status === 'delivered') deliveredInRun += 1;
    }
    if (deliveredInRun >= 2) state.stage = 'market';
    return;
  }
  if (state.stage === 'market' && state.completedOrderIds.has(ORDER_MARKET_BAKERY.id)) {
    state.stage = 'lift';
  }
}

function completeChapter(state: ChapterState, finalOrderId: string): void {
  state.stage = 'complete';
  state.run = null;
  state.selectedIds = [];
  state.selectedPlanId = null;
  state.notice = null;
  state.orders = [{ id: finalOrderId, status: 'delivered' }];
}

function beginReturn(run: RunState): void {
  const returnIndex = run.legs.length - 1;
  if (returnIndex < 0 || run.legs[returnIndex].role !== 'return') return;
  run.phase = 'return';
  run.legIndex = returnIndex;
  run.legElapsedMs = 0;
}

function finishRunAtDepot(state: ChapterState): void {
  const run = state.run;
  if (run !== null) settleStageAfterRun(state, run);
  state.run = null;
  state.selectedIds = [];
  state.selectedPlanId = null;
  state.notice = null;
  rebuildOrderPool(state);
}

function finishLeg(state: ChapterState, run: RunState): void {
  const leg = run.legs[run.legIndex];
  if (leg === undefined) return;

  if (leg.role === 'lift') {
    state.liftArrived = true;
    for (const orderId of run.orderIds) setOrderStatus(state, orderId, 'at-landing');
    run.phase = 'transfer';
    run.legIndex += 1;
    run.legElapsedMs = 0;
    return;
  }

  if (leg.role === 'stop' || leg.role === 'last-mile') {
    const delivered = leg.orderId === null ? null : deliverOrderAtDoor(state, leg.orderId);
    const isFinalLiftDelivery =
      delivered !== null &&
      run.kind === 'lift' &&
      state.stage === 'lift' &&
      state.landing !== null &&
      FINAL_ORDER_IDS.has(delivered.id);
    if (isFinalLiftDelivery) {
      completeChapter(state, delivered.id);
      return;
    }
    const nextIndex = run.legIndex + 1;
    const nextLeg = run.legs[nextIndex];
    if (nextLeg !== undefined && nextLeg.role !== 'return') {
      run.legIndex = nextIndex;
      run.legElapsedMs = 0;
      return;
    }
    beginReturn(run);
    return;
  }

  if (leg.role === 'return') {
    finishRunAtDepot(state);
  }
}

function advanceRun(state: ChapterState, deltaMs: number): void {
  let remaining = deltaMs;
  let guard = 0;
  while (state.run !== null && remaining > 0 && guard < 256) {
    guard += 1;
    const run = state.run;
    if (run.phase === 'transfer') break;
    const leg = run.legs[run.legIndex];
    if (leg === undefined) break;
    const legRemaining = Math.max(0, leg.durationMs - run.legElapsedMs);
    if (remaining < legRemaining) {
      run.legElapsedMs += remaining;
      remaining = 0;
      break;
    }
    remaining -= legRemaining;
    run.legElapsedMs = leg.durationMs;
    finishLeg(state, run);
  }
}

/* ------------------------------------------------------------------------- */
/* Save / restore                                                            */
/* ------------------------------------------------------------------------- */

interface SavedOrder {
  readonly id: string;
  readonly status: ChapterOrder['status'];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isChapterStage(value: unknown): value is ChapterStage {
  return (
    value === 'first-order' ||
    value === 'batch' ||
    value === 'market' ||
    value === 'lift' ||
    value === 'complete'
  );
}

function isLanding(value: unknown): value is Landing {
  return value === 'market' || value === 'terrace';
}

function isVehicleKind(value: unknown): value is VehicleKind {
  return value === 'handcart' || value === 'bike';
}

function isOrderStatus(value: unknown): value is ChapterOrder['status'] {
  return (
    value === 'waiting' ||
    value === 'selected' ||
    value === 'in-transit' ||
    value === 'at-landing' ||
    value === 'delivered'
  );
}

function parseLastDelivery(value: unknown): DeliverySummary | null {
  if (!isRecord(value)) return null;
  const { deliveryId, destinationId, destinationName, routeId, creditsEarned, completedAtMs } = value;
  if (
    typeof deliveryId !== 'string' ||
    typeof destinationId !== 'string' ||
    typeof destinationName !== 'string' ||
    typeof routeId !== 'string' ||
    !isFiniteNumber(creditsEarned) ||
    !isFiniteNumber(completedAtMs)
  ) {
    return null;
  }
  return Object.freeze({
    deliveryId,
    destinationId,
    destinationName,
    routeId,
    creditsEarned,
    completedAtMs,
  });
}

interface ParsedRun {
  readonly orderIds: readonly string[];
  readonly vehicle: VehicleKind;
  readonly planKind: PlanKind;
  readonly phase: RunPhase;
  readonly legIndex: number;
  readonly legElapsedMs: number;
}

function parseRun(value: unknown): ParsedRun | null {
  if (!isRecord(value)) return null;
  const { kind, planKind, orderIds, vehicle, phase, legIndex, legElapsedMs } = value;
  if (kind !== 'direct' && kind !== 'lift') return null;
  if (planKind !== 'stairs' && planKind !== 'paved' && planKind !== 'lift') return null;
  if (!isVehicleKind(vehicle)) return null;
  if (phase !== 'travel' && phase !== 'transfer' && phase !== 'return') return null;
  if (!isFiniteNumber(legIndex) || !Number.isInteger(legIndex) || legIndex < 0) return null;
  if (!isFiniteNumber(legElapsedMs) || legElapsedMs < 0) return null;
  if (!Array.isArray(orderIds) || orderIds.length === 0) return null;
  const ids: string[] = [];
  for (const entry of orderIds) {
    if (typeof entry !== 'string') return null;
    if (ORDER_BY_ID.get(entry) === undefined) return null;
    ids.push(entry);
  }
  if (kind === 'lift' && planKind !== 'lift') return null;
  if (kind === 'direct' && planKind === 'lift') return null;
  if (planKind === 'stairs' && vehicle !== 'handcart') return null;
  return {
    orderIds: Object.freeze(ids),
    vehicle,
    planKind,
    phase,
    legIndex,
    legElapsedMs,
  };
}

function restoreStageIsConsistent(
  stage: ChapterStage,
  completed: ReadonlySet<string>,
  landing: Landing | null,
  runPhase: RunPhase | null,
): boolean {
  const hasFinal = [...FINAL_ORDER_IDS].some((id) => completed.has(id));
  switch (stage) {
    case 'first-order':
      // Mid-return after the first delivery the gate has not settled yet.
      if (completed.has(ORDER_FIRST_FISH.id)) return runPhase === 'return';
      return true;
    case 'batch':
      return completed.has(ORDER_FIRST_FISH.id) && !hasFinal;
    case 'market':
      return completed.has(ORDER_FIRST_FISH.id) && !hasFinal;
    case 'lift':
      return completed.has(ORDER_FIRST_FISH.id) && completed.has(ORDER_MARKET_BAKERY.id) && !hasFinal;
    case 'complete':
      return (
        landing !== null &&
        runPhase === null &&
        completed.has(ORDER_FIRST_FISH.id) &&
        completed.has(ORDER_MARKET_BAKERY.id) &&
        hasFinal
      );
  }
}

function restoreState(saved: unknown): ChapterState | null {
  if (!isRecord(saved)) return null;
  if (saved.version !== SAVE_VERSION) return null;

  const stage = saved.stage;
  if (!isChapterStage(stage)) return null;
  const credits = saved.credits;
  if (!isFiniteNumber(credits) || credits < 0) return null;
  const delivered = saved.delivered;
  if (!isFiniteNumber(delivered) || !Number.isInteger(delivered) || delivered < 0) return null;
  const elapsedMs = saved.elapsedMs;
  if (!isFiniteNumber(elapsedMs) || elapsedMs < 0) return null;

  const ownsBike = saved.ownsBike;
  if (typeof ownsBike !== 'boolean') return null;
  const vehicle = saved.vehicle;
  if (!isVehicleKind(vehicle)) return null;
  if (vehicle === 'bike' && !ownsBike) return null;

  const landing = saved.landing;
  if (landing !== null && !isLanding(landing)) return null;

  const relocated = saved.relocated;
  const liftArrived = saved.liftArrived;
  if (typeof relocated !== 'boolean' || typeof liftArrived !== 'boolean') return null;
  if (landing === null && (relocated || liftArrived)) return null;

  const completedValue = saved.completed;
  if (!Array.isArray(completedValue)) return null;
  const completed = new Set<string>();
  for (const entry of completedValue) {
    if (typeof entry !== 'string') return null;
    const template = ORDER_BY_ID.get(entry);
    if (template === undefined || !template.oneShot) return null;
    completed.add(entry);
  }

  const parsedRun = saved.run === null ? null : parseRun(saved.run);
  if (saved.run !== null && parsedRun === null) return null;
  if (!restoreStageIsConsistent(stage, completed, landing, parsedRun === null ? null : parsedRun.phase)) {
    return null;
  }

  const state: ChapterState = {
    stage,
    credits,
    delivered,
    elapsedMs,
    ownsBike,
    vehicle,
    landing,
    relocated,
    liftArrived,
    completedOrderIds: completed,
    orders: [],
    selectedIds: [],
    selectedPlanId: null,
    run: null,
    lastDelivery: parseLastDelivery(saved.lastDelivery),
    notice: null,
  };

  if (stage === 'complete') {
    const finalId = [...FINAL_ORDER_IDS].find((id) => completed.has(id));
    if (finalId === undefined) return null;
    state.orders = [{ id: finalId, status: 'delivered' }];
    state.selectedIds = [];
    state.selectedPlanId = null;
    return state;
  }

  const pool = poolFor(stage, landing);
  const savedOrders = saved.orders;
  if (!Array.isArray(savedOrders)) return null;
  const statusById = new Map<string, ChapterOrder['status']>();
  for (const entry of savedOrders) {
    if (!isRecord(entry)) return null;
    const { id, status } = entry;
    if (typeof id !== 'string' || !isOrderStatus(status)) return null;
    if (statusById.has(id)) return null;
    statusById.set(id, status);
  }
  if (statusById.size !== pool.length) return null;
  for (const template of pool) {
    if (!statusById.has(template.id)) return null;
  }

  state.orders = pool.map((template) => ({
    id: template.id,
    status: statusById.get(template.id) ?? 'waiting',
  }));

  if (parsedRun !== null) {
    if (parsedRun.orderIds.length > (state.landing === null ? MAX_BATCH_STOPS : MAX_LIFT_ORDERS)) {
      return null;
    }
    for (const orderId of parsedRun.orderIds) {
      if (!state.orders.some((order) => order.id === orderId)) return null;
    }
    const plan = buildPlan({
      orderIds: parsedRun.orderIds,
      kind: parsedRun.planKind,
      vehicle: parsedRun.vehicle,
      landing: state.landing,
    });
    if (plan === null) return null;
    const legs = plan.legs;
    if (parsedRun.legIndex >= legs.length) return null;
    const leg = legs[parsedRun.legIndex];
    if (leg === undefined) return null;
    if (parsedRun.legElapsedMs > leg.durationMs + 1) return null;
    if (parsedRun.phase === 'transfer') {
      if (parsedRun.planKind !== 'lift' || leg.role !== 'last-mile') return null;
      if (parsedRun.legElapsedMs > 1) return null;
    } else if (parsedRun.phase === 'return') {
      if (leg.role !== 'return') return null;
    } else if (leg.role === 'return') {
      return null;
    }
    const liftPhaseReached =
      parsedRun.planKind === 'lift' && (parsedRun.phase === 'transfer' || leg.role === 'last-mile');
    for (const order of state.orders) {
      if (!parsedRun.orderIds.includes(order.id)) {
        if (order.status !== 'waiting') return null;
        continue;
      }
      if (order.status === 'waiting' || order.status === 'selected') {
        order.status = liftPhaseReached ? 'at-landing' : 'in-transit';
      }
    }
    state.selectedIds = [...parsedRun.orderIds];
    state.selectedPlanId = plan.id;
    state.run = {
      kind: parsedRun.planKind === 'lift' ? 'lift' : 'direct',
      planKind: parsedRun.planKind,
      orderIds: parsedRun.orderIds,
      vehicle: parsedRun.vehicle,
      legs,
      forwardLegCount: plan.forwardLegCount,
      legIndex: parsedRun.legIndex,
      legElapsedMs: parsedRun.legElapsedMs,
      phase: parsedRun.phase,
    };
    return state;
  }

  const selectedValue = saved.selected;
  if (!Array.isArray(selectedValue)) return null;
  const selected: string[] = [];
  for (const entry of selectedValue) {
    if (typeof entry !== 'string') return null;
    if (selected.includes(entry)) return null;
    selected.push(entry);
  }
  const maxSelection = state.landing === null ? MAX_BATCH_STOPS : MAX_LIFT_ORDERS;
  if (selected.length > maxSelection) return null;
  const selectedStops = new Set<string>();
  for (const orderId of selected) {
    const order = state.orders.find((candidate) => candidate.id === orderId);
    if (order === undefined || order.status !== 'selected') return null;
    const template = ORDER_BY_ID.get(orderId);
    if (template === undefined) return null;
    if (selectedStops.has(template.stopId)) return null;
    selectedStops.add(template.stopId);
  }
  for (const order of state.orders) {
    if (order.status === 'selected' && !selected.includes(order.id)) return null;
    if (order.status === 'in-transit' || order.status === 'at-landing' || order.status === 'delivered') {
      return null;
    }
  }
  state.selectedIds = selected;
  refreshPlanChoice(state);
  const savedPlanId = saved.selectedPlanId;
  if (
    typeof savedPlanId === 'string' &&
    currentPlanChoice(state).plans.some((plan) => plan.id === savedPlanId)
  ) {
    state.selectedPlanId = savedPlanId;
  }
  return state;
}

function serializeState(state: ChapterState): unknown {
  const savedOrders: SavedOrder[] = state.orders.map((order) => ({
    id: order.id,
    status: order.status,
  }));
  return {
    version: SAVE_VERSION,
    stage: state.stage,
    credits: state.credits,
    delivered: state.delivered,
    elapsedMs: state.elapsedMs,
    ownsBike: state.ownsBike,
    vehicle: state.vehicle,
    landing: state.landing,
    relocated: state.relocated,
    liftArrived: state.liftArrived,
    completed: [...state.completedOrderIds],
    orders: savedOrders,
    selected: [...state.selectedIds],
    selectedPlanId: state.selectedPlanId,
    run:
      state.run === null
        ? null
        : {
            kind: state.run.kind,
            planKind: state.run.planKind,
            orderIds: [...state.run.orderIds],
            vehicle: state.run.vehicle,
            phase: state.run.phase,
            legIndex: state.run.legIndex,
            legElapsedMs: state.run.legElapsedMs,
          },
    lastDelivery: state.lastDelivery,
  };
}

/* ------------------------------------------------------------------------- */
/* Public facade                                                             */
/* ------------------------------------------------------------------------- */

/**
 * Create the first-lift chapter. With a serialized record the chapter restores
 * exactly where it was; if the record cannot be validated a fresh shift starts
 * with a visible note instead of throwing.
 */
export function createChapterGame(saved?: unknown): ChapterGame {
  let state: ChapterState;
  if (saved === undefined) {
    state = createInitialState();
  } else {
    const restored = restoreState(saved);
    if (restored !== null) {
      state = restored;
    } else {
      state = createInitialState();
      state.notice = 'Saved progress could not be restored; started a fresh shift at the Harbour Depot.';
    }
  }

  let snapshot = buildSnapshot(state);

  function publish(): void {
    snapshot = buildSnapshot(state);
  }

  function setNotice(message: string): void {
    state.notice = message;
    publish();
  }

  function requireIdle(message: string): boolean {
    if (state.run !== null) {
      setNotice(message);
      return false;
    }
    return true;
  }

  function toggleOrder(orderId: string): void {
    if (state.stage === 'complete') {
      setNotice('The chapter is complete. Reset to play the chapter again.');
      return;
    }
    if (!requireIdle('One run at a time: wait for the delivery to return to the depot.')) return;
    const order = orderStateById(state, orderId);
    const template = ORDER_BY_ID.get(orderId);
    if (order === null || template === undefined) {
      setNotice(`Order "${orderId}" is not available right now.`);
      return;
    }
    const selectedIndex = state.selectedIds.indexOf(orderId);
    if (selectedIndex >= 0) {
      state.selectedIds.splice(selectedIndex, 1);
      order.status = 'waiting';
      refreshPlanChoice(state);
      state.notice = null;
      publish();
      return;
    }
    if (order.status !== 'waiting') {
      setNotice('That order is already being handled. Wait for it to reach its door.');
      return;
    }
    const maxStops = state.landing === null ? MAX_BATCH_STOPS : MAX_LIFT_ORDERS;
    if (state.selectedIds.length >= maxStops) {
      setNotice(
        maxStops === 1
          ? 'The lift carries one parcel at a time: dispatch the current lift order first.'
          : 'A batch can only carry two stops.',
      );
      return;
    }
    const duplicateStop = state.selectedIds.some((selectedId) => {
      const selected = ORDER_BY_ID.get(selectedId);
      return selected !== undefined && selected.stopId === template.stopId;
    });
    if (duplicateStop) {
      setNotice('A batch delivers two distinct stops; choose a different address.');
      return;
    }
    state.selectedIds.push(orderId);
    order.status = 'selected';
    refreshPlanChoice(state);
    state.notice = null;
    publish();
  }

  function reorder(): void {
    if (!requireIdle('The stop order is fixed until the run returns to the depot.')) return;
    if (state.stage === 'complete') {
      setNotice('The chapter is complete. Reset to play the chapter again.');
      return;
    }
    if (state.selectedIds.length !== 2) {
      setNotice('Select two stops before reordering the batch.');
      return;
    }
    const [first, second] = state.selectedIds;
    state.selectedIds = [second, first];
    refreshPlanChoice(state);
    state.notice = 'Batch stops reordered.';
    publish();
  }

  function choosePlan(previewId: string): void {
    if (!requireIdle('The route is fixed until the run returns to the depot.')) return;
    if (state.stage === 'complete') {
      setNotice('The chapter is complete. Reset to play the chapter again.');
      return;
    }
    const choice = currentPlanChoice(state);
    const plan = choice.plans.find((candidate) => candidate.id === previewId);
    if (plan === undefined) {
      setNotice(`Route option "${previewId}" is not available for this selection.`);
      return;
    }
    state.selectedPlanId = plan.id;
    state.notice = null;
    publish();
  }

  function placeLift(landing: Landing): void {
    if (!isLanding(landing)) {
      setNotice('Choose either the Market Square or the Upper Terrace landing.');
      return;
    }
    if (state.stage !== 'lift') {
      setNotice('The lift kit unlocks after the Market Square order.');
      return;
    }
    if (!requireIdle('Finish the current run before touching the lift.')) return;

    if (state.landing === null) {
      if (state.credits < LIFT_PRICE) {
        setNotice(
          `The lift kit costs ${LIFT_PRICE} credits and you have ${state.credits}. Serve another order first.`,
        );
        return;
      }
      state.credits -= LIFT_PRICE;
      state.landing = landing;
      state.relocated = false;
      state.liftArrived = false;
      state.selectedIds = [];
      state.selectedPlanId = null;
      rebuildOrderPool(state);
      state.notice = `Lift built to ${landingName(landing)}. Pick a final order: the Market Square landing wins on market doors, the Upper Terrace landing wins on terrace doors.`;
      publish();
      return;
    }

    if (state.landing === landing) {
      setNotice(`The lift already ends at ${landingName(landing)}. Pick a final order to dispatch.`);
      return;
    }
    if (canRelocateNow(state)) {
      state.landing = landing;
      state.relocated = true;
      refreshPlanChoice(state);
      state.notice = `Lift moved to ${landingName(landing)} for free. Its first parcel arrival will fix it in place.`;
      publish();
      return;
    }
    setNotice('The lift cannot move again after its first lift-assisted delivery has started.');
  }

  function dispatch(): void {
    if (state.stage === 'complete') {
      setNotice('The chapter is complete. Reset to play the chapter again.');
      return;
    }

    if (state.run !== null) {
      if (state.run.phase === 'transfer') {
        const run = state.run;
        for (const orderId of run.orderIds) setOrderStatus(state, orderId, 'in-transit');
        run.phase = 'travel';
        run.legElapsedMs = 0;
        state.notice = null;
        publish();
        return;
      }
      setNotice('One run at a time: the current delivery must return to the depot first.');
      return;
    }

    if (state.selectedIds.length === 0) {
      setNotice('Select an order before dispatching.');
      return;
    }
    const choice = currentPlanChoice(state);
    const plan = choice.selected;
    if (plan === null) {
      setNotice(
        state.landing !== null
          ? 'The lift carries one final order at a time: select a single order and dispatch again.'
          : 'No route is available for this selection with the current vehicle.',
      );
      return;
    }

    const run: RunState = {
      kind: plan.kind === 'lift' ? 'lift' : 'direct',
      planKind: plan.kind,
      orderIds: Object.freeze([...plan.orderIds]),
      vehicle: state.vehicle,
      legs: plan.legs,
      forwardLegCount: plan.forwardLegCount,
      legIndex: 0,
      legElapsedMs: 0,
      phase: 'travel',
    };
    for (const orderId of run.orderIds) setOrderStatus(state, orderId, 'in-transit');
    state.run = run;
    state.selectedPlanId = plan.id;
    state.notice = null;
    publish();
  }

  function buyBike(): void {
    if (state.ownsBike) {
      setNotice('The cargo bike is already in service. Use the vehicle switch to choose it.');
      return;
    }
    if (!requireIdle('Finish the current run before buying the cargo bike.')) return;
    if (state.stage === 'complete') {
      setNotice('The chapter is complete. Reset to play the chapter again.');
      return;
    }
    if (state.credits < BIKE_PRICE) {
      setNotice(`The cargo bike costs ${BIKE_PRICE} credits and you have ${state.credits}.`);
      return;
    }
    state.credits -= BIKE_PRICE;
    state.ownsBike = true;
    state.vehicle = 'bike';
    refreshPlanChoice(state);
    state.notice = `Cargo bike bought for ${BIKE_PRICE} credits: paved roads are 40% faster, but the bike cannot use the stairs.`;
    publish();
  }

  function useVehicle(vehicle: VehicleKind): void {
    if (!isVehicleKind(vehicle)) return;
    if (!requireIdle('The vehicle is committed until the run returns to the depot.')) return;
    if (vehicle === state.vehicle) {
      setNotice(`Already using the ${vehicle === 'bike' ? 'cargo bike' : 'handcart'}.`);
      return;
    }
    if (vehicle === 'bike' && !state.ownsBike) {
      setNotice(`Buy the cargo bike for ${BIKE_PRICE} credits before switching to it.`);
      return;
    }
    state.vehicle = vehicle;
    refreshPlanChoice(state);
    state.notice =
      vehicle === 'bike'
        ? 'Cargo bike in use: paved roads are 40% faster, but the bike cannot use the stairs.'
        : 'Handcart in use: the stairs shortcut is available again.';
    publish();
  }

  function tick(deltaMs: number): void {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) return;
    state.elapsedMs += deltaMs;
    if (state.run !== null) advanceRun(state, deltaMs);
    publish();
  }

  function reset(): void {
    state = createInitialState();
    publish();
  }

  return {
    snapshot: () => snapshot,
    tick,
    toggleOrder,
    reorder,
    selectDestination: (destinationId: string): void => {
      if (state.stage === 'complete') {
        setNotice('The chapter is complete. Reset to play the chapter again.');
        return;
      }
      if (state.run !== null) {
        setNotice('One run at a time: wait for the delivery to return to the depot.');
        return;
      }
      const order = state.orders.find((candidate) => candidate.id === destinationId);
      if (order !== undefined) {
        toggleOrder(destinationId);
        return;
      }
      const orderAtStop = state.orders.find((candidate) => {
        const template = ORDER_BY_ID.get(candidate.id);
        return template !== undefined && template.stopId === destinationId;
      });
      if (orderAtStop !== undefined) {
        toggleOrder(orderAtStop.id);
        return;
      }
      const landing =
        LANDING_BY_ID.get(destinationId as Landing) ??
        LANDING_BY_ANCHOR_ID.get(destinationId);
      if (landing !== undefined) {
        placeLift(landing.id);
        return;
      }
      if (STORE_BY_ID.has(destinationId as StopId)) {
        setNotice(`${storeNameFor(destinationId)} has no waiting order right now.`);
        return;
      }
      setNotice(`Unknown destination "${destinationId}".`);
    },
    choosePlan,
    dispatch,
    buyBike,
    useVehicle,
    placeLift,
    reset,
    serialize: () => serializeState(state),
  };
}
