/**
 * Pause menu and settings for the courier chapter.
 *
 * `createSettings()` owns one native `<dialog>`. It handles the pause menu
 * itself — opening, closing, focus, Escape/P shortcuts and persistence — but
 * deliberately leaves the game loop, pointer lock and the pause button to the
 * caller. The caller reads `paused`, `sensitivity`, `fov` and `volume` each
 * frame:
 *
 *   const settings = createSettings();
 *   pauseButton.addEventListener('click', () => settings.open());
 *   // frame loop: skip simulation while settings.paused is true, multiply look
 *   // deltas by settings.sensitivity, apply settings.fov to the camera, and use
 *   // settings.volume for audio.
 *
 * The dialog is a child of <body>, so it survives game markup re-renders and
 * is displayed in the browser's top layer. The stylesheet is imported here so
 * importing this module is all the integration needs.
 */

import './courier-settings.css';

const DIALOG_ID = 'courier-settings';
const STORAGE_KEY = 'one-last-delivery-courier-settings-v1';
const STORAGE_VERSION = 1;

export interface CourierSettings {
  open(): void;
  readonly paused: boolean;
  readonly sensitivity: number;
  readonly fov: number;
  readonly volume: number;
}

interface SettingsValues {
  volume: number;
  sensitivity: number;
  fov: number;
}

type Field = keyof SettingsValues;

interface RangeSpec {
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly initial: number;
  format(value: number): string;
  describe(value: number): string;
}

const FIELDS: readonly Field[] = ['volume', 'sensitivity', 'fov'];

const RANGES: Record<Field, RangeSpec> = {
  volume: {
    label: 'Volume',
    min: 0,
    max: 1,
    step: 0.01,
    initial: 0.8,
    format: (value) => `${Math.round(value * 100)}%`,
    describe: (value) => `${Math.round(value * 100)} percent`,
  },
  sensitivity: {
    label: 'Mouse sensitivity',
    min: 0.3,
    max: 2,
    step: 0.05,
    initial: 1,
    format: (value) => `${value.toFixed(2)}×`,
    describe: (value) => `${value.toFixed(2)} times`,
  },
  fov: {
    label: 'Field of view',
    min: 50,
    max: 90,
    step: 1,
    initial: 68,
    format: (value) => `${Math.round(value)}°`,
    describe: (value) => `${Math.round(value)} degrees`,
  },
};

/** Key/action pairs for the in-dialog cheat sheet, kept deliberately short. */
const CONTROLS: readonly (readonly [string, string])[] = [
  ['WASD', 'Walk'],
  ['Mouse', 'Look'],
  ['E', 'Interact'],
  ['F', 'Hold to stack or hand over'],
  ['B', 'Load two stops'],
  ['V', 'Park or mount'],
  ['L', 'Forklift at sorter bay'],
  ['X', 'Unload or stow'],
  ['G', 'Set down'],
  ['Shift', 'Sprint'],
  ['R', 'Unload'],
  ['Q', 'Shop at depot'],
  ['Space', 'Throw'],
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Snap a value to its control's step and clamp it into range. */
function snap(field: Field, value: number): number {
  const { min, max, step } = RANGES[field];
  const stepped = min + Math.round((value - min) / step) * step;
  return Number(clamp(stepped, min, max).toFixed(3));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readStored(): Partial<SettingsValues> {
  const stored: Partial<SettingsValues> = {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return stored;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== STORAGE_VERSION || !isRecord(parsed.settings)) {
      return stored;
    }
    for (const field of FIELDS) {
      const candidate = parsed.settings[field];
      if (typeof candidate === 'number' && Number.isFinite(candidate)) stored[field] = candidate;
    }
  } catch {
    // Blocked storage or a damaged record should never stop the menu opening.
  }
  return stored;
}

function writeStored(values: SettingsValues): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: STORAGE_VERSION, settings: values }),
    );
  } catch {
    // Persistence is best effort; the menu still works for this session.
  }
}

