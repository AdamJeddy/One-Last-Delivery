import { describe, expect, it } from 'vitest';
import {
  SHIFT_TOTAL_PARCELS,
  type DeliveryGame,
  type GameSnapshot,
  type Vec3,
} from '../shared/contract';
import { createDeliveryGame } from './index';
import {
  BIKE_TRAVEL_TIME_FACTOR,
  DEPOT_POSITION,
  ROUTE_BY_DESTINATION_ID,
  type AuthoredRoute,
} from './routes';

function requiredRoute(destinationId: string): AuthoredRoute {
  const route = ROUTE_BY_DESTINATION_ID.get(destinationId);
  if (route === undefined) {
    throw new Error(`Test references missing authored route for "${destinationId}".`);
  }
  return route;
}

const FISH_MARKET = requiredRoute('fish-market');
const LIGHTHOUSE = requiredRoute('lighthouse');

const FISH_PAYOUT = FISH_MARKET.payoutCredits;
const LIGHTHOUSE_PAYOUT = LIGHTHOUSE.payoutCredits;

function bikeTravelTimeMs(route: AuthoredRoute): number {
  return Math.round(route.route.travelTimeMs * BIKE_TRAVEL_TIME_FACTOR);
}

function finalPoint(route: AuthoredRoute): Vec3 {
  return route.route.points[route.route.points.length - 1];
}

function expectPositionClose(actual: Vec3, expected: Vec3, precision = 6): void {
  expect(actual.x).toBeCloseTo(expected.x, precision);
  expect(actual.y).toBeCloseTo(expected.y, precision);
  expect(actual.z).toBeCloseTo(expected.z, precision);
}

function advanceToArrival(game: DeliveryGame, stepMs = 100): GameSnapshot {
  let guard = 0;
  while (game.getSnapshot().cart.phase !== 'arrived') {
    game.tick(stepMs);
    guard += 1;
    if (guard > 10_000) {
      throw new Error('The cart never arrived.');
    }
  }
  return game.getSnapshot();
}

/** Select a destination, dispatch, and tick until the delivery is paid. */
function deliver(game: DeliveryGame, destinationId: string, stepMs = 100): GameSnapshot {
  const selection = game.selectDestination(destinationId);
  expect(selection.ok, `selecting ${destinationId}: ${selection.message}`).toBe(true);
  const dispatched = game.dispatch();
  expect(dispatched.ok, `dispatching to ${destinationId}: ${dispatched.message}`).toBe(true);
  return advanceToArrival(game, stepMs);
}

/** Sell a delivery then collect the next parcel, leaving the cart at the depot. */
function deliverAndCollect(game: DeliveryGame, destinationId: string): GameSnapshot {
  const arrived = deliver(game, destinationId);
  const collected = game.collect();
  expect(collected.ok, `collecting after ${destinationId}: ${collected.message}`).toBe(true);
  return arrived;
}

/** Deliver and collect the given parcels in order. */
function earnCredits(game: DeliveryGame, destinationIds: readonly string[]): void {
  for (const destinationId of destinationIds) {
    deliverAndCollect(game, destinationId);
  }
}

/** Play a whole eight-parcel shift, collecting after every delivery but the last. */
function completeShift(game: DeliveryGame, destinationIds: readonly string[]): GameSnapshot {
  if (destinationIds.length !== SHIFT_TOTAL_PARCELS) {
    throw new Error(`A shift needs ${SHIFT_TOTAL_PARCELS} destinations.`);
  }
  for (let index = 0; index < destinationIds.length; index += 1) {
    deliver(game, destinationIds[index]);
    if (index < destinationIds.length - 1) {
      const collected = game.collect();
      expect(collected.ok, `collecting after parcel ${index + 1}: ${collected.message}`).toBe(
        true,
      );
    }
  }
  return game.getSnapshot();
}

function destinationOf(snapshot: GameSnapshot, destinationId: string) {
  const match = snapshot.destinations.find((destination) => destination.id === destinationId);
  if (match === undefined) {
    throw new Error(`Snapshot is missing destination "${destinationId}".`);
  }
  return match;
}

function expectShiftInvariant(snapshot: GameSnapshot): void {
  expect(snapshot.parcelsAtDepot + snapshot.shift.delivered).toBe(snapshot.shift.total);
  expect(snapshot.shift.total).toBe(SHIFT_TOTAL_PARCELS);
}

function expectDeeplyFrozen(value: unknown): void {
  if (value === null || typeof value !== 'object') {
    return;
  }
  expect(Object.isFrozen(value)).toBe(true);
  for (const child of Object.values(value as Record<string, unknown>)) {
    expectDeeplyFrozen(child);
  }
}

function distanceToSegment(position: Vec3, from: Vec3, to: Vec3): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const lengthSquared = dx * dx + dy * dy + dz * dz;
  const t =
    lengthSquared === 0
      ? 0
      : Math.min(
          1,
          Math.max(
            0,
            ((position.x - from.x) * dx + (position.y - from.y) * dy + (position.z - from.z) * dz) /
              lengthSquared,
          ),
        );
  return Math.hypot(
    position.x - (from.x + dx * t),
    position.y - (from.y + dy * t),
    position.z - (from.z + dz * t),
  );
}

function distanceToPolyline(points: readonly Vec3[], position: Vec3): number {
  let nearest = Number.POSITIVE_INFINITY;
  for (let index = 0; index < points.length - 1; index += 1) {
    nearest = Math.min(nearest, distanceToSegment(position, points[index], points[index + 1]));
  }
  return nearest;
}

function expectedHeadingAtProgress(route: AuthoredRoute, progress01: number): number {
  const distance = progress01 * route.route.distanceM;
  for (let index = 0; index < route.segmentLengths.length; index += 1) {
    if (distance <= route.cumulativeDistances[index + 1]) {
      return route.segmentHeadingsRad[index];
    }
  }
  return route.segmentHeadingsRad[route.segmentHeadingsRad.length - 1];
}

