/**
 * Authored chapter-2 layout, derived from the shared milestone-2 boundary.
 *
 * `CHAPTER_ANCHORS` (owned by the lead in `src/shared/first-lift.ts`) is the one
 * source of truth for where the six addresses, the depot and the two lift
 * landings sit. This module only turns those anchors into scene-space data:
 * town terraces, the paved road/stairs network, the lift sites, props and the
 * camera framing. The milestone-1 demo never imports this file.
 */

import type { WorldAnchor, WorldLayout } from '../shared/contract';
import { CHAPTER_ANCHORS, CHAPTER_ROAD_BENDS, STORES, type Landing, type StopId } from '../shared/first-lift';
import { clearTownTerraces, setTownTerraces, terrainHeight, type TownTerrace } from './terrain';

export interface Point2 {
  readonly x: number;
  readonly z: number;
}

export interface Vec3Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export type StoreKind =
  | 'fish-market'
  | 'chandlery'
  | 'bakery'
  | 'general-store'
  | 'post-office'
  | 'lighthouse';

export interface StoreLayout {
  readonly id: StopId;
  readonly kind: StoreKind;
  readonly name: string;
  readonly district: 'Waterfront' | 'Market Square' | 'Upper Terrace';
  readonly accent: number;
  readonly accentHex: string;
  readonly labelKicker: string;
  /** Door position relative to the authored anchor; shopfronts face downhill (+Z). */
  readonly doorOffset: Point2;
}

export interface LandingSite {
  readonly id: Landing;
  readonly name: string;
  readonly anchorId: string;
  readonly accent: number;
  readonly accentHex: string;
}

export interface RoadSpec {
  readonly id: string;
  readonly points: readonly Point2[];
  readonly width: number;
  readonly color: number;
  readonly lift: number;
}

export interface StairSpec {
  readonly id: string;
  readonly from: Point2;
  readonly to: Point2;
  readonly width: number;
  readonly steps: number;
}

export interface PlazaSpec {
  readonly id: string;
  readonly center: Point2;
  readonly radius: number;
  readonly color: number;
}

export interface DistrictSign {
  readonly id: string;
  readonly label: string;
  readonly kicker: string;
  readonly accentHex: string;
  readonly point: Point2;
  readonly facingRad: number;
}

export interface LampPoint {
  readonly x: number;
  readonly z: number;
  readonly phase: number;
}

export interface ChapterFraming {
  readonly center: Vec3Point;
  readonly radius: number;
}

const ANCHOR_BY_ID: ReadonlyMap<string, WorldAnchor> = new Map(
  CHAPTER_ANCHORS.map((anchor): [string, WorldAnchor] => [anchor.id, anchor]),
);

/** Chapter anchor lookup; unknown ids are a programming error in the scene. */
export function requireChapterAnchor(id: string): WorldAnchor {
  const anchor = ANCHOR_BY_ID.get(id);
  if (anchor === undefined) {
    throw new Error(`Chapter scene references unknown chapter anchor "${id}".`);
  }
  return anchor;
}

export function findChapterAnchor(id: string): WorldAnchor | null {
  return ANCHOR_BY_ID.get(id) ?? null;
}

export function anchorPoint(id: string): Point2 {
  const position = requireChapterAnchor(id).position;
  return { x: position.x, z: position.z };
}

export function between(from: Point2, to: Point2, t: number): Point2 {
  return { x: from.x + (to.x - from.x) * t, z: from.z + (to.z - from.z) * t };
}

export function shifted(point: Point2, dx: number, dz: number): Point2 {
  return { x: point.x + dx, z: point.z + dz };
}

/**
 * Merges the anchors supplied by the host with the chapter anchors. The host
 * currently forwards the simulation's milestone-1 world snapshot, so the scene
 * cannot rely on it carrying the six chapter addresses.
 */
