/**
 * One Last Delivery — milestone-2 shift simulation.
 *
 * `createDeliveryGame()` is the single simulation facade from
 * `src/shared/contract.ts`. Integration rules:
 * - `tick(deltaMs)` is the only time source. It advances `elapsedMs`, moves the
 *   cart along the selected authored polyline and completes deliveries. Nothing
 *   here reads the wall clock, so tests and the renderer are deterministic.
 * - `getSnapshot()` returns the same frozen object until the next mutation.
 *   Snapshots, the `shift` progress block and all nested arrays/objects are
 *   frozen because they are a read-only render, not mutable state.
 * - Cart heading follows the +Z-forward convention documented in `routes.ts`;
 *   the scene can apply `headingRad` directly to `rotation.y`.
 * - The shift is eight parcels across the two authored routes. Arrival pays the
 *   delivery exactly once and leaves the cart at the destination
 *   (`cart.phase === 'arrived'`, `shift.canCollect === true`). Only an explicit
 *   `collect()` returns the cart to the depot and opens the next parcel; it
 *   never changes credits.
 * - Pay-once guarantee: credits are credited in exactly one place
 *   (`completeDelivery`), only while a delivery is active, and the same step
 *   clears the active delivery. `dispatch()` is rejected while a delivery is
 *   active, while the cart is still at the destination, and after the shift is
 *   complete, so repeated dispatch calls cannot pay twice. Payment happens at
 *   arrival, never at dispatch time.
 * - The cargo bike is a one-time 50-credit upgrade bought only while the
 *   handcart is parked at the depot. It multiplies every authored travel time
 *   by 0.6 (about 40% faster) and keeps routes, payouts and access unchanged.
 */

import {
  defaultWorldLayout,
  SHIFT_TOTAL_PARCELS,
  type ActionResult,
  type ActionRejection,
  type CartPhase,
  type CartView,
  type DeliveryGame,
  type DeliverySummary,
  type DestinationStatus,
  type DestinationView,
  type GameSnapshot,
  type ShiftView,
  type StatusView,
  type Vec3,
  type VehicleKind,
  type WorldLayout,
} from '../shared/contract';
import {
  AUTHORED_ROUTES,
  DEPOT_POSITION,
  ROUTE_BY_DESTINATION_ID,
  routePoseAtDistance,
  routeViewForVehicle,
  travelTimeMsForVehicle,
  type AuthoredRoute,
} from './routes';
import {
  buildBikePurchasedStatus,
  buildCompleteStatus,
  buildDeliveredStatus,
  buildIdleStatus,
  buildInTransitStatus,
  buildPreviewStatus,
  vehicleLabel,
} from './status';

/** One-time cargo-bike upgrade price, in credits (exposed as `shift.bikeCost`). */
const BIKE_COST_CREDITS = 50;

/**
 * Parked cart heading in radians. Cart models face +Z; a parked cart therefore
 * faces +Z (south, towards the water) until it is dispatched.
 */
const CART_PARKED_HEADING_RAD = 0;

interface ActiveDeliveryState {
  readonly route: AuthoredRoute;
  readonly deliveryId: string;
  /** Travel time of this delivery for the vehicle it was dispatched with. */
  readonly travelTimeMs: number;
  travelElapsedMs: number;
}

interface SimulationState {
  credits: number;
  delivered: number;
  vehicle: VehicleKind;
  cartPhase: CartPhase;
  cartPosition: Vec3;
  cartHeadingRad: number;
  cartRouteId: string | null;
  cartProgress01: number;
  selectedDestinationId: string | null;
  activeDelivery: ActiveDeliveryState | null;
  lastDelivery: DeliverySummary | null;
  elapsedMs: number;
  nextDeliveryNumber: number;
  /** Short-lived HUD feedback status, e.g. a bike purchase result. */
  statusNotice: StatusView | null;
}

/** Frozen copy of the shared layout handed to every snapshot. */
const WORLD: WorldLayout = freezeWorldLayout(defaultWorldLayout());