describe('initial eight-parcel shift state', () => {
  it('starts with eight parcels, no credits, the handcart and a fresh shift block', () => {
    const game = createDeliveryGame();
    const snapshot = game.getSnapshot();

    expect(snapshot.credits).toBe(0);
    expect(snapshot.parcelsAtDepot).toBe(8);
    expect(snapshot.elapsedMs).toBe(0);
    expect(snapshot.cart.phase).toBe('idle');
    expectPositionClose(snapshot.cart.position, DEPOT_POSITION);
    expect(snapshot.cart.headingRad).toBe(0);
    expect(snapshot.cart.routeId).toBeNull();
    expect(snapshot.cart.progress01).toBe(0);
    expect(snapshot.selectedDestinationId).toBeNull();
    expect(snapshot.previewRoute).toBeNull();
    expect(snapshot.activeDelivery).toBeNull();
    expect(snapshot.lastDelivery).toBeNull();
    expect(snapshot.status.kind).toBe('idle');

    expect(snapshot.shift).toEqual({
      delivered: 0,
      total: 8,
      vehicle: 'handcart',
      bikeCost: 50,
      canBuyBike: false,
      canCollect: false,
      complete: false,
    });
    expectShiftInvariant(snapshot);

    expect(snapshot.destinations.map((destination) => destination.id)).toEqual([
      'fish-market',
      'lighthouse',
    ]);
    for (const destination of snapshot.destinations) {
      expect(destination.status).toBe('available');
      expect(destination.selectable).toBe(true);
      expect(destination.anchorId).toBe(destination.id);
      expect(destination.routeId).toBe(requiredRoute(destination.id).route.id);
    }
  });

  it('guides the first destination while keeping both stops selectable', () => {
    const game = createDeliveryGame();
    const snapshot = game.getSnapshot();

    expect(snapshot.status.kind).toBe('idle');
    expect(snapshot.status.headline).toMatch(/Parcel 1 of 8/);
    expect(snapshot.status.detail).toContain('Parcel 1 of 8');
    expect(snapshot.status.detail).toContain('Fish Market');
    expect(snapshot.status.detail).toContain('Lighthouse Point');
    expect(destinationOf(snapshot, 'fish-market').selectable).toBe(true);
    expect(destinationOf(snapshot, 'lighthouse').selectable).toBe(true);
  });
});

describe('destination preview', () => {
  it('previews an authored route without moving the cart or paying credits', () => {
    const game = createDeliveryGame();
    const result = game.selectDestination('fish-market');

    expect(result.ok).toBe(true);
    expect(result.rejection).toBeUndefined();

    const preview = game.getSnapshot();
    expect(preview.selectedDestinationId).toBe('fish-market');
    expect(preview.previewRoute?.id).toBe(FISH_MARKET.route.id);
    expect(preview.previewRoute?.destinationId).toBe('fish-market');
    expect(preview.previewRoute?.points).toEqual(FISH_MARKET.route.points);
    expect(preview.previewRoute?.travelTimeMs).toBe(FISH_MARKET.route.travelTimeMs);
    expect(preview.status.kind).toBe('preview');
    expect(preview.status.headline).toContain('Fish Market');
    expect(preview.status.detail).toContain('10.5');
    expect(preview.status.detail).toContain('handcart');
    expect(preview.credits).toBe(0);
    expect(preview.cart.phase).toBe('idle');
    expectPositionClose(preview.cart.position, DEPOT_POSITION);
    expect(preview.activeDelivery).toBeNull();
    expect(preview.shift.canCollect).toBe(false);

    game.tick(1_234);
    const afterTicking = game.getSnapshot();
    expect(afterTicking.elapsedMs).toBe(1_234);
    expect(afterTicking.cart.phase).toBe('idle');
    expectPositionClose(afterTicking.cart.position, DEPOT_POSITION);
    expect(afterTicking.cart.progress01).toBe(0);
    expect(afterTicking.credits).toBe(0);
    expect(afterTicking.status.kind).toBe('preview');
  });

  it('switches previews between destinations and clears the selection', () => {
    const game = createDeliveryGame();
    expect(game.selectDestination('fish-market').ok).toBe(true);
    expect(game.selectDestination('lighthouse').ok).toBe(true);

    const switched = game.getSnapshot();
    expect(switched.selectedDestinationId).toBe('lighthouse');
    expect(switched.previewRoute?.id).toBe(LIGHTHOUSE.route.id);
    expect(switched.previewRoute?.travelTimeMs).toBe(LIGHTHOUSE.route.travelTimeMs);
    expect(switched.status.detail).toContain('13.0');

    expect(game.selectDestination(null).ok).toBe(true);
    const cleared = game.getSnapshot();
    expect(cleared.selectedDestinationId).toBeNull();
    expect(cleared.previewRoute).toBeNull();
    expect(cleared.status.kind).toBe('idle');
  });

  it('rejects unknown destinations and leaves the preview untouched', () => {
    const game = createDeliveryGame();
    game.selectDestination('fish-market');
    const result = game.selectDestination('observatory');

    expect(result.ok).toBe(false);
    expect(result.rejection).toBe('unknown-destination');
    expect(game.getSnapshot().selectedDestinationId).toBe('fish-market');
    expect(game.getSnapshot().previewRoute?.id).toBe(FISH_MARKET.route.id);
  });

  it('cannot select another stop while the cart is awaiting collect', () => {
    const game = createDeliveryGame();
    deliver(game, 'fish-market');

    const result = game.selectDestination('lighthouse');
    expect(result.ok).toBe(false);
    expect(result.rejection).toBe('destination-not-selectable');
    const snapshot = game.getSnapshot();
    expect(snapshot.selectedDestinationId).toBeNull();
    expect(snapshot.previewRoute).toBeNull();
    expect(snapshot.cart.phase).toBe('arrived');
  });
});

