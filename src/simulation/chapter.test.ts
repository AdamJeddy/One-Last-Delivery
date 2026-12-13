/**
 * Focused tests for the Phase 2 "First Lift" chapter simulation.
 *
 * These cover the handoff requirements in `docs/phase-2-uphill-demo.md`:
 * authored named orders, the two-stop quay batch, stairs vs paved routes,
 * stage-gate affordability with and without the cargo bike, both lift landings,
 * the explicit last-mile dispatch, pay-at-door accounting, the one free lift
 * relocation, and validated save/restore mid-leg and mid-transfer.
 */

import { describe, expect, it } from 'vitest';
import {
  BIKE_PRICE,
  CHAPTER_ANCHORS,
  LIFT_PRICE,
  STORES,
  type ChapterGame,
  type ChapterOrder,
  type ChapterSnapshot,
  type Landing,
} from '../shared/first-lift';
import type { Vec3 } from '../shared/contract';
import { createChapterGame } from './chapter';

/* ------------------------------------------------------------------------- */
/* Harness helpers                                                           */
/* ------------------------------------------------------------------------- */

const STEP_MS = 100;
const MAX_SCRIPT_MS = 240_000;

function waitingOrders(game: ChapterGame): ChapterOrder[] {
  return game.snapshot().orders.filter((order) => order.status === 'waiting');
}

function orderAtDistrict(game: ChapterGame, district: 'quay' | 'market' | 'terrace'): ChapterOrder | null {
  for (const order of waitingOrders(game)) {
    const store = STORES.find((candidate) => candidate.id === order.stopId);
    if (store?.district === district) return order;
  }
  return null;
}

function waitFor(
  game: ChapterGame,
  predicate: (snapshot: ChapterSnapshot) => boolean,
  label: string,
  maxMs = MAX_SCRIPT_MS,
): ChapterSnapshot {
  let elapsed = 0;
  while (elapsed < maxMs) {
    const snapshot = game.snapshot();
    if (predicate(snapshot)) return snapshot;
    game.tick(STEP_MS);
    elapsed += STEP_MS;
  }
  const snapshot = game.snapshot();
  throw new Error(
    `Timed out waiting for ${label} (stage=${snapshot.stage}, activity=${snapshot.activity}, credits=${snapshot.credits}, status=${snapshot.status}).`,
  );
}

function waitForIdle(game: ChapterGame): ChapterSnapshot {
  return waitFor(
    game,
    (snapshot) => snapshot.activity === 'idle' || snapshot.activity === 'complete',
    'idle-or-complete',
  );
}

function waitForTransfer(game: ChapterGame): ChapterSnapshot {
  return waitFor(game, (snapshot) => snapshot.activity === 'transfer', 'lift transfer', 30_000);
}

function waitForComplete(game: ChapterGame): ChapterSnapshot {
  return waitFor(game, (snapshot) => snapshot.activity === 'complete', 'chapter complete', 30_000);
}

function selectOrders(game: ChapterGame, orderIds: readonly string[]): void {
  for (const orderId of orderIds) {
    if (!game.snapshot().selected.includes(orderId)) game.toggleOrder(orderId);
  }
  expect([...game.snapshot().selected].sort()).toEqual([...orderIds].sort());
}

function dispatchWaiting(game: ChapterGame, count: number): ChapterOrder[] {
  const orders = waitingOrders(game).slice(0, count);
  expect(orders).toHaveLength(count);
  selectOrders(game, orders.map((order) => order.id));
  const snapshot = game.snapshot();
  expect(snapshot.previews.length).toBeGreaterThan(0);
  const plan = snapshot.previews.find((preview) => preview.id === snapshot.selectedPlanId) ?? snapshot.previews[0];
  game.choosePlan(plan.id);
  game.dispatch();
  expect(game.snapshot().activity).toBe('travel');
  return orders;
}

/** Run one direct (non-lift) trip and let the auto-return finish. */
function deliverTrip(game: ChapterGame, count: number): ChapterOrder[] {
  const orders = dispatchWaiting(game, count);
  waitForIdle(game);
  return orders;
}

function reachBatchStage(game: ChapterGame): void {
  expect(game.snapshot().stage).toBe('first-order');
  deliverTrip(game, 1);
  expect(game.snapshot().stage).toBe('batch');
  expect(game.snapshot().credits).toBe(20);
}

function reachMarketStage(game: ChapterGame): void {
  reachBatchStage(game);
  deliverTrip(game, 2);
  expect(game.snapshot().stage).toBe('market');
  expect(game.snapshot().credits).toBe(60);
}

function reachLiftStage(game: ChapterGame, options: { buyBike?: boolean } = {}): void {
  reachMarketStage(game);
  if (options.buyBike) {
    expect(game.snapshot().credits).toBeGreaterThanOrEqual(BIKE_PRICE);
    game.buyBike();
    expect(game.snapshot().ownsBike).toBe(true);
    expect(game.snapshot().vehicle).toBe('bike');
  }
  deliverTrip(game, 1);
  expect(game.snapshot().stage).toBe('lift');
}

