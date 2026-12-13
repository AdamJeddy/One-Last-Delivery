/**
 * One Last Delivery — The First Lift chapter HUD.
 *
 * Owns `src/ui/chapter-hud.ts` + `src/ui/chapter.css` only. The chapter boot
 * (`src/chapter-main.ts`) creates this HUD once with a mount element and calls
 * `update(snapshot)` every frame after `game.tick()`. Everything the HUD shows
 * is derived from the immutable `ChapterSnapshot`; every user action goes back
 * through the frozen `ChapterGame` facade and then `onAction()` so the
 * composition root can sync the scene and save immediately.
 *
 * Presentation rules:
 * - The whole overlay is built once from `mount`; list rows are keyed by their
 *   contract id and updated in place, so a tick that only changes timing does
 *   not replace DOM.
 * - The markup is scoped under `.chapter-hud` and the CSS is scoped the same
 *   way, so the existing videogame HUD look (dark green panels, yellow accents,
 *   heavy 3D buttons) is preserved without touching `index.html` or
 *   `src/styles.css`.
 * - Coaching is a short "what to do now" strip derived from stage, activity,
 *   selection and plan. Simulation copy (`snapshot.status`) is rendered
 *   verbatim as the supporting status line instead of being rewritten.
 * - Touch: every action is a real button with a large hit target. Keyboard:
 *   1–9 toggle orders, R reorder batch, V switch vehicle, B buy bike,
 *   Enter dispatch (when no HUD button is focused), H/? help, Esc close help.
 * - Help is a native modal dialog reachable from the top bar at all times,
 *   including the end-of-chapter screen.
 */

import './chapter.css';

import {
  BIKE_PRICE,
  CHAPTER_ANCHORS,
  type ChapterGame,
  type ChapterHud,
  type ChapterLeg,
  type ChapterOrder,
  type ChapterPreview,
  type ChapterSnapshot,
  type ChapterStage,
  type Landing,
  type LandingOption,
  type TravelMode,
  type VehicleKind,
} from '../shared/first-lift';

/* ------------------------------------------------------------------------- */
/* Chapter vocabulary                                                        */
/* ------------------------------------------------------------------------- */

const STAGE_SEQUENCE: readonly ChapterStage[] = ['first-order', 'batch', 'market', 'lift', 'complete'];

const STAGE_LABELS: Record<ChapterStage, string> = {
  'first-order': 'First delivery',
  batch: 'Batch',
  market: 'Cargo bike',
  lift: 'Lift',
  complete: 'Finish',
};

const ACTIVITIES = ['idle', 'travel', 'transfer', 'return', 'complete'] as const;
type Activity = typeof ACTIVITIES[number];

const LANDING_IDS: readonly Landing[] = ['market', 'terrace'];
const LANDING_NAMES: Record<Landing, string> = {
  market: 'Market Square',
  terrace: 'Upper Terrace',
};

const MODE_NAMES: Record<TravelMode, string> = {
  handcart: 'Handcart',
  bike: 'Cargo bike',
  lift: 'Cable lift',
};

const ANCHOR_NAMES = new Map(CHAPTER_ANCHORS.map((anchor) => [anchor.id, anchor.name]));

/** Disposes a previous HUD instance mounted on the same element (HMR/rebuild). */
const HUD_DISPOSERS = new WeakMap<HTMLElement, () => void>();

/** Inputs the HUD derives once per snapshot and shares between render + keys. */
interface HudState {
  readonly stage: ChapterStage;
  readonly activity: Activity;
  readonly complete: boolean;
  readonly orders: readonly ChapterOrder[];
  readonly visibleOrders: readonly ChapterOrder[];
  readonly selectedIds: readonly string[];
  readonly selectedOrders: readonly ChapterOrder[];
  readonly previews: readonly ChapterPreview[];
  readonly plan: ChapterPreview | null;
  readonly credits: number;
  readonly delivered: number;
  readonly elapsedMs: number;
  readonly vehicle: VehicleKind;
  readonly ownsBike: boolean;
  readonly landing: Landing | null;
  readonly liftReady: boolean;
  readonly canRelocate: boolean;
  readonly landingOptions: readonly LandingOption[];
  readonly status: string;
  readonly transferStop: string | null;
  readonly activeLeg: ChapterLeg | null;
  readonly progress: number;
  readonly canToggleOrders: boolean;
  readonly canReorder: boolean;
  readonly canChoosePlan: boolean;
  readonly canDispatch: boolean;
  readonly canBuyBike: boolean;
  readonly canSwitchVehicle: boolean;
  readonly canPlaceLift: boolean;
  readonly canMoveLift: boolean;
  readonly showLift: boolean;
}

interface CoachCopy {
  readonly step: string;
  readonly title: string;
  readonly detail: string;
}

interface OrderEntry {
  readonly button: HTMLButtonElement;
  readonly name: HTMLElement;
  readonly meta: HTMLElement;
  readonly payout: HTMLElement;
}

interface BatchEntry {
  readonly row: HTMLLIElement;
  readonly index: HTMLElement;
  readonly name: HTMLElement;
  readonly payout: HTMLElement;
}

interface PlanEntry {
  readonly button: HTMLButtonElement;
  readonly name: HTMLElement;
  readonly meta: HTMLElement;
  readonly payout: HTMLElement;
  readonly tag: HTMLElement;
}

interface LegEntry {
  readonly row: HTMLLIElement;
  readonly index: HTMLElement;
  readonly mode: HTMLElement;
  readonly route: HTMLElement;
  readonly time: HTMLElement;
  readonly tag: HTMLElement;
}

interface LiftRow {
  readonly id: Landing;
  readonly name: string;
  readonly marketMs: number | null;
  readonly terraceMs: number | null;
}

interface LiftRowEntry {
  readonly row: HTMLTableRowElement;
  readonly name: HTMLElement;
  readonly marketCell: HTMLTableCellElement;
  readonly marketValue: HTMLElement;
  readonly terraceCell: HTMLTableCellElement;
  readonly terraceValue: HTMLElement;
  readonly action: HTMLButtonElement;
}

/* ------------------------------------------------------------------------- */
/* Small DOM / value helpers                                                 */
/* ------------------------------------------------------------------------- */

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined && className !== '') node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, text?: string): HTMLButtonElement {
  const node = element('button', className, text);
  node.type = 'button';
  return node;
}

function setText(node: HTMLElement | null, text: string): void {
  if (node !== null && node.textContent !== text) node.textContent = text;
}

function setHidden(node: HTMLElement, hidden: boolean): void {
  if (node.hidden !== hidden) node.hidden = hidden;
}

function setDisabled(node: HTMLButtonElement, disabled: boolean): void {
  if (node.disabled !== disabled) node.disabled = disabled;
}

function setPressed(node: HTMLElement, pressed: boolean): void {
  const value = pressed ? 'true' : 'false';
  if (node.getAttribute('aria-pressed') !== value) node.setAttribute('aria-pressed', value);
}

function setClass(node: HTMLElement, token: string, enabled: boolean): void {
  if (node.classList.contains(token) !== enabled) node.classList.toggle(token, enabled);
}

function setTitle(node: HTMLElement, title: string): void {
  if (node.title !== title) node.title = title;
}

function setAttr(node: HTMLElement, name: string, value: string): void {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, finiteNumber(value)));
}

function safeArray<T>(value: readonly T[] | null | undefined): readonly T[] {
  return Array.isArray(value) ? value : [];
}

function textOf(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() !== '' ? value : fallback;
}

function isLanding(value: unknown): value is Landing {
  return value === 'market' || value === 'terrace';
}

function normalizeStage(value: unknown): ChapterStage {
  return typeof value === 'string' && (STAGE_SEQUENCE as readonly string[]).includes(value)
    ? (value as ChapterStage)
    : 'first-order';
}

function normalizeActivity(value: unknown): Activity {
  return typeof value === 'string' && (ACTIVITIES as readonly string[]).includes(value)
    ? (value as Activity)
    : 'idle';
}

function humanizeId(id: string): string {
  const words = id.split(/[-_\s]+/).filter((word) => word.length > 0);
  if (words.length === 0) return 'The stop';
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

function nodeLabel(id: string | null | undefined): string {
  if (id === null || id === undefined || id === '') return 'the stop';
  return ANCHOR_NAMES.get(id) ?? humanizeId(id);
}

function modeName(mode: TravelMode): string {
  return MODE_NAMES[mode] ?? 'Vehicle';
}

function vehicleName(vehicle: VehicleKind): string {
  return vehicle === 'bike' ? 'Cargo bike' : 'Handcart';
}

function formatAmount(value: number): string {
  return Math.max(0, Math.round(finiteNumber(value))).toLocaleString('en-US');
}

function formatSeconds(milliseconds: number): string {
  return `${Math.max(0, Math.round(finiteNumber(milliseconds) / 1000))} s`;
}

function formatDistance(metres: number): string {
  return `${formatAmount(metres)} m`;
}

function formatClock(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(finiteNumber(milliseconds) / 1000));
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  const totalMinutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  if (hours > 0) return `${hours}:${String(totalMinutes % 60).padStart(2, '0')}:${seconds}`;
  return `${String(totalMinutes).padStart(2, '0')}:${seconds}`;
}