describe('dispatch guards', () => {
  it('rejects dispatch until a destination is selected', () => {
    const game = createDeliveryGame();
    const result = game.dispatch();

    expect(result.ok).toBe(false);
    expect(result.rejection).toBe('no-destination-selected');
    const snapshot = game.getSnapshot();
    expect(snapshot.credits).toBe(0);
    expect(snapshot.activeDelivery).toBeNull();
    expect(snapshot.cart.phase).toBe('idle');
  });

  it('rejects a second dispatch while the cart is in transit and never pays early', () => {
    const game = createDeliveryGame();
    game.selectDestination('fish-market');
    expect(game.dispatch().ok).toBe(true);

    const afterDispatch = game.getSnapshot();
    expect(afterDispatch.cart.phase).toBe('en-route');
    expect(afterDispatch.activeDelivery?.route.id).toBe(FISH_MARKET.route.id);
    expect(afterDispatch.activeDelivery?.route.travelTimeMs).toBe(
      FISH_MARKET.route.travelTimeMs,
    );
    expect(afterDispatch.previewRoute).toBeNull();
    expect(afterDispatch.selectedDestinationId).toBeNull();
    expect(afterDispatch.credits).toBe(0);
    expect(afterDispatch.shift.canCollect).toBe(false);

    const secondAttempt = game.dispatch();
    expect(secondAttempt.ok).toBe(false);
    expect(secondAttempt.rejection).toBe('delivery-in-progress');
    expect(game.getSnapshot().credits).toBe(0);

    game.tick(2_000);
    const thirdAttempt = game.dispatch();
    expect(thirdAttempt.ok).toBe(false);
    expect(thirdAttempt.rejection).toBe('delivery-in-progress');
    expect(game.getSnapshot().credits).toBe(0);
    expect(game.getSnapshot().cart.phase).toBe('en-route');
  });

  it('rejects a destination change while a delivery is in progress', () => {
    const game = createDeliveryGame();
    game.selectDestination('fish-market');
    game.dispatch();

    const result = game.selectDestination('lighthouse');
    expect(result.ok).toBe(false);
    expect(result.rejection).toBe('delivery-in-progress');
    expect(game.getSnapshot().selectedDestinationId).toBeNull();
  });

  it('rejects dispatch after arrival until the cart is collected', () => {
    const game = createDeliveryGame();
    deliver(game, 'lighthouse');
    expect(game.getSnapshot().shift.canCollect).toBe(true);

    const result = game.dispatch();
    expect(result.ok).toBe(false);
    expect(result.rejection).toBe('cart-not-at-depot');
    const snapshot = game.getSnapshot();
    expect(snapshot.credits).toBe(LIGHTHOUSE_PAYOUT);
    expect(snapshot.shift.delivered).toBe(1);
    expect(snapshot.cart.phase).toBe('arrived');
  });

  it('reports in-transit status with percent, remaining seconds and the handcart', () => {
    const game = createDeliveryGame();
    game.selectDestination('lighthouse');
    game.dispatch();
    game.tick(LIGHTHOUSE.route.travelTimeMs / 2);

    const snapshot = game.getSnapshot();
    expect(snapshot.status.kind).toBe('in-transit');
    expect(snapshot.status.headline).toContain('Lighthouse Point');
    expect(snapshot.status.detail).toMatch(/\d+%/);
    expect(snapshot.status.detail).toContain('s to go');
    expect(snapshot.status.detail).toContain('handcart');
    expect(snapshot.activeDelivery?.progress01).toBeCloseTo(0.5, 9);
    expect(snapshot.cart.progress01).toBeCloseTo(0.5, 9);
  });
});

describe('delivery completion and pay-once guarantee', () => {
  it('pays exactly once when the cart reaches the lighthouse', () => {
    const game = createDeliveryGame();
    game.selectDestination('lighthouse');
    game.dispatch();

    game.tick(LIGHTHOUSE.route.travelTimeMs - 1);
    expect(game.getSnapshot().cart.phase).toBe('en-route');
    expect(game.getSnapshot().credits).toBe(0);

    game.tick(1);
    const snapshot = game.getSnapshot();
    expect(snapshot.cart.phase).toBe('arrived');
    expect(snapshot.credits).toBe(LIGHTHOUSE_PAYOUT);
    expect(snapshot.parcelsAtDepot).toBe(7);
    expect(snapshot.shift.delivered).toBe(1);
    expect(snapshot.shift.canCollect).toBe(true);
    expect(snapshot.shift.complete).toBe(false);
    expect(snapshot.activeDelivery).toBeNull();
    expect(snapshot.previewRoute).toBeNull();
    expect(snapshot.status.kind).toBe('delivered');
    expect(snapshot.lastDelivery).not.toBeNull();
    expect(snapshot.lastDelivery?.deliveryId).toBe('delivery-1');
    expect(snapshot.lastDelivery?.destinationId).toBe('lighthouse');
    expect(snapshot.lastDelivery?.destinationName).toBe('Lighthouse Point');
    expect(snapshot.lastDelivery?.routeId).toBe(LIGHTHOUSE.route.id);
    expect(snapshot.lastDelivery?.creditsEarned).toBe(LIGHTHOUSE_PAYOUT);
    expect(snapshot.lastDelivery?.completedAtMs).toBe(snapshot.elapsedMs);
    expect(snapshot.lastDelivery?.completedAtMs).toBe(LIGHTHOUSE.route.travelTimeMs);
    expectPositionClose(snapshot.cart.position, finalPoint(LIGHTHOUSE));
    expect(destinationOf(snapshot, 'lighthouse').status).toBe('delivered');
    expect(destinationOf(snapshot, 'fish-market').status).toBe('available');
    expect(destinationOf(snapshot, 'lighthouse').selectable).toBe(false);
    expect(destinationOf(snapshot, 'fish-market').selectable).toBe(false);
    expectShiftInvariant(snapshot);

    // Simulating on must never pay the same delivery again.
    game.tick(5_000);
    game.tick(5_000);
    const later = game.getSnapshot();
    expect(later.credits).toBe(LIGHTHOUSE_PAYOUT);
    expect(later.shift.delivered).toBe(1);
    expect(later.parcelsAtDepot).toBe(7);
    expect(later.lastDelivery?.deliveryId).toBe('delivery-1');
    expect(later.cart.phase).toBe('arrived');
  });

  it('completes a delivery in a single overshooting tick and pays once', () => {
    const game = createDeliveryGame();
    game.selectDestination('fish-market');
    game.dispatch();

    game.tick(FISH_MARKET.route.travelTimeMs * 3);
    const snapshot = game.getSnapshot();
    expect(snapshot.cart.phase).toBe('arrived');
    expect(snapshot.credits).toBe(FISH_PAYOUT);
    expect(snapshot.shift.delivered).toBe(1);
    expect(snapshot.parcelsAtDepot).toBe(7);
    expect(snapshot.lastDelivery?.creditsEarned).toBe(FISH_PAYOUT);
    expectPositionClose(snapshot.cart.position, finalPoint(FISH_MARKET));
    expectShiftInvariant(snapshot);
  });

  it('leaves the cart at the destination after arrival (no automatic return)', () => {
    const game = createDeliveryGame();
    deliver(game, 'fish-market');

    game.tick(10_000);
    const snapshot = game.getSnapshot();
    expect(snapshot.cart.phase).toBe('arrived');
    expect(snapshot.cart.progress01).toBe(1);
    expectPositionClose(snapshot.cart.position, finalPoint(FISH_MARKET));
    expect(snapshot.shift.canCollect).toBe(true);
  });

  it('tells the player to collect on the arrival status', () => {
    const game = createDeliveryGame();
    deliver(game, 'fish-market');
    const { status } = game.getSnapshot();

    expect(status.kind).toBe('delivered');
    expect(status.detail).toContain(`+${FISH_PAYOUT} credits`);
    expect(status.detail).toContain('delivered 1 of 8');
    expect(status.detail).toContain('Collect next parcel');
    expect(status.detail).toContain('handcart');
    expect(status.detail).toContain('returns to the depot immediately');
  });

  it('pays the same destination again on a repeated delivery', () => {
    const game = createDeliveryGame();
    deliverAndCollect(game, 'fish-market');
    const repeated = deliver(game, 'fish-market');

    expect(repeated.credits).toBe(FISH_PAYOUT * 2);
    expect(repeated.shift.delivered).toBe(2);
    expect(repeated.parcelsAtDepot).toBe(6);
    expect(repeated.lastDelivery?.deliveryId).toBe('delivery-2');
    expect(repeated.lastDelivery?.completedAtMs).toBe(FISH_MARKET.route.travelTimeMs * 2);
    expect(repeated.shift.canCollect).toBe(true);
    expectShiftInvariant(repeated);
  });
});