function earnLiftKit(game: ChapterGame): void {
  for (let attempt = 0; attempt < 12 && !game.snapshot().liftReady; attempt += 1) {
    deliverTrip(game, 1);
  }
  expect(game.snapshot().liftReady).toBe(true);
  expect(game.snapshot().credits).toBeGreaterThanOrEqual(LIFT_PRICE);
}

function placeLiftForTesting(game: ChapterGame, landing: Landing): void {
  const creditsBefore = game.snapshot().credits;
  game.placeLift(landing);
  const snapshot = game.snapshot();
  expect(snapshot.landing).toBe(landing);
  expect(snapshot.credits).toBe(creditsBefore - LIFT_PRICE);
  expect(snapshot.stage).toBe('lift');
  expect(snapshot.orders.filter((order) => order.status === 'waiting')).toHaveLength(2);
}

function chooseLiftPreview(game: ChapterGame) {
  const preview = game.snapshot().previews.find((candidate) =>
    candidate.legs.some((leg) => leg.mode === 'lift'),
  );
  expect(preview).toBeDefined();
  if (!preview) throw new Error('No lift preview was offered for the selected order.');
  game.choosePlan(preview.id);
  return preview;
}

function finishThroughLift(game: ChapterGame, orderId: string): number {
  selectOrders(game, [orderId]);
  chooseLiftPreview(game);
  const creditsBefore = game.snapshot().credits;
  game.dispatch();
  expect(game.snapshot().activity).toBe('travel');
  waitForTransfer(game);
  expect(game.snapshot().credits).toBe(creditsBefore);
  game.dispatch();
  expect(game.snapshot().activity).toBe('travel');
  waitForComplete(game);
  expect(game.snapshot().stage).toBe('complete');
  return creditsBefore;
}

