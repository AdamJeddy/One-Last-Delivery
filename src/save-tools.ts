/**
 * Manual save tools for the courier release.
 *
 * `installSaveTools(parent, key)` appends a compact, collapsible panel with
 * three manual backup slots, JSON export and a validated JSON import. It only
 * touches the save at `key` and keys `${key}-backup-1` … `${key}-backup-3`.
 * Records keep the chapter-save envelope (`{ version: 1, game }`), so a backup
 * stays compatible with `readChapterSave`; this release accepts game version 2.
 * Every record is validated before use, restoring asks for confirmation and
 * reloads, and a damaged or blocked record never overwrites the current save.
 */

const ENVELOPE_VERSION = 1;
const GAME_VERSION = 2;
const SLOT_COUNT = 3;
const EXPORT_FILE = 'one-last-delivery-save.json';

const TEXT = 'font:12px/1.35 system-ui,sans-serif;color:#e9f2ed;';
const PANEL_STYLE = `${TEXT}display:grid;gap:6px;padding:8px 10px;border:1px solid #38534c;border-radius:8px;background:#0f1b18;`;
const SUMMARY_STYLE = `${TEXT}font-weight:600;cursor:pointer;`;
const ROW_STYLE = 'display:flex;align-items:center;gap:6px;';
const SLOT_STYLE = `${TEXT}min-width:42px;opacity:.85;white-space:nowrap;`;
const SLOT_STATE_STYLE = `${TEXT}flex:1;opacity:.65;white-space:nowrap;`;
const BUTTON_STYLE = `${TEXT}padding:3px 7px;border:1px solid #47645c;border-radius:5px;background:#1d302b;color:inherit;cursor:pointer;`;
const STATUS_STYLE = `${TEXT}margin:0;min-height:1.4em;opacity:.85;`;
const JSON_STYLE = `${TEXT}box-sizing:border-box;width:100%;min-height:44px;resize:vertical;padding:4px 6px;border:1px solid #38534c;border-radius:5px;background:#0b1512;color:inherit;font-family:ui-monospace,monospace;`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Return the stored JSON only when both envelope and game schema validate. */
function parseSave(raw: string | null): string | null {
  if (raw === null) return null;
  try {
    const record: unknown = JSON.parse(raw);
    if (!isRecord(record) || record.version !== ENVELOPE_VERSION) return null;
    const game = record.game;
    if (!isRecord(game) || game.version !== GAME_VERSION) return null;
    const limits = {delivered:10000, gear:6, carrying:10000, employees:5, level:3, cash:1000000};
    for (const [field, max] of Object.entries(limits)) {
      const value = game[field];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) return null;
    }
    if (!Number.isFinite(game.x) || !Number.isFinite(game.z)) return null;
    let booked = Number(game.delivered) + Number(game.carrying);
    for (const load of [game.parked, game.loose]) {
      if (load == null) continue;
      if (!isRecord(load) || !Number.isFinite(load.x) || !Number.isFinite(load.z)
          || !Number.isInteger(load.count) || Number(load.count) < 0) return null;
      booked += Number(load.count);
    }
    return booked <= 10000 ? raw : null;
  } catch {
    return null;
  }
}

