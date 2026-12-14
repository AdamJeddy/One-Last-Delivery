import { it, expect } from 'vitest';
import { applyChapterTerrain, restoreChapterTerrain, groundAt } from './chapter-layout';
import { inRoad, roads } from './avenues';
import { DISTRICT_SIGNS, LAMP_POINTS } from './chapter-layout';
import { GROVES, HOMES, courierRoute } from '../shared/neighbourhood';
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

it('keeps the signed driving lanes free of lampposts, signs and tree trunks', () => {
  for (const {x,z} of [...LAMP_POINTS, ...DISTRICT_SIGNS.map(s => s.point),
    ...GROVES.flatMap(g => g.points.map(([x,z]) => ({x,z})))]) {
    expect(inRoad(x,z), 'obstruction at ' + x + ',' + z).toBe(false);
  }
});

it('keeps the outer circuit level and connects both outlying addresses', () => {
  applyChapterTerrain(true);
  try {
    for (const [,path] of roads) for (const [x,z] of path) expect(groundAt(x,z)).toBeCloseTo(.2);
    for (const stop of DISTRICTS.filter(d => d.id === 'orchard' || d.id === 'arcade')) {
      const path = courierRoute(stop.id, stop);
      for (const point of path.slice(1,-1)) expect(inRoad(point.x,point.z)).toBe(true);
    }
  } finally { restoreChapterTerrain(); }
});
