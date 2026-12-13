import { describe, expect, it } from 'vitest';
import { BIKE_PRICE, STORES, type ChapterGame, type Landing } from '../shared/first-lift';
import { createChapterGame } from '../simulation/chapter';

function progressToStop(game: ChapterGame): void {
  for (let frame = 0; frame < 900; frame += 1) {
    if (!['travel', 'return'].includes(game.snapshot().activity)) return;
    game.tick(100);
  }
  throw new Error('The active trip did not reach a stop');
}

function dispatchOrders(game: ChapterGame, ids: string[], lift = false): void {
  for (const id of ids) game.toggleOrder(id);
  const route = game.snapshot().previews.find((preview) =>
    preview.legs.some((leg) => leg.mode === 'lift') === lift);
  if (route === undefined) throw new Error('No route for the selected orders');
  game.choosePlan(route.id);
  game.dispatch();
  expect(game.snapshot().activity).toBe('travel');
}

function earnLift(game: ChapterGame): void {
  for (let attempt = 0; attempt < 16 && !game.snapshot().liftReady; attempt += 1) {
    const snapshot = game.snapshot();
    if (!snapshot.ownsBike && snapshot.credits >= BIKE_PRICE) game.buyBike();
    const orders = game.snapshot().orders.filter((order) => order.status === 'waiting');
    const trip = orders.slice(0, snapshot.stage === 'batch' ? 2 : 1);
    expect(trip.length).toBeGreaterThan(0);
    dispatchOrders(game, trip.map((order) => order.id));
    progressToStop(game);
    expect(game.snapshot().activity).toBe('idle');
  }
  expect(game.snapshot().liftReady).toBe(true);
}

describe('first lift chapter handoff', () => {
  it.each<Landing>(['market', 'terrace'])('finishes through the %s landing after reloading at transfer', (landing) => {
    const game = createChapterGame();
    earnLift(game);
    game.placeLift(landing);
    expect(game.snapshot().landing).toBe(landing);
    const waiting = game.snapshot().orders.filter((order) => order.status === 'waiting');
    const order = waiting.find((candidate) =>
      STORES.some((store) => store.id === candidate.stopId && store.district === landing));
    expect(order).toBeDefined();
    if (!order) return;
    dispatchOrders(game, [order.id], true);
    const beforeTransfer = game.snapshot().credits;
    progressToStop(game);
    expect(game.snapshot().activity).toBe('transfer');
    expect(game.snapshot().credits).toBe(beforeTransfer);

    const reload = createChapterGame(JSON.parse(JSON.stringify(game.serialize())));
    expect(reload.snapshot().activity).toBe('transfer');
    reload.dispatch();
    progressToStop(reload);

    expect(reload.snapshot().stage).toBe('complete');
    expect(reload.snapshot().credits).toBe(beforeTransfer + order.payout);
    reload.dispatch();
    reload.tick(5_000);
    expect(reload.snapshot().credits).toBe(beforeTransfer + order.payout);
  });
});
