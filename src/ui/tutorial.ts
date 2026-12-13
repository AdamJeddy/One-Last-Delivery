/**
 * One Last Delivery — first-delivery tutorial controller.
 *
 * Reads the immutable `GameSnapshot` and drives three pieces of Codex-owned
 * markup (this module never owns layout or styling):
 *   - `#tutorial` (aside, hidden until coaching is active) with
 *     `#tutorial-step`, `#tutorial-title`, `#tutorial-detail`, `#tutorial-skip`;
 *   - `#app.dataset.tutorial`, set to `choose | dispatch | arrival | collect`
 *     for CSS target highlighting, or `off` when nothing is being coached;
 *   - the native help dialog `#help-dialog` opened by `#help-button`, closed by
 *     `#help-close`/Escape, with `#help-tutorial` starting coaching again.
 *
 * Coaching model:
 *   - New visitors see one session that walks through choose -> dispatch ->
 *     arrival -> collect. The first completed collect hides the overlay and
 *     persists `done`; "collect" is the game's explicit next-parcel action, so
 *     the snapshot alone cannot distinguish "arrived" from "collected".
 *   - `#tutorial-skip` hides the overlay and persists `skipped`.
 *   - `#help-tutorial` ignores the stored skip/done flag and starts a fresh
 *     session from the current snapshot: the next parcel when idle, the current
 *     arrival when the cart is already delivered. The simulation is never
 *     reset or mutated here.
 *   - A completed shift is never "coached": the overlay closes and
 *     `#app.dataset.tutorial` returns to `off`, while the help dialog stays
 *     fully usable. Asking for the tutorial after the shift shows a short
 *     completion note instead of impossible instructions.
 *
 * The step is re-derived on every snapshot, but DOM writes are guarded by
 * cached values so an idle frame that repeats the same snapshot does not touch
 * the document.
 */

import type { GameSnapshot } from '../shared/contract';

/** Persisted coaching outcome. Absence means "new visitor, auto-start". */
const STORAGE_KEY = 'one-last-delivery-tutorial-v1';
const STORAGE_DONE = 'done';
const STORAGE_SKIPPED = 'skipped';

/** Used only before the first snapshot arrives (the shift always has 8). */
const FALLBACK_TOTAL_PARCELS = 8;

type TutorialTarget = 'choose' | 'dispatch' | 'arrival' | 'collect' | 'off';
type CoachingStep = Exclude<TutorialTarget, 'off'>;
type StoredProgress = typeof STORAGE_DONE | typeof STORAGE_SKIPPED;

export interface Tutorial {
  update(snapshot: GameSnapshot): void;
}

interface TutorialElements {
  readonly app: HTMLElement | null;
  readonly panel: HTMLElement | null;
  readonly step: HTMLElement | null;
  readonly title: HTMLElement | null;
  readonly detail: HTMLElement | null;
  readonly skip: HTMLElement | null;
  readonly helpButton: HTMLElement | null;
  readonly helpDialog: HTMLDialogElement | null;
  readonly helpClose: HTMLElement | null;
  readonly helpTutorial: HTMLElement | null;
}

interface TutorialCopy {
  readonly step: string;
  readonly title: string;
  readonly detail: string;
}

/** Text currently rendered, used to skip DOM writes on unchanged frames. */
interface RenderedPanel {
  hidden: boolean;
  step: string;
  title: string;
  detail: string;
}

