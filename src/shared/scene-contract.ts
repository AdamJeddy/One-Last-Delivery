/**
 * One Last Delivery — renderer boundary for Milestone 2.
 *
 * `src/scene/index.ts` exports `createWaterfrontScene(options)` and owns all
 * Three.js objects, camera controls and animation inside the canvas. The scene
 * never mutates simulation state; it reads the last snapshot and reports
 * pointer selection intents through callbacks.
 *
 * Milestone 2 presentation requirements (the scene reads these from the
 * existing contract fields, no new scene inputs are required):
 *   - `snapshot.shift.vehicle` tells the scene which 3D vehicle to show. The
 *     cargo bike must be visibly different from the handcart and is driven by
 *     the same `snapshot.cart` pose (position / heading / progress01).
 *   - After a delivery, the player calls `collect()`, which instantly moves the
 *     simulation cart back to the depot. The scene should hide that teleport by
 *     animating the cart home from its previous display position (a short
 *     eased return, wheel/trail/dust is enough) instead of snapping.
 *
 * OWNERSHIP: written and owned by the lead. The scene implementer must not edit
 * this file; message the lead if the boundary needs to change.
 */

import type { GameSnapshot, WorldLayout } from './contract';

export interface SceneCallbacks {
  /** A destination marker was clicked/tapped. Ignore calls for unknown ids. */
  onDestinationSelect(destinationId: string): void;
}

export interface WaterfrontSceneOptions {
  /** Canvas that fills the game viewport; the scene owns its WebGL context. */
  canvas: HTMLCanvasElement;
  /** Authored anchors (depot, waypoints, destination markers). */
  world: WorldLayout;
  callbacks: SceneCallbacks;
}

export interface WaterfrontScene {
  /**
   * Called once per animation frame with the latest snapshot. The scene must
   * steer the cart toward `snapshot.cart.position` / `headingRad`, highlight
   * the selected destination and show/hide the preview route line.
   */
  update(snapshot: GameSnapshot, deltaMs: number): void;
  /** CSS-pixel viewport size; called on mount and on resize. */
  resize(width: number, height: number): void;
  dispose(): void;
}
