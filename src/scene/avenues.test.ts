import { it, expect } from 'vitest';
import { applyChapterTerrain, restoreChapterTerrain, groundAt } from './chapter-layout';
import { HOMES } from '../shared/neighbourhood';
import { DISTRICTS } from '../simulation/campaign';

it('provides level building pads and restores the earlier hillside after leaving first person', () => {
  const oldHeight = groundAt(18, -36);
  applyChapterTerrain(true);
  try {
    for (const { x,z } of [...HOMES,...DISTRICTS]) {
      for (const dx of [-3,0,3]) for (const dz of [-6,0,3]) {
        expect(groundAt(x+dx,z+dz)).toBeCloseTo(.2);
      }
    }
    expect(groundAt(0,-90)).toBeGreaterThan(3);
  } finally { restoreChapterTerrain(); }
  expect(groundAt(18,-36)).toBe(oldHeight);
});
