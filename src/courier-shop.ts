import type { createCourierShift } from './simulation/courier-shift';
import { sorting } from './simulation/campaign';

export function createShop(game: ReturnType<typeof createCourierShift>, changed: () => void) {
  const dialog = document.createElement('dialog');
  dialog.className = 'depot-shop';
  dialog.setAttribute('aria-label', 'Depot supplies');
  document.body.append(dialog);

  function draw() {
    const state = game.snapshot();
    dialog.innerHTML = `
      <form method="dialog"><button>Close</button></form>
      <h2>Depot supplies</h2>
      <p>${state.cash} cr available · ${state.gear.name}</p>
      <div class="stocklist"></div>
      <details><summary>Company and milestones</summary>
      <p>${state.employees} couriers · ${state.auto} delivered by staff</p>
      <p>${sorting[state.level]} · ${state.boost} speed upgrades</p>
      <p>Sort at the warehouse, east of the depot. Look for the cyan square on your map.</p>
      <h3>Courier skills</h3>
      <p>Reach ${state.pickupRadius} m · Capacity ${state.maxLoad} · Handling ${state.handling}/3</p>
      <p>${state.streak} trips in a row · ${state.reputation} personal deliveries at ${state.stop.name}</p>
      <p>Finish a full load to build a streak. Setting it down or missing the express bonus breaks the streak.</p>
      <h3>Milestones</h3>
      <p>Personal deliveries · ${state.delivered - state.auto}</p>
      <p>Bonuses at 10, 50, 100, 500, 1,000 and 5,000 parcels. Staff deliveries don’t count.</p>
      <p>${[
        [state.trips > 0, 'First delivery'], [state.sortedLoads > 0, 'Sorter'],
        [state.gearIndex >= 3, 'On wheels'], [state.employees > 0, 'Employer'],
        [state.delivered >= 300, 'Town regular'], [state.auto >= 1000, 'Fleet manager'],
      ].map(([earned, label]) => (earned ? '✓ ' : '○ ') + label).join(' · ')}</p></details>`;
    const list = dialog.querySelector('.stocklist')!;
    function offer(key: keyof typeof state.prices, name: string) {
      const price = state.prices[key];
      if (!price) return;
      const button = document.createElement('button');
      button.textContent = name + ' · ' + price + ' cr';
      button.disabled = state.cash < price;
      button.onclick = () => {
        if (game.purchase(key)) changed();
        draw();
      };
      list.append(button);
    }
    function section(title: string) {
      const heading = document.createElement('h3');
      heading.textContent = title;
      list.append(heading);
    }
    if (state.next) section('Equipment');
    if (state.next) offer('gear', state.next.name + ' · ' + state.next.capacity + ' per load');
    section('Courier skills');
    offer('reach', 'Reach · +1.5 m at depot');
    offer('strength', 'Strength · +20% base capacity, rounded up');
    offer('handling', 'Quick hands · faster loading and unloading');
    offer('boost', 'Travel 12% faster');
    section('Staff and sorting');
    offer('employee', 'Hire a courier');
    if (state.employees) {
      const assignment = document.createElement('button');
      const areas = ['Old town (1–300)', 'City (301–3,000)', 'Hills & airfield (3,001–9,999)'];
      assignment.textContent = 'Change staff route · ' + areas[state.assignment];
      assignment.onclick = () => { game.assign(); changed(); draw(); };
      list.append(assignment);
      const help = document.createElement('small');
      help.textContent = 'Matching the current round triples staff output. Staff leave the final parcel for you.';
      list.append(help);
    }
    offer('warehouse', sorting[state.level + 1] + ' · faster staff runs');
  }
  return {
    get open() { return dialog.open; },
    show() {
      if (!game.snapshot().atShop || dialog.open) return;
      document.exitPointerLock?.();
      draw();
      dialog.showModal();
    },
  };
}
