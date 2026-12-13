const SAVE_KEY = 'one-last-delivery-first-lift-v1';
const VERSION = 1;

export function readChapterSave(): unknown {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw === null) return undefined;
    const record: unknown = JSON.parse(raw);
    if (typeof record === 'object' && record !== null && 'version' in record &&
        record.version === VERSION && 'game' in record) {
      return record.game;
    }
  } catch {
    // Private browsing or a damaged save should still allow a new shift.
  }
  return undefined;
}

export function createChapterSaveWriter(): (game: unknown) => boolean {
  let lastSaved = '';
  return (game) => {
    try {
      const serialized = JSON.stringify({ version: VERSION, game });
      if (serialized !== lastSaved) {
        localStorage.setItem(SAVE_KEY, serialized);
        lastSaved = serialized;
      }
      return true;
    } catch {
      return false;
    }
  };
}
