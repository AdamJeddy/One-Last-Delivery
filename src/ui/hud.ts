import type { GameSnapshot } from '../shared/contract';
import { createTutorial } from './tutorial';

export interface HudActions {
  onSelectDestination(destinationId: string | null): void;
  onDispatch(): void;
  onBuyBike(): void;
  onCollect(): void;
  onRestart(): void;
}

export interface Hud {
  update(snapshot: GameSnapshot): void;
  setReady(): void;
  showFatalError(message: string): void;
}

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`Missing #${id} in the delivery manifest`);
  return node as T;
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

export function createHud(actions: HudActions): Hud {
  const delivered = element('delivered-count');
  const credits = element('credits');
  const parcels = element('parcels');
  const status = element('status-card');
  const headline = element('status-headline');
  const detail = element('status-detail');
  const progress = element<HTMLProgressElement>('delivery-progress');
  const destinations = element('destination-list');
  const routeCard = element('route-card');
  const routeName = element('route-name');
  const routeStats = element('route-stats');
  const primary = element<HTMLButtonElement>('dispatch-button');
  const bike = element<HTMLButtonElement>('bike-button');
  const equipment = element('equipment-detail');
  const overlay = element('boot-overlay');
  const tutorial = createTutorial();
  const buttons = new Map<string, { button: HTMLButtonElement; meta: HTMLElement }>();
  let primaryAction: (() => void) | undefined;

  primary.addEventListener('click', () => primaryAction?.());
  bike.addEventListener('click', actions.onBuyBike);

  function update(snapshot: GameSnapshot): void {
    const { shift, previewRoute, activeDelivery } = snapshot;
    const vehicle = shift.vehicle === 'bike' ? 'Cargo bike' : 'Handcart';
    setText(delivered, `${shift.delivered} / ${shift.total}`);
    setText(credits, snapshot.credits.toLocaleString('en-US'));
    setText(parcels, String(snapshot.parcelsAtDepot));
    status.dataset.kind = snapshot.status.kind;
    progress.hidden = activeDelivery === null;
    if (activeDelivery) progress.value = activeDelivery.progress01;

    for (const destination of snapshot.destinations) {
      let entry = buttons.get(destination.id);
      if (!entry) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'destination-button';
        const name = document.createElement('span');
        name.className = 'destination-name';
        name.textContent = destination.name;
        const meta = document.createElement('span');
        meta.className = 'destination-meta';
        button.append(name, meta);
        button.addEventListener('click', () => actions.onSelectDestination(destination.id));
        destinations.append(button);
        entry = { button, meta };
        buttons.set(destination.id, entry);
      }
      const selected = snapshot.selectedDestinationId === destination.id;
      entry.button.disabled = !destination.selectable;
      entry.button.setAttribute('aria-pressed', String(selected));
      const label = destination.status === 'delivering' ? 'On the way'
        : selected ? 'Route selected'
        : destination.id !== 'fish-market' ? 'Uphill'
        : 'Quayside';
      setText(entry.meta, label);
    }

    const route = previewRoute ?? activeDelivery?.route;
    routeCard.hidden = route === undefined;
    if (route) {
      setText(routeName, route.name);
      setText(routeStats, `${Math.round(route.distanceM)} m · ${Math.ceil(route.travelTimeMs / 1000)} sec by ${vehicle.toLowerCase()}`);
    }

    let nextHeadline: string;
    let nextDetail: string;
    let actionLabel = 'Choose a stop first';
    primaryAction = undefined;

    if (shift.complete) {
      nextHeadline = 'Shift complete';
      nextDetail = `All ${shift.total} parcels delivered. You finished with ${snapshot.credits} credits.`;
      actionLabel = 'Start another shift';
      primaryAction = actions.onRestart;
    } else if (shift.canCollect) {
      nextHeadline = snapshot.lastDelivery ? `Delivered to ${snapshot.lastDelivery.destinationName}` : 'Delivery complete';
      nextDetail = `+${snapshot.lastDelivery?.creditsEarned ?? 0} credits. Return to the depot for the next parcel.`;
      actionLabel = 'Collect next parcel';
      primaryAction = actions.onCollect;
    } else if (activeDelivery) {
      nextHeadline = `${vehicle} on the way`;
      const remaining = Math.ceil(activeDelivery.route.travelTimeMs * (1 - activeDelivery.progress01) / 1000);
      nextDetail = `${remaining} sec to arrival. You'll be paid when the parcel reaches its stop.`;
      actionLabel = 'Delivery in progress';
    } else if (previewRoute) {
      nextHeadline = 'Route ready';
      nextDetail = `Follow the marked route by sending your ${vehicle.toLowerCase()}.`;
      actionLabel = `Send ${vehicle.toLowerCase()}`;
      primaryAction = actions.onDispatch;
    } else {
      nextHeadline = shift.delivered === 0 ? 'Choose your first stop' : 'Choose the next stop';
      nextDetail = shift.canBuyBike
        ? 'Cargo bike available.'
        : 'Select a stop on the map or below.';
    }

    setText(headline, nextHeadline);
    setText(detail, nextDetail);
    setText(primary, actionLabel);
    primary.disabled = primaryAction === undefined;
    bike.hidden = shift.vehicle === 'bike' || shift.complete;
    bike.disabled = !shift.canBuyBike;
    setText(bike, `Buy bike · ${shift.bikeCost} cr`);
    setText(equipment, vehicle);
    tutorial.update(snapshot);
  }

  function setReady(): void {
    overlay.classList.add('boot-overlay--hidden');
    overlay.setAttribute('aria-hidden', 'true');
  }

  function showFatalError(message: string): void {
    overlay.classList.remove('boot-overlay--hidden');
    const card = document.createElement('div');
    card.className = 'boot-card';
    const title = document.createElement('h2');
    title.textContent = 'The waterfront could not start';
    const detail = document.createElement('p');
    detail.textContent = message;
    card.append(title, detail);
    overlay.replaceChildren(card);
  }

  return { update, setReady, showFatalError };
}
