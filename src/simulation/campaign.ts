import { PARCEL_STOPS } from './parcel-shift';

export const TOTAL = 10_000;
export const DISTRICTS = [
  { id: 'suburb', name: 'Garden Row', x: -37, z: -22, through: 700 },
  { id: 'downtown', name: 'City Apartments', x: -21, z: -36, through: 1500 },
  { id: 'industrial', name: 'Freight Works', x: 36, z: -12, through: 3000 },
  { id: 'highlands', name: 'Hilltop Villas', x: 4, z: -44, through: 5000 },
  { id: 'orchard', name: 'Orchard Farm', x: -39, z: -42, through: 6500 },
  { id: 'arcade', name: 'Arcade Shops', x: 45, z: -39, through: 8000 },
  { id: 'airport', name: 'Air Cargo', x: 55, z: -28, through: TOTAL - 1 },
  { id: 'island', name: 'Island Light', x: 0, z: 40, through: TOTAL },
] as const;
export const ROUNDS = [...PARCEL_STOPS, ...DISTRICTS];
export const EQUIPMENT = [
  { name: 'On foot', capacity: 1, speed: 4.3, price: 0 },
  { name: 'Backpack', capacity: 4, speed: 4.9, price: 30 },
  { name: 'Trolley', capacity: 10, speed: 5.7, price: 100 },
  { name: 'Cargo bike', capacity: 25, speed: 9, price: 280 },
  { name: 'Scooter', capacity: 50, speed: 12, price: 850 },
  { name: 'Van', capacity: 120, speed: 15, price: 2200 },
  { name: 'Box truck', capacity: 300, speed: 17, price: 5600 },
];

export const sorting = ['Manual shelves', 'Conveyor', 'Automatic sorter', 'Distribution centre'];
export const parcels = ['Standard', 'Express', 'Fragile', 'Golden', 'Heavy', 'Mystery', 'Oversized'] as const;
export function roundAt(total: number) {
  return ROUNDS.find(stop => total < stop.through) ?? DISTRICTS[DISTRICTS.length - 1];
}
export function kindAt(delivered: number, trips: number) {
  if (delivered >= TOTAL - 1) return 'Last parcel';
  const kind = parcels[trips % parcels.length];
  return (kind === 'Heavy' || kind === 'Oversized') && delivered < 60 ? 'Standard' : kind;
}