function cloneSave(game: ChapterGame): Record<string, unknown> {
  return JSON.parse(JSON.stringify(game.serialize())) as Record<string, unknown>;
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

function findAnchorPosition(anchorId: string): Vec3 {
  const anchor = CHAPTER_ANCHORS.find((candidate) => candidate.id === anchorId);
  if (anchor === undefined) throw new Error(`Test references missing anchor "${anchorId}".`);
  return anchor.position;
}

/* ------------------------------------------------------------------------- */
/* Fresh chapter and scene adapter                                           */
/* ------------------------------------------------------------------------- */

describe('first lift chapter bootstrap', () => {
  it('starts a fresh shift with the authored Fish Market order and scene world', () => {
    const game = createChapterGame();
    const snapshot = game.snapshot();

    expect(snapshot.stage).toBe('first-order');
    expect(snapshot.activity).toBe('idle');
    expect(snapshot.credits).toBe(0);
    expect(snapshot.delivered).toBe(0);
    expect(snapshot.elapsedMs).toBe(0);
    expect(snapshot.vehicle).toBe('handcart');
    expect(snapshot.ownsBike).toBe(false);
    expect(snapshot.landing).toBeNull();
    expect(snapshot.liftReady).toBe(false);
    expect(snapshot.canRelocate).toBe(false);
    expect(snapshot.landingOptions).toEqual([]);
    expect(snapshot.selected).toEqual([]);
    expect(snapshot.previews).toEqual([]);
    expect(snapshot.selectedPlanId).toBeNull();
    expect(snapshot.activeLeg).toBeNull();
    expect(snapshot.transferStop).toBeNull();
    expect(snapshot.progress).toBe(0);
    expect(snapshot.status.length).toBeGreaterThan(0);

    expect(snapshot.orders).toHaveLength(1);
    expect(snapshot.orders[0]).toMatchObject({
      id: 'first-fish-market',
      stopId: 'fish-market',
      payout: 20,
      status: 'waiting',
    });
    expect(snapshot.orders[0].name).toContain('Fish Market');

    // The GameSnapshot adapter exposes the whole authored world to the scene.
    const scene = snapshot.scene;
    expect(scene.world.anchors.map((anchor) => anchor.id)).toEqual(
      CHAPTER_ANCHORS.map((anchor) => anchor.id),
    );
    const destinationIds = scene.destinations.map((destination) => destination.id);
    for (const store of STORES) expect(destinationIds).toContain(store.id);
    expect(destinationIds).toContain('market-landing');
    expect(destinationIds).toContain('terrace-landing');
    expect(scene.cart.phase).toBe('idle');
    expect(scene.cart.position).toEqual(findAnchorPosition('depot'));
    expect(scene.shift.vehicle).toBe('handcart');
    expect(scene.shift.complete).toBe(false);
    expect(scene.elapsedMs).toBe(0);
  });

  it('advances only through tick() and keeps the scene cart on the authored leg', () => {
    const game = createChapterGame();
    game.toggleOrder('first-fish-market');
    const preview = game.snapshot().previews[0];
    expect(preview).toBeDefined();
    expect(preview.legs.length).toBeGreaterThanOrEqual(2);
    expect(preview.legs[0].from).toBe('depot');
    expect(preview.legs[0].to).toBe('fish-market');
    expect(preview.legs[preview.legs.length - 1].to).toBe('depot');

    game.choosePlan(preview.id);
    game.dispatch();
    expect(game.snapshot().activity).toBe('travel');
    expect(game.snapshot().previews).toEqual([]);

    game.tick(2_500);
    const mid = game.snapshot();
    expect(mid.elapsedMs).toBe(2_500);
    expect(mid.activeLeg).not.toBeNull();
    expect(mid.activeLeg?.mode).toBe('handcart');
    expect(mid.progress).toBeGreaterThan(0);
    expect(mid.progress).toBeLessThan(1);
    expect(mid.scene.previewRoute).toBeNull();
    expect(mid.scene.activeDelivery).not.toBeNull();
    expect(mid.scene.activeDelivery?.progress01).toBeGreaterThan(0);
    expect(mid.scene.activeDelivery?.progress01).toBeLessThan(1);
    expect(distanceToPolyline(mid.activeLeg?.points ?? [], mid.scene.cart.position)).toBeLessThan(1e-6);
    expect(mid.scene.status.kind).toBe('in-transit');
    expect(mid.scene.shift.vehicle).toBe(mid.vehicle);
    const sceneDestinations = new Map(mid.scene.destinations.map((entry) => [entry.id, entry]));
    expect(sceneDestinations.get('fish-market')?.status).toBe('delivering');
    expect(sceneDestinations.get('bakery')?.status).toBe('closed');

    // Negative deltas are ignored; the run ends with an automatic return.
    game.tick(-500);
    expect(game.snapshot().elapsedMs).toBe(2_500);
    waitForIdle(game);
    expect(game.snapshot().stage).toBe('batch');
    expect(game.snapshot().scene.cart.position).toEqual(findAnchorPosition('depot'));
  });
});

/* ------------------------------------------------------------------------- */
/* Authored order sequence and pay-at-door accounting                        */
/* ------------------------------------------------------------------------- */

describe('authored orders and pay at doors', () => {
  it('pays the first order only at its door and returns to the depot on its own', () => {
    const game = createChapterGame();
    game.toggleOrder('first-fish-market');
    const plan = game.snapshot().previews[0];
    game.choosePlan(plan.id);
    game.dispatch();

    expect(game.snapshot().activity).toBe('travel');
    expect(game.snapshot().credits).toBe(0);
    game.tick(1_000);
    expect(game.snapshot().credits).toBe(0);
    expect(game.snapshot().orders[0].status).toBe('in-transit');

    // A second dispatch during the run is rejected and never pays twice.
    game.dispatch();
    expect(game.snapshot().activity).toBe('travel');
    expect(game.snapshot().credits).toBe(0);

    const atDoor = waitFor(
      game,
      (snapshot) => snapshot.orders[0].status === 'delivered',
      'first door delivery',
      30_000,
    );
    expect(atDoor.credits).toBe(20);
    expect(atDoor.activity).toBe('return');
    expect(atDoor.delivered).toBe(1);

    waitForIdle(game);
    const idle = game.snapshot();
    expect(idle.stage).toBe('batch');
    expect(idle.selected).toEqual([]);
    expect(idle.orders.map((order) => order.status)).toEqual(['waiting', 'waiting']);
    expect(idle.scene.cart.position).toEqual(findAnchorPosition('depot'));

    // Dispatching with an empty selection is a no-op, never a payout.
    const credits = idle.credits;
    game.dispatch();
    expect(game.snapshot().credits).toBe(credits);
    expect(game.snapshot().activity).toBe('idle');
  });

  it('offers the two quay batch orders, previews the whole outing and pays once per door', () => {
    const game = createChapterGame();
    reachBatchStage(game);
    expect(game.snapshot().orders.map((order) => order.id)).toEqual([
      'batch-fish-market',
      'batch-chandlery',
    ]);

    const [fishOrder, chandleryOrder] = waitingOrders(game);
    selectOrders(game, [fishOrder.id, chandleryOrder.id]);
    const originalPlan = game.snapshot().previews[0];
    expect(game.snapshot().previews).toHaveLength(1);
    expect(originalPlan.payout).toBe(40);
    expect(originalPlan.legs).toHaveLength(3);
    expect(originalPlan.legs[0].to).toBe('fish-market');
    expect(originalPlan.legs[1].to).toBe('chandlery');
    expect(originalPlan.legs[2].to).toBe('depot');
    expect(originalPlan.durationMs).toBeGreaterThan(0);
    expect(originalPlan.distanceM).toBeGreaterThan(0);

    game.reorder();
    const reorderedPlan = game.snapshot().previews[0];
    expect(reorderedPlan.id).not.toBe(originalPlan.id);
    expect(reorderedPlan.legs[0].to).toBe('chandlery');
    expect(reorderedPlan.legs[1].to).toBe('fish-market');
    expect(game.snapshot().selected).toEqual([chandleryOrder.id, fishOrder.id]);

    game.choosePlan(reorderedPlan.id);
    game.dispatch();
    expect(game.snapshot().activity).toBe('travel');
    expect(game.snapshot().credits).toBe(20);

    waitFor(
      game,
      (snapshot) => snapshot.orders.filter((order) => order.status === 'delivered').length === 1,
      'first batch door',
      30_000,
    );
    expect(game.snapshot().credits).toBe(40);

    waitFor(
      game,
      (snapshot) => snapshot.orders.filter((order) => order.status === 'delivered').length === 2,
      'second batch door',
      30_000,
    );
    expect(game.snapshot().credits).toBe(60);
    expect(game.snapshot().activity).toBe('return');

    waitForIdle(game);
    const idle = game.snapshot();
    expect(idle.stage).toBe('market');
    expect(idle.credits).toBe(60);
    expect(idle.delivered).toBe(3);
    expect(idle.selected).toEqual([]);
    expect(idle.orders.map((order) => order.id)).toEqual(['market-bakery']);

    // No further payout after the run is finished.
    game.dispatch();
    expect(game.snapshot().credits).toBe(60);
  });

  it('keeps a one-stop batch run in the batch stage and respawns its orders', () => {
    const game = createChapterGame();
    reachBatchStage(game);
    deliverTrip(game, 1);
    const snapshot = game.snapshot();
    expect(snapshot.stage).toBe('batch');
    expect(snapshot.delivered).toBe(2);
    expect(snapshot.credits).toBe(40);
    expect(snapshot.orders.map((order) => order.status)).toEqual(['waiting', 'waiting']);
  });

  it('runs the authored sequence from first order to lift stage with named orders', () => {
    const game = createChapterGame();
    expect(game.snapshot().stage).toBe('first-order');
    deliverTrip(game, 1);
    expect(game.snapshot().stage).toBe('batch');
    deliverTrip(game, 2);
    expect(game.snapshot().stage).toBe('market');
    expect(game.snapshot().orders.map((order) => order.id)).toEqual(['market-bakery']);
    deliverTrip(game, 1);
    expect(game.snapshot().stage).toBe('lift');
    expect(game.snapshot().orders.map((order) => order.id)).toEqual([
      'earning-general-store',
      'earning-post-office',
    ]);
    // Earning orders are repeatable: the same authored id respawns after a door.
    const firstEarn = waitingOrders(game)[0];
    deliverTrip(game, 1);
    expect(game.snapshot().orders.map((order) => order.id)).toContain(firstEarn.id);
    expect(waitingOrders(game).length).toBe(2);
  });
});

/* ------------------------------------------------------------------------- */
/* Vehicle routes and the stair restriction                                  */
/* ------------------------------------------------------------------------- */

describe('stairs and paved route options', () => {
  it('offers the handcart both the stairs shortcut and the paved road to the market', () => {
    const game = createChapterGame();
    reachMarketStage(game);
    expect(game.snapshot().vehicle).toBe('handcart');
    const order = waitingOrders(game)[0];
    selectOrders(game, [order.id]);

    const previews = game.snapshot().previews;
    expect(previews).toHaveLength(2);
    const stairs = previews.find((preview) => preview.id.includes(':stairs:'));
    const paved = previews.find((preview) => preview.id.includes(':paved:'));
    expect(stairs).toBeDefined();
    expect(paved).toBeDefined();
    if (!stairs || !paved) throw new Error('Expected stair and paved previews.');
    expect(stairs.durationMs).toBeLessThan(paved.durationMs);
    expect(stairs.distanceM).toBeLessThan(paved.distanceM);
    expect(stairs.legs.every((leg) => leg.mode === 'handcart')).toBe(true);
    expect(game.snapshot().selectedPlanId).toBe(stairs.id);

    game.choosePlan(paved.id);
    expect(game.snapshot().selectedPlanId).toBe(paved.id);
  });

  it('forbids the cargo bike from using the stairs and keeps it on the paved road', () => {
    const game = createChapterGame();
    reachMarketStage(game);
    game.buyBike();
    expect(game.snapshot().credits).toBe(10);
    expect(game.snapshot().ownsBike).toBe(true);

    const order = waitingOrders(game)[0];
    selectOrders(game, [order.id]);
    const previews = game.snapshot().previews;
    expect(previews).toHaveLength(1);
    expect(previews.some((preview) => preview.id.includes(':stairs:'))).toBe(false);
    expect(previews[0].legs.every((leg) => leg.mode !== 'lift')).toBe(true);

    const selectedBefore = game.snapshot().selectedPlanId;
    game.choosePlan('plan:stairs:market-bakery');
    expect(game.snapshot().selectedPlanId).toBe(selectedBefore);

    // The handcart (with stairs) is still available after the purchase.
    game.useVehicle('handcart');
    expect(game.snapshot().vehicle).toBe('handcart');
    expect(game.snapshot().previews.some((preview) => preview.id.includes(':stairs:'))).toBe(true);
    game.useVehicle('bike');
    expect(game.snapshot().vehicle).toBe('bike');

    game.dispatch();
    expect(game.snapshot().activeLeg?.mode).toBe('bike');
    // Vehicle switching is rejected while a run is active.
    game.useVehicle('handcart');
    expect(game.snapshot().vehicle).toBe('bike');
    waitForIdle(game);
    expect(game.snapshot().stage).toBe('lift');
    expect(game.snapshot().delivered).toBe(4);
  });

  it('makes the paved cargo-bike route faster than the handcart stairs for the market order', () => {
    const cartGame = createChapterGame();
    reachMarketStage(cartGame);
    selectOrders(cartGame, [waitingOrders(cartGame)[0].id]);
    const cartStairs = cartGame.snapshot().previews.find((preview) => preview.id.includes(':stairs:'));
    expect(cartStairs).toBeDefined();

    const bikeGame = createChapterGame();
    reachMarketStage(bikeGame);
    bikeGame.buyBike();
    selectOrders(bikeGame, [waitingOrders(bikeGame)[0].id]);
    const bikePaved = bikeGame.snapshot().previews[0];

    expect(bikePaved.durationMs).toBeLessThan(cartStairs?.durationMs ?? Number.POSITIVE_INFINITY);
    expect(bikePaved.payout).toBe(cartStairs?.payout);
  });
});

/* ------------------------------------------------------------------------- */
/* Stage-gate affordability                                                  */
/* ------------------------------------------------------------------------- */

describe('stage gate affordability', () => {
  it('finances the lift kit without the bike (92 credits after the market order)', () => {
    const game = createChapterGame();
    reachLiftStage(game);
    expect(game.snapshot().credits).toBe(92);
    expect(game.snapshot().liftReady).toBe(false);
    earnLiftKit(game);
    expect(game.snapshot().credits).toBeGreaterThanOrEqual(LIFT_PRICE);

    const creditsBefore = game.snapshot().credits;
    game.placeLift('market');
    expect(game.snapshot().credits).toBe(creditsBefore - LIFT_PRICE);
    expect(game.snapshot().landing).toBe('market');
    expect(game.snapshot().canRelocate).toBe(true);
    // The built lift is ready to use even though the kit can no longer be placed.
    expect(game.snapshot().liftReady).toBe(true);
  });

  it('still finances the lift kit after the optional 50-credit bike purchase', () => {
    const game = createChapterGame();
    reachLiftStage(game, { buyBike: true });
    expect(game.snapshot().credits).toBe(42);
    expect(game.snapshot().liftReady).toBe(false);
    earnLiftKit(game);
    expect(game.snapshot().credits).toBeGreaterThanOrEqual(LIFT_PRICE);
    game.placeLift('terrace');
    expect(game.snapshot().landing).toBe('terrace');
  });

  it('rejects the lift before the market gate, at the wrong stage, or with too few credits', () => {
    const early = createChapterGame();
    early.placeLift('market');
    expect(early.snapshot().landing).toBeNull();

    const game = createChapterGame();
    reachLiftStage(game);
    const credits = game.snapshot().credits;
    expect(credits).toBe(92);
    game.placeLift('market');
    expect(game.snapshot().landing).toBeNull();
    expect(game.snapshot().credits).toBe(credits);
  });
});

/* ------------------------------------------------------------------------- */
/* Lift landings, transfer and chapter ending                                */
/* ------------------------------------------------------------------------- */

describe('lift landing tradeoff and lift-assisted delivery', () => {
  it('compares both landings on the same available orders', () => {
    const game = createChapterGame();
    reachLiftStage(game);
    const options = game.snapshot().landingOptions;
    expect(options.map((option) => option.id)).toEqual(['market', 'terrace']);
    const market = options.find((option) => option.id === 'market');
    const terrace = options.find((option) => option.id === 'terrace');
    expect(market).toBeDefined();
    expect(terrace).toBeDefined();
    if (!market || !terrace) throw new Error('Expected both landing options.');

    // Serving market doors wins from the market landing; terrace doors win from
    // the upper terrace landing.
    expect(market.marketMs).toBeLessThan(terrace.marketMs);
    expect(terrace.terraceMs).toBeLessThan(market.terraceMs);
    for (const value of [market.marketMs, market.terraceMs, terrace.marketMs, terrace.terraceMs]) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThan(0);
    }
  });

  it('pays only at the final door and never at the lift transfer point', () => {
    const game = createChapterGame();
    reachLiftStage(game);
    earnLiftKit(game);
    game.placeLift('market');

    const finalOrder = orderAtDistrict(game, 'market');
    expect(finalOrder).not.toBeNull();
    if (!finalOrder) return;
    selectOrders(game, [finalOrder.id]);
    const liftPreview = chooseLiftPreview(game);
    expect(liftPreview.legs[0].mode).toBe('lift');
    expect(liftPreview.legs[0].to).toBe('market-landing');
    expect(liftPreview.payout).toBe(finalOrder.payout);

    const creditsBefore = game.snapshot().credits;
    const deliveredBefore = game.snapshot().delivered;
    game.dispatch();
    expect(game.snapshot().stage).toBe('lift');
    expect(game.snapshot().activity).toBe('travel');
    expect(game.snapshot().activeLeg?.mode).toBe('lift');

    const transfer = waitForTransfer(game);
    expect(transfer.credits).toBe(creditsBefore);
    expect(transfer.stage).toBe('lift');
    expect(transfer.transferStop).toBe('market-landing');
    // The pending last-mile dispatch is already the active leg of the transfer.
    expect(transfer.activeLeg).not.toBeNull();
    expect(transfer.activeLeg?.from).toBe('market-landing');
    expect(transfer.activeLeg?.to).toBe(finalOrder.stopId);
    expect(transfer.progress).toBe(0);
    expect(
      transfer.orders.find((order) => order.id === finalOrder.id)?.status,
    ).toBe('at-landing');
    expect(transfer.landingOptions.length).toBe(2);

    // The last mile needs an explicit second dispatch from the landing.
    game.dispatch();
    const lastMile = game.snapshot();
    expect(lastMile.activity).toBe('travel');
    expect(lastMile.credits).toBe(creditsBefore);
    expect(lastMile.activeLeg?.mode).toBe('handcart');
    expect(lastMile.activeLeg?.from).toBe('market-landing');
    expect(lastMile.activeLeg?.to).toBe(finalOrder.stopId);

    const complete = waitForComplete(game);
    expect(complete.stage).toBe('complete');
    expect(complete.delivered).toBe(deliveredBefore + 1);
    expect(complete.credits).toBe(creditsBefore + finalOrder.payout);
    expect(complete.scene.shift.complete).toBe(true);
    expect(complete.orders).toHaveLength(1);
    expect(complete.orders[0]).toMatchObject({ id: finalOrder.id, status: 'delivered' });

    // Completing the chapter never pays again.
    game.dispatch();
    game.tick(5_000);
    expect(game.snapshot().credits).toBe(complete.credits);
    expect(game.snapshot().stage).toBe('complete');
  });

  it('finishes the chapter from either landing and either final district', () => {
    const scripts: readonly { landing: Landing; district: 'market' | 'terrace' }[] = [
      { landing: 'market', district: 'market' },
      { landing: 'market', district: 'terrace' },
      { landing: 'terrace', district: 'terrace' },
      { landing: 'terrace', district: 'market' },
    ];

    for (const script of scripts) {
      const game = createChapterGame();
      reachLiftStage(game);
      earnLiftKit(game);
      placeLiftForTesting(game, script.landing);

      const order = orderAtDistrict(game, script.district);
      expect(order).not.toBeNull();
      if (!order) continue;
      const creditsBefore = game.snapshot().credits;
      finishThroughLift(game, order.id);
      expect(game.snapshot().stage).toBe('complete');
      expect(game.snapshot().credits).toBe(creditsBefore + order.payout);
      expect(game.snapshot().landing).toBe(script.landing);
      expect(game.snapshot().canRelocate).toBe(false);
    }
  });

  it('allows exactly one free lift relocation before the first lift arrival', () => {
    const game = createChapterGame();
    reachLiftStage(game);
    earnLiftKit(game);
    game.placeLift('market');
    const creditsAfterBuild = game.snapshot().credits;
    expect(game.snapshot().canRelocate).toBe(true);

    game.placeLift('terrace');
    expect(game.snapshot().landing).toBe('terrace');
    expect(game.snapshot().credits).toBe(creditsAfterBuild);
    expect(game.snapshot().canRelocate).toBe(false);

    // The free move is spent: a second move does nothing.
    game.placeLift('market');
    expect(game.snapshot().landing).toBe('terrace');

    // The lift cannot move while a lift-assisted run is active either.
    const order = orderAtDistrict(game, 'terrace');
    expect(order).not.toBeNull();
    if (!order) return;
    selectOrders(game, [order.id]);
    chooseLiftPreview(game);
    game.dispatch();
    game.placeLift('market');
    expect(game.snapshot().landing).toBe('terrace');
    waitForTransfer(game);
    game.placeLift('market');
    expect(game.snapshot().landing).toBe('terrace');
    game.dispatch();
    waitForComplete(game);
    expect(game.snapshot().stage).toBe('complete');
  });

  it('places a lift from the map marker id and toggles orders from store markers', () => {
    const game = createChapterGame();
    game.selectDestination('fish-market');
    expect(game.snapshot().selected).toEqual(['first-fish-market']);
    game.selectDestination('fish-market');
    expect(game.snapshot().selected).toEqual([]);
    game.selectDestination('bakery');
    expect(game.snapshot().selected).toEqual([]);

    reachLiftStage(game);
    earnLiftKit(game);
    game.selectDestination('market-landing');
    expect(game.snapshot().landing).toBe('market');
    expect(game.snapshot().canRelocate).toBe(true);
    game.selectDestination('terrace-landing');
    expect(game.snapshot().landing).toBe('terrace');
    expect(game.snapshot().canRelocate).toBe(false);
  });
});

