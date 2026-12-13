/**
 * Authored route graph for the handcart and the cargo bike.
 *
 * The graph is authored over the shared `WORLD_ANCHORS` layout, so the route
 * polylines and the scene markers cannot drift apart. The shift has exactly
 * two repeatable destinations:
 *
 *   fish-market   depot -> quay-bend -> fish-market
 *   lighthouse    depot -> promenade -> hill-path -> lighthouse
 *
 * Geometry conventions (shared with the scene):
 * - World units are metres and the authored Y is kept, so the cart visibly
 *   climbs as it follows the hill route.
 * - `distanceM` is the full 3D polyline length, inclines included.
 * - Cart heading is `atan2(dirX, dirZ)` for a model whose forward axis is +Z:
 *   a Three.js object with `rotation.y = headingRad` turns its +Z axis into
 *   `(sin(headingRad), 0, cos(headingRad))`, which matches the authored
 *   direction. See `routePoseAtDistance`.
 *
 * The cargo bike is the one-time 50-credit upgrade from the contract: it is
 * about 40% faster (`BIKE_TRAVEL_TIME_FACTOR`), i.e. the authored travel time
 * is multiplied by 0.6. Distance, route access and payouts never change.
 *
 * This module is pure authored data plus pure geometry/timing helpers: no
 * Three.js, DOM, timers, randomness or network.
 */

import {
  WORLD_ANCHORS,
  type RouteView,
  type Vec3,
  type VehicleKind,
  type WorldAnchor,
} from '../shared/contract';

/** Plausible handcart journey window for the authored shift, in milliseconds. */
const MIN_TRAVEL_TIME_MS = 8_000;
const MAX_TRAVEL_TIME_MS = 14_000;

/** The cargo bike is ~40% faster than the handcart on every authored route. */
export const BIKE_TRAVEL_TIME_FACTOR = 0.6;

/** Hand-authored description of a route before its polyline geometry is derived. */
interface AuthoredRouteDefinition {
  readonly id: string;
  readonly destinationId: string;
  readonly destinationName: string;
  readonly name: string;
  /** World anchors in travel order; the first is the depot, the last the destination. */
  readonly anchorIds: readonly string[];
  readonly travelTimeMs: number;
  readonly payoutCredits: number;
}

const AUTHORED_ROUTE_DEFINITIONS: readonly AuthoredRouteDefinition[] = [
  {
    id: 'quay-bend-run',
    destinationId: 'fish-market',
    destinationName: 'Fish Market',
    name: 'Quay Bend run',
    anchorIds: ['depot', 'quay-bend', 'fish-market'],
    travelTimeMs: 10_500,
    payoutCredits: 20,
  },
  {
    id: 'promenade-climb',
    destinationId: 'lighthouse',
    destinationName: 'Lighthouse Point',
    name: 'Promenade climb',
    anchorIds: ['depot', 'promenade', 'hill-path', 'lighthouse'],
    travelTimeMs: 13_000,
    payoutCredits: 30,
  },
];

/** An authored route plus the precomputed polyline geometry used by the handcart. */
export interface AuthoredRoute {
  /** Contract-facing route description (immutable, safe to share in snapshots). */
  readonly route: RouteView;
  readonly destinationId: string;
  readonly destinationName: string;
  /** Credits paid out once, when the cart reaches the destination. */
  readonly payoutCredits: number;
  /** Length in metres of each polyline segment, in travel order. */
  readonly segmentLengths: readonly number[];
  /** Heading (radians) of each segment: atan2(dx, dz) for a +Z-forward model. */
  readonly segmentHeadingsRad: readonly number[];
  /** Distance from the depot to the start of each segment; the last entry is distanceM. */
  readonly cumulativeDistances: readonly number[];
}

/** A cart pose sampled from an authored polyline. */
export interface RoutePose {
  readonly position: Vec3;
  readonly headingRad: number;
  readonly progress01: number;
}

const ANCHOR_BY_ID: ReadonlyMap<string, WorldAnchor> = new Map(
  WORLD_ANCHORS.map((anchor): [string, WorldAnchor] => [anchor.id, anchor]),
);

function freezeVec3(x: number, y: number, z: number): Vec3 {
  return Object.freeze({ x, y, z });
}

function anchorById(anchorId: string): WorldAnchor {
  const anchor = ANCHOR_BY_ID.get(anchorId);
  if (anchor === undefined) {
    throw new Error(`Authored route references unknown world anchor "${anchorId}".`);
  }
  return anchor;
}

function anchorPosition(anchorId: string): Vec3 {
  const { x, y, z } = anchorById(anchorId).position;
  return freezeVec3(x, y, z);
}

function validateRouteDefinition(definition: AuthoredRouteDefinition): void {
  const anchorIds = definition.anchorIds;
  if (anchorIds.length < 2) {
    throw new Error(`Authored route "${definition.id}" needs at least two anchors.`);
  }
  const firstAnchorId = anchorIds[0];
  const destinationAnchorId = anchorIds[anchorIds.length - 1];
  if (firstAnchorId !== 'depot') {
    throw new Error(`Authored route "${definition.id}" must start at the depot anchor.`);
  }
  if (destinationAnchorId !== definition.destinationId) {
    throw new Error(
      `Authored route "${definition.id}" must end at its destination anchor "${definition.destinationId}".`,
    );
  }
  if (anchorById(destinationAnchorId).kind !== 'destination') {
    throw new Error(`Authored route "${definition.id}" does not end at a destination anchor.`);
  }
  if (
    definition.travelTimeMs < MIN_TRAVEL_TIME_MS ||
    definition.travelTimeMs > MAX_TRAVEL_TIME_MS
  ) {
    throw new Error(
      `Authored route "${definition.id}" travelTimeMs must be ${MIN_TRAVEL_TIME_MS}-${MAX_TRAVEL_TIME_MS}.`,
    );
  }
  if (definition.payoutCredits <= 0) {
    throw new Error(`Authored route "${definition.id}" needs a positive payout.`);
  }
}

