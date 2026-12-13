/**
 * Public entry point for the One Last Delivery milestone-2 simulation.
 *
 * The HUD/bootstrap calls `createDeliveryGame()` and drives it with
 * `tick(deltaMs)` / `selectDestination(id)` / `dispatch()` / `collect()` /
 * `buyBike()`; the scene and HUD only read the immutable snapshots it returns.
 * See `src/shared/contract.ts` for the frozen interface and
 * `delivery-game.ts` for the integration rules.
 */

export { createDeliveryGame } from './delivery-game';