export function resolveChapterWorld(fallback: WorldLayout): WorldLayout {
  const anchors: WorldAnchor[] = [];
  const seen = new Set<string>();
  for (const anchor of fallback.anchors) {
    anchors.push(anchor);
    seen.add(anchor.id);
  }
  for (const anchor of CHAPTER_ANCHORS) {
    if (!seen.has(anchor.id)) {
      anchors.push(anchor);
      seen.add(anchor.id);
    }
  }
  return { anchors };
}

const DEPOT = anchorPoint('depot');
const PROMENADE = anchorPoint('promenade');
const MARKET_LANDING = anchorPoint('market-landing');
const TERRACE_LANDING = anchorPoint('terrace-landing');
const POST_OFFICE = anchorPoint('post-office');
const LIGHTHOUSE = anchorPoint('lighthouse');

/** Distance from the market landing anchor back to the middle of the square. */
const MARKET_SQUARE_DEPTH = 3;

// The market square is pulled back from the depot warehouse: the warehouse's
// rear wall ends at z ~= -6.5, so the terrace starts just north of it.
const MARKET_TERRACE: TownTerrace = {
  x: MARKET_LANDING.x,
  z: MARKET_LANDING.z - MARKET_SQUARE_DEPTH,
  height: 2.15,
  flatRadius: 5.5,
  blendRadius: 9,
};

const TERRACE_TERRACE: TownTerrace = {
  x: TERRACE_LANDING.x,
  z: TERRACE_LANDING.z - 1.5,
  height: 7.15,
  flatRadius: 6.6,
  blendRadius: 11,
};

export const CHAPTER_TERRACES: readonly TownTerrace[] = [
  MARKET_TERRACE, TERRACE_TERRACE,
  ...['bakery', 'lighthouse'].map((id) => ({
    ...anchorPoint(id), height: requireChapterAnchor(id).position.y, flatRadius: 3.8, blendRadius: 7,
  })),
];

/**
 * Installs the chapter terraces before the environment/marker layers sample the
 * ground, and removes them again on dispose. The demo never calls these.
 */
export function applyChapterTerrain(courier = false): void {
  setTownTerraces(CHAPTER_TERRACES, courier);
}

export function restoreChapterTerrain(): void {
  clearTownTerraces();
}

/** Ground height with the chapter terraces applied. */
export function groundAt(x: number, z: number): number {
  return terrainHeight(x, z);
}

/** Paved squares; the paving mesh hugs the terrain so no edge ever floats. */
export const PLAZAS: readonly PlazaSpec[] = [
  {
    id: 'market-plaza',
    center: { x: MARKET_TERRACE.x, z: MARKET_TERRACE.z },
    radius: 4.4,
    color: 0xc69175,
  },
  {
    id: 'terrace-plaza',
    center: { x: TERRACE_TERRACE.x, z: TERRACE_TERRACE.z },
    radius: 4.1,
    color: 0xa7adb2,
  },
];

/**
 * Six addresses, each with its own low-poly building and accent colour. The
 * `id` is the shared `StopId` used by orders and by `onDestinationSelect`.
 */
