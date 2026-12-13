const params = new URLSearchParams(window.location.search);

const waterfront = params.get('chapter') === 'waterfront';
const firstLift = params.get('chapter') === 'first-lift';
const entry = waterfront ? import('./main') : firstLift ? import('./chapter-main') : params.get('chapter') === 'parcels'
  ? import('./parcel-main') : import('./courier-main');

void entry.catch((error: unknown) => {
  console.error('Could not open One Last Delivery', error);
  const app = document.querySelector('main');
  if (!app) return;
  const title = document.createElement('h1');
  title.textContent = 'The harbour could not open';
  const detail = document.createElement('p');
  detail.textContent = 'Reload, or try a browser with WebGL and hardware acceleration enabled.';
  const link = document.createElement('a');
  link.href = waterfront ? './' : '?chapter=waterfront';
  link.textContent = waterfront ? 'Open One Last Delivery' : 'Try the waterfront demo';
  app.replaceChildren(title, detail, link);
});