function orderName(order: ChapterOrder): string {
  return textOf(order.name, humanizeId(textOf(order.stopId, 'order')));
}

function orderParcel(order: ChapterOrder): string {
  return textOf(order.parcel, 'Parcel');
}

function orderStatusLabel(status: ChapterOrder['status'], selectedIndex: number): string {
  switch (status) {
    case 'waiting':
      return 'Ready';
    case 'selected':
      return selectedIndex >= 0 ? `Stop ${selectedIndex + 1}` : 'In batch';
    case 'in-transit':
      return 'On the way';
    case 'at-landing':
      return 'At landing';
    case 'delivered':
      return 'Delivered';
    default:
      return humanizeId(String(status));
  }
}

function safeLegs(legs: readonly ChapterLeg[] | null | undefined): readonly ChapterLeg[] {
  return safeArray(legs).filter((leg) => leg !== null && typeof leg === 'object');
}

function planName(plan: ChapterPreview): string {
  const explicit = textOf(plan.name);
  if (explicit !== '') return explicit;
  const legs = safeLegs(plan.legs);
  if (legs.length === 0) return 'Route';
  const first = legs[0];
  const last = legs[legs.length - 1];
  return `${nodeLabel(first.from)} → ${nodeLabel(last.to)}`;
}

function planTag(plan: ChapterPreview): string {
  let bike = false;
  let handcart = false;
  for (const leg of safeLegs(plan.legs)) {
    if (leg.mode === 'lift') return 'Lift';
    if (leg.mode === 'bike') bike = true;
    else if (leg.mode === 'handcart') handcart = true;
  }
  if (bike) return 'Bike';
  if (handcart) return 'Handcart';
  return '';
}

function planHasLift(plan: ChapterPreview): boolean {
  return safeLegs(plan.legs).some((leg) => leg.mode === 'lift');
}

function planSummary(plan: ChapterPreview): string {
  return `${formatSeconds(plan.durationMs)} · ${formatDistance(plan.distanceM)} · pays +${formatAmount(plan.payout)} cr`;
}

function lastStopName(plan: ChapterPreview | null): string {
  if (plan === null) return 'the door';
  const legs = safeLegs(plan.legs);
  const last = legs[legs.length - 1];
  return last === undefined ? 'the door' : nodeLabel(last.to);
}

function stageStepLabel(stage: ChapterStage): string {
  const index = STAGE_SEQUENCE.indexOf(stage);
  return `Step ${Math.max(0, index) + 1} of ${STAGE_SEQUENCE.length}`;
}

/** Last-leg callout shared by the plan preview and the coach copy. */
function finalLegCopy(plan: ChapterPreview): string {
  const legs = safeLegs(plan.legs);
  const last = legs[legs.length - 1];
  if (last === undefined) return '';
  return `Final leg: ${modeName(last.mode)} from ${nodeLabel(last.from)} to ${nodeLabel(last.to)} — payment at the door.`;
}

/* ------------------------------------------------------------------------- */
/* Snapshot -> HudState                                                      */
/* ------------------------------------------------------------------------- */

function computeState(snapshot: ChapterSnapshot): HudState {
  const stage = normalizeStage(snapshot.stage);
  const activity = normalizeActivity(snapshot.activity);
  const complete = stage === 'complete' || activity === 'complete';

  const orders = safeArray(snapshot.orders);
  const ordersById = new Map<string, ChapterOrder>();
  for (const order of orders) {
    if (order !== null && typeof order === 'object' && typeof order.id === 'string' && !ordersById.has(order.id)) {
      ordersById.set(order.id, order);
    }
  }
  const visibleOrders = orders.filter(
    (order) => order !== null && typeof order === 'object' && typeof order.id === 'string' && order.status !== 'delivered',
  );

  const selectedIds: string[] = [];
  const selectedSeen = new Set<string>();
  for (const id of safeArray(snapshot.selected)) {
    if (typeof id === 'string' && ordersById.has(id) && !selectedSeen.has(id)) {
      selectedSeen.add(id);
      selectedIds.push(id);
    }
  }
  const selectedOrders: ChapterOrder[] = [];
  for (const id of selectedIds) {
    const order = ordersById.get(id);
    if (order !== undefined) selectedOrders.push(order);
  }

  const previews: ChapterPreview[] = [];
  const previewSeen = new Set<string>();
  for (const preview of safeArray(snapshot.previews)) {
    if (preview !== null && typeof preview === 'object' && typeof preview.id === 'string' && !previewSeen.has(preview.id)) {
      previewSeen.add(preview.id);
      previews.push(preview);
    }
  }
  const selectedPlanId = typeof snapshot.selectedPlanId === 'string' ? snapshot.selectedPlanId : null;
  const plan = selectedPlanId === null ? null : previews.find((preview) => preview.id === selectedPlanId) ?? null;

  const credits = Math.max(0, finiteNumber(snapshot.credits));
  const delivered = Math.max(0, finiteNumber(snapshot.delivered));
  const elapsedMs = Math.max(0, finiteNumber(snapshot.elapsedMs));
  const vehicle: VehicleKind = snapshot.vehicle === 'bike' ? 'bike' : 'handcart';
  const ownsBike = snapshot.ownsBike === true;
  const landing = isLanding(snapshot.landing) ? snapshot.landing : null;
  const liftReady = snapshot.liftReady === true;
  const canRelocate = snapshot.canRelocate === true;
  const activeLeg = snapshot.activeLeg !== null && typeof snapshot.activeLeg === 'object' ? snapshot.activeLeg : null;
  const transferStop = typeof snapshot.transferStop === 'string' && snapshot.transferStop !== '' ? snapshot.transferStop : null;
  const status = typeof snapshot.status === 'string' ? snapshot.status : '';
  const progress = clamp01(snapshot.progress);

  const idle = !complete && activity === 'idle';
  const canToggleOrders = idle;
  const canReorder = idle && selectedIds.length >= 2;
  const canChoosePlan = idle && previews.length > 0;
  const canDispatch =
    !complete &&
    (activity === 'transfer' ||
      (activity === 'idle' &&
        selectedOrders.length > 0 &&
        (previews.length === 0 || plan !== null)));
  const canBuyBike = idle && !ownsBike && credits >= BIKE_PRICE;
  const canSwitchVehicle = idle;
  const canPlaceLift = idle && liftReady;
  const showLift = !complete && (stage === 'lift' || liftReady || landing !== null);

  return {
    stage,
    activity,
    complete,
    orders,
    visibleOrders,
    selectedIds,
    selectedOrders,
    previews,
    plan,
    credits,
    delivered,
    elapsedMs,
    vehicle,
    ownsBike,
    landing,
    liftReady,
    canRelocate,
    landingOptions: safeArray(snapshot.landingOptions),
    status,
    transferStop,
    activeLeg,
    progress,
    canToggleOrders,
    canReorder,
    canChoosePlan,
    canDispatch,
    canBuyBike,
    canSwitchVehicle,
    canPlaceLift,
    canMoveLift: canPlaceLift && canRelocate,
    showLift,
  };
}

/* ------------------------------------------------------------------------- */
/* Contextual coaching copy                                                  */
/* ------------------------------------------------------------------------- */

function buildCoachCopy(state: HudState): CoachCopy {
  if (state.complete) {
    const landing = state.landing === null ? null : LANDING_NAMES[state.landing];
    return {
      step: 'Chapter complete',
      title: 'The first lift is running',
      detail:
        landing === null
          ? 'Every parcel reached its door. Start a fresh shift to run the chapter again.'
          : `A parcel reached its door from the ${landing} landing. Start a fresh shift to compare the other landing.`,
    };
  }

  if (state.activity === 'transfer') {
    const point = nodeLabel(state.transferStop);
    const leg = state.activeLeg;
    const legHint = leg === null
      ? ''
      : ` Next: ${modeName(leg.mode)} from ${nodeLabel(leg.from)} to ${nodeLabel(leg.to)}.`;
    return {
      step: 'Transfer · second dispatch',
      title: leg !== null && leg.mode === 'lift' ? `Send it on the lift at ${point}` : `Second dispatch at ${point}`,
      detail: `The parcel is waiting at the landing, not the door. Send it onward, then carry the final leg to the address.${legHint}`,
    };
  }

  if (state.activity === 'travel') {
    const leg = state.activeLeg;
    if (leg !== null && leg.mode === 'lift') {
      return {
        step: 'In transit · cable lift',
        title: `Riding the lift to ${nodeLabel(leg.to)}`,
        detail: 'The parcel is moving by cable. The final stretch is still yours to carry.',
      };
    }
    return {
      step: 'In transit',
      title: leg === null ? 'On the way' : `On the way to ${nodeLabel(leg.to)}`,
      detail:
        leg === null
          ? 'The vehicle is moving. The next action appears when it stops.'
          : `${modeName(leg.mode)} from ${nodeLabel(leg.from)}. The next action appears when it stops.`,
    };
  }

  if (state.activity === 'return') {
    return {
      step: 'Returning',
      title: 'Back to the depot',
      detail: 'The empty vehicle is returning. A fresh order will be ready when it arrives.',
    };
  }

  return buildIdleCoach(state);
}