function freezeWorldLayout(layout: WorldLayout): WorldLayout {
  const anchors = layout.anchors.map((anchor) =>
    Object.freeze({ ...anchor, position: Object.freeze({ ...anchor.position }) }),
  );
  return Object.freeze({ anchors: Object.freeze(anchors) });
}

function createInitialState(): SimulationState {
  return {
    credits: 0,
    delivered: 0,
    vehicle: 'handcart',
    cartPhase: 'idle',
    cartPosition: DEPOT_POSITION,
    cartHeadingRad: CART_PARKED_HEADING_RAD,
    cartRouteId: null,
    cartProgress01: 0,
    selectedDestinationId: null,
    activeDelivery: null,
    lastDelivery: null,
    elapsedMs: 0,
    nextDeliveryNumber: 1,
    statusNotice: null,
  };
}

/**
 * Create the eight-parcel shift. Each call returns an independent,
 * deterministic simulation instance with the handcart parked at the depot, no
 * credits, and all eight parcels waiting.
 */
export function createDeliveryGame(): DeliveryGame {
  let state = createInitialState();
  let snapshot = buildSnapshot(state);
  const listeners = new Set<(snapshot: GameSnapshot) => void>();

  function publish(): void {
    snapshot = buildSnapshot(state);
    for (const listener of [...listeners]) {
      listener(snapshot);
    }
  }

  function subscribe(listener: (snapshot: GameSnapshot) => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function selectDestination(destinationId: string | null): ActionResult {
    if (isShiftComplete(state)) {
      return rejected(
        'shift-complete',
        'The shift is complete. Start another shift to choose another destination.',
      );
    }
    if (destinationId === null) {
      if (state.selectedDestinationId === null) {
        return accepted('No destination selected.');
      }
      state.selectedDestinationId = null;
      state.statusNotice = null;
      publish();
      return accepted('Route preview cleared.');
    }
    if (state.activeDelivery !== null) {
      return rejected(
        'delivery-in-progress',
        `The ${vehicleLabel(state.vehicle)} is already on a delivery; wait for it to arrive before changing the route.`,
      );
    }

    const route = ROUTE_BY_DESTINATION_ID.get(destinationId);
    if (route === undefined) {
      return rejected('unknown-destination', `Unknown destination "${destinationId}".`);
    }
    if (!isDestinationSelectable(state, destinationId)) {
      if (state.cartPhase === 'arrived') {
        return rejected(
          'destination-not-selectable',
          'Collect the delivered parcel first: the cart must be back at the depot before it can choose the next destination.',
        );
      }
      return rejected(
        'destination-not-selectable',
        `${route.destinationName} is not accepting deliveries right now.`,
      );
    }
    if (state.selectedDestinationId === destinationId) {
      return accepted(`${route.destinationName} is already selected.`);
    }

    state.selectedDestinationId = destinationId;
    state.statusNotice = null;
    publish();
    return accepted(`Previewing the ${route.route.name} to ${route.destinationName}.`);
  }

  function dispatch(): ActionResult {
    if (isShiftComplete(state)) {
      return rejected('shift-complete', 'The shift is complete. Start another shift to dispatch again.');
    }
    if (state.activeDelivery !== null) {
      return rejected(
        'delivery-in-progress',
        `The ${vehicleLabel(state.vehicle)} is already carrying a parcel; it cannot be dispatched twice.`,
      );
    }
    if (state.cartPhase !== 'idle') {
      return rejected(
        'cart-not-at-depot',
        'Collect the delivered parcel first: the cart must be back at the depot before it can carry another one.',
      );
    }
    const destinationId = state.selectedDestinationId;
    if (destinationId === null) {
      return rejected(
        'no-destination-selected',
        'Choose a destination before dispatching the cart.',
      );
    }
    const route = ROUTE_BY_DESTINATION_ID.get(destinationId);
    if (route === undefined) {
      return rejected('unknown-destination', `Unknown destination "${destinationId}".`);
    }
    if (state.delivered >= SHIFT_TOTAL_PARCELS) {
      // Defensive: unreachable while `delivered` and `complete` stay in sync.
      return rejected('no-parcels', 'All parcels have been delivered.');
    }

    const startPose = routePoseAtDistance(route, 0);
    state.activeDelivery = {
      route,
      deliveryId: `delivery-${state.nextDeliveryNumber}`,
      travelTimeMs: travelTimeMsForVehicle(route, state.vehicle),
      travelElapsedMs: 0,
    };
    state.nextDeliveryNumber += 1;
    state.cartPhase = 'en-route';
    state.cartPosition = startPose.position;
    state.cartHeadingRad = startPose.headingRad;
    state.cartProgress01 = 0;
    state.cartRouteId = route.route.id;
    state.selectedDestinationId = null;
    state.statusNotice = null;
    publish();
    return accepted(`The ${vehicleLabel(state.vehicle)} is off to ${route.destinationName}.`);
  }

  function buyBike(): ActionResult {
    // Guard order is part of the design: a one-time upgrade, never during a
    // delivery, never with the cart away from the depot, never after the shift.
    if (state.vehicle === 'bike') {
      return rejected('already-has-bike', 'The cargo bike is already in service.');
    }
    if (state.activeDelivery !== null) {
      return rejected(
        'delivery-in-progress',
        `The handcart is still on a delivery; buy the cargo bike once it is parked at the depot.`,
      );
    }
    if (state.cartPhase !== 'idle') {
      return rejected(
        'cart-not-at-depot',
        'Collect the delivered parcel first: the handcart must be parked at the depot before it can be upgraded.',
      );
    }
    if (isShiftComplete(state)) {
      return rejected(
        'shift-complete',
        'The shift is complete. Start another shift to buy the cargo bike.',
      );
    }
    if (state.credits < BIKE_COST_CREDITS) {
      return rejected(
        'insufficient-credits',
        `The cargo bike costs ${BIKE_COST_CREDITS} credits and you have ${state.credits}.`,
      );
    }

    state.credits -= BIKE_COST_CREDITS;
    state.vehicle = 'bike';
    state.statusNotice = buildBikePurchasedStatus(BIKE_COST_CREDITS);
    publish();
    return accepted(
      'Cargo bike bought: every route is now about 40% faster, with the same payouts.',
    );
  }

  function collect(): ActionResult {
    if (isShiftComplete(state)) {
      return rejected(
        'shift-complete',
        'The shift is complete; there is no next parcel to collect. Start another shift to deliver again.',
      );
    }
    if (state.activeDelivery !== null) {
      return rejected(
        'not-at-destination',
        'The parcel is still being carried: collect only after the cart has reached the destination.',
      );
    }
    if (state.cartPhase !== 'arrived') {
      return rejected(
        'nothing-to-collect',
        'The cart is already parked at the depot with nothing to collect.',
      );
    }

    state.cartPhase = 'idle';
    state.cartPosition = DEPOT_POSITION;
    state.cartHeadingRad = CART_PARKED_HEADING_RAD;
    state.cartProgress01 = 0;
    state.cartRouteId = null;
    state.selectedDestinationId = null;
    state.statusNotice = null;
    publish();
    return accepted(
      `Picked up parcel ${state.delivered + 1} of ${SHIFT_TOTAL_PARCELS}; the cart is back at the depot.`,
    );
  }

  function tick(deltaMs: number): void {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) {
      return;
    }

    state.elapsedMs += deltaMs;
    const activeDelivery = state.activeDelivery;
    if (activeDelivery !== null) {
      activeDelivery.travelElapsedMs += deltaMs;
      if (activeDelivery.travelElapsedMs >= activeDelivery.travelTimeMs) {
        completeDelivery(activeDelivery, state);
      } else {
        syncCartWithActiveDelivery(activeDelivery, state);
      }
    }
    publish();
  }

  function reset(): void {
    state = createInitialState();
    publish();
  }

  return {
    getSnapshot: () => snapshot,
    subscribe,
    selectDestination,
    dispatch,
    buyBike,
    collect,
    tick,
    reset,
  };
}