export const STORE_LAYOUTS: readonly StoreLayout[] = [
  {
    id: 'fish-market',
    kind: 'fish-market',
    name: 'Fish Market',
    district: 'Waterfront',
    accent: 0x35d8c8,
    accentHex: '#35d8c8',
    labelKicker: 'Waterfront · fish',
    doorOffset: { x: 0.4, z: 2.4 },
  },
  {
    id: 'chandlery',
    kind: 'chandlery',
    name: 'Chandlery',
    district: 'Waterfront',
    accent: 0x6fb6e8,
    accentHex: '#6fb6e8',
    labelKicker: 'Waterfront · chandlery',
    doorOffset: { x: 0.86, z: 2.55 },
  },
  {
    id: 'bakery',
    kind: 'bakery',
    name: 'Bakery',
    district: 'Market Square',
    accent: 0xf2a05c,
    accentHex: '#f2a05c',
    labelKicker: 'Market Square · bakery',
    doorOffset: { x: 0.55, z: 2.25 },
  },
  {
    id: 'general-store',
    kind: 'general-store',
    name: 'General Store',
    district: 'Market Square',
    accent: 0x8fd17a,
    accentHex: '#8fd17a',
    labelKicker: 'Market Square · provisions',
    doorOffset: { x: 0.55, z: 2.65 },
  },
  {
    id: 'post-office',
    kind: 'post-office',
    name: 'Post Office',
    district: 'Upper Terrace',
    accent: 0xe8705f,
    accentHex: '#e8705f',
    labelKicker: 'Upper Terrace · post',
    doorOffset: { x: 0, z: 3.55 },
  },
  {
    id: 'lighthouse',
    kind: 'lighthouse',
    name: 'Lighthouse Point',
    district: 'Upper Terrace',
    accent: 0xffb14d,
    accentHex: '#ffb14d',
    labelKicker: 'Upper Terrace · lighthouse',
    doorOffset: { x: 0, z: 3.25 },
  },
];

export const LANDING_SITES: readonly LandingSite[] = [
  {
    id: 'market',
    name: 'Market Square',
    anchorId: 'market-landing',
    accent: 0x7ad7c9,
    accentHex: '#7ad7c9',
  },
  {
    id: 'terrace',
    name: 'Upper Terrace',
    anchorId: 'terrace-landing',
    accent: 0xffb14d,
    accentHex: '#ffb14d',
  },
];

/**
 * The lift winch station sits just east of the depot yard, on the promenade
 * side: "the lift starts near the depot" is readable from the opening camera.
 */
export const LIFT_BASE: Point2 = { x: DEPOT.x + 8.8, z: DEPOT.z - 0.9 };

/**
 * Newly authored chapter roads. The milestone-1 waterfront lane, promenade and
 * hill road are still built by the shared environment; these surfaces only add
 * the two district squares and their connections (and are routed around the
 * depot warehouse so no ribbon passes through a building).
 */
export const CHAPTER_ROADS: readonly RoadSpec[] = [
  { id: 'quay-row', points: [{ x: -44, z: 5.6 }, { x: -24, z: 5.5 }, { x: -14, z: 4.1 }, { x: 0, z: 5.8 }], width: 2.4, color: 0xceba94, lift: .09 },
  { id: 'market-row', points: [{ x: -21, z: -14 }, { x: -12, z: -13.6 }, MARKET_LANDING, { x: -4, z: -16.5 }], width: 2.3, color: 0xcaab86, lift: .09 },
  { id: 'terrace-row', points: [TERRACE_LANDING, { x: 22, z: -34 }, { x: 28, z: -34 }, { x: 31, z: -32 }], width: 2.5, color: 0xb1a999, lift: .09 },
  {
    id: 'promenade-market',
    points: [PROMENADE, ...CHAPTER_ROAD_BENDS.promenadeToMarket, MARKET_LANDING],
    width: 2.6,
    color: 0xbfae8c,
    lift: 0.075,
  },
  {
    id: 'market-terrace',
    points: [
      MARKET_LANDING,
      ...CHAPTER_ROAD_BENDS.marketToTerrace,
      TERRACE_LANDING,
    ],
    width: 2.7,
    color: 0xbba987,
    lift: 0.08,
  },
  {
    id: 'terrace-post-office',
    points: [TERRACE_LANDING, { x: 17.6, z: -29.0 }, shifted(POST_OFFICE, 0, 1.9)],
    width: 2.3,
    color: 0xc4b28e,
    lift: 0.075,
  },
  {
    id: 'terrace-lighthouse',
    points: [TERRACE_LANDING, { x: 25, z: -29 }, shifted(LIGHTHOUSE, -1.1, 3.1)],
    width: 2.2,
    color: 0xc4b28e,
    lift: 0.075,
  },
  {
    id: 'stairs-to-square',
    points: [{ x: -6.4, z: -6.0 }, { x: -6.8, z: -8.4 }, MARKET_LANDING],
    width: 1.9,
    color: 0xb7a78a,
    lift: 0.07,
  },
];