function buildIdleCoach(state: HudState): CoachCopy {
  const vehicle = vehicleName(state.vehicle);
  const waiting = state.orders.filter((order) => order.status === 'waiting');
  const firstWaiting = waiting.length > 0 ? waiting[0] : undefined;
  const selected = state.selectedOrders;

  if (selected.length > 0) {
    if (state.previews.length > 0 && state.plan === null) {
      return {
        step: `${stageStepLabel(state.stage)} · choose a route`,
        title: 'Choose your route',
        detail: `${selected.map((order) => orderName(order)).join(' then ')}. Compare time and payout below, then dispatch.`,
      };
    }
    if (state.plan !== null) {
      const plan = state.plan;
      const liftHint = planHasLift(plan)
        ? ` The lift carries the parcel up; you carry the final leg to ${lastStopName(plan)}.`
        : '';
      return {
        step: `${stageStepLabel(state.stage)} · dispatch`,
        title: selected.length > 1 ? 'Send the two-stop batch' : `Send the ${vehicle}`,
        detail: `${planSummary(plan)}.${liftHint}`,
      };
    }
    return {
      step: `${stageStepLabel(state.stage)} · dispatch`,
      title: selected.length > 1 ? 'Send the two-stop batch' : `Send the ${vehicle}`,
      detail: `${selected.map((order) => orderName(order)).join(' then ')}. A route appears here when the simulation offers one.`,
    };
  }

  if (state.stage === 'lift' && state.liftReady && state.landing === null) {
    return {
      step: `${stageStepLabel(state.stage)} · choose a landing`,
      title: 'Place the cable lift',
      detail:
        'Compare both landings below. Market Square serves the Bakery and General Store; Upper Terrace cuts the climb to the Post Office and Lighthouse Point.',
    };
  }

  if (state.stage === 'market') {
    if (!state.ownsBike) {
      if (state.credits >= BIKE_PRICE) {
        return {
          step: `${stageStepLabel(state.stage)} · upgrade`,
          title: `Buy the cargo bike for ${BIKE_PRICE} cr`,
          detail: `You have ${formatAmount(state.credits)} cr. The bike is faster on the paved road; the handcart still takes the stairs.`,
        };
      }
      const remaining = Math.max(0, BIKE_PRICE - state.credits);
      return {
        step: `${stageStepLabel(state.stage)} · upgrade`,
        title: 'Save for the cargo bike',
        detail: `Deliver a Market Square order to bank ${formatAmount(remaining)} more credits for the ${BIKE_PRICE}-credit cargo bike.`,
      };
    }
    return {
      step: `${stageStepLabel(state.stage)} · compare`,
      title: 'Compare bike and handcart',
      detail:
        'Switch vehicles in the Garage, then send a Market Square order. The bike uses the paved road; the handcart can take the stairs.',
    };
  }

  if (state.stage === 'batch') {
    return {
      step: `${stageStepLabel(state.stage)} · build a batch`,
      title: firstWaiting === undefined ? 'Batch the quay stops' : `Start with ${orderName(firstWaiting)}`,
      detail: 'Two stops fit one dispatch. Select one order, add the second, then use Reorder stops to set the visiting order.',
    };
  }

  if (state.stage === 'lift') {
    if (!state.liftReady) {
      return {
        step: `${stageStepLabel(state.stage)} · earn the kit`,
        title: 'Earn the lift kit',
        detail: 'Keep the market and terrace orders moving. The lift kit unlocks once the shift has banked enough credits.',
      };
    }
    return {
      step: `${stageStepLabel(state.stage)} · use the lift`,
      title: 'Send a parcel over the hill',
      detail:
        'Pick an order that uses the lift. Compare the landings in the Lift panel, choose a route, then dispatch. The final leg is still yours.',
    };
  }

  if (firstWaiting !== undefined) {
    return {
      step: `${stageStepLabel(state.stage)} · pick an order`,
      title: state.delivered === 0 ? 'Take your first Fish Market order' : `Pick an order for ${orderName(firstWaiting)}`,
      detail:
        state.delivered === 0
          ? 'Tap the Fish Market order below, or its marker on the map. The short quay run shows how a delivery works.'
          : 'Pick a waiting order. Its time and payout appear before you dispatch.',
    };
  }

  return {
    step: `${stageStepLabel(state.stage)} · next order`,
    title: 'The depot is empty',
    detail: 'Start a fresh shift from the chapter end screen to run the waterfront again.',
  };
}

/* ------------------------------------------------------------------------- */
/* Dispatch label                                                            */
/* ------------------------------------------------------------------------- */

function dispatchLabel(state: HudState): string {
  if (state.complete) return 'Shift complete';
  if (state.activity === 'travel') return 'In transit';
  if (state.activity === 'return') return 'Returning to depot';
  if (state.activity === 'transfer') {
    const leg = state.activeLeg;
    if (leg !== null && leg.mode === 'lift') return 'Send parcel on lift';
    if (leg !== null) return 'Dispatch final leg';
    return 'Continue dispatch';
  }
  if (state.selectedOrders.length === 0) return 'Select an order first';
  if (state.previews.length > 0 && state.plan === null) return 'Choose a route';
  const payout = state.plan === null
    ? state.selectedOrders.reduce((sum, order) => sum + finiteNumber(order.payout), 0)
    : finiteNumber(state.plan.payout);
  const action = state.selectedOrders.length > 1 ? 'Dispatch batch' : 'Dispatch';
  return payout > 0 ? `${action} · +${formatAmount(payout)} cr` : action;
}

function completionDetail(state: HudState): string {
  const landing = state.landing === null ? null : LANDING_NAMES[state.landing];
  const orders = `${formatAmount(state.delivered)} order${state.delivered === 1 ? '' : 's'}`;
  if (landing === null) {
    return `You delivered ${orders} and banked ${formatAmount(state.credits)} cr. Start a fresh shift to run the chapter again.`;
  }
  return `You delivered ${orders}, banked ${formatAmount(state.credits)} cr and finished with the ${landing} landing. Start a fresh shift to test the other landing.`;
}

/* ------------------------------------------------------------------------- */
/* Landing comparison rows                                                   */
/* ------------------------------------------------------------------------- */

function buildLiftRows(state: HudState): readonly LiftRow[] {
  const rows: LiftRow[] = [];
  const seen = new Set<string>();
  for (const option of state.landingOptions) {
    if (option === null || typeof option !== 'object' || !isLanding(option.id) || seen.has(option.id)) continue;
    seen.add(option.id);
    rows.push({
      id: option.id,
      name: textOf(option.name, LANDING_NAMES[option.id]),
      marketMs: finiteOrNull(option.marketMs),
      terraceMs: finiteOrNull(option.terraceMs),
    });
  }
  if (rows.length === 0) {
    for (const id of LANDING_IDS) {
      if (seen.has(id)) continue;
      rows.push({ id, name: LANDING_NAMES[id], marketMs: null, terraceMs: null });
    }
  }
  return rows;
}

/* ------------------------------------------------------------------------- */
/* Keyed list reconciliation                                                 */
/* ------------------------------------------------------------------------- */

/**
 * Reconciles a keyed list without replacing nodes: existing rows stay in the
 * document and are only moved when the contract order actually changes.
 */
function reconcileList<T>(
  container: Element,
  entries: Map<string, T>,
  keys: readonly string[],
  create: (key: string) => T,
  nodeOf: (entry: T) => Element,
): void {
  const wanted = new Set(keys);
  for (const [key, entry] of entries) {
    if (!wanted.has(key)) {
      nodeOf(entry).remove();
      entries.delete(key);
    }
  }

  let index = 0;
  for (const key of keys) {
    let entry = entries.get(key);
    if (entry === undefined) {
      entry = create(key);
      entries.set(key, entry);
    }
    const node = nodeOf(entry);
    const current = container.children[index] ?? null;
    if (current !== node) container.insertBefore(node, current);
    index += 1;
  }

  while (container.children.length > keys.length) {
    container.lastElementChild?.remove();
  }
}

