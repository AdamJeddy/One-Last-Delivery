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
      <p>${state.employees} couriers · ${state.auto} delivered by staff</p>
      <p>${sorting[state.level]} · ${state.boost} speed upgrades</p>
      <p>Sort at the warehouse, east of the depot. Look for the cyan square on your map.</p>
      <h3>Milestones</h3>
      <p>${[
        [state.trips > 0, 'First delivery'], [state.sortedLoads > 0, 'Sorter'],
        [state.gearIndex >= 3, 'On wheels'], [state.employees > 0, 'Employer'],
        [state.delivered >= 300, 'Town regular'], [state.auto >= 1000, 'Fleet manager'],
      ].map(([earned, label]) => (earned ? '✓ ' : '○ ') + label).join(' · ')}</p>`;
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
    if (state.next) offer('gear', state.next.name + ' · ' + state.next.capacity + ' per load');
    offer('boost', 'Travel 12% faster');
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