/** Direct pedestrian staircases: quay -> market square and market -> terrace. */
export const CHAPTER_STAIRS: readonly StairSpec[] = [
  {
    id: 'quay-market-stairs',
    from: CHAPTER_ROAD_BENDS.stairsToMarket[0],
    to: CHAPTER_ROAD_BENDS.stairsToMarket[1],
    width: 2.0,
    steps: 8,
  },
  {
    id: 'market-terrace-stairs',
    from: between(MARKET_LANDING, TERRACE_LANDING, 0.44),
    to: between(MARKET_LANDING, TERRACE_LANDING, 0.72),
    width: 2.6,
    steps: 17,
  },
];

export const DISTRICT_SIGNS: readonly DistrictSign[] = [
  {
    id: 'waterfront-sign',
    label: 'Waterfront',
    kicker: 'Quay · fish · chandlery',
    accentHex: '#35d8c8',
    point: { x: -8.6, z: 9.1 },
    facingRad: 0.28,
  },
  {
    id: 'market-sign',
    label: 'Market Square',
    kicker: 'Bakery · general store',
    accentHex: '#f2a05c',
    point: { x: -8.0, z: -12.1 },
    facingRad: -0.1,
  },
  {
    id: 'terrace-sign',
    label: 'Upper Terrace',
    kicker: 'Post office · lighthouse',
    accentHex: '#ffb14d',
    point: { x: 20.0, z: -26.0 },
    facingRad: 0.45,
  },
];

export const LAMP_POINTS: readonly LampPoint[] = [
  { x: 9.6, z: -1.4, phase: 0 },
  { x: -4.6, z: -11.8, phase: 1.7 },
  { x: 17.5, z: -25.3, phase: 3.1 },
];

/**
 * Camera framing derived from the authored anchors: the whole six-address town
 * plus the lift must fit on a phone in portrait.
 */
export const CHAPTER_FRAMING: ChapterFraming = (() => {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const anchor of CHAPTER_ANCHORS) {
    minX = Math.min(minX, anchor.position.x);
    maxX = Math.max(maxX, anchor.position.x);
    minZ = Math.min(minZ, anchor.position.z);
    maxZ = Math.max(maxZ, anchor.position.z);
  }
  minX = Math.min(minX, LIFT_BASE.x);
  maxX = Math.max(maxX, LIFT_BASE.x);
  minZ = Math.min(minZ, LIFT_BASE.z);
  maxZ = Math.max(maxZ, LIFT_BASE.z);

  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;
  const centerY = 2.6;
  let radius = 0;
  for (const anchor of CHAPTER_ANCHORS) {
    const dx = anchor.position.x - centerX;
    const dy = anchor.position.y - centerY;
    const dz = anchor.position.z - centerZ;
    radius = Math.max(radius, Math.hypot(dx, dy, dz));
  }
  // Room for the shop labels above the roofs and the lift towers/cables.
  return { center: { x: centerX, y: centerY + 0.3, z: centerZ }, radius: radius + 7.5 };
})();

/** Store layout for an arbitrary stop id (null for non-shop ids). */
export function storeLayoutFor(id: string): StoreLayout | null {
  for (const layout of STORE_LAYOUTS) {
    if (layout.id === id) return layout;
  }
  return null;
}

/** Display name of a chapter stop (falls back to the id so unknown input is harmless). */
export function storeNameFor(id: string): string {
  const layout = storeLayoutFor(id);
  if (layout !== null) return layout.name;
  for (const store of STORES) {
    if (store.id === id) return store.name;
  }
  return id;
}