/* ------------------------------------------------------------------------- */
/* HUD DOM                                                                   */
/* ------------------------------------------------------------------------- */

interface HudDom {
  readonly root: HTMLElement;
  readonly creditsValue: HTMLElement;
  readonly deliveredValue: HTMLElement;
  readonly vehicleValue: HTMLElement;
  readonly clockValue: HTMLElement;
  readonly helpButton: HTMLButtonElement;
  readonly pips: readonly HTMLElement[];
  readonly pipDots: readonly HTMLElement[];
  readonly coach: HTMLElement;
  readonly coachStep: HTMLElement;
  readonly coachTitle: HTMLElement;
  readonly coachDetail: HTMLElement;
  readonly coachSkip: HTMLButtonElement;
  readonly progressWrap: HTMLElement;
  readonly progressFill: HTMLElement;
  readonly progressLabel: HTMLElement;
  readonly dock: HTMLElement;
  readonly ordersList: HTMLElement;
  readonly ordersEmpty: HTMLElement;
  readonly ordersCounter: HTMLElement;
  readonly batchList: HTMLOListElement;
  readonly batchEmpty: HTMLElement;
  readonly batchCounter: HTMLElement;
  readonly reorderButton: HTMLButtonElement;
  readonly plansList: HTMLElement;
  readonly plansEmpty: HTMLElement;
  readonly plansCounter: HTMLElement;
  readonly planDetail: HTMLElement;
  readonly planTotal: HTMLElement;
  readonly planEmpty: HTMLElement;
  readonly legsList: HTMLOListElement;
  readonly lastLeg: HTMLElement;
  readonly vehicleCurrent: HTMLElement;
  readonly handcartButton: HTMLButtonElement;
  readonly bikeButton: HTMLButtonElement;
  readonly buyBikeButton: HTMLButtonElement;
  readonly liftSection: HTMLElement;
  readonly liftCounter: HTMLElement;
  readonly liftLocked: HTMLElement;
  readonly liftTable: HTMLTableElement;
  readonly liftBody: HTMLTableSectionElement;
  readonly liftHint: HTMLElement;
  readonly dispatchStatus: HTMLElement;
  readonly dispatchButton: HTMLButtonElement;
  readonly complete: HTMLElement;
  readonly completeDetail: HTMLElement;
  readonly completeDelivered: HTMLElement;
  readonly completeCredits: HTMLElement;
  readonly completeTime: HTMLElement;
  readonly completeLanding: HTMLElement;
  readonly restartButton: HTMLButtonElement;
  readonly completeHelp: HTMLButtonElement;
  readonly helpDialog: HTMLDialogElement;
  readonly helpClose: HTMLButtonElement;
  readonly helpCoach: HTMLButtonElement;
}

function panelHead(title: string, parent: HTMLElement): HTMLElement {
  const head = element('div', 'chapter-hud__panel-head');
  const heading = element('h2', 'chapter-hud__panel-title', title);
  const note = element('span', 'chapter-hud__panel-note');
  head.append(heading, note);
  parent.append(head);
  return note;
}

function createStat(label: string, parent: HTMLElement): HTMLElement {
  const box = element('div', 'chapter-hud__stat');
  const labelNode = element('span', 'chapter-hud__stat-label', label);
  const value = element('strong', 'chapter-hud__stat-value', '—');
  box.append(labelNode, value);
  parent.append(box);
  return value;
}

function helpGuidanceItem(text: string, detail: string): HTMLLIElement {
  const item = element('li');
  const strong = element('strong', undefined, text);
  item.append(strong, document.createTextNode(` ${detail}`));
  return item;
}

function keyRow(keys: string, description: string): HTMLElement {
  const row = element('div', 'chapter-hud__key-row');
  const keyBox = element('dt', 'chapter-hud__key');
  for (const key of keys.split(' ')) {
    keyBox.append(element('kbd', undefined, key));
  }
  const detail = element('dd', 'chapter-hud__key-detail', description);
  row.append(keyBox, detail);
  return row;
}

