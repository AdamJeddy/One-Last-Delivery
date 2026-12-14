/**
 * Pure 30-node talent tree: five branches of six ranks — speed, capacity,
 * radius, reward and automation. `talents` returns the next node offered by
 * each branch; `effects` returns the permanent additive bonuses. Neither
 * function reads state or mutates its input.
 */

export interface TalentOffer {
  name: string;
  description: string;
  price: number;
  available: boolean;
}

export interface TalentEffects {
  speed: number;
  capacity: number;
  radius: number;
  reward: number;
  automation: number;
}

export const MAX_RANK = 6;
export const BRANCH_COUNT = 5;
/** Rank n costs PRICE_PER_RANK × (n + 1) credits. */
export const PRICE_PER_RANK = 50;

interface Branch {
  readonly names: readonly string[];
  readonly blurb: string;
  readonly gain: number;
}

const BRANCHES: readonly Branch[] = [
  { names: ['Quick Start', 'Light Frame', 'Corner Cutter', 'Sprint Lanes', 'Slipstream', 'Ghost Courier'], blurb: '+5% speed', gain: 0.05 },
  { names: ['Reinforced Straps', 'Stacked Crates', 'Compressed Pack', 'Deep Pockets', 'Freight Rig', 'Bottomless Satchel'], blurb: '+5% capacity', gain: 0.05 },
  { names: ['Sharp Eyes', 'Wide Sweep', 'Street Map', 'Extended Reach', 'Signal Boost', 'City Grid'], blurb: '+0.5 m radius', gain: 0.5 },
  { names: ['Polite Knock', 'Tip Jar', 'Loyal Patrons', 'Premium Cargo', 'Golden Contacts', 'Perfect Record'], blurb: '+5% reward', gain: 0.05 },
  { names: ['Helper Drone', 'Auto Sorter', 'Route Preview', 'Passive Scanner', 'Drone Dock', 'Self-Driving Fleet'], blurb: '+5% automation', gain: 0.05 },
];

function validate(ranks: number[]): number[] {
  if (!Array.isArray(ranks) || ranks.length !== BRANCH_COUNT) {
    throw new RangeError(`ranks must contain ${BRANCH_COUNT} branch counts.`);
  }
  return ranks.map((rank, branch) => {
    if (!Number.isInteger(rank) || rank < 0 || rank > MAX_RANK) {
      throw new RangeError(`ranks[${branch}] must be an integer from 0 to ${MAX_RANK}.`);
    }
    return rank;
  });
}

/** Keep fractional bonuses exact at the two decimals this tree grants. */
function grant(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Five next purchase offers, one per branch in rank order. */
export function talents(ranks: number[]): TalentOffer[] {
  const safe = validate(ranks);
  return BRANCHES.map((branch, index) => {
    const rank = safe[index];
    const available = rank < MAX_RANK;
    const name = branch.names[Math.min(rank, MAX_RANK - 1)];
    return {
      name,
      description: `${branch.blurb} ${available ? `(rank ${rank + 1} of ${MAX_RANK})` : '(maxed)'}.`,
      price: PRICE_PER_RANK * (rank + 1),
      available,
    };
  });
}

const EFFECT_KEYS = ['speed', 'capacity', 'radius', 'reward', 'automation'] as const;

/** Additive bonuses from all purchased branch ranks. */
export function effects(ranks: number[]): TalentEffects {
  const safe = validate(ranks);
  const result: TalentEffects = { speed: 0, capacity: 0, radius: 0, reward: 0, automation: 0 };
  EFFECT_KEYS.forEach((key, index) => {
    result[key] = grant(safe[index] * BRANCHES[index].gain);
  });
  return result;
}