export function createTutorial(): Tutorial {
  if (typeof document === 'undefined') {
    return { update: () => undefined };
  }

  const dom: TutorialElements = {
    app: byId('app'),
    panel: byId('tutorial'),
    step: byId('tutorial-step'),
    title: byId('tutorial-title'),
    detail: byId('tutorial-detail'),
    skip: byId('tutorial-skip'),
    helpButton: byId('help-button'),
    helpDialog: byId<HTMLDialogElement>('help-dialog'),
    helpClose: byId('help-close'),
    helpTutorial: byId('help-tutorial'),
  };

  let lastSnapshot: GameSnapshot | null = null;

  /** True while the aside is coaching a delivery (not while the note shows). */
  let coaching = false;
  /** Shift progress when this coaching session began. */
  let baselineDelivered = 0;
  /** Whether the session began with the cart already at a destination. */
  let baselineArrived = false;
  /** True for the "shift complete" note requested from help. */
  let completeNote = false;

  /** False only while a stored `done`/`skipped` flag withholds the auto tour. */
  const autoStartAllowed = readStoredProgress() === null;

  let target: string | null = dom.app?.dataset.tutorial ?? null;
  const rendered: RenderedPanel = {
    hidden: dom.panel === null || dom.panel.hidden !== false,
    step: '',
    title: '',
    detail: '',
  };

  if (autoStartAllowed) {
    beginSession(null);
    syncFrom(null);
  } else {
    renderHidden();
  }

  function update(snapshot: GameSnapshot): void {
    lastSnapshot = snapshot;
    syncFrom(snapshot);
  }

  /** Re-derive the coaching UI from a snapshot; safe to call on cached copies. */
  function syncFrom(snapshot: GameSnapshot | null): void {
    if (completeNote) {
      if (snapshot !== null && snapshot.shift.complete) {
        renderCompleteNote(snapshot);
        return;
      }
      completeNote = false;
    }

    if (!coaching) {
      renderHidden();
      return;
    }

    if (snapshot === null) {
      renderCoachingStep('choose', null);
      return;
    }

    if (sessionGoalReached(snapshot)) {
      endSession();
      return;
    }

    renderCoachingStep(deriveStep(snapshot), snapshot);
  }

  function beginSession(snapshot: GameSnapshot | null): void {
    coaching = true;
    completeNote = false;
    baselineDelivered = snapshot?.shift.delivered ?? 0;
    baselineArrived = snapshot?.shift.canCollect ?? false;
  }

  /**
   * Has this coaching session finished its one delivery loop?
   *
   * - Normal sessions end when a delivery is collected: the snapshot is back at
   *   the depot with more parcels delivered than when coaching began.
   * - Sessions that started on an arrival end as soon as that arrival is
   *   collected, without demanding a whole extra delivery.
   * - A completed shift always ends coaching.
   * - A shift reset moves the baseline instead of ending, so a replayed shift
   *   keeps being coached.
   */
  function sessionGoalReached(snapshot: GameSnapshot): boolean {
    const { shift } = snapshot;
    if (shift.complete) return true;

    if (shift.delivered < baselineDelivered) {
      baselineDelivered = shift.delivered;
      baselineArrived = shift.canCollect;
      return false;
    }

    if (baselineArrived) {
      return !shift.canCollect && snapshot.cart.phase === 'idle';
    }

    return shift.delivered > baselineDelivered && snapshot.cart.phase === 'idle';
  }

  function endSession(): void {
    coaching = false;
    completeNote = false;
    writeStoredProgress(STORAGE_DONE);
    renderHidden();
  }

  function skipCoaching(): void {
    if (completeNote) {
      completeNote = false;
      renderHidden();
      return;
    }
    if (!coaching) return;
    coaching = false;
    writeStoredProgress(STORAGE_SKIPPED);
    renderHidden();
  }

  /** Help "show tutorial" action: re-coach from the latest known game state. */
  function restartCoaching(): void {
    const snapshot = lastSnapshot;
    if (snapshot !== null && snapshot.shift.complete) {
      completeNote = true;
      coaching = false;
      renderCompleteNote(snapshot);
      return;
    }
    beginSession(snapshot);
    syncFrom(snapshot);
  }

  function renderCoachingStep(step: CoachingStep, snapshot: GameSnapshot | null): void {
    const copy = coachingCopy(step, snapshot);
    writePanel(copy.step, copy.title, copy.detail, false, step);
  }

  function renderCompleteNote(snapshot: GameSnapshot): void {
    writePanel(
      'Shift complete',
      'All parcels delivered',
      `You delivered all ${snapshot.shift.total} parcels. Start another shift to play again.`,
      false,
      'off',
    );
  }

  function renderHidden(): void {
    // Reuse the last copy to avoid pointless text writes while hidden.
    writePanel(rendered.step, rendered.title, rendered.detail, true, 'off');
  }

  /**
   * Single DOM write path. Each field is compared first, so repeated snapshots
   * with the same step produce no mutations at all.
   */
  function writePanel(
    stepText: string,
    titleText: string,
    detailText: string,
    hidden: boolean,
    nextTarget: TutorialTarget,
  ): void {
    if (dom.panel !== null && rendered.hidden !== hidden) {
      dom.panel.hidden = hidden;
      rendered.hidden = hidden;
    }
    if (dom.step !== null && rendered.step !== stepText) {
      dom.step.textContent = stepText;
      rendered.step = stepText;
    }
    if (dom.title !== null && rendered.title !== titleText) {
      dom.title.textContent = titleText;
      rendered.title = titleText;
    }
    if (dom.detail !== null && rendered.detail !== detailText) {
      dom.detail.textContent = detailText;
      rendered.detail = detailText;
    }
    setHighlightTarget(nextTarget);
  }

  function setHighlightTarget(nextTarget: TutorialTarget): void {
    if (target === nextTarget) return;
    target = nextTarget;
    if (dom.app !== null) dom.app.dataset.tutorial = nextTarget;
  }

  function openHelp(): void {
    const dialog = dom.helpDialog;
    if (dialog === null || dialog.open) return;
    if (typeof dialog.showModal === 'function') {
      try {
        dialog.showModal();
        // Some shimmed/embedded environments provide the method but no-op.
        if (dialog.open) return;
      } catch {
        // Fall through to the non-modal fallback for older/embedded browsers.
      }
    }
    dialog.setAttribute('open', '');
  }

  function closeHelp(): void {
    const dialog = dom.helpDialog;
    if (dialog === null) return;
    if (typeof dialog.close === 'function') {
      try {
        dialog.close();
        return;
      } catch {
        // Fall through to removing the attribute below.
      }
    }
    dialog.removeAttribute('open');
  }

  if (dom.skip !== null) {
    dom.skip.addEventListener('click', () => skipCoaching());
  }

  if (dom.helpButton !== null) {
    dom.helpButton.addEventListener('click', (event) => {
      event.preventDefault();
      openHelp();
    });
  }

  if (dom.helpClose !== null) {
    dom.helpClose.addEventListener('click', (event) => {
      event.preventDefault();
      closeHelp();
    });
  }

  if (dom.helpTutorial !== null) {
    dom.helpTutorial.addEventListener('click', (event) => {
      event.preventDefault();
      closeHelp();
      restartCoaching();
    });
  }

  if (dom.helpDialog !== null) {
    // The native dialog closes itself on Escape; translating the key here keeps
    // that behaviour even when the modal API is shimmed (tests, old browsers).
    dom.helpDialog.addEventListener('keydown', handleHelpEscape);
    document.addEventListener('keydown', handleHelpEscape);
    dom.helpDialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeHelp();
    });
  }

  function handleHelpEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape' && event.key !== 'Esc') return;
    if (dom.helpDialog === null || !dom.helpDialog.open) return;
    event.preventDefault();
    closeHelp();
  }

  return { update };
}