function buildHudDom(mount: HTMLElement): HudDom {
  const root = element('div', 'chapter-hud');
  root.setAttribute('data-stage', 'first-order');
  root.setAttribute('data-activity', 'idle');

  /* Top bar ---------------------------------------------------------------- */
  const top = element('header', 'chapter-hud__top');
  const brand = element('div', 'chapter-hud__brand');
  const kicker = element('p', 'chapter-hud__kicker', 'One Last Delivery');
  const title = element('h1', 'chapter-hud__title', 'The First Lift');
  const pipsEl = element('ol', 'chapter-hud__pips');
  pipsEl.setAttribute('aria-label', 'Chapter steps');
  const pips: HTMLElement[] = [];
  const pipDots: HTMLElement[] = [];
  for (let index = 0; index < STAGE_SEQUENCE.length; index += 1) {
    const stage = STAGE_SEQUENCE[index];
    const pip = element('li', 'chapter-hud__pip');
    pip.title = `Step ${index + 1}: ${STAGE_LABELS[stage]}`;
    const dot = element('span', 'chapter-hud__pip-dot', String(index + 1));
    dot.setAttribute('aria-hidden', 'true');
    const label = element('span', 'chapter-hud__pip-label', STAGE_LABELS[stage]);
    pip.append(dot, label);
    pipsEl.append(pip);
    pips.push(pip);
    pipDots.push(dot);
  }
  brand.append(kicker, title, pipsEl);

  const stats = element('div', 'chapter-hud__stats');
  const creditsValue = createStat('Credits', stats);
  const deliveredValue = createStat('Delivered', stats);
  const vehicleValue = createStat('Vehicle', stats);
  const clockValue = createStat('Shift', stats);
  const helpButton = button('chapter-hud__help-button');
  helpButton.setAttribute('aria-haspopup', 'dialog');
  helpButton.setAttribute('aria-controls', 'chapter-hud-help');
  const helpGlyph = element('span', 'chapter-hud__help-glyph', '?');
  helpGlyph.setAttribute('aria-hidden', 'true');
  helpButton.append(helpGlyph, element('span', 'chapter-hud__help-label', 'Help'));
  stats.append(helpButton);
  top.append(brand, stats);

  /* Coach ------------------------------------------------------------------ */
  const coach = element('aside', 'chapter-hud__coach');
  const coachCopy = element('div', 'chapter-hud__coach-copy');
  coachCopy.setAttribute('aria-live', 'polite');
  coachCopy.setAttribute('aria-atomic', 'true');
  const coachStep = element('p', 'chapter-hud__coach-step', 'Loading shift');
  const coachTitle = element('h2', 'chapter-hud__coach-title', 'Bringing the harbour online');
  const coachDetail = element('p', 'chapter-hud__coach-detail', 'The first order and route details will appear here.');
  coachCopy.append(coachStep, coachTitle, coachDetail);
  const progressWrap = element('div', 'chapter-hud__coach-progress');
  progressWrap.hidden = true;
  progressWrap.setAttribute('role', 'progressbar');
  progressWrap.setAttribute('aria-label', 'Delivery progress');
  progressWrap.setAttribute('aria-valuemin', '0');
  progressWrap.setAttribute('aria-valuemax', '100');
  progressWrap.setAttribute('aria-valuenow', '0');
  const progressTrack = element('div', 'chapter-hud__coach-track');
  const progressFill = element('div', 'chapter-hud__coach-fill');
  progressTrack.append(progressFill);
  const progressLabel = element('span', 'chapter-hud__coach-progress-label', '0%');
  progressWrap.append(progressTrack, progressLabel);
  const coachSkip = button('chapter-hud__coach-skip', 'Hide tips');
  coach.append(coachCopy, progressWrap, coachSkip);

  /* Dock ------------------------------------------------------------------- */
  const dock = element('section', 'chapter-hud__dock');
  dock.setAttribute('aria-label', 'Delivery controls');

  const ordersPanel = element('div', 'chapter-hud__panel chapter-hud__panel--orders');
  const ordersCounter = panelHead('Orders', ordersPanel);
  const ordersList = element('div', 'chapter-hud__order-list');
  ordersList.setAttribute('role', 'group');
  ordersList.setAttribute('aria-label', 'Available orders');
  const ordersEmpty = element('p', 'chapter-hud__empty', 'No orders are waiting at the depot.');
  ordersPanel.append(ordersList, ordersEmpty);

  const batch = element('div', 'chapter-hud__batch');
  const batchHead = element('div', 'chapter-hud__batch-head');
  const batchTitle = element('span', 'chapter-hud__batch-title', 'Batch');
  const batchCounter = element('span', 'chapter-hud__batch-count', 'Empty');
  batchHead.append(batchTitle, batchCounter);
  const batchList = element('ol', 'chapter-hud__batch-list');
  batchList.setAttribute('aria-label', 'Stops in this batch');
  const batchEmpty = element('p', 'chapter-hud__empty', 'Pick up to two orders to combine stops.');
  const reorderButton = button('chapter-hud__button chapter-hud__reorder', 'Reorder stops');
  reorderButton.disabled = true;
  batch.append(batchHead, batchList, batchEmpty, reorderButton);
  ordersPanel.append(batch);

  const routePanel = element('div', 'chapter-hud__panel chapter-hud__panel--route');
  const plansCounter = panelHead('Route', routePanel);
  const plansList = element('div', 'chapter-hud__plans');
  plansList.setAttribute('role', 'group');
  plansList.setAttribute('aria-label', 'Route plans');
  const plansEmpty = element('p', 'chapter-hud__empty', 'Select an order to calculate a route.');
  const planDetail = element('div', 'chapter-hud__plan-detail');
  const planTotal = element('p', 'chapter-hud__plan-total');
  planTotal.hidden = true;
  const planEmpty = element('p', 'chapter-hud__sr-only', 'No route selected yet.');
  const legsList = element('ol', 'chapter-hud__legs');
  legsList.setAttribute('aria-label', 'Itinerary');
  legsList.hidden = true;
  const lastLeg = element('p', 'chapter-hud__last-leg');
  lastLeg.hidden = true;
  planDetail.append(planTotal, planEmpty, legsList, lastLeg);
  routePanel.append(plansList, plansEmpty, planDetail);

  const actionsPanel = element('div', 'chapter-hud__panel chapter-hud__panel--actions');

  const gear = element('div', 'chapter-hud__gear');
  const gearHead = element('div', 'chapter-hud__panel-head');
  const gearTitle = element('h2', 'chapter-hud__panel-title', 'Vehicle');
  const vehicleCurrent = element('span', 'chapter-hud__panel-note', 'Handcart');
  gearHead.append(gearTitle, vehicleCurrent);
  const vehicleGroup = element('div', 'chapter-hud__vehicle');
  vehicleGroup.setAttribute('role', 'group');
  vehicleGroup.setAttribute('aria-label', 'Active vehicle');
  const handcartButton = button('chapter-hud__vehicle-option', 'Handcart');
  handcartButton.setAttribute('aria-pressed', 'true');
  const bikeButton = button('chapter-hud__vehicle-option', 'Cargo bike');
  bikeButton.setAttribute('aria-pressed', 'false');
  vehicleGroup.append(handcartButton, bikeButton);
  const buyBikeButton = button('chapter-hud__buy', `Buy cargo bike · ${BIKE_PRICE} cr`);
  buyBikeButton.disabled = true;
  gear.append(gearHead, vehicleGroup, buyBikeButton);

  const liftSection = element('div', 'chapter-hud__lift');
  liftSection.hidden = true;
  const liftCounter = panelHead('Lift', liftSection);
  const liftLocked = element(
    'p',
    'chapter-hud__empty',
    'Deliver market and terrace orders to earn the lift kit.',
  );
  const liftTable = element('table', 'chapter-hud__lift-table');
  const liftCaption = element('caption', 'chapter-hud__sr-only', 'Compare the two lift landings by delivery time.');
  const liftHead = element('thead');
  const liftHeadRow = element('tr');
  const landingHead = element('th', undefined, 'Landing');
  landingHead.scope = 'col';
  const marketHead = element('th', undefined, 'Market');
  marketHead.scope = 'col';
  marketHead.title = 'Market Square orders';
  const terraceHead = element('th', undefined, 'Terrace');
  terraceHead.scope = 'col';
  terraceHead.title = 'Upper Terrace orders';
  const actionHead = element('th');
  actionHead.scope = 'col';
  actionHead.append(element('span', 'chapter-hud__sr-only', 'Action'));
  liftHeadRow.append(landingHead, marketHead, terraceHead, actionHead);
  liftHead.append(liftHeadRow);
  const liftBody = element('tbody');
  liftTable.append(liftCaption, liftHead, liftBody);
  const liftHint = element(
    'p',
    'chapter-hud__lift-hint',
    'Market Square serves the market doors; Upper Terrace cuts the climb to the Post Office and Lighthouse Point.',
  );
  liftSection.append(liftLocked, liftTable, liftHint);
  actionsPanel.append(gear, liftSection);

  const dispatchRow = element('div', 'chapter-hud__dispatch-row');
  const dispatchStatus = element('p', 'chapter-hud__dispatch-status', 'Pick orders, check the route, then dispatch.');
  const dispatchButton = button('chapter-hud__primary', 'Select an order first');
  dispatchButton.disabled = true;
  dispatchRow.append(dispatchStatus, dispatchButton);

  const workspace = element('div', 'chapter-hud__workspace');
  workspace.append(ordersPanel, routePanel, actionsPanel);
  dock.append(coach, workspace, dispatchRow);

  /* Chapter end ------------------------------------------------------------ */
  const complete = element('div', 'chapter-hud__complete');
  complete.hidden = true;
  const completeCard = element('div', 'chapter-hud__complete-card');
  const completeKicker = element('p', 'chapter-hud__complete-kicker', 'Chapter complete');
  const completeTitle = element('h2', 'chapter-hud__complete-title', 'The first lift is running');
  const completeDetail = element('p', 'chapter-hud__complete-detail');
  const completeStats = element('div', 'chapter-hud__complete-stats');
  const completeDelivered = createStat('Delivered', completeStats);
  const completeCredits = createStat('Banked', completeStats);
  const completeTime = createStat('Shift time', completeStats);
  const completeLanding = createStat('Landing', completeStats);
  const completeActions = element('div', 'chapter-hud__complete-actions');
  const restartButton = button('chapter-hud__primary', 'Start a fresh shift');
  const completeHelp = button('chapter-hud__button', 'How to play');
  completeActions.append(restartButton, completeHelp);
  completeCard.append(completeKicker, completeTitle, completeDetail, completeStats, completeActions);
  complete.append(completeCard);

  /* Help dialog ------------------------------------------------------------ */
  const helpDialog = element('dialog', 'chapter-hud__help');
  helpDialog.id = 'chapter-hud-help';
  helpDialog.setAttribute('aria-labelledby', 'chapter-hud-help-title');
  const helpTop = element('div', 'chapter-hud__help-top');
  const helpTitle = element('h2', 'chapter-hud__help-title', 'How to run the first lift');
  helpTitle.id = 'chapter-hud-help-title';
  const helpClose = button('chapter-hud__button chapter-hud__help-close', 'Close');
  helpTop.append(helpTitle, helpClose);
  const guideTitle = element('h3', 'chapter-hud__help-section', 'The delivery loop');
  const guide = element('ol', 'chapter-hud__guide');
  guide.append(
    helpGuidanceItem('Pick orders.', 'Tap one or two waiting orders. The quay stops batch easily.'),
    helpGuidanceItem('Choose a route.', 'Compare time, distance and payout. The last leg is called out before you send anything.'),
    helpGuidanceItem('Dispatch.', 'Watch the vehicle follow the marked route. Payment arrives at the door, never at a transfer point.'),
    helpGuidanceItem('Second dispatch.', 'A parcel that rides the lift waits at the landing. Send it on, then carry the final stretch.'),
  );
  const landingHelpTitle = element('h3', 'chapter-hud__help-section', 'Compare the landings');
  const landingHelp = element('p', 'chapter-hud__help-text');
  landingHelp.append(
    document.createTextNode(
      'Market Square serves the Bakery and General Store. Upper Terrace cuts the climb for the Post Office and Lighthouse Point. Place the lift where the times on your current orders are best, and move it once for free before the first lift delivery.',
    ),
  );
  const controlsTitle = element('h3', 'chapter-hud__help-section', 'Controls');
  const controlsTouch = element(
    'p',
    'chapter-hud__help-text',
    'Tap panels and markers to pick stops and routes. Drag the map to look around; scroll or pinch to zoom.',
  );
  const keyList = element('dl', 'chapter-hud__keys');
  keyList.append(
    keyRow('1 2 3 4 5 6', 'Select or unselect a waiting order'),
    keyRow('R', 'Reorder the stops in the batch'),
    keyRow('V', 'Switch between handcart and cargo bike'),
    keyRow('B', 'Buy the cargo bike when it is affordable'),
    keyRow('Enter', 'Dispatch (when no HUD button is focused)'),
    keyRow('H ?', 'Open or close this help'),
    keyRow('Esc', 'Close this help'),
  );
  const helpCoach = button('chapter-hud__button chapter-hud__help-coach', 'Show in-game tips');
  helpDialog.append(helpTop, guideTitle, guide, landingHelpTitle, landingHelp, controlsTitle, controlsTouch, keyList, helpCoach);

  root.append(top, dock, complete, helpDialog);
  mount.append(root);

  return {
    root,
    creditsValue,
    deliveredValue,
    vehicleValue,
    clockValue,
    helpButton,
    pips,
    pipDots,
    coach,
    coachStep,
    coachTitle,
    coachDetail,
    coachSkip,
    progressWrap,
    progressFill,
    progressLabel,
    dock,
    ordersList,
    ordersEmpty,
    ordersCounter,
    batchList,
    batchEmpty,
    batchCounter,
    reorderButton,
    plansList,
    plansEmpty,
    plansCounter,
    planDetail,
    planTotal,
    planEmpty,
    legsList,
    lastLeg,
    vehicleCurrent,
    handcartButton,
    bikeButton,
    buyBikeButton,
    liftSection,
    liftCounter,
    liftLocked,
    liftTable,
    liftBody,
    liftHint,
    dispatchStatus,
    dispatchButton,
    complete,
    completeDetail,
    completeDelivered,
    completeCredits,
    completeTime,
    completeLanding,
    restartButton,
    completeHelp,
    helpDialog,
    helpClose,
    helpCoach,
  };
}

