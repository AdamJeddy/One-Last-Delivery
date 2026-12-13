import { describe, expect, it } from 'vitest';
import { MILESTONE, SHIFT_TOTAL_PARCELS, WORLD_ANCHORS, defaultWorldLayout } from './contract';

describe('shared waterfront contract', () => {
  it('freezes milestone 2 as an eight-parcel shift', () => {
    expect(MILESTONE).toBe(2);
    expect(SHIFT_TOTAL_PARCELS).toBe(8);
  });

  it('defines unique authored anchors', () => {
    const ids = WORLD_ANCHORS.map((anchor) => anchor.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has one depot and exactly two distinct destinations', () => {
    const depots = WORLD_ANCHORS.filter((anchor) => anchor.kind === 'depot');
    const destinations = WORLD_ANCHORS.filter((anchor) => anchor.kind === 'destination');
    expect(depots).toHaveLength(1);
    expect(destinations).toHaveLength(2);
    expect(new Set(destinations.map((destination) => destination.name)).size).toBe(2);
  });

  it('keeps every anchor position finite and grounded', () => {
    for (const anchor of WORLD_ANCHORS) {
      expect(Number.isFinite(anchor.position.x)).toBe(true);
      expect(Number.isFinite(anchor.position.y)).toBe(true);
      expect(Number.isFinite(anchor.position.z)).toBe(true);
      expect(anchor.position.y).toBeGreaterThanOrEqual(0);
    }
  });

  it('returns a detached world layout copy', () => {
    const layout = defaultWorldLayout();
    (layout.anchors[0].position as { x: number }).x = 999;
    expect(WORLD_ANCHORS[0]?.position.x).not.toBe(999);
  });
});
