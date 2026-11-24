// App shell: hash router, sidebar, theme.
import { api, store } from './api.js';
import { esc, showError } from './ui.js';
import * as week from './views/week.js';
import * as day from './views/day.js';
import * as students from './views/students.js';
import * as student from './views/student.js';
import * as absences from './views/absences.js';
import * as tasks from './views/tasks.js';

const view = document.getElementById('view');
const sidebar = document.getElementById('sidebar');

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '') || 'week';
  const [path, qs = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { parts, query: new URLSearchParams(qs) };
}

/** Change the URL without adding a new history entry per tab or filter. */
export function setQuery(updates, { replace = true } = {}) {
  const { parts, query } = parseHash();
  for (const [k, v] of Object.entries(updates)) {
    if (v === null || v === undefined || v === '') query.delete(k);
    else query.set(k, v);
  }
  const qs = query.toString();
  const hash = `#/${parts.map(encodeURIComponent).join('/')}${qs ? `?${qs}` : ''}`;
  if (replace) history.replaceState(null, '', hash);
  else location.hash = hash;
  return render();
}

export function navigate(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

function pick(parts) {
  switch (parts[0]) {
    case 'week': return [week, 'week'];
    case 'day': return [day, 'day'];
    case 'students': return parts[1] ? [student, 'students'] : [students, 'students'];
    case 'absences': return [absences, 'absences'];
    case 'tasks': return [tasks, 'tasks'];
    default: return [week, 'week'];
  }
}

let renderSeq = 0;
export async function render({ focus = false } = {}) {
  const seq = ++renderSeq;
  const { parts, query } = parseHash();
  const [mod, nav] = pick(parts);
  document.querySelectorAll('[data-nav]').forEach((a) => {
    if (a.dataset.nav === nav) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  sidebar.classList.remove('is-open');
  const root = document.createElement('div');
  root.className = 'app-stack app-stack--lg';
  try {
    await mod.render({ root, parts, query, rerender: render, setQuery, navigate });
  } catch (err) {
    console.error(err);
    root.innerHTML = `<div class="ui-alert tone-danger" role="alert"><span class="ui-alert__icon" aria-hidden="true">!</span>
      <div class="ui-alert__content"><p class="ui-alert__title">This page could not be loaded</p><p class="ui-alert__body">${esc(err.message)}</p></div></div>`;
  }
  if (seq !== renderSeq) return; // a newer navigation won
  const scroll = focus ? 0 : window.scrollY;
  view.replaceChildren(root);
  window.scrollTo(0, scroll);
  if (focus) view.querySelector('h1')?.focus?.();
  refreshPendingCount();
}

async function refreshPendingCount() {
  try {
    const { absences } = await api('/absences');
    const n = absences.filter((a) => a.resolution === 'pending').length;
    const badge = document.getElementById('pending-count');
    badge.hidden = n === 0;
    badge.textContent = String(n);
    badge.setAttribute('aria-label', `${n} pending`);
  } catch {
    // non-critical
  }
}

document.getElementById('theme').addEventListener('click', () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('theme', root.dataset.theme); } catch {}
});
document.getElementById('menu').addEventListener('click', () => {
  if (window.matchMedia('(max-width: 991.98px)').matches) sidebar.classList.toggle('is-open');
  else sidebar.classList.toggle('is-collapsed');
});
document.getElementById('backdrop').addEventListener('click', () => sidebar.classList.remove('is-open'));
window.addEventListener('hashchange', () => render({ focus: true }));

store.load().then(() => render()).catch((err) => {
  showError(err);
  view.innerHTML = `<div class="ui-alert tone-danger" role="alert"><span class="ui-alert__icon" aria-hidden="true">!</span>
    <div class="ui-alert__content"><p class="ui-alert__title">Could not reach the server</p><p class="ui-alert__body">${esc(err.message)}</p></div></div>`;
});