/**
 * Finish the active delivery. This is the only place credits are credited; it
 * runs only from `tick` while a delivery is active and clears that delivery in
 * the same synchronous step, which is what makes payment exactly-once.
 */
function completeDelivery(activeDelivery: ActiveDeliveryState, state: SimulationState): void {
  const route = activeDelivery.route;
  const destinationPose = routePoseAtDistance(route, route.route.distanceM);

  state.activeDelivery = null;
  state.cartPhase = 'arrived';
  state.cartPosition = destinationPose.position;
  state.cartHeadingRad = destinationPose.headingRad;
  state.cartProgress01 = 1;
  state.cartRouteId = null;
  state.selectedDestinationId = null;
  state.statusNotice = null;

  state.credits += route.payoutCredits;
  state.delivered += 1;
  state.lastDelivery = Object.freeze({
    deliveryId: activeDelivery.deliveryId,
    destinationId: route.destinationId,
    destinationName: route.destinationName,
    routeId: route.route.id,
    creditsEarned: route.payoutCredits,
    completedAtMs: state.elapsedMs,
  });
}

/** Place the cart on the authored polyline for the current travel elapsed time. */
function syncCartWithActiveDelivery(
  activeDelivery: ActiveDeliveryState,
  state: SimulationState,
): void {
  const route = activeDelivery.route;
  const progress01 = clamp01(activeDelivery.travelElapsedMs / activeDelivery.travelTimeMs);
  const pose = routePoseAtDistance(route, progress01 * route.route.distanceM);
  state.cartPhase = 'en-route';
  state.cartPosition = pose.position;
  state.cartHeadingRad = pose.headingRad;
  state.cartProgress01 = pose.progress01;
  state.cartRouteId = route.route.id;
}

