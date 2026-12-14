// The street frontage and collision footprint share the same plot.
export const HOMES = [
  ...[-79,-73.5].map((x,i) => ({ x,z:0,paint:[0x588c96,0xeb8352][i] })),
  { x:-76,z:-18,paint:0xf2cc81 },
  ...[-61,-55,-49].map((x,i) => ({ x,z:1,paint:[0xb4cbaf,0xe49871,0xffd48b][i] })),
  ...[-39,-32,-25,-18,-11,12,19,26,33,40].map((x,i) => ({ x,z:-68,paint:[0xf4c586,0x86afa8,0xe19770,0xffdfba][i%4] })),
  { x: -41, z: 1, paint: 0x83aba4 },
  { x: 57, z: -1, paint: 0xf2d7a4 },
  { x: 63, z: -1, paint: 0x97bac6 },
  { x: -10, z: -3, paint: 0xcc8160 },
  { x: 39, z: -1, paint: 0x86afa8 },
  { x: 45, z: -1, paint: 0xf4c586 },
  { x: 51, z: -1, paint: 0xa0b9b5 },
  { x: -18, z: -18, paint: 0xe4a573 },
  { x: -12, z: -26, paint: 0xffd499 },
  { x: -5, z: -26, paint: 0xf2ddbd },
  { x: 2, z: -25, paint: 0xc77755 },
  { x: 13, z: -39, paint: 0xe1d7c2 },
  { x: 20, z: -39, paint: 0x99b2c2 },
  { x: 26, z: -39, paint: 0xf8deac },
];

export const LANDMARKS = [
  { x: -57, z: -35, radius: 2.6 },
  { x: 0, z: -69, radius: 2.5 },
  { x: 60, z: -40, radius: 2.6 },
];

export const GROVES = [
  { color: 0x245952, points: [-23,-17,-11,-5,1,7].map(z => [-90,z]) },
  { color: 0x4d844d, points: [-63,-61,-53,-48,-43].map((x,i) => [x,-18+i%2*2]) },
  { color: 0x39705c, points: [-37,-30,-23,-16,-9,9,16,23,30,37].map(x => [x,-54]) },
  { color: 0xb86b3f, points: [-42,-37,-32,-27,-22].map(z => [65,z]) },
  { color: 0x9d5f37, points: [[-23, -15], [-21.8, -17], [-16, -22], [-12, -23], [-8, -22]] },
  { color: 0x315f55, points: [[.2, -31], [10, -33], [11, -35], [38, -21], [40, -23], [32, -33]] },
];

// Walk around the parcel stack before joining the quay or the hillside road.
export function courierRoute(id: string, door: { x: number; z: number }) {
  const points = [[5.3, 6.75]];
  if (id === 'island') {
    points.push([0, 9], [0, 34], [4, 35], [4, 40]);
  } else if (id === 'orchard') {
    points.push([-30,7],[-31,1],[-31,-29],[-32,-36],[-39,-40],[-52,-52],[-61,-60]);
  } else if (id === 'arcade') {
    points.push([32,7],[32,-24],[39,-31],[45,-37],[53,-47],[59,-60]);
  } else if (id === 'suburb' || id === 'downtown') {
    points.push([-30, 7], [-31, 1], [-31, id === 'suburb' ? -18 : -29]);
  } else if (id === 'industrial' || id === 'airport') {
    points.push([32, 7], [32, -8]);
    if (id === 'airport') points.push([44, -10]);
  } else if (id === 'highlands') {
    points.push([9.6, 6.5], [8, -7], [6, -20], [6, -31], [4, -39]);
  } else if (id === 'fish-market' || id === 'chandlery') {
    points.push([-11, 6.5]);
    if (id === 'fish-market') points.push([-26, 6.4]);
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

type Point = { x: number; z: number };

// Aim along the closest street, stopping the lookahead at sharp corners.
export function streetAim(path: readonly Point[], player: Point): Point {
  let best = Infinity;
  let next = path[path.length - 1];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const dx = b.x - a.x, dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (!length) continue;
    const along = Math.max(0, Math.min(length, ((player.x - a.x) * dx + (player.z - a.z) * dz) / length));
    const off = Math.hypot(player.x - a.x - dx * along / length, player.z - a.z - dz * along / length);
    if (off > best) continue;
    best = off;
    const t = Math.min(1, (along + 5) / length);
    next = length - along < .8 && path[i + 1] ? path[i + 1] : { x: a.x + dx * t, z: a.z + dz * t };
  }
  return next;
}