function controlsMarkup(): string {
  return CONTROLS.map(
    ([key, action]) =>
      `<div class="courier-settings__key"><dt><kbd>${key}</kbd></dt><dd>${action}</dd></div>`,
  ).join('\n        ');
}

function fieldsMarkup(): string {
  return FIELDS.map((field) => {
    const spec = RANGES[field];
    const id = `${DIALOG_ID}-${field}`;
    return `<div class="courier-settings__field">
          <div class="courier-settings__field-head">
            <label class="courier-settings__label" for="${id}">${spec.label}</label>
            <output class="courier-settings__value" id="${id}-value" for="${id}" aria-hidden="true"></output>
          </div>
          <input class="courier-settings__range" id="${id}" type="range" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${spec.initial}">
        </div>`;
  }).join('\n        ');
}

function dialogMarkup(): string {
  return `
<dialog id="${DIALOG_ID}" class="courier-settings" aria-labelledby="${DIALOG_ID}-title" aria-describedby="${DIALOG_ID}-description">
  <header class="courier-settings__header">
    <div class="courier-settings__heading">
      <p class="courier-settings__eyebrow">Harbour shift · paused</p>
      <h2 class="courier-settings__title" id="${DIALOG_ID}-title">Paused</h2>
      <p class="courier-settings__lede" id="${DIALOG_ID}-description">Take a breath. Adjust the sound and view, then get back to the parcels.</p>
    </div>
    <button class="courier-settings__resume" type="button">Resume</button>
  </header>
  <section class="courier-settings__section courier-settings__section--controls" aria-labelledby="${DIALOG_ID}-controls-title">
    <h3 class="courier-settings__section-title" id="${DIALOG_ID}-controls-title">Controls</h3>
    <dl class="courier-settings__keys">
        ${controlsMarkup()}
    </dl>
  </section>
  <section class="courier-settings__section" aria-labelledby="${DIALOG_ID}-preferences-title">
    <h3 class="courier-settings__section-title" id="${DIALOG_ID}-preferences-title">Settings</h3>
        ${fieldsMarkup()}
        <label>Chase camera <select id="follow"><option value=".82">Close</option><option value="1" selected>Standard</option><option value="1.35">Wide</option></select></label>
        <button type="button" id="rescue" hidden>Return vehicle to depot with cargo</button>
        <label>Art style <select id="art-style"><option value="retro">Retro 3D</option><option value="classic">Original</option></select></label>
        <label>Rendering <select id="detail"><option value="0.75">Performance</option><option value="1.25" selected>Balanced</option><option value="2">High</option></select></label>
        <label><input type="checkbox" id="music"> Harbour radio</label>
        <label><input type="checkbox" id="readable"> Large prompts</label>
        <p>Driving · W/S drive and reverse, A/D steer. Arrow keys also drive. Hold Shift to brake. V parks and exits. O toggles cargo doors. X transfers a stack and Z transfers one. Move the mouse to look around and press C to centre the camera.</p>
        <p>Controller · left stick moves, right stick looks. Click the right stick to centre the camera. A interacts, B parks, X transfers cargo and Y sets it down. Hold LB to sprint or brake.</p>
  </section>
  <footer class="courier-settings__footer">
    <p class="courier-settings__shortcut"><kbd>P</kbd> or <kbd>Esc</kbd> to resume</p>
    <p class="courier-settings__note">Settings save automatically</p>
  </footer>
</dialog>`;
}

function queryPart<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (element === null) throw new Error(`Pause dialog is missing ${selector}.`);
  return element;
}