function buildSnapshot(state: SimulationState): GameSnapshot {
  const preview = resolvePreviewRoute(state);

  const activeDelivery =
    state.activeDelivery === null
      ? null
      : Object.freeze({
          route: routeViewForVehicle(state.activeDelivery.route, state.vehicle),
          progress01: clamp01(
            state.activeDelivery.travelElapsedMs / state.activeDelivery.travelTimeMs,
          ),
        });

  const cart: CartView = Object.freeze({
    phase: state.cartPhase,
    position: state.cartPosition,
    headingRad: state.cartHeadingRad,
    routeId: state.cartRouteId,
    progress01: state.cartProgress01,
  });

  const shift: ShiftView = Object.freeze({
    delivered: state.delivered,
    total: SHIFT_TOTAL_PARCELS,
    vehicle: state.vehicle,
    bikeCost: BIKE_COST_CREDITS,
    canBuyBike: canBuyBike(state),
    canCollect: canCollect(state),
    complete: isShiftComplete(state),
  });

  return Object.freeze({
    world: WORLD,
    credits: state.credits,
    parcelsAtDepot: parcelsAtDepot(state),
    cart,
    destinations: buildDestinationViews(state),
    selectedDestinationId: state.selectedDestinationId,
    previewRoute: preview === null ? null : routeViewForVehicle(preview, state.vehicle),
    activeDelivery,
    lastDelivery: state.lastDelivery,
    status: buildStatus(state, preview),
    shift,
    elapsedMs: state.elapsedMs,
  });
}

function resolvePreviewRoute(state: SimulationState): AuthoredRoute | null {
  if (state.selectedDestinationId === null) {
    return null;
  }
  return ROUTE_BY_DESTINATION_ID.get(state.selectedDestinationId) ?? null;
}

function buildDestinationViews(state: SimulationState): readonly DestinationView[] {
  const destinations = AUTHORED_ROUTES.map(
    (authoredRoute): DestinationView =>
      Object.freeze({
        id: authoredRoute.destinationId,
        name: authoredRoute.destinationName,
        anchorId: authoredRoute.destinationId,
        routeId: authoredRoute.route.id,
        status: destinationStatus(state, authoredRoute.destinationId),
        selectable: isDestinationSelectable(state, authoredRoute.destinationId),
      }),
  );
  return Object.freeze(destinations);
}

