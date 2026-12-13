import { createChapterScene, type ChapterMapSnapshot } from './scene/chapter-scene';
import { deliveryDoor } from './scene/chapter-markers';
import { CHAPTER_ANCHORS } from './shared/first-lift';
import { createCourierShift } from './simulation/courier-shift';
import { courierRoute } from './shared/neighbourhood';
import { PARCEL_STOPS, PARCEL_TOTAL } from './simulation/parcel-shift';
import { createChapterSaveWriter, readChapterSave } from './persistence/chapter-save';
import './styles.css';
import './courier.css';

const SAVE_KEY = 'one-last-delivery-courier-v1';
const mount = document.querySelector<HTMLElement>('#app');
if (!mount) throw new Error('Game container is missing.');
const game = createCourierShift(deliveryDoor, readChapterSave(SAVE_KEY));
const writeSave = createChapterSaveWriter(SAVE_KEY);
mount.dataset.chapter = 'courier';
mount.innerHTML = `
  <div class="map"><canvas id="scene" aria-label="First-person view of the delivery town"></canvas></div>
  <header class="courier-header">
    <h1>One Last Delivery</h1>
    <strong id="courier-score"></strong>
  </header>
  <div class="courier-reticle" aria-hidden="true">+</div>
  <div class="courier-target">
    <span id="courier-bearing" aria-hidden="true">↑</span>
    <span id="courier-destination"></span>
  </div>
  <aside id="courier-tip" role="status" hidden></aside>
  <section class="courier-actions"  aria-label="Parcel controls">
    <p id="courier-load" aria-live="polite"></p>
    <button id="courier-interact" type="button" hidden></button>
    <button id="courier-single" type="button" hidden></button>
    <button id="courier-return" type="button" hidden></button>
    <button id="courier-upgrade"  type="button" hidden></button>
  </section>
  <div class="courier-pad" aria-label="Movement controls">
    <button type="button" data-move="KeyW" aria-label="Move forward">↑</button>
    <button type="button" data-move="KeyA" aria-label="Move left">←</button>
    <button type="button" data-move="KeyS" aria-label="Move backward">↓</button>
    <button type="button" data-move="KeyD" aria-label="Move right">→</button>
  </div>
  <div class="courier-start">
    <section>
      <h2>Clear the parcel pile</h2>
      <p>Pick up a load at the depot and carry it to the marked door.</p>
      <p class="courier-desktop-guide"><kbd>WASD</kbd> walk · Mouse look · <kbd>E</kbd> pick up or drop off</p>
      <p class="courier-touch-guide">Hold the arrows to walk. Drag the view to look around.</p>
      <button id="courier-start" type="button">Start walking</button>
    </section>
  </div>`;

const canvas = mount.querySelector<HTMLCanvasElement>('canvas')!;
const intro = mount.querySelector<HTMLElement>('.courier-start')!;
const tip = mount.querySelector<HTMLElement>('#courier-tip')!;
const touch = matchMedia('(pointer: coarse)');
const score = mount.querySelector<HTMLElement>('#courier-score')!;
const bearing = mount.querySelector<HTMLElement>('#courier-bearing')!;
const destination = mount.querySelector<HTMLElement>('#courier-destination')!;
const load = mount.querySelector<HTMLElement>('#courier-load')!;
const interact = mount.querySelector<HTMLButtonElement>('#courier-interact')!;
const single = mount.querySelector<HTMLButtonElement>('#courier-single')!;
const unload = mount.querySelector<HTMLButtonElement>('#courier-return')!;
const upgrade = mount.querySelector<HTMLButtonElement>('#courier-upgrade')!;
const scene = createChapterScene({
  canvas,
  world: { anchors: CHAPTER_ANCHORS },
  callbacks: { onDestinationSelect() {} },
  firstPerson: true,
  parcelStops: PARCEL_STOPS,
});

const atStart = game.snapshot();
let yaw = Math.atan2(atStart.target.x - atStart.x, atStart.z - atStart.target.z);
let pitch = -.1;
let started = false;
let guideId = '';
let guides: ChapterMapSnapshot['previews'] = [];
const keys = new Set<string>();

function text(node: HTMLElement, value: string): void {
  if (node.textContent !== value) node.textContent = value;
}