function createAuthoredRoute(definition: AuthoredRouteDefinition): AuthoredRoute {
  validateRouteDefinition(definition);

  const points: readonly Vec3[] = Object.freeze(definition.anchorIds.map(anchorPosition));
  const segmentLengths: number[] = [];
  const segmentHeadingsRad: number[] = [];
  const cumulativeDistances: number[] = [0];

  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const segmentLength = Math.hypot(dx, dy, dz);
    if (segmentLength <= 1e-9) {
      throw new Error(
        `Authored route "${definition.id}" has a zero-length segment between anchors "${definition.anchorIds[index]}" and "${definition.anchorIds[index + 1]}".`,
      );
    }
    segmentLengths.push(segmentLength);
    segmentHeadingsRad.push(Math.atan2(dx, dz));
    cumulativeDistances.push(cumulativeDistances[index] + segmentLength);
  }

  const distanceM = cumulativeDistances[cumulativeDistances.length - 1];
  const route: RouteView = Object.freeze({
    id: definition.id,
    destinationId: definition.destinationId,
    name: definition.name,
    points,
    distanceM,
    travelTimeMs: definition.travelTimeMs,
  });

  return Object.freeze({
    route,
    destinationId: definition.destinationId,
    destinationName: definition.destinationName,
    payoutCredits: definition.payoutCredits,
    segmentLengths: Object.freeze(segmentLengths),
    segmentHeadingsRad: Object.freeze(segmentHeadingsRad),
    cumulativeDistances: Object.freeze(cumulativeDistances),
  });
}

/** The two authored shift routes, in destination order. */
export const AUTHORED_ROUTES: readonly AuthoredRoute[] = Object.freeze(
  AUTHORED_ROUTE_DEFINITIONS.map(createAuthoredRoute),
);

/** Destination id -> authored route lookup used by selection and dispatch. */
export const ROUTE_BY_DESTINATION_ID: ReadonlyMap<string, AuthoredRoute> = new Map(
  AUTHORED_ROUTES.map((authoredRoute): [string, AuthoredRoute] => [
    authoredRoute.destinationId,
    authoredRoute,
  ]),
);

/** The depot point every authored route starts from. */
export const DEPOT_POSITION: Vec3 = anchorPosition('depot');

/**
 * Travel time of an authored route for the current vehicle.
 *
 * The handcart uses the authored time; the cargo bike is 40% faster, so its
 * time is 0.6x. The result is rounded to whole milliseconds so the authored
 * 10.5 s / 13 s trips become exact 6300 ms / 7800 ms bike trips.
 */
export function travelTimeMsForVehicle(
  authoredRoute: AuthoredRoute,
  vehicle: VehicleKind,
): number {
  if (vehicle === 'handcart') {
    return authoredRoute.route.travelTimeMs;
  }
  return Math.round(authoredRoute.route.travelTimeMs * BIKE_TRAVEL_TIME_FACTOR);
}

/**
 * Contract-facing route view for a vehicle. Snapshots expose this so the HUD
 * and the scene always quote the current vehicle's travel time.
 *
 * The authored route already is an immutable `RouteView`; the bike gets a new
 * deeply frozen view that only overrides `travelTimeMs`, sharing the authored
 * frozen point list.
 */
export function routeViewForVehicle(
  authoredRoute: AuthoredRoute,
  vehicle: VehicleKind,
): RouteView {
  const travelTimeMs = travelTimeMsForVehicle(authoredRoute, vehicle);
  if (travelTimeMs === authoredRoute.route.travelTimeMs) {
    return authoredRoute.route;
  }
  return Object.freeze({ ...authoredRoute.route, travelTimeMs });
}

/**
 * Sample the cart pose for a distance travelled along an authored route.
 *
 * `distanceM` is clamped to the route so callers can pass progress fractions.
 * The heading is the heading of the sampled segment: `atan2(dirX, dirZ)`, i.e.
 * the rotation around +Y that points a +Z-forward model along the polyline.
 * At a node the pose keeps the heading of the segment it is moving along,
 * which is deterministic and correct for the low-poly handcart.
 */
export function routePoseAtDistance(
  authoredRoute: AuthoredRoute,
  distanceM: number,
): RoutePose {
  const totalDistanceM = authoredRoute.route.distanceM;
  const clampedDistanceM = Math.min(Math.max(distanceM, 0), totalDistanceM);
  const points = authoredRoute.route.points;

  let segmentIndex = authoredRoute.segmentLengths.length - 1;
  for (let index = 0; index < authoredRoute.segmentLengths.length; index += 1) {
    if (clampedDistanceM <= authoredRoute.cumulativeDistances[index + 1]) {
      segmentIndex = index;
      break;
    }
  }

  const segmentStartDistanceM = authoredRoute.cumulativeDistances[segmentIndex];
  const segmentLengthM = authoredRoute.segmentLengths[segmentIndex];
  const segmentProgress = Math.min(
    1,
    Math.max(0, (clampedDistanceM - segmentStartDistanceM) / segmentLengthM),
  );
  const from = points[segmentIndex];
  const to = points[segmentIndex + 1];

  return Object.freeze({
    position: freezeVec3(
      from.x + (to.x - from.x) * segmentProgress,
      from.y + (to.y - from.y) * segmentProgress,
      from.z + (to.z - from.z) * segmentProgress,
    ),
    headingRad: authoredRoute.segmentHeadingsRad[segmentIndex],
    progress01: totalDistanceM === 0 ? 0 : clampedDistanceM / totalDistanceM,
  });
}