/** The step is derived from exactly the three snapshot signals that matter. */
function deriveStep(snapshot: GameSnapshot): CoachingStep {
  if (snapshot.shift.canCollect) return 'collect';
  if (snapshot.activeDelivery !== null) return 'arrival';
  if (snapshot.previewRoute !== null) return 'dispatch';
  return 'choose';
}

/** Short, action-oriented copy for each step. */
function coachingCopy(step: CoachingStep, snapshot: GameSnapshot | null): TutorialCopy {
  const delivered = snapshot?.shift.delivered ?? 0;
  const total = snapshot?.shift.total ?? FALLBACK_TOTAL_PARCELS;
  const parcelNumber = Math.min(delivered + 1, total);
  const vehicle = vehicleLabel(snapshot?.shift.vehicle ?? 'handcart');
  const destination =
    step === 'dispatch'
      ? destinationName(snapshot, snapshot?.previewRoute?.destinationId)
      : step === 'arrival'
        ? destinationName(snapshot, snapshot?.activeDelivery?.route.destinationId)
        : null;

  switch (step) {
    case 'choose':
      return {
        step: 'Step 1 of 4',
        title: 'Choose Fish Market',
        detail:
          delivered === 0
            ? 'Select Fish Market below or on the map. Lighthouse Point works too.'
            : `Parcel ${parcelNumber} of ${total}: choose a stop to preview the next route.`,
      };
    case 'dispatch':
      return {
        step: 'Step 2 of 4',
        title: `Send your ${vehicle}`,
        detail:
          destination === null
            ? `Press Send ${vehicle} to start the delivery.`
            : `Press Send ${vehicle} to start the delivery to ${destination}.`,
      };
    case 'arrival':
      return {
        step: 'Step 3 of 4',
        title: 'Watch the delivery',
        detail:
          destination === null
            ? `The ${vehicle} is on its way. You'll be paid when it arrives.`
            : `The ${vehicle} is on its way to ${destination}. You'll be paid when it arrives.`,
      };
    case 'collect':
      return {
        step: 'Step 4 of 4',
        title: 'Collect the next parcel',
        detail: `Press Collect next parcel to return to the depot and pick up parcel ${parcelNumber} of ${total}.`,
      };
  }
}

function vehicleLabel(vehicle: GameSnapshot['shift']['vehicle']): string {
  return vehicle === 'bike' ? 'cargo bike' : 'handcart';
}

function destinationName(
  snapshot: GameSnapshot | null,
  destinationId: string | undefined,
): string | null {
  if (snapshot === null || destinationId === undefined) return null;
  if (!Array.isArray(snapshot.destinations)) return null;
  const match = snapshot.destinations.find((destination) => destination.id === destinationId);
  return match?.name ?? null;
}

/** Storage is optional: private-mode browsers can throw on access or write. */
function readStoredProgress(): StoredProgress | null {
  try {
    const value = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (value === STORAGE_DONE || value === STORAGE_SKIPPED) return value;
    return null;
  } catch {
    return null;
  }
}

function writeStoredProgress(progress: StoredProgress): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, progress);
  } catch {
    // Blocked storage only disables persistence; the in-page coaching still works.
  }
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T | null {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') {
    return null;
  }
  return document.getElementById(id) as T | null;
}