/* ------------------------------------------------------------------------- */
/* createChapterHud                                                          */
/* ------------------------------------------------------------------------- */

export function createChapterHud(
  mount: HTMLElement,
  game: ChapterGame,
  onAction?: () => void,
): ChapterHud {
  if (mount === null || typeof mount !== 'object' || typeof mount.append !== 'function') {
    throw new Error('The chapter HUD needs a mount element.');
  }

  const previous = HUD_DISPOSERS.get(mount);
  if (previous !== undefined) previous();

  const dom = buildHudDom(mount);
  const orderEntries = new Map<string, OrderEntry>();
  const batchEntries = new Map<string, BatchEntry>();
  const planEntries = new Map<string, PlanEntry>();
  const legEntries = new Map<string, LegEntry>();
  const liftRowEntries = new Map<string, LiftRowEntry>();

  let lastSnapshot: ChapterSnapshot | null = null;
  let lastPipSignature = '';
  let lastProgressPercent = -1;
  let helpIsOpen = false;
  let helpReturnFocus: HTMLElement | null = null;
  const coachPreferenceKey = 'one-last-delivery-chapter-coaching';
  let showCoaching = true;
  try {
    showCoaching = localStorage.getItem(coachPreferenceKey) !== 'off';
  } catch {
    // Coaching stays usable when storage is unavailable.
  }

  function setCoaching(visible: boolean): void {
    showCoaching = visible;
    try {
      localStorage.setItem(coachPreferenceKey, visible ? 'on' : 'off');
    } catch {
      // Keep the preference for this page even if it cannot be saved.
    }
    if (lastSnapshot !== null) update(lastSnapshot);
  }

  /** Every mutation goes through the facade, then notifies the composition root. */
  function mutate(action: () => void): void {
    try {
      action();
    } catch (error) {
      console.error('The chapter action failed.', error);
    }
    try {
      onAction?.();
    } catch (error) {
      console.error('The chapter sync/save callback failed.', error);
    }
    try {
      update(game.snapshot());
    } catch (error) {
      console.error('The chapter HUD could not refresh after an action.', error);
    }
  }

  function update(next: ChapterSnapshot): void {
    if (next === null || typeof next !== 'object') return;
    lastSnapshot = next;
    try {
      const state = computeState(next);
      render(state);
    } catch (error) {
      console.error('The chapter HUD could not draw the current state.', error);
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Render                                                                  */
  /* ----------------------------------------------------------------------- */

  function render(state: HudState): void {
    setAttr(dom.root, 'data-stage', state.stage);
    setAttr(dom.root, 'data-activity', state.activity);
    renderTop(state);
    renderPips(state);
    renderCoach(state);
    renderProgress(state);
    renderOrders(state);
    renderBatch(state);
    renderPlans(state);
    renderGear(state);
    renderLift(state);
    renderDispatch(state);
    renderComplete(state);
  }

  function renderTop(state: HudState): void {
    setText(dom.creditsValue, `${formatAmount(state.credits)} cr`);
    setText(dom.deliveredValue, formatAmount(state.delivered));
    setText(dom.vehicleValue, vehicleName(state.vehicle));
    setText(dom.clockValue, formatClock(state.elapsedMs));
  }

  function renderPips(state: HudState): void {
    const stageIndex = STAGE_SEQUENCE.indexOf(state.stage);
    const signature = `${stageIndex}|${state.complete ? 'complete' : 'live'}`;
    if (signature === lastPipSignature) return;
    lastPipSignature = signature;

    for (let index = 0; index < dom.pips.length; index += 1) {
      const pip = dom.pips[index];
      const done = state.complete || index < stageIndex;
      const current = !state.complete && index === stageIndex;
      setClass(pip, 'is-done', done);
      setClass(pip, 'is-current', current);
      if (current) setAttr(pip, 'aria-current', 'step');
      else if (pip.hasAttribute('aria-current')) pip.removeAttribute('aria-current');
      setText(dom.pipDots[index], done ? '✓' : String(index + 1));
    }
  }

  function renderCoach(state: HudState): void {
    if (state.complete || !showCoaching) {
      setHidden(dom.coach, true);
      return;
    }
    setHidden(dom.coach, false);
    const copy = buildCoachCopy(state);
    setText(dom.coachStep, copy.step);
    setText(dom.coachTitle, copy.title);
    setText(dom.coachDetail, copy.detail);
  }

  function renderProgress(state: HudState): void {
    const active = state.activity === 'travel' || state.activity === 'transfer' || state.activity === 'return';
    setHidden(dom.progressWrap, !active);
    if (!active) {
      lastProgressPercent = -1;
      return;
    }

    const progress = clamp01(state.progress);
    const scale = Math.round(progress * 1000) / 1000;
    const transform = `scaleX(${scale})`;
    if (dom.progressFill.style.transform !== transform) dom.progressFill.style.transform = transform;

    const percent = Math.round(progress * 100);
    if (percent !== lastProgressPercent) {
      lastProgressPercent = percent;
      setText(dom.progressLabel, `${percent}%`);
      setAttr(dom.progressWrap, 'aria-valuenow', String(percent));
    }

    const label = state.activity === 'transfer'
      ? 'Transfer ready'
      : state.activity === 'return'
        ? 'Return progress'
        : 'Delivery progress';
    setAttr(dom.progressWrap, 'aria-label', label);
  }

  function createOrderEntry(orderId: string): OrderEntry {
    const node = button('chapter-hud__order');
    const topLine = element('span', 'chapter-hud__order-top');
    const name = element('span', 'chapter-hud__order-name');
    const payout = element('span', 'chapter-hud__order-pay');
    topLine.append(name, payout);
    const meta = element('span', 'chapter-hud__order-meta');
    node.append(topLine, meta);
    node.addEventListener('click', () => mutate(() => game.toggleOrder(orderId)));
    return { button: node, name, meta, payout };
  }

  function renderOrders(state: HudState): void {
    const keys = state.visibleOrders.map((order) => order.id);
    reconcileList(dom.ordersList, orderEntries, keys, createOrderEntry, (entry) => entry.button);

    const lookup = new Map<string, ChapterOrder>();
    for (const order of state.visibleOrders) lookup.set(order.id, order);
    for (const [id, entry] of orderEntries) {
      const order = lookup.get(id);
      if (order === undefined) continue;
      const selectedIndex = state.selectedIds.indexOf(order.id);
      const selected = selectedIndex >= 0;
      const selectable = state.canToggleOrders && (order.status === 'waiting' || order.status === 'selected');
      setText(entry.name, orderName(order));
      setText(entry.payout, `+${formatAmount(order.payout)} cr`);
      setText(entry.meta, `${orderParcel(order)} · ${orderStatusLabel(order.status, selectedIndex)}`);
      setDisabled(entry.button, !selectable);
      setPressed(entry.button, selected);
      setClass(entry.button, 'is-selected', selected);
    }

    const keeping = state.visibleOrders.length > 0;
    setHidden(dom.ordersEmpty, keeping);
    const waiting = state.orders.filter((order) => order.status === 'waiting').length;
    setText(dom.ordersCounter, waiting === 0 ? (keeping ? 'pickup next' : 'none waiting') : `${waiting} waiting`);
  }

  function createBatchEntry(orderId: string): BatchEntry {
    const row = element('li', 'chapter-hud__batch-stop');
    row.dataset.orderId = orderId;
    const index = element('span', 'chapter-hud__batch-index');
    const name = element('span', 'chapter-hud__batch-name');
    const payout = element('span', 'chapter-hud__batch-pay');
    row.append(index, name, payout);
    return { row, index, name, payout };
  }

  function renderBatch(state: HudState): void {
    reconcileList(dom.batchList, batchEntries, state.selectedIds, createBatchEntry, (entry) => entry.row);
    const lookup = new Map<string, ChapterOrder>();
    for (const order of state.selectedOrders) lookup.set(order.id, order);

    let index = 0;
    for (const [id, entry] of batchEntries) {
      const order = lookup.get(id);
      if (order === undefined) continue;
      index += 1;
      setText(entry.index, String(index));
      setText(entry.name, orderName(order));
      setText(entry.payout, `+${formatAmount(order.payout)} cr`);
    }

    const count = state.selectedOrders.length;
    setHidden(dom.batchEmpty, count > 0);
    setText(dom.batchCounter, count === 0 ? 'Empty' : `${count} stop${count === 1 ? '' : 's'}`);
    setDisabled(dom.reorderButton, !state.canReorder);
  }

  function createPlanEntry(planId: string): PlanEntry {
    const node = button('chapter-hud__plan');
    node.dataset.planId = planId;
    const main = element('span', 'chapter-hud__plan-main');
    const nameRow = element('span', 'chapter-hud__plan-name-row');
    const name = element('span', 'chapter-hud__plan-name');
    const tag = element('span', 'chapter-hud__plan-tag');
    tag.hidden = true;
    nameRow.append(name, tag);
    const meta = element('span', 'chapter-hud__plan-meta');
    main.append(nameRow, meta);
    const payout = element('span', 'chapter-hud__plan-pay');
    node.append(main, payout);
    node.addEventListener('click', () => mutate(() => game.choosePlan(planId)));
    return { button: node, name, meta, payout, tag };
  }

  function renderPlans(state: HudState): void {
    const keys = state.previews.map((preview) => preview.id);
    reconcileList(dom.plansList, planEntries, keys, createPlanEntry, (entry) => entry.button);

    const lookup = new Map<string, ChapterPreview>();
    for (const preview of state.previews) lookup.set(preview.id, preview);
    const selectedPlanId = state.plan === null ? null : state.plan.id;
    for (const [id, entry] of planEntries) {
      const plan = lookup.get(id);
      if (plan === undefined) continue;
      const selected = selectedPlanId === plan.id;
      setText(entry.name, planName(plan));
      setText(entry.meta, `${formatSeconds(plan.durationMs)} · ${formatDistance(plan.distanceM)}`);
      setText(entry.payout, `+${formatAmount(plan.payout)} cr`);
      const tag = planTag(plan);
      setText(entry.tag, tag);
      setHidden(entry.tag, tag === '');
      setDisabled(entry.button, !state.canChoosePlan);
      setPressed(entry.button, selected);
      setClass(entry.button, 'is-selected', selected);
    }

    setHidden(dom.plansEmpty, keys.length > 0);
    const counter = state.plan !== null
      ? `${formatSeconds(state.plan.durationMs)} · +${formatAmount(state.plan.payout)} cr`
      : state.previews.length > 0
        ? 'choose a plan'
        : 'no plan yet';
    setText(dom.plansCounter, counter);
    renderPlanDetail(state);
  }

  function createLegEntry(): LegEntry {
    const row = element('li', 'chapter-hud__leg');
    const index = element('span', 'chapter-hud__leg-index');
    const main = element('span', 'chapter-hud__leg-main');
    const mode = element('span', 'chapter-hud__leg-mode');
    const route = element('span', 'chapter-hud__leg-route');
    const tag = element('span', 'chapter-hud__leg-tag');
    tag.hidden = true;
    main.append(mode, route, tag);
    const time = element('span', 'chapter-hud__leg-time');
    row.append(index, main, time);
    return { row, index, mode, route, time, tag };
  }

  function renderPlanDetail(state: HudState): void {
    const plan = state.plan;
    const legs = plan === null ? [] : safeLegs(plan.legs);

    setHidden(dom.planEmpty, plan !== null);
    setHidden(dom.planTotal, plan === null);
    setHidden(dom.legsList, plan === null);
    setHidden(dom.lastLeg, true);

    reconcileList(dom.legsList, legEntries, legs.map((_leg, index) => String(index)), () => createLegEntry(), (entry) => entry.row);
    for (let index = 0; index < legs.length; index += 1) {
      const leg = legs[index];
      const entry = legEntries.get(String(index));
      if (entry === undefined) continue;
      const isFinal = index === legs.length - 1 && legs.length > 1;
      setText(entry.index, String(index + 1));
      setText(entry.mode, modeName(leg.mode));
      setText(entry.route, `${nodeLabel(leg.from)} → ${nodeLabel(leg.to)}`);
      setText(entry.time, formatSeconds(leg.durationMs));
      setText(entry.tag, isFinal ? 'Final leg' : '');
      setHidden(entry.tag, !isFinal);
      setClass(entry.row, 'is-lift', leg.mode === 'lift');
      setClass(entry.row, 'is-final', isFinal);
    }

    if (plan === null) return;
    setText(dom.planTotal, planSummary(plan));
    const finalLeg = finalLegCopy(plan);
    const showFinalLeg = finalLeg !== '' && (legs.length > 1 || planHasLift(plan));
    setHidden(dom.lastLeg, !showFinalLeg);
    if (showFinalLeg) setText(dom.lastLeg, finalLeg);
  }

  function renderGear(state: HudState): void {
    const switching = state.canSwitchVehicle;
    setPressed(dom.handcartButton, state.vehicle === 'handcart');
    setPressed(dom.bikeButton, state.vehicle === 'bike');
    setDisabled(dom.handcartButton, !switching || state.vehicle === 'handcart');
    setDisabled(dom.bikeButton, !switching || !state.ownsBike || state.vehicle === 'bike');
    setTitle(dom.handcartButton, 'Walk the stairs and alleys with the handcart.');
    setTitle(dom.bikeButton, state.ownsBike ? 'Ride the paved road with the cargo bike.' : `Buy the cargo bike first (${BIKE_PRICE} cr).`);
    setText(
      dom.vehicleCurrent,
      `${vehicleName(state.vehicle)} · ${state.vehicle === 'bike' ? 'paved road' : 'stairs & alleys'}`,
    );

    setHidden(dom.buyBikeButton, state.ownsBike);
    if (!state.ownsBike) {
      setText(dom.buyBikeButton, `Buy cargo bike · ${BIKE_PRICE} cr`);
      setDisabled(dom.buyBikeButton, !state.canBuyBike);
      const shortfall = Math.max(0, BIKE_PRICE - state.credits);
      const title = shortfall > 0
        ? `Need ${formatAmount(shortfall)} more credits (${formatAmount(state.credits)} / ${BIKE_PRICE} cr).`
        : state.activity !== 'idle'
          ? 'Finish the current run before buying the bike.'
          : 'Buy the cargo bike at the depot. It uses the paved road.';
      setTitle(dom.buyBikeButton, title);
    }
  }

  function createLiftRow(landingId: string): LiftRowEntry {
    const row = document.createElement('tr');
    row.dataset.district = landingId;
    const nameCell = document.createElement('td');
    nameCell.className = 'chapter-hud__lift-landing';
    const name = element('span', 'chapter-hud__lift-name');
    nameCell.append(name);

    const marketCell = document.createElement('td');
    marketCell.className = 'chapter-hud__lift-cell';
    marketCell.title = 'Estimated Market Square delivery time from this landing.';
    const marketValue = element('span', 'chapter-hud__lift-time');
    marketCell.append(marketValue);

    const terraceCell = document.createElement('td');
    terraceCell.className = 'chapter-hud__lift-cell';
    terraceCell.title = 'Estimated Upper Terrace delivery time from this landing.';
    const terraceValue = element('span', 'chapter-hud__lift-time');
    terraceCell.append(terraceValue);

    const actionCell = document.createElement('td');
    actionCell.className = 'chapter-hud__lift-action-cell';
    const action = button('chapter-hud__button chapter-hud__lift-action');
    actionCell.append(action);
    row.append(nameCell, marketCell, terraceCell, actionCell);

    const landing: Landing | null = isLanding(landingId) ? landingId : null;
    action.addEventListener('click', () => {
      if (landing === null) return;
      mutate(() => game.placeLift(landing));
    });
    return { row, name, marketCell, marketValue, terraceCell, terraceValue, action };
  }

  function renderLift(state: HudState): void {
    setHidden(dom.liftSection, !state.showLift);
    if (!state.showLift) return;

    const locked = !state.liftReady && state.landing === null;
    setHidden(dom.liftLocked, !locked);
    setHidden(dom.liftTable, locked);
    setText(
      dom.liftCounter,
      state.landing !== null
        ? `${LANDING_NAMES[state.landing]} · built`
        : state.liftReady
          ? 'ready to place'
          : 'locked',
    );
    if (locked) {
      setText(dom.liftLocked, 'Deliver market and terrace orders to earn the lift kit.');
      setText(dom.liftHint, 'The lift kit unlocks once the shift has banked enough credits.');
      return;
    }

    const rows = buildLiftRows(state);
    reconcileList(dom.liftBody, liftRowEntries, rows.map((row) => row.id), createLiftRow, (entry) => entry.row);

    let bestMarket: number | null = null;
    let marketCount = 0;
    let bestTerrace: number | null = null;
    let terraceCount = 0;
    for (const row of rows) {
      if (row.marketMs !== null) {
        marketCount += 1;
        bestMarket = bestMarket === null ? row.marketMs : Math.min(bestMarket, row.marketMs);
      }
      if (row.terraceMs !== null) {
        terraceCount += 1;
        bestTerrace = bestTerrace === null ? row.terraceMs : Math.min(bestTerrace, row.terraceMs);
      }
    }
    const markMarket = marketCount > 1;
    const markTerrace = terraceCount > 1;

    const lookup = new Map<string, LiftRow>();
    for (const row of rows) lookup.set(row.id, row);
    for (const [id, entry] of liftRowEntries) {
      const row = lookup.get(id);
      if (row === undefined) continue;
      setText(entry.name, row.name);
      setText(entry.marketValue, row.marketMs === null ? '—' : formatSeconds(row.marketMs));
      setText(entry.terraceValue, row.terraceMs === null ? '—' : formatSeconds(row.terraceMs));
      setClass(entry.marketCell, 'is-best', markMarket && row.marketMs !== null && row.marketMs === bestMarket);
      setClass(entry.terraceCell, 'is-best', markTerrace && row.terraceMs !== null && row.terraceMs === bestTerrace);

      const built = state.landing === row.id;
      setClass(entry.row, 'is-built', built);
      const canAct = built ? false : state.landing === null ? state.canPlaceLift : state.canMoveLift;
      setDisabled(entry.action, !canAct);
      setText(entry.action, built ? 'Built here' : state.landing === null ? 'Place lift' : 'Move here');
      setAttr(
        entry.action,
        'aria-label',
        built
          ? `${row.name} landing is built`
          : state.landing === null
            ? `Place the lift at ${row.name}`
            : `Move the lift to ${row.name}`,
      );
    }

    const hint = state.landing === null
      ? 'Market Square serves the Bakery and General Store. Upper Terrace cuts the climb to the Post Office and Lighthouse Point. The lift carries the parcel up; you carry the final leg.'
      : state.canRelocate
        ? 'Free move available before the first lift delivery. Compare both landings below.'
        : 'Landing locked in after the first lift delivery.';
    setText(dom.liftHint, hint);
  }

  function renderDispatch(state: HudState): void {
    setText(dom.dispatchButton, dispatchLabel(state));
    setDisabled(dom.dispatchButton, !state.canDispatch);
    setClass(dom.dispatchButton, 'is-second-leg', state.activity === 'transfer');
    const status = state.status.trim() !== '' ? state.status.trim() : 'Pick orders, check the route, then dispatch.';
    setText(dom.dispatchStatus, status);
  }

  function renderComplete(state: HudState): void {
    setHidden(dom.complete, !state.complete);
    setHidden(dom.dock, state.complete);
    if (!state.complete) return;

    setText(dom.completeDetail, completionDetail(state));
    setText(dom.completeDelivered, `${formatAmount(state.delivered)} orders`);
    setText(dom.completeCredits, `${formatAmount(state.credits)} cr`);
    setText(dom.completeTime, formatClock(state.elapsedMs));
    setText(dom.completeLanding, state.landing === null ? 'Not placed' : LANDING_NAMES[state.landing]);
  }

  /* ----------------------------------------------------------------------- */
  /* Help dialog                                                             */
  /* ----------------------------------------------------------------------- */

  function openHelp(): void {
    if (helpIsOpen) return;
    helpIsOpen = true;
    const active = document.activeElement;
    helpReturnFocus = active instanceof HTMLElement ? active : null;
    const dialog = dom.helpDialog;
    if (typeof dialog.showModal === 'function') {
      try {
        dialog.showModal();
      } catch {
        // Embedded/shimmed dialogs may not support the modal API.
      }
    }
    if (!dialog.open) dialog.setAttribute('open', '');
    try {
      dom.helpClose.focus({ preventScroll: true });
    } catch {
      dom.helpClose.focus();
    }
  }

  function closeHelp(restoreFocus: boolean): void {
    const dialog = dom.helpDialog;
    if (helpIsOpen) {
      helpIsOpen = false;
      if (typeof dialog.close === 'function') {
        try {
          dialog.close();
        } catch {
          // The attribute fallback below is enough.
        }
      }
      if (dialog.open) dialog.removeAttribute('open');
    }
    if (!restoreFocus) return;
    const target = helpReturnFocus;
    helpReturnFocus = null;
    if (target !== null && target.isConnected) {
      try {
        target.focus({ preventScroll: true });
      } catch {
        target.focus();
      }
    }
  }

  dom.helpButton.addEventListener('click', openHelp);
  dom.coachSkip.addEventListener('click', () => {
    setCoaching(false);
    dom.helpButton.focus({ preventScroll: true });
  });
  dom.helpCoach.addEventListener('click', () => {
    setCoaching(true);
    closeHelp(true);
  });
  dom.helpClose.addEventListener('click', () => closeHelp(true));
  dom.completeHelp.addEventListener('click', openHelp);
  dom.helpDialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeHelp(true);
  });
  dom.helpDialog.addEventListener('close', () => {
    helpIsOpen = false;
  });
  dom.helpDialog.addEventListener('click', (event) => {
    if (event.target === dom.helpDialog) closeHelp(true);
  });

  /* ----------------------------------------------------------------------- */
  /* Game actions                                                            */
  /* ----------------------------------------------------------------------- */

  dom.reorderButton.addEventListener('click', () => mutate(() => game.reorder()));
  dom.dispatchButton.addEventListener('click', () => mutate(() => game.dispatch()));
  dom.buyBikeButton.addEventListener('click', () => mutate(() => game.buyBike()));
  dom.handcartButton.addEventListener('click', () => mutate(() => game.useVehicle('handcart')));
  dom.bikeButton.addEventListener('click', () => mutate(() => game.useVehicle('bike')));
  dom.restartButton.addEventListener('click', () => mutate(() => game.reset()));

  /* ----------------------------------------------------------------------- */
  /* Keyboard controls                                                       */
  /* ----------------------------------------------------------------------- */

  function isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    if (target.isContentEditable) return true;
    return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
  }

  function isInteractiveFocus(target: Element | null): boolean {
    return target instanceof HTMLElement && target.matches('button, a[href], input, select, textarea, [tabindex]');
  }

  function currentState(): HudState | null {
    return lastSnapshot === null ? null : computeState(lastSnapshot);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key;

    if (key === 'Escape' || key === 'Esc') {
      if (helpIsOpen) {
        event.preventDefault();
        closeHelp(true);
      }
      return;
    }

    if (helpIsOpen) {
      if (key === '?' || key.toLowerCase() === 'h') {
        event.preventDefault();
        closeHelp(true);
      }
      return;
    }

    if (isTypingTarget(event.target)) return;

    if (key === '?' || key.toLowerCase() === 'h') {
      event.preventDefault();
      openHelp();
      return;
    }

    if (event.repeat) return;
    const state = currentState();
    if (state === null) return;

    if (key === 'Enter') {
      if (isInteractiveFocus(document.activeElement)) return;
      if (!state.canDispatch) return;
      event.preventDefault();
      mutate(() => game.dispatch());
      return;
    }

    if (key.toLowerCase() === 'r') {
      if (!state.canReorder) return;
      event.preventDefault();
      mutate(() => game.reorder());
      return;
    }

    if (key.toLowerCase() === 'v') {
      if (!state.canSwitchVehicle) return;
      const next: VehicleKind = state.vehicle === 'bike' ? 'handcart' : 'bike';
      if (next === 'bike' && !state.ownsBike) return;
      event.preventDefault();
      mutate(() => game.useVehicle(next));
      return;
    }

    if (key.toLowerCase() === 'b') {
      if (!state.canBuyBike) return;
      event.preventDefault();
      mutate(() => game.buyBike());
      return;
    }

    if (/^[1-9]$/.test(key)) {
      if (!state.canToggleOrders) return;
      const order = state.visibleOrders[Number(key) - 1];
      if (order === undefined) return;
      event.preventDefault();
      mutate(() => game.toggleOrder(order.id));
    }
  }

  function dispose(): void {
    document.removeEventListener('keydown', onKeydown);
    closeHelp(false);
    dom.root.remove();
  }

  document.addEventListener('keydown', onKeydown);
  HUD_DISPOSERS.set(mount, dispose);

  // Best-effort first paint; chapter-main also calls update() during its sync().
  try {
    update(game.snapshot());
  } catch (error) {
    console.error('The chapter HUD could not render the opening state.', error);
  }

  return { update };
}
