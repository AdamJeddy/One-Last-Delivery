/**
 * One Last Delivery — Milestone 2 shared contract (extend the playable shift).
 *
 * This file is the interface between:
 *   - the simulation (`src/simulation/`), which owns the route graph, the cart
 *     journey and delivery accounting;
 *   - the Three.js waterfront renderer (`src/scene/`), which only presents
 *     simulation state;
 *   - the DOM HUD and bootstrap (`src/ui/`, `src/main.ts`).
 *
 * OWNERSHIP: written and owned by the lead. The simulation and scene
 * implementers must not edit this file. If the contract has to change, message
 * the lead first so both sides move together.
 *
 * Coordinate system (Three.js, world units are metres):
 *   +X = east along the waterfront, +Z = south toward the water, +Y = up.
 *   The depot sits near the origin at y ~= 0.2. The hill rises to the north
 *   (-Z) up to the lighthouse. The camera looks at the town from the
 *   south-east, angled down overhead.
 *
 * Simulation guarantees for milestone 2:
 *   1. `getSnapshot()` always returns the current state and never exposes
 *      mutable internals: treat the returned object and its arrays as
 *      read-only.
 *   2. `selectDestination(id)` only previews an authored route. It does not
 *      move the cart or change credits. Both authored routes stay playable for
 *      the whole shift and a destination may be chosen again and again.
 *   3. `dispatch()` pays exactly once. A second dispatch (including a rapid
 *      double click) while the cart is moving is rejected and never pays
 *      again. Payment is applied when the cart reaches the destination.
 *   4. `tick(deltaMs)` is the only thing that advances time. The renderer and
 *      HUD never move the cart themselves; they read `snapshot.cart.position`
 *      and `snapshot.cart.headingRad` after each tick.
 *   5. Arrival does not move the cart back automatically: the snapshot reports
 *      `cart.phase === 'arrived'` and `shift.canCollect === true`. Only an
 *      explicit `collect()` returns the cart to the depot (immediately) and
 *      makes the next parcel available; it never changes credits.
 *   6. `buyBike()` is a one-time 50-credit purchase, allowed only while the
 *      handcart is parked at the depot. It makes the authored routes roughly
 *      40% faster (travel time x0.6) without changing payouts or route access.
 *   7. The shift is eight parcels on the two existing routes. It ends when
 *      `shift.delivered === shift.total`; from then on `shift.complete` is true
 *      and every action except `reset()` is rejected.
 *   8. `parcelsAtDepot` is the number of parcels still to deliver, so
 *      `parcelsAtDepot + shift.delivered === shift.total` at every snapshot.
 */

export const MILESTONE = 2 as const;

/** Shift size: eight parcels delivered across the two existing routes. */
export const SHIFT_TOTAL_PARCELS = 8 as const;

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export type AnchorKind = 'depot' | 'destination' | 'waypoint';

/** A point in the authored town layout. Scene markers are built from these. */
export interface WorldAnchor {
  readonly id: string;
  readonly name: string;
  readonly kind: AnchorKind;
  readonly position: Vec3;
}

export interface WorldLayout {
  readonly anchors: readonly WorldAnchor[];
}

/**
 * Authored milestone-1 waterfront layout. Both the route authoring (simulation)
 * and the environment markers (scene) are anchored to these positions, so the
 * visual markers and the authored route graph cannot drift apart.
 */
export const WORLD_ANCHORS: readonly WorldAnchor[] = [
  { id: 'depot', name: 'Harbour Depot', kind: 'depot', position: { x: 0, y: 0.2, z: 1.5 } },
  { id: 'quay-bend', name: 'Quay Bend', kind: 'waypoint', position: { x: -11, y: 0.2, z: 4.5 } },
  { id: 'fish-market', name: 'Fish Market', kind: 'destination', position: { x: -25, y: 0.45, z: 9 } },
  { id: 'promenade', name: 'Promenade', kind: 'waypoint', position: { x: 7, y: 0.25, z: -2 } },
  { id: 'hill-path', name: 'Hill Path', kind: 'waypoint', position: { x: 13, y: 1.9, z: -10 } },
  { id: 'lighthouse', name: 'Lighthouse Point', kind: 'destination', position: { x: 19, y: 5.2, z: -20 } },
];

export function defaultWorldLayout(): WorldLayout {
  return { anchors: WORLD_ANCHORS.map((anchor) => ({ ...anchor, position: { ...anchor.position } })) };
}

/** An authored polyline the handcart can follow. */
export interface RouteView {
  readonly id: string;
  readonly destinationId: string;
  readonly name: string;
  /** Ordered points from the depot to the destination (>= 2 points). */
  readonly points: readonly Vec3[];
  readonly distanceM: number;
  readonly travelTimeMs: number;
}

