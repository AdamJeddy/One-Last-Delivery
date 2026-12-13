import './styles.css';
import './chapter-shell.css';
import { createChapterGame } from './simulation/chapter';
import { createChapterScene } from './scene/chapter-scene';
import { createChapterHud } from './ui/chapter-hud';
import { createChapterSaveWriter, readChapterSave } from './persistence/chapter-save';

const mount = document.getElementById('app');
if (!mount) throw new Error('Game container is missing.');

const game = createChapterGame(readChapterSave());
document.title = 'One Last Delivery — The First Lift';
const save = createChapterSaveWriter();
const map = document.createElement('div');
map.className = 'map';
const canvas = document.createElement('canvas');
canvas.id = 'scene';
canvas.setAttribute('aria-label', '3D map of the harbour and hillside');
map.append(canvas);
const hudMount = document.createElement('div');
hudMount.className = 'chapter-hud-mount';
const storageStatus = document.createElement('p');
storageStatus.className = 'chapter-save-notice';
storageStatus.textContent = 'Progress can’t be saved in this browser.';
storageStatus.setAttribute('role', 'status');
storageStatus.hidden = true;
mount.dataset.chapter = 'first-lift';
mount.replaceChildren(map, hudMount, storageStatus);

function saveProgress(): void {
  storageStatus.hidden = save(game.serialize());
}

const scene = createChapterScene({
  canvas,
  world: game.snapshot().scene.world,
  callbacks: {
    onDestinationSelect(id) {
      game.selectDestination(id);
      sync();
    },
  },
});
const hud = createChapterHud(hudMount, game, sync);

function sync(): void {
  const snapshot = game.snapshot();
  hud.update(snapshot);
  scene.update(snapshot, 0);
  saveProgress();
}

function resize(): void {
  scene.resize(canvas.clientWidth, canvas.clientHeight);
}

const observer = new ResizeObserver(resize);
observer.observe(map);
resize();
sync();

let previous: number | null = null;
let savedAt = 0;
function frame(now: number): void {
  const delta = previous === null ? 0 : Math.min(100, now - previous);
  previous = now;
  if (!document.hidden) {
    game.tick(delta);
    const snapshot = game.snapshot();
    scene.update(snapshot, delta);
    hud.update(snapshot);
    if (now - savedAt > 500) {
      saveProgress();
      savedAt = now;
    }
  }
  requestAnimationFrame(frame);
}

window.addEventListener('pagehide', saveProgress);
document.addEventListener('visibilitychange', () => {
  previous = null;
  if (document.hidden) saveProgress();
});
requestAnimationFrame(frame);
