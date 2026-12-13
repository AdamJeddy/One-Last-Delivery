import { WORLD_ANCHORS, type GameSnapshot, type Vec3, type VehicleKind, type WorldAnchor } from './contract';
export type { VehicleKind } from './contract';

export const BIKE_PRICE = 50;
export const LIFT_PRICE = 120;

export type Landing = 'market' | 'terrace';
export type District = 'quay' | Landing;
export type ChapterStage = 'first-order' | 'batch' | 'market' | 'lift' | 'complete';
export type TravelMode = 'handcart' | 'bike' | 'lift';

export const STORES = [
  { id: 'fish-market', name: 'Fish Market', district: 'quay', payout: 20 },
  { id: 'chandlery', name: 'Chandlery', district: 'quay', payout: 20 },
  { id: 'bakery', name: 'Bakery', district: 'market', payout: 32 },
  { id: 'general-store', name: 'General Store', district: 'market', payout: 32 },
  { id: 'post-office', name: 'Post Office', district: 'terrace', payout: 42 },
  { id: 'lighthouse', name: 'Lighthouse Point', district: 'terrace', payout: 42 },
] as const;

export type StopId = typeof STORES[number]['id'];

export const CHAPTER_ANCHORS: readonly WorldAnchor[] = [
  ...WORLD_ANCHORS.map((anchor) => {
    if (anchor.id === 'fish-market') return { ...anchor, position: { x: -34, y: 0.2, z: 3 } };
    if (anchor.id === 'lighthouse') return { ...anchor, position: { x: 32, y: 7.4, z: -35 } };
    return anchor;
  }),
  { id: 'chandlery', name: 'Chandlery', kind: 'destination', position: { x: -15, y: .25, z: 5 } },
  { id: 'bakery', name: 'Bakery', kind: 'destination', position: { x: -4, y: 2.8, z: -19 } },
  { id: 'general-store', name: 'General Store', kind: 'destination', position: { x: -12, y: 2.4, z: -16 } },
  { id: 'post-office', name: 'Post Office', kind: 'destination', position: { x: 14, y: 7.0, z: -31 } },
  { id: 'market-landing', name: 'Market Square', kind: 'waypoint', position: { x: -7.8, y: 2.1, z: -12 } },
  { id: 'terrace-landing', name: 'Upper Terrace', kind: 'waypoint', position: { x: 20, y: 7.0, z: -28 } },
];

// Shared bends keep the route preview, vehicle and road surface on the same streets.
export const CHAPTER_ROAD_BENDS = {
  promenadeToMarket: [{ x: 7.5, y: 0.9, z: -6.5 }, { x: 2.2, y: 1.8, z: -10.2 }],
  marketToTerrace: [{ x: 1.5, y: 2.8, z: -15.5 }, { x: 7.5, y: 5.5, z: -23.5 }],
  stairsToMarket: [{ x: -6.6, y: 0.2, z: 0.4 }, { x: -6.4, y: 0.9, z: -6.0 }],
} as const;

export const LANDINGS = [
  { id: 'market', name: 'Market Square', anchorId: 'market-landing' },
  { id: 'terrace', name: 'Upper Terrace', anchorId: 'terrace-landing' },
] as const;

export interface ChapterOrder {
  readonly id: string;
  readonly stopId: StopId;
  readonly name: string;
  readonly parcel: string;
  readonly payout: number;
  readonly status: 'waiting' | 'selected' | 'in-transit' | 'at-landing' | 'delivered';
}

export interface ChapterLeg {
  readonly mode: TravelMode;
  readonly from: string;
  readonly to: string;
  readonly points: readonly Vec3[];
  readonly durationMs: number;
}

export interface ChapterPreview {
  readonly id: string;
  readonly name: string;
  readonly durationMs: number;
  readonly distanceM: number;
  readonly payout: number;
  readonly legs: readonly ChapterLeg[];
}

export interface LandingOption {
  readonly id: Landing;
  readonly name: string;
  readonly marketMs: number;
  readonly terraceMs: number;
}

export interface ChapterSnapshot {
  readonly stage: ChapterStage;
  readonly orders: readonly ChapterOrder[];
  readonly selected: readonly string[];
  readonly previews: readonly ChapterPreview[];
  readonly selectedPlanId: string | null;
  readonly vehicle: VehicleKind;
  readonly ownsBike: boolean;
  readonly credits: number;
  readonly delivered: number;
  readonly elapsedMs: number;
  readonly landing: Landing | null;
  readonly liftReady: boolean;
  readonly canRelocate: boolean;
  readonly landingOptions: readonly LandingOption[];
  readonly activity: 'idle' | 'travel' | 'transfer' | 'return' | 'complete';
  readonly transferStop: string | null;
  readonly activeLeg: ChapterLeg | null;
  readonly progress: number;
  readonly status: string;
  readonly scene: GameSnapshot;
}

export interface ChapterGame {
  snapshot(): ChapterSnapshot;
  tick(deltaMs: number): void;
  toggleOrder(id: string): void;
  reorder(): void;
  selectDestination(id: string): void;
  choosePlan(id: string): void;
  dispatch(): void;
  buyBike(): void;
  useVehicle(vehicle: VehicleKind): void;
  placeLift(landing: Landing): void;
  reset(): void;
  serialize(): unknown;
}

export interface ChapterHud {
  update(snapshot: ChapterSnapshot): void;
}