describe('collect loop', () => {
  it('returns the cart to the depot while keeping credits and the last delivery', () => {
    const game = createDeliveryGame();
    const arrived = deliver(game, 'lighthouse');
    expect(arrived.shift.canCollect).toBe(true);

    const collected = game.collect();
    expect(collected.ok).toBe(true);

    const snapshot = game.getSnapshot();
    expect(snapshot.cart.phase).toBe('idle');
    expectPositionClose(snapshot.cart.position, DEPOT_POSITION);
    expect(snapshot.cart.headingRad).toBe(0);
    expect(snapshot.cart.progress01).toBe(0);
    expect(snapshot.cart.routeId).toBeNull();
    expect(snapshot.credits).toBe(LIGHTHOUSE_PAYOUT);
    expect(snapshot.shift.delivered).toBe(1);
    expect(snapshot.shift.canCollect).toBe(false);
    expect(snapshot.lastDelivery?.deliveryId).toBe('delivery-1');
    expect(snapshot.activeDelivery).toBeNull();
    expect(snapshot.selectedDestinationId).toBeNull();
    expect(snapshot.status.kind).toBe('idle');
    expect(snapshot.status.headline).toMatch(/Parcel 2 of 8/);
    expect(snapshot.status.detail).toContain('Parcel 2 of 8');
    for (const destination of snapshot.destinations) {
      expect(destination.status).toBe('available');
      expect(destination.selectable).toBe(true);
    }
    expectShiftInvariant(snapshot);
  });

  it('is rejected before arrival and when the cart is already at the depot', () => {
    const fresh = createDeliveryGame();
    const atDepot = fresh.collect();
    expect(atDepot.ok).toBe(false);
    expect(atDepot.rejection).toBe('nothing-to-collect');

    fresh.selectDestination('fish-market');
    fresh.dispatch();
    fresh.tick(500);
    const inTransit = fresh.collect();
    expect(inTransit.ok).toBe(false);
    expect(inTransit.rejection).toBe('not-at-destination');
    expect(fresh.getSnapshot().credits).toBe(0);
    expect(fresh.getSnapshot().shift.delivered).toBe(0);
    expect(fresh.getSnapshot().cart.phase).toBe('en-route');
  });

  it('never changes credits when collecting', () => {
    const game = createDeliveryGame();
    const arrived = deliver(game, 'fish-market');
    const creditsBefore = arrived.credits;

    game.collect();
    expect(game.getSnapshot().credits).toBe(creditsBefore);

    game.tick(2_000);
    expect(game.getSnapshot().credits).toBe(creditsBefore);
    expect(game.getSnapshot().shift.delivered).toBe(1);
  });

  it('runs a full mixed eight-parcel shift through the collect loop', () => {
    const game = createDeliveryGame();
    const route = [
      'fish-market',
      'lighthouse',
      'lighthouse',
      'fish-market',
      'lighthouse',
      'fish-market',
      'fish-market',
      'lighthouse',
    ];
    let expectedCredits = 0;

    for (let index = 0; index < route.length; index += 1) {
      const destinationId = route[index];
      const authoredRoute = requiredRoute(destinationId);
      const deliveredSoFar = index + 1;
      const arrived = deliver(game, destinationId);
      expectedCredits += authoredRoute.payoutCredits;

      expect(arrived.credits).toBe(expectedCredits);
      expect(arrived.shift.delivered).toBe(deliveredSoFar);
      expect(arrived.parcelsAtDepot).toBe(SHIFT_TOTAL_PARCELS - deliveredSoFar);
      expect(arrived.cart.phase).toBe('arrived');
      expectShiftInvariant(arrived);

      if (deliveredSoFar === SHIFT_TOTAL_PARCELS) {
        expect(arrived.shift.complete).toBe(true);
        expect(arrived.shift.canCollect).toBe(false);
        expect(arrived.status.kind).toBe('complete');
        expect(destinationOf(arrived, destinationId).status).toBe('closed');
        break;
      }

      expect(destinationOf(arrived, destinationId).status).toBe('delivered');
      expect(arrived.shift.complete).toBe(false);
      expect(arrived.shift.canCollect).toBe(true);
      expect(arrived.status.kind).toBe('delivered');

      const collected = game.collect();
      expect(collected.ok).toBe(true);
      const idle = game.getSnapshot();
      expect(idle.cart.phase).toBe('idle');
      expect(idle.parcelsAtDepot).toBe(SHIFT_TOTAL_PARCELS - deliveredSoFar);
      expect(idle.shift.delivered).toBe(deliveredSoFar);
      expect(idle.credits).toBe(expectedCredits);
      expect(idle.status.kind).toBe('idle');
      expect(idle.status.headline).toMatch(
        new RegExp(`Parcel ${deliveredSoFar + 1} of ${SHIFT_TOTAL_PARCELS}`),
      );
      for (const destination of idle.destinations) {
        expect(destination.status).toBe('available');
        expect(destination.selectable).toBe(true);
      }
      expectShiftInvariant(idle);
    }

    const complete = game.getSnapshot();
    expect(complete.shift.complete).toBe(true);
    expect(complete.shift.delivered).toBe(SHIFT_TOTAL_PARCELS);
    expect(complete.parcelsAtDepot).toBe(0);
    expect(complete.credits).toBe(expectedCredits);
    expect(complete.status.kind).toBe('complete');
    expect(complete.status.headline).toContain('all 8 parcels');
    expect(complete.status.detail).toContain('Start another shift');
    for (const destination of complete.destinations) {
      expect(destination.status).toBe('closed');
      expect(destination.selectable).toBe(false);
    }
    expectShiftInvariant(complete);
  });

  it('runs a full repeated-destination shift', () => {
    const game = createDeliveryGame();
    for (let index = 0; index < SHIFT_TOTAL_PARCELS; index += 1) {
      const arrived = deliver(game, 'fish-market');
      expect(arrived.shift.delivered).toBe(index + 1);
      if (index < SHIFT_TOTAL_PARCELS - 1) {
        expect(game.collect().ok).toBe(true);
      }
    }

    const complete = game.getSnapshot();
    expect(complete.shift.complete).toBe(true);
    expect(complete.shift.delivered).toBe(8);
    expect(complete.credits).toBe(FISH_PAYOUT * SHIFT_TOTAL_PARCELS);
    expect(complete.parcelsAtDepot).toBe(0);
    expect(complete.lastDelivery?.deliveryId).toBe('delivery-8');
  });

  it('rejects collect after the shift is complete', () => {
    const game = createDeliveryGame();
    const complete = completeShift(game, [
      'fish-market',
      'lighthouse',
      'fish-market',
      'lighthouse',
      'fish-market',
      'lighthouse',
      'fish-market',
      'lighthouse',
    ]);
    expect(complete.shift.complete).toBe(true);
    expect(complete.cart.phase).toBe('arrived');

    const result = game.collect();
    expect(result.ok).toBe(false);
    expect(result.rejection).toBe('shift-complete');
    const snapshot = game.getSnapshot();
    expect(snapshot.shift.delivered).toBe(8);
    expect(snapshot.credits).toBe(200);
    expect(snapshot.cart.phase).toBe('arrived');
  });

  it('rejects every action except reset once the shift is complete', () => {
    const game = createDeliveryGame();
    const complete = completeShift(game, [
      'fish-market',
      'fish-market',
      'fish-market',
      'fish-market',
      'fish-market',
      'fish-market',
      'fish-market',
      'fish-market',
    ]);
    expect(complete.shift.complete).toBe(true);
    const creditsBefore = complete.credits;

    const selection = game.selectDestination('fish-market');
    expect(selection.ok).toBe(false);
    expect(selection.rejection).toBe('shift-complete');

    const cleared = game.selectDestination(null);
    expect(cleared.ok).toBe(false);
    expect(cleared.rejection).toBe('shift-complete');

    const dispatch = game.dispatch();
    expect(dispatch.ok).toBe(false);
    expect(dispatch.rejection).toBe('shift-complete');

    // buyBike's documented guard order checks the parked cart before completion.
    const bike = game.buyBike();
    expect(bike.ok).toBe(false);
    expect(bike.rejection).toBe('cart-not-at-depot');

    const collect = game.collect();
    expect(collect.ok).toBe(false);
    expect(collect.rejection).toBe('shift-complete');

    const after = game.getSnapshot();
    expect(after.shift.complete).toBe(true);
    expect(after.credits).toBe(creditsBefore);
    expect(after.shift.delivered).toBe(8);

    game.reset();
    const reset = game.getSnapshot();
    expect(reset.shift.complete).toBe(false);
    expect(reset.shift.delivered).toBe(0);
    expect(reset.parcelsAtDepot).toBe(8);
    expect(reset.credits).toBe(0);
    expect(reset.cart.phase).toBe('idle');
  });
});

