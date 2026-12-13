import { describe, expect, it } from 'vitest';
import {
  WORLD_ANCHORS,
  type Vec3,
  type VehicleKind,
  type WorldAnchor,
} from '../shared/contract';
import {
  AUTHORED_ROUTES,
  BIKE_TRAVEL_TIME_FACTOR,
  DEPOT_POSITION,
  ROUTE_BY_DESTINATION_ID,
  routeViewForVehicle,
  routePoseAtDistance,
  travelTimeMsForVehicle,
  type AuthoredRoute,
} from './routes';

function anchor(anchorId: string): WorldAnchor {
  const match = WORLD_ANCHORS.find((candidate) => candidate.id === anchorId);
  if (match === undefined) {
    throw new Error(`Test references missing world anchor "${anchorId}".`);
  }
  return match;
}

function expectPositionEquals(actual: Vec3, expected: Vec3): void {
  expect(actual.x).toBeCloseTo(expected.x, 9);
  expect(actual.y).toBeCloseTo(expected.y, 9);
  expect(actual.z).toBeCloseTo(expected.z, 9);
}

function polylineLength(points: readonly Vec3[]): number {
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    total += Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  }
  return total;
}

function distanceToSegment(position: Vec3, from: Vec3, to: Vec3): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const lengthSquared = dx * dx + dy * dy + dz * dz;
  const t =
    lengthSquared === 0
      ? 0
      : Math.min(
          1,
          Math.max(
            0,
            ((position.x - from.x) * dx + (position.y - from.y) * dy + (position.z - from.z) * dz) /
              lengthSquared,
          ),
        );
  return Math.hypot(
    position.x - (from.x + dx * t),
    position.y - (from.y + dy * t),
    position.z - (from.z + dz * t),
  );
}

function distanceToPolyline(points: readonly Vec3[], position: Vec3): number {
  let nearest = Number.POSITIVE_INFINITY;
  for (let index = 0; index < points.length - 1; index += 1) {
    nearest = Math.min(nearest, distanceToSegment(position, points[index], points[index + 1]));
  }
  return nearest;
}

function requiredRoute(destinationId: string): AuthoredRoute {
  const route = ROUTE_BY_DESTINATION_ID.get(destinationId);
  if (route === undefined) {
    throw new Error(`Test references missing authored route for "${destinationId}".`);
  }
  return route;
}

describe('authored waterfront route graph', () => {
  it('authors exactly the two shift destination routes', () => {
    expect(AUTHORED_ROUTES).toHaveLength(2);
    expect(AUTHORED_ROUTES.map((authoredRoute) => authoredRoute.destinationId)).toEqual([
      'fish-market',
      'lighthouse',
    ]);
    expect(ROUTE_BY_DESTINATION_ID.size).toBe(2);
    expect(ROUTE_BY_DESTINATION_ID.get('fish-market')).toBe(AUTHORED_ROUTES[0]);
    expect(ROUTE_BY_DESTINATION_ID.get('lighthouse')).toBe(AUTHORED_ROUTES[1]);
  });

  it('starts every authored route at the shared depot anchor', () => {
    for (const authoredRoute of AUTHORED_ROUTES) {
      expect(authoredRoute.route.points.length).toBeGreaterThanOrEqual(2);
      expectPositionEquals(authoredRoute.route.points[0], DEPOT_POSITION);
      expectPositionEquals(authoredRoute.route.points[0], anchor('depot').position);
    }
  });

  it('ends every authored route at its destination anchor', () => {
    for (const authoredRoute of AUTHORED_ROUTES) {
      const points = authoredRoute.route.points;
      const destinationAnchor = anchor(authoredRoute.destinationId);
      expect(destinationAnchor.kind).toBe('destination');
      expectPositionEquals(points[points.length - 1], destinationAnchor.position);
    }
  });

  it('weaves the fish-market route through Quay Bend', () => {
    const route = ROUTE_BY_DESTINATION_ID.get('fish-market');
    if (route === undefined) {
      throw new Error('The fish-market route is not authored.');
    }
    expect(route.route.points).toHaveLength(3);
    expectPositionEquals(route.route.points[1], anchor('quay-bend').position);
  });

  it('weaves the lighthouse route through the Promenade and the Hill Path', () => {
    const route = ROUTE_BY_DESTINATION_ID.get('lighthouse');
    if (route === undefined) {
      throw new Error('The lighthouse route is not authored.');
    }
    expect(route.route.points).toHaveLength(4);
    expectPositionEquals(route.route.points[1], anchor('promenade').position);
    expectPositionEquals(route.route.points[2], anchor('hill-path').position);
  });

  it('computes distanceM from the authored polyline', () => {
    const distances: number[] = [];
    for (const authoredRoute of AUTHORED_ROUTES) {
      const expectedDistance = polylineLength(authoredRoute.route.points);
      expect(authoredRoute.route.distanceM).toBeCloseTo(expectedDistance, 9);
      expect(authoredRoute.route.distanceM).toBeGreaterThan(20);
      distances.push(authoredRoute.route.distanceM);
    }
    expect(distances[0]).not.toBeCloseTo(distances[1], 3);
  });

  it('authors plausible handcart travel times of roughly 8-14 seconds', () => {
    for (const authoredRoute of AUTHORED_ROUTES) {
      expect(authoredRoute.route.travelTimeMs).toBeGreaterThanOrEqual(8_000);
      expect(authoredRoute.route.travelTimeMs).toBeLessThanOrEqual(14_000);
      const metresPerSecond =
        authoredRoute.route.distanceM / (authoredRoute.route.travelTimeMs / 1_000);
      expect(metresPerSecond).toBeGreaterThan(1);
      expect(metresPerSecond).toBeLessThan(5);
    }
  });

  it('keeps authored route data read-only for snapshot consumers', () => {
    for (const authoredRoute of AUTHORED_ROUTES) {
      expect(Object.isFrozen(authoredRoute)).toBe(true);
      expect(Object.isFrozen(authoredRoute.route)).toBe(true);
      expect(Object.isFrozen(authoredRoute.route.points)).toBe(true);
      for (const point of authoredRoute.route.points) {
        expect(Object.isFrozen(point)).toBe(true);
      }
    }
  });
});

