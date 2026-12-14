/**
 * One Last Delivery — pure delivery reward economy.
 *
 * These helpers own no game state and read no clock, randomness or save data.
 * Callers pass the numbers they already track and apply the returned credits.
 *
 * Reward model
 * ------------
 * A delivery pays `rate × count` credits, multiplied by additive bonuses:
 *
 *   total = round(base × (1 + bulk + streak + reputation))
 *
 * The bonuses add instead of compounding and each is capped at +25%, so no
 * single factor can dominate the economy and the total bonus can never exceed
 * +75% (a 1.75× multiplier). One final rounding step keeps every payout whole.
 *
 * - Bulk: +5% for each parcel after the first, capped at +25% (6+ parcels).
 * - Streak: +5% for each consecutive successful trip after the first, capped at
 *   +25% (a 6-trip streak and beyond). `streak` includes the current trip, so a
 *   first successful trip passes 1 and earns no streak bonus.
 * - Local reputation: +0.25% per reputation point on a 0–100 local standing,
 *   capped at +25% at 100 points.
 *
 * With a single parcel, a first-trip streak and zero reputation this reduces to
 * exactly `rate`, so the opening delivery is unchanged.
 */

/** Bonus for each parcel beyond the first in one delivery. */
const BULK_BONUS_PER_EXTRA_PARCEL = 0.05;
/** Largest bulk bonus a large load can earn. */
const BULK_BONUS_CAP = 0.25;
/** Bonus for each consecutive successful trip beyond the first. */
const STREAK_BONUS_PER_EXTRA_TRIP = 0.05;
/** Largest streak bonus a long streak can earn. */
const STREAK_BONUS_CAP = 0.25;
/** Bonus for each point of local reputation. */
const REPUTATION_BONUS_PER_POINT = 0.0025;
/** Largest local-reputation bonus, reached at 100 reputation points. */
const REPUTATION_BONUS_CAP = 0.25;

/**
 * Personal delivery-count milestones and their one-time credit bonus.
 *
 * Amounts grow with the milestone so the reward still feels meaningful late in
 * the campaign without dwarfing normal delivery income: about a quarter of a
 * 10-delivery shift at a typical 10-credit rate, and roughly 10% of the base
 * income by 5,000 deliveries.
 */
const MILESTONE_REWARDS: readonly (readonly [count: number, credits: number])[] = [
  [10, 25],
  [50, 100],
  [100, 200],
  [500, 750],
  [1_000, 1_500],
  [5_000, 5_000],
];

/** Coerce a quantity to a finite, non-negative whole number. */
function wholeCount(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

/**
 * Total credits for one successful delivery.
 *
 * @param rate       Base credits per parcel.
 * @param count      Parcels delivered in this trip (whole parcels; fractions
 *                   round down, non-positive counts pay nothing).
 * @param streak     Consecutive successful trips including this one. Values
 *                   below 1 are treated as a first trip.
 * @param reputation Local reputation points (0–100). Negative or non-finite
 *                   values earn no reputation bonus.
 * @returns Whole credits, never negative.
 */
export function deliveryReward(
  rate: number,
  count: number,
  streak: number,
  reputation: number,
): number {
  const parcels = wholeCount(count);
  if (parcels === 0) {
    return 0;
  }

  const base = (Number.isFinite(rate) ? Math.max(0, rate) : 0) * parcels;
  if (base === 0) {
    return 0;
  }

  const bulkBonus = Math.min(
    BULK_BONUS_CAP,
    (parcels - 1) * BULK_BONUS_PER_EXTRA_PARCEL,
  );

  const trips = Number.isFinite(streak) ? Math.max(1, Math.floor(streak)) : 1;
  const streakBonus = Math.min(
    STREAK_BONUS_CAP,
    (trips - 1) * STREAK_BONUS_PER_EXTRA_TRIP,
  );

  const standing = Number.isFinite(reputation) ? Math.max(0, reputation) : 0;
  const reputationBonus = Math.min(
    REPUTATION_BONUS_CAP,
    standing * REPUTATION_BONUS_PER_POINT,
  );

  return Math.round(base * (1 + bulkBonus + streakBonus + reputationBonus));
}

/**
 * One-time bonus for personal delivery-count milestones crossed by a delivery
 * or batch: 10, 50, 100, 500, 1,000 and 5,000.
 *
 * A milestone pays only when the personal count moves past it, so a player who
 * grows from `before` to `after` deliverables earns every milestone in
 * `(before, after]` exactly once. Replaying the same range therefore earns
 * nothing, and a single large batch can cross several milestones at once.
 *
 * @param before Personal delivery count before the delivery/batch.
 * @param after  Personal delivery count after the delivery/batch.
 * @returns Sum of the newly crossed milestone bonuses; 0 when no milestone is
 *          crossed or the inputs are reversed/invalid.
 */
export function milestoneBonus(before: number, after: number): number {
  if (!Number.isFinite(before) || !Number.isFinite(after)) {
    return 0;
  }

  const from = Math.max(0, Math.floor(before));
  const to = Math.max(0, Math.floor(after));
  if (to <= from) {
    return 0;
  }

  let bonus = 0;
  for (const [count, credits] of MILESTONE_REWARDS) {
    if (count > from && count <= to) {
      bonus += credits;
    }
  }
  return bonus;
}