describe('tick is the only time source', () => {
  it('ignores negative, zero and non-finite deltas', () => {
    const game = createDeliveryGame();
    game.selectDestination('fish-market');
    game.dispatch();

    for (const delta of [-1_000, 0, Number.NaN, Number.POSITIVE_INFINITY]) {
      game.tick(delta);
    }
    const snapshot = game.getSnapshot();
    expect(snapshot.elapsedMs).toBe(0);
    expect(snapshot.cart.phase).toBe('en-route');
    expect(snapshot.cart.progress01).toBe(0);
    expectPositionClose(snapshot.cart.position, DEPOT_POSITION);
    expect(snapshot.credits).toBe(0);
  });

  it('moves the cart along the authored polyline and stops at the destination anchor', () => {
    const game = createDeliveryGame();
    game.selectDestination('lighthouse');
    game.dispatch();

    let previousProgress = 0;
    let guard = 0;
    while (game.getSnapshot().cart.phase === 'en-route') {
      game.tick(250);
      guard += 1;
      if (guard > 10_000) {
        throw new Error('The cart never arrived.');
      }

      const snapshot = game.getSnapshot();
      if (snapshot.cart.phase !== 'en-route') {
        break;
      }
      expect(snapshot.cart.progress01).toBeGreaterThanOrEqual(previousProgress);
      previousProgress = snapshot.cart.progress01;
      expect(snapshot.cart.routeId).toBe(LIGHTHOUSE.route.id);
      expect(distanceToPolyline(LIGHTHOUSE.route.points, snapshot.cart.position)).toBeLessThan(
        1e-6,
      );
      if (snapshot.cart.progress01 > 0) {
        expect(snapshot.cart.headingRad).toBeCloseTo(
          expectedHeadingAtProgress(LIGHTHOUSE, snapshot.cart.progress01),
          6,
        );
      }
    }

    const arrived = game.getSnapshot();
    expect(arrived.cart.phase).toBe('arrived');
    expectPositionClose(arrived.cart.position, finalPoint(LIGHTHOUSE));
    expect(arrived.cart.progress01).toBe(1);
    expect(arrived.credits).toBe(LIGHTHOUSE_PAYOUT);
  });
});