describe('routePoseAtDistance', () => {
  it('returns the authored endpoints and clamps out-of-range distances', () => {
    for (const authoredRoute of AUTHORED_ROUTES) {
      const points = authoredRoute.route.points;
      const start = routePoseAtDistance(authoredRoute, 0);
      expectPositionEquals(start.position, points[0]);
      expect(start.progress01).toBe(0);

      const end = routePoseAtDistance(authoredRoute, authoredRoute.route.distanceM);
      expectPositionEquals(end.position, points[points.length - 1]);
      expect(end.progress01).toBe(1);

      const beforeStart = routePoseAtDistance(authoredRoute, -50);
      expectPositionEquals(beforeStart.position, points[0]);
      expect(beforeStart.progress01).toBe(0);

      const pastEnd = routePoseAtDistance(authoredRoute, authoredRoute.route.distanceM + 50);
      expectPositionEquals(pastEnd.position, points[points.length - 1]);
      expect(pastEnd.progress01).toBe(1);
    }
  });

  it('places the pose exactly on the polyline and points +Z forward along each segment', () => {
    for (const authoredRoute of AUTHORED_ROUTES) {
      const points = authoredRoute.route.points;
      for (let segmentIndex = 0; segmentIndex < points.length - 1; segmentIndex += 1) {
        const from = points[segmentIndex];
        const to = points[segmentIndex + 1];
        const segmentLength = authoredRoute.segmentLengths[segmentIndex];
        const midpointDistance =
          authoredRoute.cumulativeDistances[segmentIndex] + segmentLength / 2;
        const pose = routePoseAtDistance(authoredRoute, midpointDistance);

        expect(pose.headingRad).toBeCloseTo(Math.atan2(to.x - from.x, to.z - from.z), 9);

        // +Z-forward convention: rotation.y = heading turns +Z into (sin h, 0, cos h).
        const lengthXZ = Math.hypot(to.x - from.x, to.z - from.z);
        expect(Math.sin(pose.headingRad)).toBeCloseTo((to.x - from.x) / lengthXZ, 9);
        expect(Math.cos(pose.headingRad)).toBeCloseTo((to.z - from.z) / lengthXZ, 9);

        expectPositionEquals(pose.position, {
          x: (from.x + to.x) / 2,
          y: (from.y + to.y) / 2,
          z: (from.z + to.z) / 2,
        });
      }
    }
  });

  it('samples positions along the whole length within a micrometre of the polyline', () => {
    for (const authoredRoute of AUTHORED_ROUTES) {
      const routeDistance = authoredRoute.route.distanceM;
      const step = routeDistance / 37;
      for (let distance = 0; distance <= routeDistance; distance += step) {
        const pose = routePoseAtDistance(authoredRoute, distance);
        expect(distanceToPolyline(authoredRoute.route.points, pose.position)).toBeLessThan(1e-6);
      }
    }
  });
});