function readSave(key: string): string | null {
  try {
    return parseSave(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function writeSave(key: string, raw: string): boolean {
  try {
    localStorage.setItem(key, raw);
    return true;
  } catch {
    return false;
  }
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, text: string, style: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = text;
  node.style.cssText = style;
  return node;
}

export function installSaveTools(parent: HTMLElement, key: string, beforeReload: () => void = () => {}): void {
  const panel = document.createElement('details');
  panel.className = 'save-tools';
  panel.setAttribute('aria-label', 'Save backups');
  panel.style.cssText = PANEL_STYLE;
  panel.open = true;
  panel.append(make('summary', 'Save backups', SUMMARY_STYLE));

  const status = make('p', '', STATUS_STYLE);
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const slotStates: HTMLElement[] = [];

  function slotKey(index: number): string {
    return `${key}-backup-${index}`;
  }

  function say(message: string): void {
    status.textContent = message;
  }

  function reload(): void {
    try {
      beforeReload();
      globalThis.location.reload();
    } catch {
      say('Save restored. Reload the page to continue.');
    }
  }

  function backup(index: number): void {
    const current = readSave(key);
    if (current === null) return say('No valid save to back up yet.');
    if (!writeSave(slotKey(index), current)) {
      return say('Could not write that backup. Existing saves are unchanged.');
    }
    slotStates[index - 1].textContent = 'Saved';
    say(`Backup ${index} saved.`);
  }

  function restore(index: number): void {
    const saved = readSave(slotKey(index));
    if (saved === null) return say(`Slot ${index} is empty or damaged. Your save is unchanged.`);
    if (!globalThis.confirm(`Restore backup ${index}? Your current save will be replaced.`)) {
      return say('Restore cancelled.');
    }
    if (!writeSave(key, saved)) return say('Could not restore that backup. Your save is unchanged.');
    reload();
  }

  for (let index = 1; index <= SLOT_COUNT; index += 1) {
    const row = document.createElement('div');
    row.style.cssText = ROW_STYLE;
    const state = make('span', readSave(slotKey(index)) === null ? 'Empty' : 'Saved', SLOT_STATE_STYLE);
    slotStates.push(state);
    const backupButton = make('button', 'Save backup', BUTTON_STYLE);
    backupButton.type = 'button';
    backupButton.setAttribute('aria-label', `Save backup to slot ${index}`);
    backupButton.addEventListener('click', () => backup(index));
    const restoreButton = make('button', 'Restore', BUTTON_STYLE);
    restoreButton.type = 'button';
    restoreButton.setAttribute('aria-label', `Restore slot ${index}`);
    restoreButton.addEventListener('click', () => restore(index));
    row.append(make('span', `Slot ${index}`, SLOT_STYLE), state, backupButton, restoreButton);
    panel.append(row);
  }

  const json = make('textarea', '', JSON_STYLE);
  json.rows = 3;
  json.placeholder = 'Paste an exported save JSON here, then press Import JSON.';
  json.setAttribute('aria-label', 'Save JSON');

  function importSave(): void {
    const text = json.value.trim();
    if (text === '') return say('Paste a save JSON export into the box first.');
    const imported = parseSave(text);
    if (imported === null) {
      return say('Import rejected: expected envelope version 1 with game version 2.');
    }
    if (!globalThis.confirm('Import this save? Your current save will be replaced.')) {
      return say('Import cancelled.');
    }
    if (!writeSave(key, imported)) {
      return say('Could not store the imported save. Your current save is unchanged.');
    }
    reload();
  }

  function exportSave(): void {
    const current = readSave(key);
    if (current === null) return say('No valid save to export yet.');
    json.value = current;
    try {
      const link = document.createElement('a');
      link.download = EXPORT_FILE;
      if (typeof URL.createObjectURL === 'function') {
        const url = URL.createObjectURL(new Blob([current], { type: 'application/json' }));
        link.href = url;
        link.click();
        if (typeof URL.revokeObjectURL === 'function') {
          setTimeout(() => URL.revokeObjectURL(url), 0);
        }
      } else {
        link.href = `data:application/json;charset=utf-8,${encodeURIComponent(current)}`;
        link.click();
      }
      say('Save JSON exported and shown below.');
    } catch {
      say('Save JSON shown below; copy it to keep a file.');
    }
  }

  const actions = document.createElement('div');
  actions.style.cssText = ROW_STYLE;
  const exportButton = make('button', 'Export JSON', BUTTON_STYLE);
  exportButton.type = 'button';
  exportButton.addEventListener('click', exportSave);
  const importButton = make('button', 'Import JSON', BUTTON_STYLE);
  importButton.type = 'button';
  importButton.addEventListener('click', importSave);
  actions.append(exportButton, importButton);

  panel.append(actions, json, status);
  parent.append(panel);
}
