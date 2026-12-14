import { createChapterScene, type ChapterMapSnapshot } from './scene/chapter-scene';
import { deliveryDoor } from './scene/chapter-markers';
import { INTERIOR } from './scene/interior';
import { CHAPTER_ANCHORS } from './shared/first-lift';
import { drive, orbit } from './simulation/driving';
import { roads } from './scene/avenues';
import { createCourierShift } from './simulation/courier-shift';
import { courierRoute, streetAim } from './shared/neighbourhood';
import { installSaveTools } from './save-tools';
import { createSettings } from './courier-settings';
import { createCourierAudio } from './courier-audio';
import { createShop } from './courier-shop';
import { TOTAL as PARCEL_TOTAL, ROUNDS } from './simulation/campaign';
import { PARCEL_STOPS } from './simulation/parcel-shift';
import { createChapterSaveWriter, readChapterSave } from './persistence/chapter-save';
import './styles.css';
import './courier.css';

const SAVE_KEY = 'one-last-delivery-courier-v1';
const mount = document.querySelector<HTMLElement>('#app');
if (!mount) throw new Error('Game container is missing.');
const initial = readChapterSave(SAVE_KEY);
const game = createCourierShift(deliveryDoor, initial);
const offlineCount = game.offline(Date.now());
const writeSave = createChapterSaveWriter(SAVE_KEY);
mount.dataset.chapter = 'courier';
mount.innerHTML = `
  <div class="map"><canvas id="scene" aria-label="Delivery town on foot or following a vehicle"></canvas></div>
  <header class="courier-header">
    <h1>One Last Delivery</h1>
    <strong id="courier-score"></strong>
    <button id="pause" aria-label="Pause game">Ⅱ</button>
  </header>
  <canvas id="radar" width="260" height="260" aria-label="Local delivery map"></canvas>
  <div class="courier-reticle"  aria-hidden="true">+</div>
  <div class="courier-target">
    <span id="courier-bearing" aria-hidden="true">↑</span>
    <span id="courier-destination"></span>
  </div>
  <aside id="courier-tip" role="status" hidden></aside>
  <section class="courier-actions"  aria-label="Parcel controls">
    <p id="courier-load" aria-live="polite"></p>
    <button id="courier-interact" type="button" hidden></button>
    <button id="sort" hidden>Sort load</button>
    <button id="toss"  hidden>Throw</button>
    <button id="courier-single"  type="button" hidden></button>
    <button id="lift" hidden>Forklift</button>
    <button id="round" hidden>Two stops</button>
    <button id="park" hidden>Park</button>
    <button id="doors" hidden>Doors</button>
    <button id="piece" hidden>One</button>
    <button id="visit" hidden>Enter</button>
    <button id="transfer" hidden>Unload</button>
    <button id="put-down" hidden>Set down</button>
    <button id="courier-return" type="button" hidden></button>
    <button id="courier-upgrade"  type="button" hidden></button>
  </section>
  <div class="courier-pad" aria-label="Movement controls">
    <button type="button" data-move="Run" aria-label="Sprint">Run</button>
    <button type="button" data-move="KeyW" aria-label="Move forward">↑</button>
    <button type="button" data-move="KeyA" aria-label="Move left">←</button>
    <button type="button" data-move="KeyS" aria-label="Move backward">↓</button>
    <button type="button" data-move="KeyD" aria-label="Move right">→</button>
  </div>
  <section class="ending" hidden>
    <h2>One last delivery</h2>
    <p>The island light is on again. You cleared all 10,000 parcels.</p>
    <p id="ending-stats"></p>
    <button id="continue-crew">Keep fleet and start another 10,000</button>
    <button id="prestige">Retire fleet for +5% permanent pay</button>
    <button id="again">Start a new campaign</button>
  </section>
  <div class="courier-start">
    <section>
      <h2>Clear the parcel pile</h2>
      <p>Pick up a parcel right where you start. Follow the arrow to the delivery mat. Earn 30 credits to buy a backpack at the depot.</p>
      <p class="courier-desktop-guide"><kbd>WASD</kbd> walk · <kbd>Shift</kbd> sprint · Mouse look · <kbd>E</kbd> pick up or drop off</p>
      <p class="courier-touch-guide">Hold ↑ to walk or Run to sprint. Drag the view to look around.</p>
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
const lift = mount.querySelector<HTMLButtonElement>('#lift')!;
lift.onclick = () => { stopMotion(); game.toggleForklift(); render(0); };
const park = mount.querySelector<HTMLButtonElement>('#park')!;
const transfer = mount.querySelector<HTMLButtonElement>('#transfer')!;
const round = mount.querySelector<HTMLButtonElement>('#round')!;
// Keep the outdoor position as the save and delivery anchor during a visit.
let room: { id:string; name:string; x:number; z:number; outsideYaw:number } | null = null;
const atCounter = () => !!room && Math.hypot(room.x - INTERIOR.counter.x, room.z - INTERIOR.counter.z) <= 2.25;
const doors = mount.querySelector<HTMLButtonElement>('#doors')!;
const piece = mount.querySelector<HTMLButtonElement>('#piece')!;
const visit = mount.querySelector<HTMLButtonElement>('#visit')!;
visit.onclick = () => {
  if (flight || visit.hidden) return;
  stopMotion();
  if (room) { yaw = room.outsideYaw; room = null; }
  else {
    const stop = nearbyRoom();
    if (!stop) return;
    room = { id:stop.id, name:stop.name, x:INTERIOR.spawn.x,z:INTERIOR.spawn.z,outsideYaw:yaw };
    yaw = INTERIOR.spawn.yaw;
  }
  pitch = -.12;
  render(0);
};
function nearbyRoom() {
  const s = game.snapshot();
  if (s.activeGear >= 2 || s.loose || s.complete) return;
  return PARCEL_STOPS.find(stop => {
    if (!INTERIOR.stops.some(id => id === stop.id)) return false;
    const mat = deliveryDoor(stop.id);
    return Math.hypot(mat.x-s.x,mat.z-s.z) <= 4.5;
  });
}
doors.onclick = () => { game.toggleDoors(); save(); render(0); };
piece.onclick = () => changeRide('piece');
let braking = false, lastImpact = -Infinity;
function changeRide(action: 'park' | 'transfer' | 'plan' | 'piece') {
  if (flight) return;
  const before = game.snapshot();
  if (action === 'park') stopMotion();
  receiptUntil = 0;
  if (action === 'park') {
    game.park(yaw,true);
    const after = game.snapshot();
    if (before.parked && !after.parked) yaw = before.parked.yaw;
    if (after.parked && !before.parked) {
      yaw = Math.atan2(after.parked.x - after.x, after.z - after.parked.z);
      pitch = -.24;
    }
  } else if (action === 'plan') game.plan();
  else {
    game.transfer(action === 'piece');
    if (before.carrying !== game.snapshot().carrying) audio.cue('pickup');
  }
  save();
  render(0);
}
park.onclick = () => changeRide('park');
transfer.onclick = () => changeRide('transfer');
round.onclick = () => changeRide('plan');
const putDown = mount.querySelector<HTMLButtonElement>('#put-down')!;
function setDown() {
  if (room) return;
  if (!game.snapshot().carrying || flight) return;
  game.drop(cameraYaw());
  receiptUntil = 0;
  save();
  render(0);
}
putDown.addEventListener('click', setDown);
const unload = mount.querySelector<HTMLButtonElement>('#courier-return')!;
const upgrade = mount.querySelector<HTMLButtonElement>('#courier-upgrade')!;
const scene = createChapterScene({
  canvas,
  world: { anchors: CHAPTER_ANCHORS },
  callbacks: { onDestinationSelect() {} },
  firstPerson: true,
  parcelStops: PARCEL_STOPS,
});

const audio = createCourierAudio();
const settings = createSettings();
mount.querySelector('#pause')!.addEventListener('click', () => { stopMotion(); save(); settings.open(); });
const shop = createShop(game, () => { audio.cue('upgrade'); save(); render(0); });
const sort = mount.querySelector<HTMLButtonElement>('#sort')!;
function sortLoad() {
  game.sort();
  save();
  render(0);
}
sort.addEventListener('click', sortLoad);
const toss = mount.querySelector<HTMLButtonElement>('#toss')!;
const ending = mount.querySelector<HTMLElement>('.ending')!;
const stats = mount.querySelector<HTMLElement>('#ending-stats')!;
const map = mount.querySelector<HTMLCanvasElement>('#radar')!.getContext('2d')!;
let restarting = false;
const pausePanel = document.querySelector<HTMLDialogElement>('.courier-settings')!;
const follow = pausePanel.querySelector<HTMLSelectElement>('#follow')!;
const rescue = pausePanel.querySelector<HTMLButtonElement>('#rescue')!;
rescue.onclick = () => {
  if (!game.resetRide()) return;
  stopMotion();
  yaw = -Math.PI/2;
  resetView();
  save();
  pausePanel.querySelector<HTMLButtonElement>('.courier-settings__resume')!.click();
  render(0);
};
const style = pausePanel.querySelector<HTMLSelectElement>('#art-style')!;
const detail = pausePanel.querySelector<HTMLSelectElement>('#detail')!;
const readable = pausePanel.querySelector<HTMLInputElement>('#readable')!;
try {
  const savedFollow = localStorage.getItem('old-follow');
  if (savedFollow && ['.82','1','1.35'].includes(savedFollow)) follow.value = savedFollow;
  if (localStorage.getItem('old-style') === 'classic') style.value = 'classic';
  const quality = localStorage.getItem('old-render');
  if (quality && ['0.75','1.25','2'].includes(quality)) detail.value = quality;
  readable.checked = localStorage.getItem('old-large') === 'yes';
} catch { /* Use defaults when storage is unavailable. */ }
function applyDisplay() {
  // Preserve crisp HTML instrumentation over a lower resolution 3D viewport.
  const retroScale = detail.value === '0.75' ? .6 : detail.value === '2' ? 1.25 : .8;
  scene.setResolution(style.value === 'retro' ? retroScale : Number(detail.value));
  document.body.classList.toggle('retro',style.value === 'retro');
  document.body.classList.toggle('large-prompts', readable.checked);
  try {
    localStorage.setItem('old-follow',follow.value);
    localStorage.setItem('old-style',style.value);
    localStorage.setItem('old-render',detail.value);
    localStorage.setItem('old-large',readable.checked ? 'yes' : 'no');
  } catch { /* Settings remain active in memory. */ }
}
follow.onchange = style.onchange = detail.onchange = readable.onchange = applyDisplay;
applyDisplay();
const music = pausePanel.querySelector<HTMLInputElement>('#music')!;
installSaveTools(pausePanel, SAVE_KEY, () => { restarting = true; });
new MutationObserver(() => { if (pausePanel.open) { document.exitPointerLock?.(); save(); } }).observe(pausePanel, {attributes:true, attributeFilter:['open']});
mount.querySelector('#again')!.addEventListener('click', () => {
  restarting = true;
  writeSave({});
  location.reload();
});
for (const keep of [true,false]) {
  const button = mount.querySelector<HTMLButtonElement>(keep ? '#continue-crew' : '#prestige')!;
  button.hidden = !keep && game.snapshot().prestige >= 20;
  button.onclick = () => {
    const next = game.nextCampaign(keep);
    if (!next || !writeSave(next)) return;
    restarting = true;
    location.reload();
  };
}
const atStart = game.snapshot();
const reticle = mount.querySelector<HTMLElement>('.courier-reticle')!;
if (atStart.activeGear >= 3) {
  text(intro.querySelector('h2')!, 'Continue in your ' + atStart.gear.name);
  text(intro.querySelector('p')!, atStart.carrying ? 'Deliver to ' + atStart.stop.name + '.' : 'Follow the arrow to your next pickup.');
  text(intro.querySelector('.courier-desktop-guide')!, 'W/S drive or reverse · A/D steer · Shift brake · Mouse look · C centre view · V park');
  text(intro.querySelector('.courier-touch-guide')!, 'Hold ↑ or ↓ to drive or reverse. Steer with ← and →. Drag to look around.');
  text(intro.querySelector('#courier-start')!, 'Continue driving');
}
const initialHeading = (initial as {heading?:unknown} | undefined)?.heading;
let yaw = typeof initialHeading === 'number' && Number.isFinite(initialHeading)
  ? initialHeading % (2*Math.PI) : Math.atan2(atStart.target.x - atStart.x, atStart.z - atStart.target.z);
if (offlineCount) {
  intro.querySelector('h2')!.textContent = 'Crew delivered ' + offlineCount + ' while away';
  writeSave({...game.serialize(), heading: yaw, savedAt: Date.now()});
}
let riding = atStart.activeGear >= 3;
let inBay = false;
let steering = 0;
let view = {offset: 0, pitch: -.1};
let lastLook = 0;
function resetView() {
  view = {offset: 0, pitch: -.1};
  lastLook = 0;
}
function cameraYaw() { return yaw + (riding ? view.offset : 0); }
let pitch = -.1;
let started = false;
let velocity = 0;
let east = 0;
let south = 0;
function stopMotion() {
  keys.clear();
  braking = false;
  velocity = steering = east = south = 0;
  drag = null;
}
let flight: { x: number; z: number; elapsed: number; duration: number } | undefined;
let guideId = '';
let guides: ChapterMapSnapshot['previews'] = [];
const keys = new Set<string>();

function text(node: HTMLElement, value: string): void {
  if (node.textContent !== value) node.textContent = value;
}

function save() { if (!restarting) writeSave({...game.serialize(), heading: room?.outsideYaw ?? yaw, savedAt:Date.now()}); }
let nextSingle = 0;
let receipt = '';
let receiptUntil = 0;
function takeAction(one = false, throwing = false) {
  if (flight) return;
  const before = game.snapshot();
  if (room && (throwing || !atCounter() || !before.carrying || room.id !== before.stop.id)) return;
  if (before.forklift) {
    game.liftPallet();
    if (!game.snapshot().forklift) {
      audio.cue('pickup');
      stopMotion();
      save();
    }
    render(0);
    return;
  }
  let missed = false;
  if (throwing) {
    const angle = Math.atan2(before.target.x - before.x, before.z - before.target.z);
    if (Math.cos(cameraYaw() - angle) < .94) {
      if (before.carrying !== 1) {
        receipt = 'Face the striped mat to throw one from the stack';
        receiptUntil = performance.now() + 1100;
        return;
      }
      game.drop(cameraYaw(), 4.5 + Math.sin(riding ? view.pitch : pitch) * 1.5);
      missed = true;
      receipt = 'Missed · Collect your parcel and try again';
      receiptUntil = performance.now() + 1400;
    }
  }
  if (!missed) game.interact(one, throwing);
  const after = game.snapshot();
  const delivered = after.delivered - before.delivered;
  if (throwing && (delivered || missed)) {
    const end = after.loose ?? before.target;
    const distance = Math.hypot(end.x - before.x, end.z - before.z);
    flight = { ...end, elapsed: 0, duration: 400 + 62 * distance };
  }
  if (after.carrying > before.carrying) {
    audio.cue('pickup');
    receipt = after.canTopUp ? (touch.matches ? 'Add one or fill your load' : 'Hold F to stack · E fills the load') : 'Loaded · ' + after.stop.name;
    receiptUntil = performance.now() + 900;
  }

  if (delivered) {
    returnStreet = streets.find(s => s.stop.id === before.stop.id);
    audio.cue(game.snapshot().complete ? 'finish' : 'delivery');
    receipt = '✓ ' + delivered + ' delivered · +' + (game.snapshot().cash - before.cash) + ' cr' + (after.streak >= 2 ? ' · ' + after.streak + ' in a row' : '');
    if (before.daily < 12 && after.daily === 12) receipt += ' · Daily run complete';
    else if (before.workStop.id !== after.workStop.id) receipt += ' · Next ' + after.workStop.name;
    receiptUntil = performance.now() + 1900;
  }
  save();
  render(0);
}
function returnLoad() {
  game.returnLoad();
  receiptUntil = 0;
  save();
  render(0);
}
function takeUpgrade() { if (!upgrade.hidden) { stopMotion(); shop.show(); } }
function look(x: number, y: number) {
  if (inBay || (!x && !y)) return;
  const delta = .003 * settings.sensitivity;
  if (riding) {
    view = orbit(view.offset,view.pitch,x*delta,-y*delta);
    lastLook = performance.now();
  } else {
    yaw += x * delta;
    pitch = Math.min(1.22, Math.max(-1.22, pitch - y * delta));
  }
}

function lockView() {
  try {
    const request = canvas.requestPointerLock?.();
    request?.catch(() => { /* Dragging the view remains available. */ });
  } catch { /* Dragging the view remains available. */ }
}

mount.querySelector('#courier-start')!.addEventListener('click', () => {
  started = true;
  audio.start();
  intro.hidden = true;
  if (matchMedia('(pointer: fine)').matches) lockView();
});
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || !started || settings.paused || shop.open || game.snapshot().complete || event.metaKey || event.ctrlKey || event.altKey) return;
  if (/^(ShiftLeft|ShiftRight|Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(event.code)) {
    event.preventDefault();
    if (!event.repeat) keys.add(event.code);
  }
  if (riding && event.code === 'KeyC') resetView();
  if (room) {
    if (!event.repeat && event.code === 'KeyI') visit.click();
    if (!event.repeat && event.code === 'KeyE') takeAction();
    if (!event.repeat && event.code === 'KeyF') takeAction(true);
    return;
  }
  if (!event.repeat && event.code === 'KeyL' && !lift.hidden) lift.click();
  if (game.snapshot().forklift) {
    if (!event.repeat && event.code === 'KeyE') takeAction();
    return;
  }
  if (!event.repeat && event.code === 'Space') {
    event.preventDefault();
    if (!toss.hidden) takeAction(true, true);
  }
  if (!event.repeat && event.code === 'KeyO' && !doors.hidden) doors.click();
  if (!event.repeat && event.code === 'KeyZ' && !piece.hidden) piece.click();
  if (!event.repeat && event.code === 'KeyI' && !visit.hidden) visit.click();
  if (!event.repeat && event.code === 'KeyV' && !park.hidden) changeRide('park');
  if (!event.repeat && event.code === 'KeyX' && !transfer.hidden) changeRide('transfer');
  if (!event.repeat && event.code === 'KeyB' && !round.hidden) changeRide('plan');
  if (!event.repeat && event.code === 'KeyG') setDown();
  if (!event.repeat && event.code === 'KeyT') sortLoad();
  if (!event.repeat && event.code === 'KeyF') {
    keys.add('KeyF');
    nextSingle = performance.now() + 400;
    takeAction(true);
  }
  if (!event.repeat && event.code === 'KeyR') returnLoad();
  if (!event.repeat && (event.code === 'KeyE' || event.code === 'KeyQ')) {
    event.preventDefault();
    if (event.code === 'KeyE') takeAction();
    else takeUpgrade();
  }
});
document.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', stopMotion);
document.addEventListener('keydown', event => {
  if (started && !settings.paused && !shop.open && !event.repeat &&
      (event.code === 'KeyP' || event.key === 'Escape')) {
    stopMotion();
    save();
  }
}, true);
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement !== canvas) stopMotion();
});

let drag: { id: number; x: number; y: number; moved: boolean } | null = null;
canvas.addEventListener('pointerdown', (event) => {
  if (!started || settings.paused || shop.open || inBay || !ending.hidden || document.pointerLockElement === canvas || event.button !== 0) return;
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  canvas.setPointerCapture(event.pointerId);
});
document.addEventListener('pointermove', (event) => {
  if (!started || settings.paused || shop.open || !ending.hidden) return;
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
    if (!started || settings.paused || shop.open || !ending.hidden) return;
    button.setPointerCapture(event.pointerId);
    keys.add(code);
  });
  for (const name of ['pointerup','pointercancel','lostpointercapture']) {
    button.addEventListener(name, () => keys.delete(code));
  }
}

toss.addEventListener('click', () => takeAction(true, true));
interact.addEventListener('click', () => takeAction());
single.addEventListener('click', () => takeAction(true));
unload.addEventListener('click', returnLoad);
upgrade.addEventListener('click', takeUpgrade);

const runButton = mount.querySelector<HTMLButtonElement>('[data-move="Run"]')!;
let lastRadar = -Infinity;
const streets = ROUNDS.map(stop => {
  const door = 'x' in stop ? stop : deliveryDoor(stop.id);
  const out = courierRoute(stop.id, door);
  return { stop, door, out, back: [...out].reverse() };
});
let returnStreet = streets.find(s => Math.hypot(s.door.x - atStart.x, s.door.z - atStart.z) <= 6);
function render(delta: number): void {
  const state = game.snapshot();
  const parked = state.parked;
  const mounted = state.activeGear >= 3 && !state.forklift;
  if (riding !== mounted || inBay !== !!state.forklift) {
    stopMotion();
    resetView();
    riding = mounted;
    inBay = !!state.forklift;
    lastRadar = -Infinity;
  }
  const facing = cameraYaw();
  reticle.hidden = riding || inBay;
  park.hidden = !started || state.gearIndex < 2 || !!state.loose || (!!parked && !state.beside) || state.complete;
  text(park, (parked ? 'Mount' : 'Park') + (touch.matches ? '' : ' [V]'));
  transfer.hidden = !started || !state.beside || !!state.loose || (!state.carrying && !parked?.count);
  rescue.hidden = !started || !riding || !!state.loose || state.complete;
  doors.hidden = !started || !parked || parked.gear < 5 || !state.beside;
  text(doors,(parked?.doors ? 'Close' : 'Open') + ' doors' + (touch.matches ? '' : ' [O]'));
  if (!doors.hidden && !parked?.doors) transfer.hidden = true;
  piece.hidden = transfer.hidden || (state.carrying || parked?.count || 0) < 2;
  text(piece,(state.carrying ? 'Stow one' : 'Take one') + (touch.matches ? '' : ' [Z]'));
  text(transfer, (state.carrying ? 'Stow' : 'Unload') + (touch.matches ? '' : ' [X]'));
  round.hidden = !started || !state.atShop || state.capacity < 2 || state.atWarehouse;
  text(round, touch.matches ? 'Two stops' : 'Two stops [B]');
  runButton.hidden = state.activeGear === 2 || inBay;
  text(runButton, riding ? 'Brake' : 'Run');
  if (runButton.getAttribute('aria-label') !== (riding ? 'Brake' : 'Sprint'))
    runButton.setAttribute('aria-label', riding ? 'Brake' : 'Sprint');
  const distance = Math.hypot(state.target.x - state.x, state.target.z - state.z);
  if (state.atShop || state.loose || parked) returnStreet = undefined;
  const path = state.carrying ? streets.find(s => s.stop.id === state.stop.id)?.out : returnStreet?.back;
  const aim = path && distance > 6 ? streetAim(path, state) : state.target;
  const direction = Math.atan2(aim.x - state.x, state.z - aim.z);
  bearing.hidden = state.complete || state.nearby;
  bearing.style.transform = `rotate(${direction - facing}rad)`;
  text(score, `${(PARCEL_TOTAL - state.delivered).toLocaleString('en-US')} left · ${state.cash} cr`);
  const eligible = !['Oversized','Heavy','Fragile','Last parcel'].includes(state.kind);
  toss.hidden = !started || !state.carrying || distance > 6 || state.nearby || !eligible;
  text(toss, touch.matches ? 'Throw one' : 'Throw one [Space]');
  if (state.complete && ending.hidden && started) {
    document.exitPointerLock?.();
    ending.hidden = false;
    text(stats, `${state.trips} personal trip${state.trips === 1 ? '' : 's'} · Staff delivered ${state.auto} · ${state.cash} cr`);
  }
  if (delta === 0 || performance.now() - lastRadar >= 50) {
    lastRadar = performance.now();
    map.clearRect(0,0,260,260);
    map.save();
    map.translate(130,130);
    map.rotate(-facing);
    const zoom = state.activeGear >= 3 ? 1.65 : 2.65;
    map.lineCap = map.lineJoin = 'round';
    map.strokeStyle = '#79929388';
    for (const [width, road] of roads) {
      map.beginPath();
      for (const [x,z] of road) map.lineTo((x-state.x)*zoom,(z-state.z)*zoom);
      map.lineWidth = width * zoom;
      map.stroke();
    }
    const dot = (x: number, z: number, radius: number, color: string) => {
      const dx = x - state.x;
      const dz = z - state.z;
      const scale = Math.min(zoom, 111 / Math.max(.1, Math.hypot(dx,dz)));
      map.fillStyle = color;
      map.beginPath();
      map.arc(dx * scale, dz * scale, radius, 0, 2 * Math.PI);
      map.fill();
    };
    if (path) {
      map.beginPath();
      for (const p of path) map.lineTo((p.x - state.x) * zoom, (p.z - state.z) * zoom);
      map.strokeStyle = '#ffe39c';
      map.lineWidth = 3;
      map.stroke();
    }
    for (const { door: point } of streets) {
      dot(point.x, point.z, 4, '#8ea8ad');
    }
    map.fillStyle = '#65eae2';
    map.fillRect((14 - state.x) * zoom - 6, (-6 - state.z) * zoom - 6, 12, 12);
    if (parked) dot(parked.x, parked.z, 8, '#f28d62');
    dot(5.3,6.75,7,'#6cd2c5');
    dot(state.target.x,state.target.z,10,'#ffc764');
    map.restore();
    map.fillStyle = 'white';
    map.beginPath();
    map.translate(130,130);
    map.rotate(yaw - facing);
    map.translate(-130,-130);
    map.moveTo(130,115);
    map.lineTo(120,140);
    map.lineTo(140,140);
    map.fill();
    map.resetTransform();
  }
  text(destination, state.complete ? 'Every parcel delivered' :
    `${state.carrying ? state.stop.name : state.loose ? 'Your load' : parked ? state.gear.name : 'Depot parcel pile'} · ${Math.max(0, Math.round(distance))} m`);
  text(load, state.complete ? 'Shift complete' : state.carrying
    ? `${state.carrying} × ${state.kind} · ${state.kind === 'Express' ? Math.max(0, Math.ceil(15 - state.timer / 1000)) + 's bonus' : state.gear.name}`
    : state.canUpgrade && state.next ? `${state.next.name} unlocked` : state.gear.name);
  putDown.hidden = !started || !state.carrying || !!flight;
  text(putDown, touch.matches ? 'Set down' : 'Set down [G]');
  if (parked) text(load, state.carrying + ' held · ' + parked.count + ' in ' + state.gear.name);
  const quantity = Math.min(state.split || Infinity, state.carrying || state.capacity);
  const parcels = quantity === 1 ? '1 parcel' : quantity + ' parcels';
  const action = state.canTopUp ? 'Add' : state.carrying ? 'Drop off' : 'Pick up';
  const key = touch.matches ? 'Tap' : 'Press E';
  let hint = '';
  if (state.nearby) {
    hint = key + ' to ' + action.toLowerCase() + ' ' + parcels + ' for ' + state.stop.name;
    if (state.canUpgrade && state.next) {
      hint += ' · ' + (touch.matches ? 'Tap upgrade' : 'Q to upgrade') + ' for ' + state.next.capacity + ' per trip';
    }
  } else if (!state.complete && distance <= (state.carrying ? 7 : 12)) {
    hint = riding
      ? (state.carrying ? 'Pull up to the mat at ' + state.stop.name : 'Pull up beside the depot pile')
      : (state.carrying ? 'Step onto the delivery mat at ' + state.stop.name : 'Walk to the taped boxes beside the depot');
  } else if (!state.complete && !state.carrying) {
    const here = PARCEL_STOPS.find(({ id }) => {
      const door = deliveryDoor(id);
      return Math.hypot(door.x - state.x, door.z - state.z) <= 3;
    });
    if (here) hint = 'Empty hands · Follow the arrow back to the depot';
  }
  single.hidden = !started || !state.canTopUp && (!state.nearby || quantity < 2);
  text(single, action + ' one' + (touch.matches ? '' : ' [F]'));
  unload.hidden = !started || !state.canReturn;
  text(unload, 'Return load' + (touch.matches ? '' : ' [R]'));
  if (state.canReturn) hint = state.canTopUp
    ? 'Room for ' + (state.capacity - state.carrying) + ' more · ' + state.stop.name
    : state.delivered < 3 && state.activeGear < 2 ? (touch.matches ? 'Hold Run to sprint' : 'Hold Shift to sprint') : '';
  if (state.gearIndex === 0 && !state.carrying && !state.complete && !state.nearby && state.delivered > 0 && state.delivered < 4 && distance > 12) {
    hint = state.cash >= 30 ? 'Backpack ready · Open the shop at the depot' : 'Return to the depot · ' + (30 - state.cash) + ' cr to your backpack';
  }
  if (!toss.hidden) hint = touch.matches ? 'Face the mat and tap Throw' : 'Face the mat and press Space to throw';
  if (state.carrying && state.kind === 'Fragile' && !state.nearby) hint = 'Fragile · Hand over at the mat for 15 cr each';
  if (performance.now() < receiptUntil) hint = receipt;
  sort.hidden = !started || !state.atWarehouse || state.sorted || !!state.carrying || state.complete;
  text(sort, touch.matches ? 'Sort load' : 'Sort load [T]');
  if (state.atWarehouse && !state.carrying && !state.complete) {
    hint = state.sorted ? 'Sorted · Pick up at the depot for +5 cr per parcel' : 'Sort your next load for 15 cr and a delivery bonus';
  }
  if (!state.carrying && state.delivered === PARCEL_TOTAL - 1) hint = 'One sealed parcel remains. Take it to Island Light yourself.';
  if (state.split && state.carrying && !state.nearby) hint = 'First stop · ' + state.split + ' for ' + state.stop.name + ' · +20%';
  if (parked) {
    sort.hidden = true;
    if (!state.carrying) hint = state.beside ? (parked.count ? 'Unload parcels or mount to drive' : 'Mount to continue') : 'Return to your ' + state.gear.name;
  }
  if (state.loose) {
    hint = performance.now() < receiptUntil ? receipt : state.nearby ? (touch.matches ? 'Tap Recover' : 'Press E') + ' to collect your load' : 'Return to your load · ' + state.stop.name;
    single.hidden = sort.hidden = true;
  }
  if (state.manualPickup && !state.carrying) hint = 'Pick up by hand, then stow beside your ' + state.gear.name;
  if (!doors.hidden && !parked?.doors) hint = 'Open cargo doors to transfer parcels';
  if (riding && performance.now() - lastImpact < 1600) hint = 'Blocked · Reverse away or use vehicle recovery in Pause';
  tip.classList.toggle('riding', state.activeGear >= 3 && !state.forklift);
  tip.classList.toggle('recovering', !!state.loose || !!state.forklift);
  tip.hidden = !hint || !started;
  text(tip, hint);
  interact.hidden = !!flight || !(state.nearby || state.canTopUp) || !started;
  text(interact, (state.loose ? 'Recover' : state.canTopUp ? 'Fill load' : action + (quantity > 1 ? ' all' : '')) + (touch.matches ? '' : ' [E]'));
  if (started && state.manualPickup) {
    interact.hidden = single.hidden = false;
    text(interact,'Pick up ' + (state.handLimit-state.carrying) + (touch.matches ? '' : ' [E]'));
    text(single,'Pick up one' + (touch.matches ? '' : ' [F]'));
  }
  upgrade.hidden = !state.atShop || !started;
  text(upgrade, touch.matches ? 'Depot shop' : 'Depot shop [Q]');

  lift.hidden = !started || !state.atWarehouse || state.level < 2 || state.gearIndex < 2 || !!parked || !!state.carrying || !!state.loose || state.delivered >= PARCEL_TOTAL - 1;
  text(lift, (state.forklift ? 'Leave' : 'Forklift') + (touch.matches ? '' : ' [L]'));
  map.canvas.hidden = !!state.forklift;
  if (state.forklift) {
    const {raised,progress} = state.forklift;
    bearing.hidden = single.hidden = park.hidden = upgrade.hidden = sort.hidden = true;
    text(destination, 'Dispatch bay · ' + Math.round(progress * 100) + '%');
    text(load, state.gear.name + ' · ' + state.capacity + ' parcels');
    tip.hidden = false;
    text(tip, !raised ? 'Lift the pallet' : progress < 1 ? (touch.matches ? 'Hold ↑ to drive to the loading dock' : 'Hold W to drive to the loading dock') : 'Lower the pallet to load your vehicle');
    interact.hidden = raised && progress < 1;
    text(interact, (raised ? 'Load' : 'Lift') + (touch.matches ? '' : ' [E]'));
  }
  const entrance = !room && started ? nearbyRoom() : undefined;
  visit.hidden = !room && !entrance;
  text(visit,(room ? 'Exit' : 'Enter') + (touch.matches ? '' : ' [I]'));
  if (room) {
    const match = !!state.carrying && room.id === state.stop.id;
    const ready = atCounter() && match;
    map.canvas.hidden = bearing.hidden = putDown.hidden = toss.hidden = park.hidden = true;
    single.hidden = transfer.hidden = piece.hidden = doors.hidden = upgrade.hidden = true;
    interact.hidden = !ready;
    tip.hidden = false;
    text(destination, room.name);
    text(tip, performance.now()<receiptUntil ? receipt : ready
      ? (touch.matches ? 'Tap to deliver at the counter' : 'E · Hand over at counter')
      : match ? 'Walk up to the counter' : 'Exit to return to the street');
  }
  const vehicle = state.activeGear >= 3 ? 'bike' as const : 'handcart' as const;
  const routeId = state.carrying && !state.nearby ? state.stop.id : '';
  if (routeId !== guideId) {
    guideId = routeId;
    guides = [];
    if (routeId) {
      const leg = {
        from: 'depot', to: state.stop.id, mode: vehicle,
        points: courierRoute(state.stop.id, state.target), durationMs: 0,
      };
      guides = [{ id: routeId, name: state.stop.name, durationMs: leg.durationMs,
        payout: 0, distanceM: 0,
        legs: [leg] }];
    }
  }
  if (started) audio.update(room ? Math.hypot(east,south)*4 : state.speed, state.activeGear, settings.volume, music.checked, velocity < -.01, braking);
  const mapView: ChapterMapSnapshot = {
    stage: state.complete ? 'complete' : 'market',
    orders: state.carrying && !('x' in state.stop) ? [{
      id: state.stop.id, name: state.stop.name, stopId: state.stop.id, parcel: '', payout: 0, status: 'selected',
    }] : [],
    selected: state.carrying ? [state.stop.id] : [],
    selectedPlanId: routeId || null,
    previews: guides,
    vehicle,
    activity: 'idle',
    activeLeg: null,
    progress: 0,
    landing: null,
    liftReady: false,
    canRelocate: false,
  };
  if (flight) {
    flight.elapsed += delta;
    if (flight.elapsed >= flight.duration) flight = undefined;
  }
  scene.update(mapView, delta, {
    room, follow: Number(follow.value), brake: braking, turn: Math.abs(steering) > .27 ? Math.sign(steering) : 0, reverse: velocity < -.01,
    retro: style.value === 'retro',
    handling: state.handling, loose: flight ? null : state.loose, kind: state.kind, address: state.stop.name,
    flight,
    forklift: state.forklift ?? undefined, company: state.company, theme: state.theme, parked: parked ?? undefined, gear: state.activeGear, count: state.carrying, speed: state.speed,
    workPath: streets.find(s => s.stop.id === state.workStop.id)?.out, workProgress: state.staffProgress,
    employees: state.employees, level: state.level,
    fov: settings.fov, delivered: state.delivered, walking: state.activeGear === 0, stock: state.stock / PARCEL_TOTAL,
    carrying: state.carrying > 0, eye: { x: state.x, z: state.z, yaw: facing, heading: yaw, pitch: riding ? view.pitch : pitch },
  });
}

const observer = new ResizeObserver(() => {
  scene.resize(canvas.clientWidth, canvas.clientHeight);
  render(0);
});
observer.observe(canvas);
let previous: number | null = null;
let savedAt = 0;
let held = 0;
function controller(seconds: number) {
  if (!document.hasFocus()) return null;
  const pad = navigator.getGamepads?.().find(p => p?.mapping === 'standard');
  if (!pad) { held = 0; return null; }
  const buttons = pad.buttons.reduce((mask,b,i) => b.pressed ? mask | (1<<i) : mask, 0);
  const pressed = buttons & ~held;
  held = buttons;
  if ((pressed & (1<<5)) && !visit.hidden) { visit.click(); return null; }
  if ((pressed & 1) && !interact.hidden) takeAction();
  if ((pressed & 2) && !park.hidden) { changeRide('park'); return null; }
  if (pressed & 4) {
    if (!transfer.hidden) changeRide('transfer');
    else if (!doors.hidden) doors.click();
  }
  if ((pressed & 8) && !putDown.hidden) setDown();
  if (pressed & (1 << 11)) resetView();
  const axis = (i:number) => {
    const n = pad.axes[i] ?? 0;
    return Math.sign(n) * Math.max(0, Math.abs(n) - .15) / .85;
  };
  look(axis(2)*seconds*740,axis(3)*seconds*575);
  return {right:axis(0),forward:-axis(1),modifier:!!(held & 16)};
}

function frame(now: number): void {
  const delta = previous === null ? 0 : Math.min(100, now - previous);
  previous = now;
  if (!document.hidden) {
    if (settings.paused || shop.open) {
      stopMotion();
      audio.update(0, 0, 0);
      requestAnimationFrame(frame);
      return;
    }
    if (started && !shop.open && !game.snapshot().complete) {
      game.tick(delta);
      if (keys.has('KeyF') && now >= nextSingle) {
        const load = game.snapshot();
        if (load.canTopUp || (load.carrying && load.nearby)) {
          nextSingle = now + 360 / (1 + load.handling * .4);
          takeAction(true);
        } else keys.delete('KeyF');
      }
      const s = delta / 1000;
      const horizontal = Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft'));
      const vertical = Number(keys.has('ArrowUp')) - Number(keys.has('ArrowDown'));
      if (!riding && !inBay) {
        yaw += horizontal * s * 1.8;
        pitch = Math.min(1.22, Math.max(-1.22, pitch + vertical * s));
      }
      const pad = controller(s);
      const forward = (Number(keys.has('KeyW') || (!riding && keys.has('Run'))) - Number(keys.has('KeyS')))
        || ((riding || inBay) && vertical) || pad?.forward || 0;
      const right = (Number(keys.has('KeyD')) - Number(keys.has('KeyA'))) || (riding && horizontal) || pad?.right || 0;
      if (game.snapshot().forklift) {
        game.move(0,-forward,s);
      } else if (game.snapshot().activeGear >= 3) {
        east = south = 0;
        const ride = game.snapshot().activeGear;
        const brake = pad?.modifier || keys.has('Run') || keys.has('ShiftLeft') || keys.has('ShiftRight');
        braking = brake || forward * velocity < 0;
        const motion = drive(velocity, steering, ride, forward, right, brake, s);
        velocity = motion.velocity;
        steering = motion.steering;
        yaw += motion.rotation;
        game.move(Math.sin(yaw) * velocity, -Math.cos(yaw) * velocity, s,false,yaw);
        if (game.snapshot().blocked) {
          velocity = 0;
          braking = true;
          lastImpact = now;
        }
        if (s && game.snapshot().speed < .001) velocity = 0;
        if (velocity && now - lastLook > 950) {
          const blend = Math.exp(-4*s);
          view.offset *= blend;
          view.pitch = -.1 + (view.pitch + .1)*blend;
        }
      } else {
        velocity = 0;
        const norm = Math.max(1, Math.hypot(forward, right));
        const blend = 1 - Math.exp(-(forward || right ? 16 : 26) * s);
        east += ((Math.sin(yaw) * forward + Math.cos(yaw) * right) / norm - east) * blend;
        south += ((-Math.cos(yaw) * forward + Math.sin(yaw) * right) / norm - south) * blend;
        if (Math.hypot(east, south) < .005) east = south = 0;
        if (room) {
          const { minX, maxX, minZ, maxZ } = INTERIOR.walkable;
          room.x = Math.max(minX, Math.min(maxX, room.x + east * s * 4));
          room.z = Math.max(minZ, Math.min(maxZ, room.z + south * s * 4));
        } else game.move(east, south, s, pad?.modifier || keys.has('Run') || keys.has('ShiftLeft') || keys.has('ShiftRight'));
      }
      if (now - savedAt > 2500) { save(); savedAt = now; }
    }
    render(delta);
  }
  requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', () => {
  previous = null;
  stopMotion();
  if (document.hidden) save();
});
window.addEventListener('pagehide', save);
render(0);
requestAnimationFrame(frame);
