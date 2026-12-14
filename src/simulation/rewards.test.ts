import { describe, expect, it } from 'vitest';
import { deliveryReward, milestoneBonus } from './rewards';

describe('deliveryReward', () => {
  it('pays exactly the rate for a first single delivery at zero reputation', () => {
    for (const rate of [1, 7, 10, 25, 50]) {
      expect(deliveryReward(rate, 1, 1, 0)).toBe(rate);
    }
  });

  it('always returns whole, non-negative credits', () => {
    const cases: readonly (readonly [number, number, number, number])[] = [
      [10, 1, 1, 0],
      [12.5, 3, 4, 17],
      [10, 2.9, 1, 0],
      [10, 0, 5, 100],
      [10, -4, 5, 100],
      [-10, 2, 1, 0],
      [10, 2, 1, -5],
      [Number.NaN, 2, 1, 0],
      [10, Number.NaN, 1, 0],
    ];
    for (const [rate, count, streak, reputation] of cases) {
      const reward = deliveryReward(rate, count, streak, reputation);
      expect(Number.isInteger(reward)).toBe(true);
      expect(reward).toBeGreaterThanOrEqual(0);
    }
  });

  it('pays nothing for an empty, negative or non-finite load', () => {
    expect(deliveryReward(10, 0, 1, 0)).toBe(0);
    expect(deliveryReward(10, -3, 1, 0)).toBe(0);
    expect(deliveryReward(10, Number.NaN, 1, 0)).toBe(0);
    expect(deliveryReward(10, Number.POSITIVE_INFINITY, 1, 0)).toBe(0);
  });

  it('adds a bulk bonus that grows with the load and caps out', () => {
    expect(deliveryReward(100, 2, 1, 0)).toBe(210);
    expect(deliveryReward(100, 4, 1, 0)).toBe(460);
    expect(deliveryReward(100, 6, 1, 0)).toBe(750);
    expect(deliveryReward(100, 20, 1, 0)).toBe(2_500);
  });

  it('rewards a streak beyond the first trip but caps the bonus', () => {
    expect(deliveryReward(100, 1, 1, 0)).toBe(100);
    expect(deliveryReward(100, 1, 0, 0)).toBe(100);
    expect(deliveryReward(100, 1, 2, 0)).toBe(105);
    expect(deliveryReward(100, 1, 4, 0)).toBe(115);
    expect(deliveryReward(100, 1, 6, 0)).toBe(125);
    expect(deliveryReward(100, 1, 100, 0)).toBe(125);
  });

  it('scales with local reputation up to a cap', () => {
    expect(deliveryReward(100, 1, 1, 0)).toBe(100);
    expect(deliveryReward(100, 1, 1, 40)).toBe(110);
    expect(deliveryReward(100, 1, 1, 100)).toBe(125);
    expect(deliveryReward(100, 1, 1, 400)).toBe(125);
    expect(deliveryReward(100, 1, 1, -20)).toBe(100);
  });

  it('adds bonuses instead of compounding them', () => {
    // 4 parcels (+15% bulk), a 4-trip streak (+15%) and 60 reputation (+15%).
    // Additive: 400 × 1.45 = 580. Compounded it would be 400 × 1.15³ ≈ 608.
    expect(deliveryReward(100, 4, 4, 60)).toBe(580);
  });

  it('caps the combined multiplier at 1.75×', () => {
    // 100 parcels, a 100-trip streak and 100 reputation all hit their caps.
    expect(deliveryReward(100, 100, 100, 100)).toBe(17_500);
  });

  it('is deterministic for the same inputs', () => {
    const first = deliveryReward(15, 3, 2, 25);
    const second = deliveryReward(15, 3, 2, 25);
    expect(second).toBe(first);
  });
});

describe('milestoneBonus', () => {
  it('pays each personal delivery milestone exactly once', () => {
    expect(milestoneBonus(9, 10)).toBe(25);
    expect(milestoneBonus(49, 50)).toBe(100);
    expect(milestoneBonus(99, 100)).toBe(200);
    expect(milestoneBonus(499, 500)).toBe(750);
    expect(milestoneBonus(999, 1_000)).toBe(1_500);
    expect(milestoneBonus(4_999, 5_000)).toBe(5_000);
  });

  it('pays nothing when no milestone is crossed', () => {
    expect(milestoneBonus(0, 9)).toBe(0);
    expect(milestoneBonus(10, 11)).toBe(0);
    expect(milestoneBonus(50, 99)).toBe(0);
    expect(milestoneBonus(10, 10)).toBe(0);
  });

  it('does not pay twice for a previously crossed milestone', () => {
    expect(milestoneBonus(10, 20)).toBe(0);
    expect(milestoneBonus(10, 0) + milestoneBonus(0, 10)).toBe(25);
  });

  it('sums every milestone crossed by one large batch', () => {
    expect(milestoneBonus(0, 100)).toBe(325);
    expect(milestoneBonus(0, 1_000)).toBe(2_575);
    expect(milestoneBonus(0, 5_000)).toBe(7_575);
    expect(milestoneBonus(0, 9_999)).toBe(7_575);
  });

  it('splitting a range across calls matches one call', () => {
    expect(milestoneBonus(0, 10) + milestoneBonus(10, 50) + milestoneBonus(50, 100)).toBe(
      milestoneBonus(0, 100),
    );
  });

  it('returns nothing for reversed or invalid ranges', () => {
    expect(milestoneBonus(50, 10)).toBe(0);
    expect(milestoneBonus(Number.NaN, 100)).toBe(0);
    expect(milestoneBonus(0, Number.POSITIVE_INFINITY)).toBe(0);
  });
});
