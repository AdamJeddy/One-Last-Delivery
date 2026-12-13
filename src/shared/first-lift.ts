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
  ...WORLD_ANCHORS,
  { id: 'chandlery', name: 'Chandlery', kind: 'destination', position: { x: -15, y: .25, z: 5 } },
  { id: 'bakery', name: 'Bakery', kind: 'destination', position: { x: 3, y: 1.1, z: -10 } },
  { id: 'general-store', name: 'General Store', kind: 'destination', position: { x: -4, y: 1.4, z: -12 } },
  { id: 'post-office', name: 'Post Office', kind: 'destination', position: { x: 11, y: 4.3, z: -20 } },
  { id: 'market-landing', name: 'Market Square', kind: 'waypoint', position: { x: 0, y: 1.1, z: -8 } },
  { id: 'terrace-landing', name: 'Upper Terrace', kind: 'waypoint', position: { x: 14, y: 4.4, z: -19 } },
];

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