describe('cargo bike upgrade', () => {
  it('rejects the purchase until the player has 50 credits', () => {
    const game = createDeliveryGame();

    const atStart = game.buyBike();
    expect(atStart.ok).toBe(false);
    expect(atStart.rejection).toBe('insufficient-credits');
    expect(game.getSnapshot().shift.canBuyBike).toBe(false);
    expect(game.getSnapshot().shift.vehicle).toBe('handcart');
    expect(game.getSnapshot().credits).toBe(0);

    deliverAndCollect(game, 'fish-market');
    expect(game.getSnapshot().credits).toBe(FISH_PAYOUT);
    const atTwenty = game.buyBike();
    expect(atTwenty.ok).toBe(false);
    expect(atTwenty.rejection).toBe('insufficient-credits');
    expect(game.getSnapshot().shift.canBuyBike).toBe(false);
    expect(game.getSnapshot().credits).toBe(FISH_PAYOUT);

    deliverAndCollect(game, 'fish-market');
    expect(game.getSnapshot().credits).toBe(FISH_PAYOUT * 2);
    expect(game.buyBike().rejection).toBe('insufficient-credits');

    deliverAndCollect(game, 'lighthouse');
    expect(game.getSnapshot().credits).toBe(FISH_PAYOUT * 2 + LIGHTHOUSE_PAYOUT);
    expect(game.getSnapshot().shift.canBuyBike).toBe(true);
    const purchase = game.buyBike();
    expect(purchase.ok).toBe(true);
    expect(purchase.message).toContain('40% faster');
  });

  it('is rejected while the cart is on a delivery or away from the depot', () => {
    const game = createDeliveryGame();
    earnCredits(game, ['fish-market', 'fish-market', 'fish-market']);
    expect(game.getSnapshot().credits).toBe(60);

    game.selectDestination('lighthouse');
    game.dispatch();
    const duringDelivery = game.buyBike();
    expect(duringDelivery.ok).toBe(false);
    expect(duringDelivery.rejection).toBe('delivery-in-progress');
    expect(game.getSnapshot().credits).toBe(60);
    expect(game.getSnapshot().shift.vehicle).toBe('handcart');

    advanceToArrival(game);
    const atDestination = game.buyBike();
    expect(atDestination.ok).toBe(false);
    expect(atDestination.rejection).toBe('cart-not-at-depot');
    expect(game.getSnapshot().shift.canBuyBike).toBe(false);

    game.collect();
    expect(game.getSnapshot().shift.canBuyBike).toBe(true);
  });

  it('allows the purchase at exactly 50 credits', () => {
    const game = createDeliveryGame();
    earnCredits(game, ['fish-market', 'lighthouse']);
    expect(game.getSnapshot().credits).toBe(50);
    expect(game.getSnapshot().shift.canBuyBike).toBe(true);

    expect(game.buyBike().ok).toBe(true);
    const bought = game.getSnapshot();
    expect(bought.credits).toBe(0);
    expect(bought.shift.vehicle).toBe('bike');
    expect(bought.shift.canBuyBike).toBe(false);
  });

  it('buys exactly once for 50 credits and flips the vehicle', () => {
    const game = createDeliveryGame();
    earnCredits(game, ['fish-market', 'fish-market', 'lighthouse']);
    expect(game.getSnapshot().credits).toBe(70);
    expect(game.getSnapshot().shift.canBuyBike).toBe(true);

    const purchase = game.buyBike();
    expect(purchase.ok).toBe(true);
    const bought = game.getSnapshot();
    expect(bought.credits).toBe(20);
    expect(bought.shift.vehicle).toBe('bike');
    expect(bought.shift.bikeCost).toBe(50);
    expect(bought.shift.canBuyBike).toBe(false);
    expect(bought.status.kind).toBe('idle');
    expect(bought.status.detail).toContain('40% faster');
    expect(bought.status.detail).toContain('same payouts');

    const second = game.buyBike();
    expect(second.ok).toBe(false);
    expect(second.rejection).toBe('already-has-bike');
    expect(game.getSnapshot().credits).toBe(20);
    expect(game.getSnapshot().shift.vehicle).toBe('bike');
  });

  it('exposes the 0.6x bike travel time in the preview and active delivery', () => {
    const game = createDeliveryGame();
    earnCredits(game, ['lighthouse', 'lighthouse']);
    expect(game.getSnapshot().credits).toBe(60);
    expect(game.buyBike().ok).toBe(true);

    expect(game.selectDestination('fish-market').ok).toBe(true);
    const preview = game.getSnapshot();
    expect(preview.previewRoute?.travelTimeMs).toBe(6_300);
    expect(preview.previewRoute?.travelTimeMs).toBe(bikeTravelTimeMs(FISH_MARKET));
    expect(preview.previewRoute?.distanceM).toBe(FISH_MARKET.route.distanceM);
    expect(preview.status.detail).toContain('6.3');
    expect(preview.status.detail).toContain('cargo bike');

    expect(game.dispatch().ok).toBe(true);
    const dispatched = game.getSnapshot();
    expect(dispatched.activeDelivery?.route.travelTimeMs).toBe(6_300);
    expect(dispatched.activeDelivery?.route.distanceM).toBe(FISH_MARKET.route.distanceM);

    game.tick(3_150);
    expect(game.getSnapshot().activeDelivery?.progress01).toBeCloseTo(0.5, 9);
    expect(game.getSnapshot().cart.progress01).toBeCloseTo(0.5, 9);

    game.tick(3_149);
    expect(game.getSnapshot().cart.phase).toBe('en-route');
    expect(game.getSnapshot().credits).toBe(10);

    game.tick(1);
    const arrived = game.getSnapshot();
    expect(arrived.cart.phase).toBe('arrived');
    expect(arrived.credits).toBe(10 + FISH_PAYOUT);
    expect(arrived.lastDelivery?.creditsEarned).toBe(FISH_PAYOUT);
    expect(arrived.lastDelivery?.completedAtMs).toBe(
      LIGHTHOUSE.route.travelTimeMs * 2 + 6_300,
    );
    expect(arrived.shift.delivered).toBe(3);
  });

  it('uses 7800 ms for the lighthouse route with the bike', () => {
    const game = createDeliveryGame();
    earnCredits(game, ['lighthouse', 'lighthouse']);
    expect(game.buyBike().ok).toBe(true);

    game.selectDestination('lighthouse');
    const preview = game.getSnapshot();
    expect(preview.previewRoute?.travelTimeMs).toBe(7_800);
    expect(travelTimeBikeRatio(LIGHTHOUSE)).toBeCloseTo(0.6, 12);

    game.dispatch();
    game.tick(7_799);
    expect(game.getSnapshot().cart.phase).toBe('en-route');
    game.tick(1);
    expect(game.getSnapshot().cart.phase).toBe('arrived');
    expect(game.getSnapshot().lastDelivery?.destinationId).toBe('lighthouse');
  });

  it('pays the same as the handcart and keeps both routes playable with the bike', () => {
    const game = createDeliveryGame();
    earnCredits(game, ['lighthouse', 'lighthouse']);
    game.buyBike();
    const creditsAfterPurchase = game.getSnapshot().credits;
    expect(creditsAfterPurchase).toBe(10);

    const fish = deliver(game, 'fish-market');
    expect(fish.credits).toBe(creditsAfterPurchase + FISH_PAYOUT);
    expect(fish.lastDelivery?.creditsEarned).toBe(FISH_PAYOUT);
    expect(game.collect().ok).toBe(true);

    const lighthouse = deliver(game, 'lighthouse');
    expect(lighthouse.credits).toBe(creditsAfterPurchase + FISH_PAYOUT + LIGHTHOUSE_PAYOUT);
    expect(lighthouse.lastDelivery?.creditsEarned).toBe(LIGHTHOUSE_PAYOUT);
    expect(lighthouse.activeDelivery).toBeNull();
    expect(lighthouse.shift.vehicle).toBe('bike');
    expect(lighthouse.shift.delivered).toBe(4);
    expectShiftInvariant(lighthouse);
  });

  it('completes a full eight-parcel shift with the bike', () => {
    const game = createDeliveryGame();
    earnCredits(game, ['fish-market', 'fish-market', 'lighthouse']);
    expect(game.getSnapshot().credits).toBe(70);
    expect(game.buyBike().ok).toBe(true);
    expect(game.getSnapshot().credits).toBe(20);

    const remaining = ['lighthouse', 'fish-market', 'lighthouse', 'fish-market', 'lighthouse'];
    let expectedCredits = 20;
    for (let index = 0; index < remaining.length; index += 1) {
      const destinationId = remaining[index];
      const authoredRoute = requiredRoute(destinationId);
      expect(game.selectDestination(destinationId).ok).toBe(true);
      expect(game.getSnapshot().previewRoute?.travelTimeMs).toBe(bikeTravelTimeMs(authoredRoute));
      expect(game.dispatch().ok).toBe(true);
      expect(game.getSnapshot().activeDelivery?.route.travelTimeMs).toBe(
        bikeTravelTimeMs(authoredRoute),
      );
      const arrived = advanceToArrival(game);
      expectedCredits += authoredRoute.payoutCredits;
      expect(arrived.credits).toBe(expectedCredits);
      expect(arrived.shift.vehicle).toBe('bike');
      expect(arrived.shift.delivered).toBe(4 + index);
      if (4 + index < SHIFT_TOTAL_PARCELS) {
        expect(game.collect().ok).toBe(true);
      }
    }

    const complete = game.getSnapshot();
    expect(complete.shift.complete).toBe(true);
    expect(complete.shift.delivered).toBe(8);
    expect(complete.parcelsAtDepot).toBe(0);
    expect(complete.credits).toBe(150);
    expect(complete.shift.canCollect).toBe(false);
    expect(complete.shift.canBuyBike).toBe(false);
    expect(complete.status.kind).toBe('complete');
    expectShiftInvariant(complete);
  });

  it('never offers the bike again after purchase or after the shift completes', () => {
    const game = createDeliveryGame();
    earnCredits(game, ['lighthouse', 'lighthouse']);
    expect(game.getSnapshot().shift.canBuyBike).toBe(true);
    expect(game.buyBike().ok).toBe(true);
    expect(game.getSnapshot().shift.canBuyBike).toBe(false);

    // Two parcels are already delivered; bring the remaining six home.
    for (let parcel = 0; parcel < 6; parcel += 1) {
      deliver(game, parcel % 2 === 0 ? 'fish-market' : 'lighthouse');
      if (parcel < 5) {
        expect(game.collect().ok).toBe(true);
      }
    }

    const complete = game.getSnapshot();
    expect(complete.shift.complete).toBe(true);
    expect(complete.shift.canBuyBike).toBe(false);
    expect(game.buyBike().rejection).toBe('already-has-bike');
  });
});

