import type { createCourierShift } from './simulation/courier-shift';
import { talents } from './simulation/talents';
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
      <p>Daily run · ${state.daily}/12 personal parcels · ${state.daily === 12 ? '60 cr earned' : '+60 cr'}</p>
      <div class="stocklist"></div>
      <details><summary>Company and milestones</summary>
      <label>Fleet name <input maxlength="18" id="fleet-name"></label>
      <label>Paint <select id="fleet-paint"><option>Teal</option><option>Navy</option><option>Plum</option></select></label>
      <button id="brand">Apply to van and truck</button>
      <p>Completed campaigns · ${state.laps} · Prestige +${state.prestige * 5}%</p>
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
    const company = dialog.querySelector<HTMLInputElement>('#fleet-name')!;
    const paint = dialog.querySelector<HTMLSelectElement>('#fleet-paint')!;
    company.value = state.company;
    paint.selectedIndex = state.theme;
    dialog.querySelector<HTMLButtonElement>('#brand')!.onclick = () => {
      game.brand(company.value, paint.selectedIndex);
      changed();
      draw();
    };
    const list = dialog.querySelector('.stocklist')!;
    function offer(key: keyof typeof state.prices, name: string) {
      const price = state.prices[key];
      const skill = key === 'reach' || key === 'strength' || key === 'handling' || key === 'boost';
      if (!price && !skill) return;
      const button = document.createElement('button');
      const locked = key === 'strength' && !state.gearIndex;
      if (skill) {
        const rank = state[key];
        button.className = 'skill-row';
        const label = document.createElement('span');
        label.textContent = name;
        const meter = document.createElement('span');
        meter.className = 'ranks';
        meter.setAttribute('aria-label', 'Level ' + rank + ' of 3');
        meter.textContent = '◆'.repeat(rank) + '◇'.repeat(3 - rank);
        const cost = document.createElement('b');
        cost.textContent = locked ? 'Needs pack' : price ? price + ' cr' : 'Mastered';
        button.append(label, meter, cost);
      } else button.textContent = name + ' · ' + price + ' cr';
      button.disabled = !price || state.cash < price;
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
    const training = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Advanced training · ' + state.ranks.reduce((n, v) => n + v, 0) + '/30';
    training.append(summary);
    talents(state.ranks).forEach((offer, i) => {
      const button = document.createElement('button');
      button.textContent = offer.name + ' · ' + offer.description + (offer.available ? ' ' + offer.price + ' cr' : '');
      button.disabled = !offer.available || offer.price > state.cash;
      button.onclick = () => {
        if (game.train(i)) changed();
        draw();
        dialog.querySelector('details')!.open = true;
      };
      training.append(button);
    });
    if (state.next) section('Equipment');
    if (state.next) offer('gear', state.next.name + ' · ' + state.next.capacity + ' per load');
    section('Courier skills');
    offer('reach', 'Reach · +1.5 m at depot');
    offer('strength', 'Strength · more per load');
    offer('handling', 'Quick hands · faster stacking');
    offer('boost', 'Speed · travel 12% faster');
    list.append(training);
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
      const roster = document.createElement('details');
      const heading = document.createElement('summary');
      heading.textContent = 'Crew training · ' + state.wages + ' cr paid in wages';
      roster.append(heading);
      const names = ['Ari','Noor','Sam','Lea','Jin'];
      for (let i = 0; i < state.employees; i++) {
        const promote = document.createElement('button');
        const rank = state.staff[i];
        const cost = (rank + 1) * 250;
        promote.textContent = names[i] + ' · ×' + (rank+1) + ' output · ' + (rank === 3 ? 'Expert' : 'Train for ' + cost + ' cr');
        promote.disabled = rank === 3 || cost > state.cash;
        promote.onclick = () => {
          if (game.promote(i)) changed();
          draw();
          dialog.querySelectorAll('details')[1].open = true;
        };
        roster.append(promote);
      }
      list.append(roster);
    }
    offer('warehouse', sorting[state.level + 1] + (state.level === 1 ? ' · scans every load' : state.level === 2 ? ' · auto-loading bay' : ' · faster staff runs'));
    if (state.level === 3) {
      const button = document.createElement('button');
      button.textContent = (state.autoLoad ? 'Disable' : 'Enable') + ' auto-loading at the cyan bay';
      button.onclick = () => { game.toggleLoading(); changed(); draw(); };
      list.append(button);
    }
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
