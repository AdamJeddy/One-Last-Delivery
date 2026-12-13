/**
 * One Last Delivery — Milestone 2 bootstrap (extend the playable shift).
 *
 * Owns the composition root only:
 *   - creates the simulation (`createDeliveryGame`) and the DOM HUD;
 *   - creates the Three.js waterfront (`createWaterfrontScene`);
 *   - runs one requestAnimationFrame loop that advances simulation time,
 *     hands the immutable snapshot to the renderer and updates the HUD;
 *   - wires intents in both directions (HUD clicks + 3D marker clicks -> the
 *     same simulation actions).
 *
 * The simulation never touches the DOM or Three.js; the scene never mutates
 * simulation state. That keeps the milestone-2 shift independently testable
 * (`src/simulation/*.test.ts`).
 *
 * HUD ownership: Codex owns `src/ui/hud.ts` and the markup/CSS. The callback
 * object below carries the frozen five callbacks (select, dispatch, buy bike,
 * collect, restart); the HUD may render any subset while it is being
 * redesigned, but main always wires all of them to the simulation.
 */

import './styles.css';
import { createDeliveryGame } from './simulation/index';
import { createWaterfrontScene } from './scene/index';
import { createHud } from './ui/hud';
import type { WaterfrontScene } from './shared/scene-contract';

/** Longest simulation step we let one frame contribute (tab switches, stalls). */
const MAX_FRAME_DELTA_MS = 100;

const game = createDeliveryGame();

/**
 * Typed as a plain object on purpose: TypeScript rejects extra properties on a
 * fresh object literal but accepts them on a referenced object, so main keeps
 * compiling whether or not the concurrently redesigned HUD interface already
 * declares onBuyBike/onCollect/onRestart.
 */
const hudActions = {
  onSelectDestination(destinationId: string | null) {
    game.selectDestination(destinationId);
    syncDomNow();
  },
  onDispatch() {
    game.dispatch();
    syncDomNow();
  },
  onBuyBike() {
    game.buyBike();
    syncDomNow();
  },
  onCollect() {
    game.collect();
    syncDomNow();
  },
  onRestart() {
    game.reset();
    syncDomNow();
  },
};

const hud = createHud(hudActions);

const canvas = document.getElementById('scene');
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('Game markup is missing the #scene canvas.');
}

let scene: WaterfrontScene | null = null;
try {
  scene = createWaterfrontScene({
    canvas,
    world: game.getSnapshot().world,
    callbacks: {
      onDestinationSelect(destinationId) {
        game.selectDestination(destinationId);
        syncDomNow();
      },
    },
  });
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error('Failed to create the waterfront scene', error);
  hud.showFatalError(
    `WebGL could not start (${message}). Try a current Chrome, Edge, Firefox or Safari with hardware acceleration enabled.`,
  );
}

function syncDomNow(): void {
  const snapshot = game.getSnapshot();
  hud.update(snapshot);
  scene?.update(snapshot, 0);
}

function startLoop(activeScene: WaterfrontScene): void {
  let lastTime: number | null = null;
  let firstFrameRendered = false;

  const frame = (now: number): void => {
    const rawDelta = lastTime === null ? 0 : now - lastTime;
    lastTime = now;
    const deltaMs = Math.min(Math.max(rawDelta, 0), MAX_FRAME_DELTA_MS);

    game.tick(deltaMs);
    const snapshot = game.getSnapshot();
    activeScene.update(snapshot, deltaMs);
    hud.update(snapshot);

    if (!firstFrameRendered) {
      firstFrameRendered = true;
      document.documentElement.dataset.ready = 'true';
      hud.setReady();
    }

    requestAnimationFrame(frame);
  };

  document.addEventListener('visibilitychange', () => {
    // Do not let time spent in a hidden tab jump the handcart to its finish.
    lastTime = null;
  });

  requestAnimationFrame(frame);
}

if (scene !== null) {
  const activeScene = scene;

  const resizeScene = (): void => {
    activeScene.resize(canvas.clientWidth, canvas.clientHeight);
  };

  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(resizeScene);
    observer.observe(canvas);
  } else {
    window.addEventListener('resize', resizeScene);
  }
  // The first layout pass can run after the scene exists; frame it once more.
  requestAnimationFrame(resizeScene);

  startLoop(activeScene);
}