describe('snapshot and subscriber contract', () => {
  it('notifies subscribers after changing actions only and returns an unsubscribe hook', () => {
    const game = createDeliveryGame();
    const snapshots: GameSnapshot[] = [];
    const unsubscribe = game.subscribe((snapshot) => snapshots.push(snapshot));
    expect(snapshots).toHaveLength(0);

    // Rejected actions that do not change state must not notify.
    expect(game.dispatch().ok).toBe(false);
    expect(game.collect().ok).toBe(false);
    expect(game.buyBike().ok).toBe(false);
    expect(snapshots).toHaveLength(0);

    game.selectDestination('fish-market');
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].selectedDestinationId).toBe('fish-market');

    game.dispatch();
    expect(snapshots).toHaveLength(2);

    game.tick(500);
    expect(snapshots).toHaveLength(3);
    expect(snapshots[2].cart.phase).toBe('en-route');

    advanceToArrival(game);
    const beforeCollect = snapshots.length;
    game.collect();
    expect(snapshots).toHaveLength(beforeCollect + 1);
    expect(snapshots[snapshots.length - 1].cart.phase).toBe('idle');

    unsubscribe();
    game.tick(500);
    expect(snapshots).toHaveLength(beforeCollect + 1);
  });

  it('returns a stable snapshot until the next mutation', () => {
    const game = createDeliveryGame();
    const first = game.getSnapshot();
    expect(game.getSnapshot()).toBe(first);

    // Ignored ticks are not mutations.
    game.tick(0);
    game.tick(-16);
    game.tick(Number.NaN);
    expect(game.getSnapshot()).toBe(first);

    game.tick(16);
    const next = game.getSnapshot();
    expect(next).not.toBe(first);
    expect(next.elapsedMs).toBe(16);
  });

  it('deeply freezes snapshots, the shift block and nested route state', () => {
    const game = createDeliveryGame();
    game.selectDestination('lighthouse');
    expectDeeplyFrozen(game.getSnapshot());

    game.dispatch();
    game.tick(2_000);
    expectDeeplyFrozen(game.getSnapshot());

    advanceToArrival(game);
    const arrived = game.getSnapshot();
    expectDeeplyFrozen(arrived);
    expect(Object.isFrozen(arrived.shift)).toBe(true);
    expect(Object.isFrozen(arrived.destinations)).toBe(true);
    expect(Object.isFrozen(arrived.cart)).toBe(true);
    expect(Object.isFrozen(arrived.status)).toBe(true);
    expect(Object.isFrozen(arrived.world)).toBe(true);
    expect(Object.isFrozen(arrived.lastDelivery)).toBe(true);

    // Snapshots with the cargo bike also expose only frozen route views.
    const bikeGame = createDeliveryGame();
    for (const id of ['lighthouse', 'lighthouse']) {
      deliverAndCollect(bikeGame, id);
    }
    bikeGame.buyBike();
    bikeGame.selectDestination('fish-market');
    const bikePreview = bikeGame.getSnapshot();
    expectDeeplyFrozen(bikePreview);
    expect(Object.isFrozen(bikePreview.previewRoute)).toBe(true);
    expect(Object.isFrozen(bikePreview.previewRoute?.points)).toBe(true);

    bikeGame.dispatch();
    bikeGame.tick(1_000);
    const bikeActive = bikeGame.getSnapshot();
    expectDeeplyFrozen(bikeActive);
    expect(Object.isFrozen(bikeActive.activeDelivery)).toBe(true);
    expect(Object.isFrozen(bikeActive.activeDelivery?.route)).toBe(true);
    expect(Object.isFrozen(bikeActive.activeDelivery?.route.points)).toBe(true);
  });
});