/**
 * Destination status while cart accounting is in progress:
 * - the stop of an active delivery reads `delivering`;
 * - after arrival only the delivered stop reads `delivered`, and it returns to
 *   `available` as soon as `collect()` puts the cart back at the depot;
 * - a completed shift closes every stop.
 */
function destinationStatus(state: SimulationState, destinationId: string): DestinationStatus {
  if (isShiftComplete(state)) {
    return 'closed';
  }
  const activeDelivery = state.activeDelivery;
  if (activeDelivery !== null) {
    return activeDelivery.route.destinationId === destinationId ? 'delivering' : 'available';
  }
  if (state.cartPhase === 'arrived' && state.lastDelivery !== null) {
    return state.lastDelivery.destinationId === destinationId ? 'delivered' : 'available';
  }
  return 'available';
}

function isDestinationSelectable(state: SimulationState, destinationId: string): boolean {
  if (isShiftComplete(state)) {
    return false;
  }
  if (state.activeDelivery !== null || state.cartPhase !== 'idle') {
    return false;
  }
  return destinationStatus(state, destinationId) === 'available';
}

function buildStatus(state: SimulationState, preview: AuthoredRoute | null): StatusView {
  const activeDelivery = state.activeDelivery;
  if (activeDelivery !== null) {
    return buildInTransitStatus({
      destinationName: activeDelivery.route.destinationName,
      routeName: activeDelivery.route.route.name,
      progress01: clamp01(activeDelivery.travelElapsedMs / activeDelivery.travelTimeMs),
      remainingMs: Math.max(0, activeDelivery.travelTimeMs - activeDelivery.travelElapsedMs),
      vehicle: state.vehicle,
    });
  }
  if (isShiftComplete(state)) {
    return buildCompleteStatus({ totalParcels: SHIFT_TOTAL_PARCELS, credits: state.credits });
  }
  if (state.cartPhase === 'arrived' && state.lastDelivery !== null) {
    return buildDeliveredStatus({
      summary: state.lastDelivery,
      delivered: state.delivered,
      totalParcels: SHIFT_TOTAL_PARCELS,
      vehicle: state.vehicle,
    });
  }
  if (state.statusNotice !== null) {
    return state.statusNotice;
  }
  if (preview !== null) {
    return buildPreviewStatus({
      destinationName: preview.destinationName,
      distanceM: preview.route.distanceM,
      travelTimeMs: travelTimeMsForVehicle(preview, state.vehicle),
      vehicle: state.vehicle,
    });
  }
  return buildIdleStatus({
    parcelNumber: state.delivered + 1,
    totalParcels: SHIFT_TOTAL_PARCELS,
  });
}

function parcelsAtDepot(state: SimulationState): number {
  return SHIFT_TOTAL_PARCELS - state.delivered;
}

function isShiftComplete(state: SimulationState): boolean {
  return state.delivered >= SHIFT_TOTAL_PARCELS;
}

/** Can the player press Collect right now? Arrived, with the shift still running. */
function canCollect(state: SimulationState): boolean {
  return state.cartPhase === 'arrived' && !isShiftComplete(state);
}

/**
 * Can the player buy the cargo bike right now? The handcart must be parked at
 * the depot (i.e. idle after a collect), the shift must still be running, and
 * the 50 credits must be available.
 */
function canBuyBike(state: SimulationState): boolean {
  return (
    state.vehicle === 'handcart' &&
    state.credits >= BIKE_COST_CREDITS &&
    state.cartPhase === 'idle' &&
    state.activeDelivery === null &&
    !isShiftComplete(state)
  );
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function accepted(message: string): ActionResult {
  return Object.freeze({ ok: true, message });
}

function rejected(rejection: ActionRejection, message: string): ActionResult {
  return Object.freeze({ ok: false, rejection, message });
}