export function createSettings(): CourierSettings {
  const values = {} as SettingsValues;
  for (const field of FIELDS) values[field] = RANGES[field].initial;
  const stored = readStored();
  for (const field of FIELDS) {
    const candidate = stored[field];
    if (candidate !== undefined) values[field] = snap(field, candidate);
  }

  // A previous instance (for example after a hot update) must not leave a
  // second dialog with duplicate ids in the page.
  document.getElementById(DIALOG_ID)?.remove();

  const template = document.createElement('template');
  template.innerHTML = dialogMarkup();
  const built = template.content.firstElementChild;
  if (built === null) throw new Error('Could not build the pause dialog.');
  // A non-null alias keeps the narrowing inside the closures below.
  const dialog = built as HTMLDialogElement;
  document.body.append(dialog);

  const resume = queryPart<HTMLButtonElement>(dialog, '.courier-settings__resume');
  const controls = {} as Record<Field, { input: HTMLInputElement; output: HTMLOutputElement }>;
  for (const field of FIELDS) {
    controls[field] = {
      input: queryPart<HTMLInputElement>(dialog, `#${DIALOG_ID}-${field}`),
      output: queryPart<HTMLOutputElement>(dialog, `#${DIALOG_ID}-${field}-value`),
    };
  }

  function display(field: Field): void {
    const spec = RANGES[field];
    const { input, output } = controls[field];
    output.textContent = spec.format(values[field]);
    input.setAttribute('aria-valuetext', spec.describe(values[field]));
  }

  for (const field of FIELDS) {
    const { input } = controls[field];
    input.value = String(values[field]);
    display(field);
    input.addEventListener('input', () => {
      const next = input.valueAsNumber;
      values[field] = snap(field, Number.isFinite(next) ? next : RANGES[field].initial);
      display(field);
      writeStored(values);
    });
  }

  let lastFocused: HTMLElement | null = null;

  function isOpen(): boolean {
    return dialog.open || dialog.hasAttribute('open');
  }

  function restoreFocus(): void {
    const previous = lastFocused;
    lastFocused = null;
    if (previous === null || !previous.isConnected) return;
    try {
      previous.focus({ preventScroll: true });
    } catch {
      // Focus restoration is a courtesy, never a failure.
    }
  }

  function syncClosed(): void {
    writeStored(values);
    restoreFocus();
  }

  function open(): void {
    if (isOpen() || document.querySelector('.depot-shop[open]')) return;
    document.exitPointerLock?.();
    lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (typeof dialog.showModal === 'function') {
      try {
        dialog.showModal();
      } catch {
        // Some embedded browsers expose showModal but cannot run it; fall back
        // to the non-modal `open` attribute below.
      }
    }
    if (!dialog.open) dialog.setAttribute('open', '');
    try {
      resume.focus({ preventScroll: true });
    } catch {
      // The dialog remains usable with the browser's own initial focus.
    }
  }

  function closeDialog(): void {
    if (!isOpen()) return;
    if (typeof dialog.close === 'function') {
      try {
        dialog.close();
      } catch {
        // Fall back to removing the attribute below.
      }
    }
    if (isOpen()) dialog.removeAttribute('open');
    // Do this immediately as well: shimmed environments may skip `close`.
    syncClosed();
  }

  resume.addEventListener('click', closeDialog);
  dialog.addEventListener('close', syncClosed);
  dialog.addEventListener('cancel', (event) => {
    // Route Escape through closeDialog so persistence and focus always run.
    event.preventDefault();
    closeDialog();
  });

  function onKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.repeat || event.isComposing) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const pauseKey = event.code === 'KeyP' || event.key === 'p' || event.key === 'P';
    const escapeKey = event.key === 'Escape' || event.key === 'Esc';
    if (!pauseKey && !escapeKey) return;
    if (isOpen()) {
      event.preventDefault();
      closeDialog();
      return;
    }
    // Another native dialog (the depot shop) owns Escape while it is open;
    // leave the key alone so its own close behaviour still works.
    if (document.querySelector('dialog[open]') !== null) return;
    event.preventDefault();
    open();
  }

  document.addEventListener('keydown', onKeydown);
  window.addEventListener('pagehide', () => writeStored(values));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) writeStored(values);
  });

  return {
    open,
    get paused() {
      return isOpen();
    },
    get sensitivity() {
      return values.sensitivity;
    },
    get fov() {
      return values.fov;
    },
    get volume() {
      return values.volume;
    },
  };
}
