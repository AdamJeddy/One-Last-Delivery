/**
 * Human-readable shift status strings.
 *
 * The HUD renders these verbatim, so everything here is renderer-agnostic text:
 * no DOM, no styling decisions, no Three.js. Numbers are formatted for players
 * (metres and seconds), not for simulation maths.
 *
 * Copy rules for the eight-parcel shift:
 * - The idle state always tells the player which parcel of eight is waiting and
 *   that both destinations can be chosen again.
 * - Only the `delivered` status may tell the player that a stop is done; once
 *   `collect()` returns the cart to the depot that stop is available again.
 * - The arrival copy must spell out the explicit "Collect next parcel"
 *   instruction, because arrival no longer returns the cart on its own.
 * - The old milestone-1 "no parcels left" state is gone: the shift now ends
 *   with the `complete` status.
 */

import type { DeliverySummary, StatusView, VehicleKind } from '../shared/contract';

/** Player-facing name of the current vehicle. */
export function vehicleLabel(vehicle: VehicleKind): string {
  return vehicle === 'bike' ? 'cargo bike' : 'handcart';
}

/** Facts used to describe the idle phase (fresh shift or after a collect). */
export interface IdleStatusFacts {
  /** 1-based parcel number waiting at the depot. */
  readonly parcelNumber: number;
  readonly totalParcels: number;
}

/** Facts used to describe the preview phase. */
export interface PreviewStatusFacts {
  readonly destinationName: string;
  readonly distanceM: number;
  /** Travel time of the selected route for the current vehicle. */
  readonly travelTimeMs: number;
  readonly vehicle: VehicleKind;
}

/** Facts used to describe the in-transit phase. */
export interface InTransitStatusFacts {
  readonly destinationName: string;
  readonly routeName: string;
  /** 0..1 along the active route. */
  readonly progress01: number;
  readonly remainingMs: number;
  readonly vehicle: VehicleKind;
}

/** Facts used to describe the arrival phase, i.e. a delivery awaiting collect. */
export interface DeliveredStatusFacts {
  readonly summary: DeliverySummary;
  readonly delivered: number;
  readonly totalParcels: number;
  readonly vehicle: VehicleKind;
}

/** Facts used to describe the end-of-shift state. */
export interface ShiftCompleteStatusFacts {
  readonly totalParcels: number;
  readonly credits: number;
}

function freezeStatus(kind: StatusView['kind'], headline: string, detail: string): StatusView {
  return Object.freeze({ kind, headline, detail });
}

function formatMetres(distanceM: number): string {
  return distanceM.toFixed(1);
}

function formatSeconds(milliseconds: number): string {
  return (milliseconds / 1_000).toFixed(1);
}

export function buildIdleStatus(facts: IdleStatusFacts): StatusView {
  const { parcelNumber, totalParcels } = facts;
  if (parcelNumber <= 1) {
    return freezeStatus(
      'idle',
      `Parcel 1 of ${totalParcels} is ready.`,
      `Parcel 1 of ${totalParcels} waits at the Harbour Depot. Start with Fish Market for the shorter quay run, or climb to Lighthouse Point for the bigger payout — both stops are open.`,
    );
  }
  return freezeStatus(
    'idle',
    `Parcel ${parcelNumber} of ${totalParcels} is ready.`,
    `Parcel ${parcelNumber} of ${totalParcels} can go to Fish Market or Lighthouse Point. Both stops are available again — choose one to preview the next route.`,
  );
}

export function buildPreviewStatus(facts: PreviewStatusFacts): StatusView {
  const vehicle = vehicleLabel(facts.vehicle);
  return freezeStatus(
    'preview',
    `Route to ${facts.destinationName} ready.`,
    `${formatMetres(facts.distanceM)} m · about ${formatSeconds(facts.travelTimeMs)} s by ${vehicle}. Dispatch when ready.`,
  );
}

export function buildInTransitStatus(facts: InTransitStatusFacts): StatusView {
  // Keep 100% for the arrival snapshot, never for a cart that is still moving.
  const percent = Math.min(99, Math.max(0, Math.floor(facts.progress01 * 100)));
  return freezeStatus(
    'in-transit',
    `Delivering to ${facts.destinationName}.`,
    `${percent}% along the ${facts.routeName} · ${formatSeconds(facts.remainingMs)} s to go by ${vehicleLabel(facts.vehicle)}.`,
  );
}

export function buildDeliveredStatus(facts: DeliveredStatusFacts): StatusView {
  const vehicle = vehicleLabel(facts.vehicle);
  return freezeStatus(
    'delivered',
    `Delivered to ${facts.summary.destinationName}.`,
    `+${facts.summary.creditsEarned} credits · delivered ${facts.delivered} of ${facts.totalParcels}. Collect next parcel: the ${vehicle} returns to the depot immediately.`,
  );
}

export function buildCompleteStatus(facts: ShiftCompleteStatusFacts): StatusView {
  return freezeStatus(
    'complete',
    `Shift complete: all ${facts.totalParcels} parcels delivered.`,
    `You finished with ${facts.credits} credits. Restart from the Start another shift control to run the waterfront again.`,
  );
}

/** Short idle notice shown right after a successful bike purchase. */
export function buildBikePurchasedStatus(bikeCost: number): StatusView {
  return freezeStatus(
    'idle',
    'Cargo bike unlocked.',
    `The ${bikeCost}-credit cargo bike is yours: every route is now about 40% faster, with the same payouts. Pick a destination to start the next parcel.`,
  );
}
