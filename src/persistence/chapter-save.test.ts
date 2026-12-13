import { afterEach, describe, expect, it, vi } from 'vitest';
import { createChapterSaveWriter, readChapterSave } from './chapter-save';

afterEach(() => vi.unstubAllGlobals());

describe('chapter browser save', () => {
  it('round-trips a route in progress without a second write for unchanged state', () => {
    let stored: string | null = null;
    const setItem = vi.fn((_key: string, value: string) => { stored = value; });
    vi.stubGlobal('localStorage', { getItem: () => stored, setItem });
    const snapshot = { credits: 54, active: { leg: 1, elapsedMs: 1234 }, delivered: ['fish-1'] };
    const write = createChapterSaveWriter();

    expect(write(snapshot)).toBe(true);
    expect(readChapterSave()).toEqual(snapshot);
    expect(write(snapshot)).toBe(true);
    expect(setItem).toHaveBeenCalledTimes(1);
  });

  it('opens a fresh chapter when storage is blocked, corrupt, or from another version', () => {
    for (const saved of ['broken json', '{"version":2,"game":{}}', '{"version":1}']) {
      vi.stubGlobal('localStorage', { getItem: () => saved });
      expect(readChapterSave()).toBeUndefined();
    }

    vi.stubGlobal('localStorage', {
      getItem() { throw new Error('Storage unavailable'); },
      setItem() { throw new Error('Storage unavailable'); },
    });
    expect(readChapterSave()).toBeUndefined();
    expect(createChapterSaveWriter()({})).toBe(false);
  });
});