function save() { writeSave(game.serialize()); }
let receipt = '';
let receiptUntil = 0;
function takeAction(one = false) {
  const before = game.snapshot();
  game.interact(one);
  const delivered = game.snapshot().delivered - before.delivered;
  if (delivered) {
    receipt = '✓ ' + delivered + ' delivered · ' + before.stop.name;
    receiptUntil = performance.now() + 1600;
  }
  save();
  render(0);
}
function returnLoad() {
  game.returnLoad();
  save();
  render(0);
}
function takeUpgrade() { game.upgrade(); save(); render(0); }
function look(x: number, y: number) {
  yaw += x * .003;
  pitch = Math.min(1.22, Math.max(-1.22, pitch - y * .003));
}

function lockView() {
  try {
    const request = canvas.requestPointerLock?.();
    request?.catch(() => { /* Dragging the view remains available. */ });
  } catch { /* Dragging the view remains available. */ }
}

mount.querySelector('#courier-start')!.addEventListener('click', () => {
  started = true;
  intro.hidden = true;
  if (matchMedia('(pointer: fine)').matches) lockView();
});
document.addEventListener('keydown', (event) => {
  if (!started || event.metaKey || event.ctrlKey || event.altKey) return;
  if (/^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(event.code)) {
    event.preventDefault();
    keys.add(event.code);
  }
  if (!event.repeat && event.code === 'KeyF') takeAction(true);
  if (!event.repeat && event.code === 'KeyR') returnLoad();
  if (!event.repeat && (event.code === 'KeyE' || event.code === 'KeyQ')) {
    event.preventDefault();
    if (event.code === 'KeyE') takeAction();
    else takeUpgrade();
  }
});
document.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => keys.clear());
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement !== canvas) keys.clear();
});

let drag: { id: number; x: number; y: number; moved: boolean } | null = null;
canvas.addEventListener('pointerdown', (event) => {
  if (!started || document.pointerLockElement === canvas || event.button !== 0) return;
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  canvas.setPointerCapture(event.pointerId);
});
document.addEventListener('pointermove', (event) => {
  if (document.pointerLockElement === canvas) look(event.movementX, event.movementY);
  else if (drag?.id === event.pointerId) {
    const x = event.clientX - drag.x;
    const y = event.clientY - drag.y;
    if (x || y) drag.moved = true;
    look(x, y);
    drag.x = event.clientX;
    drag.y = event.clientY;
  }
});
canvas.addEventListener('pointerup', (event) => {
  if (drag?.id !== event.pointerId) return;
  if (!drag.moved && event.pointerType === 'mouse') lockView();
  drag = null;
});
canvas.addEventListener('lostpointercapture', () => { drag = null; });

for (const button of mount.querySelectorAll<HTMLButtonElement>('[data-move]')) {
  const code = button.dataset.move!;
  button.addEventListener('pointerdown', (event) => {
    button.setPointerCapture(event.pointerId);
    keys.add(code);
  });
  button.addEventListener('lostpointercapture', () => keys.delete(code));
}

interact.addEventListener('click', () => takeAction());
single.addEventListener('click', () => takeAction(true));
unload.addEventListener('click', returnLoad);
upgrade.addEventListener('click', takeUpgrade);