export type CartPhase = 'idle' | 'en-route' | 'arrived';

export interface CartView {
  readonly phase: CartPhase;
  readonly position: Vec3;
  /** Rotation around +Y for a model whose forward axis is +Z. */
  readonly headingRad: number;
  readonly routeId: string | null;
  /** 0..1 along the active route. */
  readonly progress01: number;
}

/** The only two vehicles in the shift. The scene swaps its 3D model on this. */
export type VehicleKind = 'handcart' | 'bike';

/**
 * Progress of the one playable shift (frozen interface).
 *
 * `canCollect`, `canBuyBike` and `complete` are action affordances: the HUD
 * enables/disables its Collect and Buy-bike actions from them instead of
 * duplicating simulation rules.
 */
export interface ShiftView {
  readonly delivered: number;
  readonly total: number;
  readonly vehicle: VehicleKind;
  readonly bikeCost: number;
  readonly canBuyBike: boolean;
  readonly canCollect: boolean;
  readonly complete: boolean;
}

export type DestinationStatus = 'available' | 'delivering' | 'delivered' | 'closed';

export interface DestinationView {
  readonly id: string;
  readonly name: string;
  /** Anchor id in `snapshot.world` used for the 3D marker. */
  readonly anchorId: string;
  readonly routeId: string | null;
  readonly status: DestinationStatus;
  readonly selectable: boolean;
}

export interface DeliverySummary {
  readonly deliveryId: string;
  readonly destinationId: string;
  readonly destinationName: string;
  readonly routeId: string;
  readonly creditsEarned: number;
  readonly completedAtMs: number;
}

export type DeliveryPhaseKind =
  | 'idle'
  | 'preview'
  | 'in-transit'
  | 'delivered'
  | 'complete'
  | 'no-parcels';

/** Human-readable status; the HUD renders it verbatim. */
export interface StatusView {
  readonly kind: DeliveryPhaseKind;
  readonly headline: string;
  readonly detail: string;
}

/**
 * Complete read-only render of the simulation for one frame.
 * Recreated on every state change; never mutate it.
 */
export interface GameSnapshot {
  readonly world: WorldLayout;
  readonly credits: number;
  /**
   * Parcels still to deliver. Invariant:
   * `parcelsAtDepot + shift.delivered === shift.total`.
   */
  readonly parcelsAtDepot: number;
  readonly cart: CartView;
  readonly destinations: readonly DestinationView[];
  readonly selectedDestinationId: string | null;
  /** Route authored for the selected destination; shown before dispatch. */
  readonly previewRoute: RouteView | null;
  /** Route of the delivery currently in progress, if any. */
  readonly activeDelivery: { readonly route: RouteView; readonly progress01: number } | null;
  readonly lastDelivery: DeliverySummary | null;
  readonly status: StatusView;
  /** Shift progress and the frozen action affordances the HUD renders. */
  readonly shift: ShiftView;
  /** Simulation time advanced by tick(); useful for tests and HUD detail. */
  readonly elapsedMs: number;
}

export type ActionRejection =
  | 'unknown-destination'
  | 'destination-not-selectable'
  | 'delivery-in-progress'
  | 'no-destination-selected'
  | 'no-parcels'
  | 'cart-not-at-depot'
  | 'already-has-bike'
  | 'insufficient-credits'
  | 'not-at-destination'
  | 'nothing-to-collect'
  | 'shift-complete';

export interface ActionResult {
  readonly ok: boolean;
  readonly rejection?: ActionRejection;
  readonly message: string;
}

/**
 * Simulation facade. `src/simulation/index.ts` exports
 * `createDeliveryGame(): DeliveryGame`.
 */
export interface DeliveryGame {
  getSnapshot(): GameSnapshot;
  /** Notifies after every state change. Does not fire immediately on subscribe. */
  subscribe(listener: (snapshot: GameSnapshot) => void): () => void;
  selectDestination(destinationId: string | null): ActionResult;
  /** Starts paying the delivery exactly once; see guarantees above. */
  dispatch(): ActionResult;
  /**
   * One-time cargo-bike upgrade. Rejected unless the cart is parked at the
   * depot, the bike has not been bought yet, and credits >= `shift.bikeCost`.
   */
  buyBike(): ActionResult;
  /**
   * Only valid after arrival (`shift.canCollect`). Returns the cart to the
   * depot immediately and picks up the next parcel; it never pays credits.
   */
  collect(): ActionResult;
  /** Advance simulation time. Negative deltas are ignored. */
  tick(deltaMs: number): void;
  reset(): void;
}