describe('reset', () => {
  it('restores the full initial shift after progress and a bike purchase', () => {
    const game = createDeliveryGame();
    earnCredits(game, ['fish-market', 'fish-market', 'lighthouse']);
    expect(game.buyBike().ok).toBe(true);
    game.selectDestination('fish-market');
    game.dispatch();
    game.tick(1_000);
    expect(game.getSnapshot().shift.vehicle).toBe('bike');

    game.reset();
    const resetSnapshot = game.getSnapshot();
    expect(resetSnapshot.credits).toBe(0);
    expect(resetSnapshot.parcelsAtDepot).toBe(8);
    expect(resetSnapshot.shift).toEqual({
      delivered: 0,
      total: 8,
      vehicle: 'handcart',
      bikeCost: 50,
      canBuyBike: false,
      canCollect: false,
      complete: false,
    });
    expectShiftInvariant(resetSnapshot);
    expect(resetSnapshot.elapsedMs).toBe(0);
    expect(resetSnapshot.cart.phase).toBe('idle');
    expectPositionClose(resetSnapshot.cart.position, DEPOT_POSITION);
    expect(resetSnapshot.cart.headingRad).toBe(0);
    expect(resetSnapshot.cart.routeId).toBeNull();
    expect(resetSnapshot.cart.progress01).toBe(0);
    expect(resetSnapshot.selectedDestinationId).toBeNull();
    expect(resetSnapshot.previewRoute).toBeNull();
    expect(resetSnapshot.lastDelivery).toBeNull();
    expect(resetSnapshot.activeDelivery).toBeNull();
    expect(resetSnapshot.status.kind).toBe('idle');
    expect(resetSnapshot.status.headline).toMatch(/Parcel 1 of 8/);
    for (const destination of resetSnapshot.destinations) {
      expect(destination.status).toBe('available');
      expect(destination.selectable).toBe(true);
    }

    // A reset shift pays fresh deliveries with delivery ids from one again.
    const freshDelivery = deliver(game, 'fish-market');
    expect(freshDelivery.credits).toBe(FISH_PAYOUT);
    expect(freshDelivery.shift.delivered).toBe(1);
    expect(freshDelivery.lastDelivery?.deliveryId).toBe('delivery-1');
  });

  it('restarts a completed shift from parcel one', () => {
    const game = createDeliveryGame();
    const complete = completeShift(game, [
      'fish-market',
      'lighthouse',
      'fish-market',
      'lighthouse',
      'fish-market',
      'lighthouse',
      'fish-market',
      'lighthouse',
    ]);
    expect(complete.shift.complete).toBe(true);

    game.reset();
    const resetSnapshot = game.getSnapshot();
    expect(resetSnapshot.shift.complete).toBe(false);
    expect(resetSnapshot.shift.delivered).toBe(0);
    expect(resetSnapshot.shift.canCollect).toBe(false);
    expect(resetSnapshot.credits).toBe(0);
    expect(resetSnapshot.status.kind).toBe('idle');

    const freshDelivery = deliver(game, 'lighthouse');
    expect(freshDelivery.credits).toBe(LIGHTHOUSE_PAYOUT);
    expect(freshDelivery.shift.delivered).toBe(1);
    expect(freshDelivery.lastDelivery?.deliveryId).toBe('delivery-1');
  });
});

/** Ratio used to document the 40% faster cargo-bike rule in the tests. */
function travelTimeBikeRatio(route: AuthoredRoute): number {
  return bikeTravelTimeMs(route) / route.route.travelTimeMs;
}