/* ------------------------------------------------------------------------- */
/* Save and restore                                                          */
/* ------------------------------------------------------------------------- */

describe('validated save and restore', () => {
  it('round-trips a fresh shift and idle selections', () => {
    const fresh = createChapterGame();
    const restoredFresh = createChapterGame(JSON.parse(JSON.stringify(fresh.serialize())));
    expect(restoredFresh.snapshot().stage).toBe('first-order');
    expect(restoredFresh.snapshot().credits).toBe(0);
    expect(restoredFresh.snapshot().orders).toEqual(fresh.snapshot().orders);

    const game = createChapterGame();
    reachBatchStage(game);
    const [first, second] = waitingOrders(game);
    selectOrders(game, [first.id, second.id]);
    game.reorder();
    const before = game.snapshot();
    const restored = createChapterGame(cloneSave(game));
    const after = restored.snapshot();
    expect(after.stage).toBe('batch');
    expect(after.selected).toEqual(before.selected);
    expect(after.selectedPlanId).toBe(before.selectedPlanId);
    expect(after.previews.length).toBe(1);
    expect(after.orders.filter((order) => order.status === 'selected')).toHaveLength(2);
  });

  it('restores a run in progress with its active leg, progress and completed ids', () => {
    const game = createChapterGame();
    game.toggleOrder('first-fish-market');
    game.choosePlan(game.snapshot().previews[0].id);
    game.dispatch();
    game.tick(2_500);
    const before = game.snapshot();
    expect(before.activity).toBe('travel');
    expect(before.activeLeg).not.toBeNull();

    const saved = cloneSave(game);
    expect(saved.completed).toEqual([]);
    const restored = createChapterGame(saved);
    const after = restored.snapshot();
    expect(after.stage).toBe('first-order');
    expect(after.activity).toBe('travel');
    expect(after.credits).toBe(0);
    expect(after.activeLeg).not.toBeNull();
    expect(after.activeLeg?.mode).toBe(before.activeLeg?.mode);
    expect(after.activeLeg?.from).toBe(before.activeLeg?.from);
    expect(after.activeLeg?.to).toBe(before.activeLeg?.to);
    expect(after.activeLeg?.durationMs).toBe(before.activeLeg?.durationMs);
    expect(after.progress).toBeCloseTo(before.progress, 10);
    expect(after.scene.cart.position.x).toBeCloseTo(before.scene.cart.position.x, 10);
    expect(after.scene.cart.position.y).toBeCloseTo(before.scene.cart.position.y, 10);
    expect(after.scene.cart.position.z).toBeCloseTo(before.scene.cart.position.z, 10);

    waitForIdle(restored);
    expect(restored.snapshot().stage).toBe('batch');
    expect(restored.snapshot().credits).toBe(20);
    expect(restored.snapshot().delivered).toBe(1);
  });

  it('restores a return leg and completed one-shot order ids', () => {
    const game = createChapterGame();
    reachBatchStage(game);
    deliverTrip(game, 1);
    expect(game.snapshot().credits).toBe(40);

    const game2 = createChapterGame();
    reachBatchStage(game2);
    // Deliver one batch stop only, then save while the run is returning.
    const [onlyOrder] = waitingOrders(game2);
    selectOrders(game2, [onlyOrder.id]);
    game2.dispatch();
    waitFor(
      game2,
      (snapshot) => snapshot.orders.some((order) => order.status === 'delivered'),
      'batch door',
      30_000,
    );
    expect(game2.snapshot().activity).toBe('return');
    const saved = cloneSave(game2);
    expect(saved.completed).toEqual(['first-fish-market']);

    const restored = createChapterGame(saved);
    expect(restored.snapshot().activity).toBe('return');
    expect(restored.snapshot().activeLeg?.to).toBe('depot');
    waitForIdle(restored);
    expect(restored.snapshot().stage).toBe('batch');
    expect(restored.snapshot().credits).toBe(40);
    expect(restored.snapshot().orders.map((order) => order.status)).toEqual([
      'waiting',
      'waiting',
    ]);
  });

  it('restores transfer state and finishes lift deliveries without double pay', () => {
    const game = createChapterGame();
    reachLiftStage(game);
    earnLiftKit(game);
    placeLiftForTesting(game, 'market');
    const finalOrder = orderAtDistrict(game, 'market');
    expect(finalOrder).not.toBeNull();
    if (!finalOrder) return;

    selectOrders(game, [finalOrder.id]);
    chooseLiftPreview(game);
    const creditsAtDispatch = game.snapshot().credits;
    game.dispatch();
    const savedCompleted = cloneSave(game).completed as readonly string[];
    expect(savedCompleted).toEqual(
      expect.arrayContaining(['first-fish-market', 'market-bakery']),
    );

    waitForTransfer(game);
    const transferSave = cloneSave(game);
    expect((transferSave.completed as readonly string[]).includes(finalOrder.id)).toBe(false);

    const reload = createChapterGame(transferSave);
    const reloadedTransfer = reload.snapshot();
    expect(reloadedTransfer.activity).toBe('transfer');
    expect(reloadedTransfer.transferStop).toBe('market-landing');
    expect(reloadedTransfer.credits).toBe(creditsAtDispatch);
    expect(reloadedTransfer.stage).toBe('lift');

    reload.dispatch();
    waitForComplete(reload);
    expect(reload.snapshot().credits).toBe(creditsAtDispatch + finalOrder.payout);
    const completeSave = cloneSave(reload);
    expect(completeSave.stage).toBe('complete');
    expect((completeSave.completed as readonly string[])).toContain(finalOrder.id);

    const completedReload = createChapterGame(completeSave);
    expect(completedReload.snapshot().stage).toBe('complete');
    expect(completedReload.snapshot().credits).toBe(creditsAtDispatch + finalOrder.payout);
    completedReload.dispatch();
    completedReload.tick(5_000);
    expect(completedReload.snapshot().credits).toBe(creditsAtDispatch + finalOrder.payout);
  });

  it('restores a lift ride in progress and keeps paying only at the door', () => {
    const game = createChapterGame();
    reachLiftStage(game);
    earnLiftKit(game);
    placeLiftForTesting(game, 'terrace');
    const finalOrder = orderAtDistrict(game, 'terrace');
    expect(finalOrder).not.toBeNull();
    if (!finalOrder) return;

    selectOrders(game, [finalOrder.id]);
    chooseLiftPreview(game);
    const creditsAtDispatch = game.snapshot().credits;
    game.dispatch();
    game.tick(3_000);
    const midLift = game.snapshot();
    expect(midLift.activity).toBe('travel');
    expect(midLift.activeLeg?.mode).toBe('lift');
    expect(midLift.progress).toBeGreaterThan(0);
    expect(midLift.progress).toBeLessThan(1);

    const restored = createChapterGame(cloneSave(game));
    const restoredMidLift = restored.snapshot();
    expect(restoredMidLift.activity).toBe('travel');
    expect(restoredMidLift.activeLeg?.mode).toBe('lift');
    expect(restoredMidLift.activeLeg?.to).toBe('terrace-landing');
    expect(restoredMidLift.progress).toBeCloseTo(midLift.progress, 10);
    expect(restoredMidLift.credits).toBe(creditsAtDispatch);

    waitForTransfer(restored);
    expect(restored.snapshot().credits).toBe(creditsAtDispatch);
    restored.dispatch();
    waitForComplete(restored);
    expect(restored.snapshot().stage).toBe('complete');
    expect(restored.snapshot().credits).toBe(creditsAtDispatch + finalOrder.payout);
  });

  it('starts a fresh shift instead of throwing for invalid saves', () => {
    const game = createChapterGame();
    game.toggleOrder('first-fish-market');
    game.dispatch();
    waitForIdle(game);
    const good = cloneSave(game);
    const corruptRun = cloneSave(game);
    game.toggleOrder(waitingOrders(game)[0].id);
    game.dispatch();
    game.tick(1_000);
    Object.assign(corruptRun, cloneSave(game));
    (corruptRun.run as Record<string, unknown>).legIndex = 999;

    const invalidSaves: readonly unknown[] = [
      null,
      'broken',
      42,
      [],
      {},
      { version: 2 },
      { ...good, stage: 'bogus' },
      { ...good, credits: -10 },
      { ...good, orders: 'not-an-array' },
      { ...good, completed: ['not-a-real-order'] },
      { ...good, vehicle: 'bike' },
      { ...good, selected: ['unknown-order'] },
      corruptRun,
    ];

    for (const invalid of invalidSaves) {
      const fresh = createChapterGame(invalid);
      const snapshot = fresh.snapshot();
      expect(snapshot.stage).toBe('first-order');
      expect(snapshot.credits).toBe(0);
      expect(snapshot.delivered).toBe(0);
      expect(snapshot.orders).toHaveLength(1);
    }

    // Undefined means "no save": a normal fresh shift.
    const noSave = createChapterGame(undefined);
    expect(noSave.snapshot().stage).toBe('first-order');
    expect(noSave.snapshot().status).toContain('First order');
    // A rejected save is reported in the status line instead of crashing.
    const rejected = createChapterGame({ version: 1, stage: 'nope' });
    expect(rejected.snapshot().status).toContain('could not be restored');
  });
});
