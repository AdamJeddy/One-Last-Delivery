// The street frontage and collision footprint share the same plot.
export const HOMES = [
  { x: -41, z: 1, paint: 0x83aba4 },
  { x: -27, z: -.5, paint: 0xf2d7a4 },
  { x: -21, z: -.5, paint: 0x97bac6 },
  { x: -10, z: -3, paint: 0xcc8160 },
  { x: 15, z: -2, paint: 0x86afa8 },
  { x: 21, z: -2, paint: 0xf4c586 },
  { x: 27, z: -2, paint: 0xa0b9b5 },
  { x: -18, z: -18, paint: 0xe4a573 },
  { x: -12, z: -26, paint: 0xffd499 },
  { x: -5, z: -26, paint: 0xf2ddbd },
  { x: 2, z: -25, paint: 0xc77755 },
  { x: 13, z: -39, paint: 0xe1d7c2 },
  { x: 20, z: -39, paint: 0x99b2c2 },
  { x: 26, z: -39, paint: 0xf8deac },
];

export const GROVES = [
  { color: 0x9d5f37, points: [[-20, -12], [-18, -13.8], [-16, -22], [-12, -23], [-8, -22]] },
  { color: 0x315f55, points: [[4, -30], [7, -34], [10, -35], [35, -25], [37, -29], [36, -35]] },
];

// Walk around the parcel stack before joining the quay or the hillside road.
export function courierRoute(id: string, door: { x: number; z: number }) {
  const points = [[5.3, 6.75]];
  if (id === 'island') {
    points.push([0, 9], [0, 34], [4, 35], [4, 40]);
  } else if (id === 'suburb' || id === 'downtown') {
    points.push([-30, 7], [-31, 1], [-31, -29]);
  } else if (id === 'industrial' || id === 'airport') {
    points.push([32, 7], [32, -8]);
    if (id === 'airport') points.push([44, -10]);
  } else if (id === 'highlands') {
    points.push([9.6, 6.5], [9.6, -10], [6, -20], [6, -31], [4, -39]);
  } else if (id === 'fish-market' || id === 'chandlery') {
    points.push([-11, 6.5]);
    if (id === 'island') {
    points.push([0, 9], [0, 34], [4, 35], [4, 40]);
  } else if (id === 'suburb' || id === 'downtown') {
    points.push([-30, 7], [-31, 1], [-31, -29]);
  } else if (id === 'industrial' || id === 'airport') {
    points.push([32, 7], [32, -8]);
    if (id === 'airport') points.push([44, -10]);
  } else if (id === 'highlands') {
    points.push([9.6, 6.5], [9.6, -10], [6, -20], [6, -31], [4, -39]);
  } else if (id === 'fish-market') points.push([-26, 6.4]);
  } else {
    points.push([9.6, 6.5], [9.6, -.5], [7.5, -6.5], [2.2, -10.2]);
    if (id === 'general-store' || id === 'bakery') {
      points.push([-5, -12]);
      if (id === 'general-store') points.push([-10, -13]);
    } else {
      points.push([1.5, -15.5], [7.5, -23.5], [14, -26.5]);
      if (id === 'lighthouse') points.push([20, -28], [25, -29]);
    }
  }
  points.push([door.x, door.z]);
  return points.map(([x, z]) => ({ x, y: .1, z }));
}