describe('vehicle travel timing', () => {
  const VEHICLES: readonly VehicleKind[] = ['handcart', 'bike'];

  it('keeps the authored handcart times and makes the bike exactly 40% faster', () => {
    expect(BIKE_TRAVEL_TIME_FACTOR).toBe(0.6);
    for (const authoredRoute of AUTHORED_ROUTES) {
      expect(travelTimeMsForVehicle(authoredRoute, 'handcart')).toBe(
        authoredRoute.route.travelTimeMs,
      );
      const bikeTimeMs = travelTimeMsForVehicle(authoredRoute, 'bike');
      expect(bikeTimeMs).toBe(Math.round(authoredRoute.route.travelTimeMs * 0.6));
      expect(bikeTimeMs / authoredRoute.route.travelTimeMs).toBeCloseTo(0.6, 12);
      expect(bikeTimeMs).toBeLessThan(authoredRoute.route.travelTimeMs);
      expect(bikeTimeMs).toBeGreaterThan(0);
      expect(Number.isInteger(bikeTimeMs)).toBe(true);
    }
  });

  it('authors the expected 6300 ms / 7800 ms cargo-bike trips', () => {
    expect(travelTimeMsForVehicle(requiredRoute('fish-market'), 'bike')).toBe(6_300);
    expect(travelTimeMsForVehicle(requiredRoute('lighthouse'), 'bike')).toBe(7_800);
    expect(travelTimeMsForVehicle(requiredRoute('fish-market'), 'handcart')).toBe(10_500);
    expect(travelTimeMsForVehicle(requiredRoute('lighthouse'), 'handcart')).toBe(13_000);
  });

  it('keeps the authored payouts unchanged for both vehicles', () => {
    expect(AUTHORED_ROUTES.map((authoredRoute) => authoredRoute.payoutCredits)).toEqual([20, 30]);
    // Travel timing must never be mixed up with payouts.
    for (const authoredRoute of AUTHORED_ROUTES) {
      expect(travelTimeMsForVehicle(authoredRoute, 'bike')).not.toBe(
        authoredRoute.payoutCredits,
      );
    }
  });

  it('exposes a frozen route view per vehicle with unchanged geometry', () => {
    for (const authoredRoute of AUTHORED_ROUTES) {
      const handcartView = routeViewForVehicle(authoredRoute, 'handcart');
      expect(handcartView).toBe(authoredRoute.route);

      const bikeView = routeViewForVehicle(authoredRoute, 'bike');
      expect(bikeView).not.toBe(authoredRoute.route);
      expect(bikeView.id).toBe(authoredRoute.route.id);
      expect(bikeView.destinationId).toBe(authoredRoute.route.destinationId);
      expect(bikeView.name).toBe(authoredRoute.route.name);
      expect(bikeView.points).toBe(authoredRoute.route.points);
      expect(bikeView.distanceM).toBe(authoredRoute.route.distanceM);
      expect(bikeView.travelTimeMs).toBe(travelTimeMsForVehicle(authoredRoute, 'bike'));
      expect(Object.isFrozen(bikeView)).toBe(true);
      expect(Object.isFrozen(bikeView.points)).toBe(true);
    }
  });

  it('keeps both authored routes valid and playable for both vehicles', () => {
    for (const authoredRoute of AUTHORED_ROUTES) {
      for (const vehicle of VEHICLES) {
        const travelTimeMs = travelTimeMsForVehicle(authoredRoute, vehicle);
        expect(Number.isFinite(travelTimeMs)).toBe(true);
        expect(travelTimeMs).toBeGreaterThan(0);
        expect(travelTimeMs).toBeLessThanOrEqual(authoredRoute.route.travelTimeMs);

        const view = routeViewForVehicle(authoredRoute, vehicle);
        expect(view.id).toBe(authoredRoute.route.id);
        expect(view.points.length).toBeGreaterThanOrEqual(2);
        expect(view.distanceM).toBeGreaterThan(20);
        expect(view.travelTimeMs).toBe(travelTimeMs);
        expect(authoredRoute.payoutCredits).toBeGreaterThan(0);
      }
    }
  });
});
