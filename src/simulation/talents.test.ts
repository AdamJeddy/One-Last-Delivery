import { describe, expect, it } from 'vitest';
import { effects, talents, MAX_RANK, PRICE_PER_RANK } from './talents';

const ZERO = [0, 0, 0, 0, 0];
const EFFECT_KEYS = ['speed', 'capacity', 'radius', 'reward', 'automation'] as const;

function ranksFor(branch: number, rank: number): number[] {
  return ZERO.map((_, index) => (index === branch ? rank : 0));
}

describe('talents offers', () => {
  it('offers five nodes at rank zero', () => {
    const offers = talents(ZERO);
    expect(offers).toHaveLength(5);
    expect(offers.every((offer) => offer.available)).toBe(true);
    expect(new Set(offers.map((offer) => offer.name)).size).toBe(5);
    for (const offer of offers) {
      expect(offer.name.trim()).not.toBe('');
      expect(offer.description.trim()).not.toBe('');
      expect(offer.price).toBe(PRICE_PER_RANK);
    }
  });

  it('uncovers thirty unique nodes across the five branches', () => {
    const names = new Set<string>();
    for (let branch = 0; branch < 5; branch += 1) {
      for (let rank = 0; rank < MAX_RANK; rank += 1) {
        const offer = talents(ranksFor(branch, rank))[branch];
        expect(offer.available).toBe(true);
        names.add(offer.name);
      }
    }
    expect(names.size).toBe(30);
  });

  it('locks only mastered branches', () => {
    const offers = talents([MAX_RANK, 0, MAX_RANK - 1, 2, MAX_RANK]);
    expect(offers.map((offer) => offer.available)).toEqual([false, true, true, true, false]);
  });

  it('scales price by rank identically in every branch', () => {
    for (let rank = 0; rank <= MAX_RANK; rank += 1) {
      const offers = talents([rank, rank, rank, rank, rank]);
      for (const offer of offers) {
        expect(offer.price).toBe(PRICE_PER_RANK * (rank + 1));
      }
    }
  });
});

describe('talent effects', () => {
  it('starts at zero bonuses', () => {
    expect(effects(ZERO)).toEqual({ speed: 0, capacity: 0, radius: 0, reward: 0, automation: 0 });
  });

  it('maps each branch rank to its own additive bonus', () => {
    expect(effects([2, 1, 4, 3, 6])).toEqual({
      speed: 0.1,
      capacity: 0.05,
      radius: 2,
      reward: 0.15,
      automation: 0.3,
    });
  });

  it('adds bonuses together and caps each branch at six ranks', () => {
    const one = effects([1, 1, 1, 1, 1]);
    const two = effects([1, 0, 1, 2, 0]);
    const combined = effects([2, 1, 2, 3, 1]);
    for (const key of EFFECT_KEYS) {
      expect(combined[key]).toBeCloseTo(one[key] + two[key], 12);
    }
    expect(effects([MAX_RANK, MAX_RANK, MAX_RANK, MAX_RANK, MAX_RANK])).toEqual({
      speed: 0.3,
      capacity: 0.3,
      radius: 3,
      reward: 0.3,
      automation: 0.3,
    });
  });

  it('is pure and never mutates ranks', () => {
    const ranks = [1, 2, 3, 4, 5];
    const copy = [...ranks];
    const first = effects(ranks);
    const second = effects(ranks);
    const firstOffers = talents(ranks);
    const secondOffers = talents(ranks);
    expect(ranks).toEqual(copy);
    expect(first).not.toBe(second);
    expect(firstOffers).not.toBe(secondOffers);
    expect(firstOffers[0]).not.toBe(secondOffers[0]);
  });

  it('rejects rank arrays outside the five-integer contract', () => {
    expect(() => talents([0, 0, 0, 0])).toThrow(RangeError);
    expect(() => talents([])).toThrow(RangeError);
    expect(() => effects([0, 0, 0, 0, MAX_RANK + 1])).toThrow(RangeError);
    expect(() => effects([0, 0, 0, 0, 1.5])).toThrow(RangeError);
    expect(() => effects([0, 0, 0, 0, -1])).toThrow(RangeError);
  });
});