function render(delta: number): void {
  const state = game.snapshot();
  const distance = Math.hypot(state.target.x - state.x, state.target.z - state.z);
  const direction = Math.atan2(state.target.x - state.x, state.z - state.target.z);
  bearing.hidden = state.complete || state.nearby;
  bearing.style.transform = `rotate(${direction - yaw}rad)`;
  text(score, `${PARCEL_TOTAL - state.delivered} parcels left`);
  text(destination, state.complete ? 'Every parcel delivered' :
    `${state.carrying ? state.stop.name : 'Depot parcel pile'} · ${Math.max(0, Math.round(distance))} m`);
  text(load, state.complete ? 'Shift complete' : state.carrying
    ? `Carrying ${state.carrying} ${state.carrying === 1 ? 'parcel' : 'parcels'} · ${state.gear.name}`
    : state.canUpgrade && state.next ? `${state.next.name} unlocked` : state.gear.name);
  const quantity = state.carrying || Math.min(state.gear.capacity, state.stop.through - state.delivered);
  const parcels = quantity === 1 ? '1 parcel' : quantity + ' parcels';
  const action = state.carrying ? 'Drop off' : 'Pick up';
  const key = touch.matches ? 'Tap' : 'Press E';
  let hint = '';
  if (state.nearby) {
    hint = key + ' to ' + action.toLowerCase() + ' ' + parcels + ' for ' + state.stop.name;
    if (state.canUpgrade && state.next) {
      hint += ' · ' + (touch.matches ? 'Tap upgrade' : 'Q to upgrade') + ' for ' + state.next.capacity + ' per trip';
    }
  } else if (!state.complete && distance <= 7) {
    hint = state.carrying ? 'Step onto the delivery mat at ' + state.stop.name : 'Walk to the taped boxes beside the depot';
  } else if (!state.complete && !state.carrying) {
    const here = PARCEL_STOPS.find(({ id }) => {
      const door = deliveryDoor(id);
      return Math.hypot(door.x - state.x, door.z - state.z) <= 3;
    });
    if (here) hint = 'Empty hands · Follow the arrow back to the depot';
  }
  single.hidden = !started || !state.nearby || quantity < 2;
  text(single, action + ' one' + (touch.matches ? '' : ' [F]'));
  unload.hidden = !started || !state.canReturn;
  text(unload, 'Return load' + (touch.matches ? '' : ' [R]'));
  if (state.canReturn) hint = 'Follow the arrow to ' + state.stop.name;
  if (performance.now() < receiptUntil) hint = receipt;
  tip.hidden = !hint || !started;
  text(tip, hint);
  interact.hidden = !state.nearby || !started;
  text(interact, action + (quantity > 1 ? ' all' : '') + (touch.matches ? '' : ' [E]'));
  upgrade.hidden = !state.canUpgrade || !started;
  if (state.canUpgrade && state.next) text(upgrade, `Use ${state.next.name.toLowerCase()}${touch.matches ? '' : ' [Q]'}`);

  const routeId = state.carrying ? `${state.stop.id}:${state.gear.vehicle}` : '';
  if (routeId !== guideId) {
    guideId = routeId;
    guides = [];
    if (routeId) {
      const leg = {
        from: 'depot', to: state.stop.id, mode: state.gear.vehicle,
        points: courierRoute(state.stop.id, state.target), durationMs: 0,
      };
      guides = [{ id: routeId, name: state.stop.name, durationMs: leg.durationMs,
        payout: 0, distanceM: 0,
        legs: [leg] }];
    }
  }
  const mapView: ChapterMapSnapshot = {
    stage: state.complete ? 'complete' : 'market',
    orders: state.carrying ? [{
      id: state.stop.id, name: state.stop.name, stopId: state.stop.id, parcel: '', payout: 0, status: 'selected',
    }] : [],
    selected: state.carrying ? [state.stop.id] : [],
    selectedPlanId: routeId || null,
    previews: guides,
    vehicle: state.gear.vehicle,
    activity: 'idle',
    activeLeg: null,
    progress: 0,
    landing: null,
    liftReady: false,
    canRelocate: false,
  };
  scene.update(mapView, delta, {
    delivered: state.delivered, walking: state.gear.name === 'On foot', stock: state.stock / PARCEL_TOTAL,
    carrying: state.carrying > 0, eye: { x: state.x, z: state.z, yaw, pitch },
  });
}

const observer = new ResizeObserver(() => {
  scene.resize(canvas.clientWidth, canvas.clientHeight);
  render(0);
});
observer.observe(canvas);
let previous: number | null = null;
let savedAt = 0;
function frame(now: number): void {
  const delta = previous === null ? 0 : Math.min(100, now - previous);
  previous = now;
  if (!document.hidden) {
    if (started) {
      const s = delta / 1000;
      yaw += (Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft'))) * s * 1.8;
      pitch = Math.min(1.22, Math.max(-1.22, pitch + (Number(keys.has('ArrowUp')) - Number(keys.has('ArrowDown'))) * s));
      const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
      const right = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
      game.move(
        Math.sin(yaw) * forward + Math.cos(yaw) * right,
        -Math.cos(yaw) * forward + Math.sin(yaw) * right,
        s,
      );
      if (now - savedAt > 500) { save(); savedAt = now; }
    }
    render(delta);
  }
  requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', () => {
  previous = null;
  keys.clear();
  if (document.hidden) save();
});
window.addEventListener('pagehide', save);
render(0);
requestAnimationFrame(frame);
