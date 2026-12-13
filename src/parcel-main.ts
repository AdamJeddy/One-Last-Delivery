import './styles.css';
import './parcel.css';
import { createChapterScene, type ChapterMapSnapshot } from './scene/chapter-scene';
import { CHAPTER_ANCHORS } from './shared/first-lift';
import { createParcelShift, PARCEL_STOPS, PARCEL_TOTAL } from './simulation/parcel-shift';
import { createChapterSaveWriter, readChapterSave } from './persistence/chapter-save';

const SAVE_KEY = 'one-last-delivery-parcel-shift-v1';
const mount = document.querySelector<HTMLElement>('#app');
if (!mount) throw new Error('Game container is missing.');

const shift = createParcelShift(readChapterSave(SAVE_KEY));
const writeSave = createChapterSaveWriter(SAVE_KEY);
mount.dataset.chapter = 'parcels';
document.title = 'One Last Delivery';
mount.innerHTML = `
  <header class="parcel-header">
    <h1>One Last Delivery</h1>
    <div class="parcel-score">
      <strong id="parcel-left"></strong>
      <progress id="parcel-progress" max="${PARCEL_TOTAL}" value="0" aria-label="Parcels delivered"></progress>
    </div>
  </header>
  <div class="map"><canvas id="scene" aria-label="3D map of the town"></canvas></div>
  <section class="parcel-dispatch" aria-label="Delivery controls">
    <div>
      <h2 id="parcel-next" aria-live="polite"></h2>
      <p id="parcel-detail"></p>
    </div>
    <button id="parcel-send" type="button"></button>
    <button id="parcel-upgrade" type="button" hidden></button>
  </section>`;

const canvas = mount.querySelector<HTMLCanvasElement>('#scene')!;
const scene = createChapterScene({
  canvas,
  world: { anchors: CHAPTER_ANCHORS },
  callbacks: { onDestinationSelect() {} },
  parcelStops: PARCEL_STOPS,
});
const remaining = mount.querySelector<HTMLElement>('#parcel-left')!;
const progress = mount.querySelector<HTMLProgressElement>('#parcel-progress')!;
const next = mount.querySelector<HTMLElement>('#parcel-next')!;
const detail = mount.querySelector<HTMLElement>('#parcel-detail')!;
const send = mount.querySelector<HTMLButtonElement>('#parcel-send')!;
const upgrade = mount.querySelector<HTMLButtonElement>('#parcel-upgrade')!;

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

function render(delta: number): void {
  const state = shift.snapshot();
  const idle = state.activity === 'idle';
  const complete = state.activity === 'complete';
  const canUpgrade = idle && state.nextGear !== undefined && state.delivered >= state.nextGear.unlock;
  setText(remaining, `${PARCEL_TOTAL - state.delivered} / ${PARCEL_TOTAL} parcels left`);
  progress.value = state.delivered;
  setText(next, complete ? 'Every parcel delivered' : state.activity === 'return' ? 'Heading back to the depot' : state.stop.name);
  setText(detail, complete
    ? 'The depot is empty. Shift complete.'
    : state.nextGear && !canUpgrade
      ? `${state.gear.name} · ${state.nextGear.name} unlocks at ${state.nextGear.unlock} delivered`
      : `${state.gear.name} · ${state.gear.capacity} per trip`);
  setText(send, idle ? `Deliver ${state.count} ${state.count === 1 ? 'parcel' : 'parcels'}` : state.activity === 'travel' ? 'Delivering…' : 'Returning…');
  send.disabled = !idle;
  send.hidden = complete;
  upgrade.hidden = !canUpgrade;
  if (canUpgrade && state.nextGear) {
    setText(upgrade, `Upgrade to ${state.nextGear.name.toLowerCase()} · ${state.nextGear.capacity} per trip`);
  }

  const mapView: ChapterMapSnapshot = {
    stage: complete ? 'complete' : 'market',
    orders: complete ? [] : [{
      id: state.stop.id,
      name: state.stop.name,
      stopId: state.stop.id,
      parcel: '',
      payout: 0,
      status: idle ? 'selected' : state.activity === 'travel' ? 'in-transit' : 'delivered',
    }],
    selected: idle ? [state.stop.id] : [],
    previews: idle ? [{ id: state.stop.id, name: state.stop.name, durationMs: state.preview.durationMs,
      payout: 0, distanceM: 0, legs: [state.preview] }] : [],
    selectedPlanId: idle ? state.stop.id : null,
    vehicle: state.gear.vehicle,
    activity: state.activity,
    activeLeg: state.leg,
    progress: state.progress,
    landing: null,
    liftReady: false,
    canRelocate: false,
  };
  scene.update(mapView, delta, { walking: state.walking, stock: state.stock / PARCEL_TOTAL });
}

function save() { writeSave(shift.serialize()); }
send.addEventListener('click', () => { shift.start(); render(0); save(); });
upgrade.addEventListener('click', () => {
  shift.upgrade();
  render(0);
  if (!send.disabled) send.focus({ preventScroll: true });
  save();
});
const observer = new ResizeObserver(() => {
  scene.resize(canvas.clientWidth, canvas.clientHeight);
  render(0);
});
observer.observe(canvas);

let previous: number | null = null;
let savedAt = 0;
function frame(now: number): void {
  if (!document.hidden) {
    const delta = previous === null ? 0 : Math.min(100, now - previous);
    shift.tick(delta);
    render(delta);
    if (now - savedAt > 500) {
      savedAt = now;
      save();
    }
  }
  previous = now;
  requestAnimationFrame(frame);
}
window.addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => {
  previous = null;
  if (document.hidden) save();
});
render(0);
requestAnimationFrame(frame);
