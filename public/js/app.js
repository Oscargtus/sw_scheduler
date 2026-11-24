// App shell: hash router, sidebar, theme.
import { api, store } from './api.js';
import { esc } from './ui.js';
import * as week from './views/week.js';
import * as day from './views/day.js';
import * as students from './views/students.js';
import * as student from './views/student.js';
import * as absences from './views/absences.js';
import * as tasks from './views/tasks.js';
import * as admins from './views/admins.js';

const view = document.getElementById('view');
const sidebar = document.getElementById('sidebar');

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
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

const myScheduleHash = () => `#/students/${store.me.studentId}?tab=schedule`;

/** Picks the view; students are sent to their own schedule from admin-only pages. */
function pick(parts) {
  const admin = store.isAdmin;
  const self = !admin && Number(parts[1]) === store.me.studentId;
  switch (parts[0]) {
    case 'week': return [week, 'week'];
    case 'day': return [day, 'day'];
    case 'me': return admin ? [week, 'week'] : redirect(myScheduleHash());
    case 'students':
      if (admin) return parts[1] ? [student, 'students'] : [students, 'students'];
      return self ? [student, 'me'] : redirect(myScheduleHash());
    case 'absences': return [absences, 'absences'];
    case 'tasks': return admin ? [tasks, 'tasks'] : redirect(myScheduleHash());
    case 'admins': return admin ? [admins, 'admins'] : redirect(myScheduleHash());
    default: return admin ? [week, 'week'] : redirect(myScheduleHash());
  }
}

function redirect(hash) {
  history.replaceState(null, '', hash);
  return pick(parseHash().parts);
}

let renderSeq = 0;
export async function render({ focus = false } = {}) {
  const seq = ++renderSeq;
  const [mod, nav] = pick(parseHash().parts);
  const { parts, query } = parseHash();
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

function showUser(user) {
  document.body.dataset.userRole = user.role || 'none';
  document.getElementById('user-box').hidden = false;
  document.getElementById('user-email').textContent = user.email;
  const role = document.getElementById('user-role');
  role.textContent = user.role === 'admin' ? 'Coordinator' : user.role === 'student' ? 'Student' : 'No access';
  role.className = `ui-badge ui-badge--soft ui-badge--sm tone-${user.role === 'admin' ? 'primary' : user.role === 'student' ? 'success' : 'neutral'}`;
  document.getElementById('sign-out').href = user.signOutUrl;
  if (user.role === 'student') document.querySelector('[data-nav="me"]').href = myScheduleHash();
}

function noAccess(user) {
  view.innerHTML = `<div class="app-center ui-card ui-card--padded">
    <div class="ui-empty">
      <span class="ui-empty__icon"><svg class="ui-icon" aria-hidden="true"><use href="#i-lock"/></svg></span>
      <h1 class="ui-empty__title" tabindex="-1">You don’t have access yet</h1>
      <p class="ui-empty__body">${esc(user.email)} is not registered in the scheduler. Ask the Financial Aid Office coordinator to add this email to your student profile, then reload this page.</p>
      <a class="ui-btn ui-btn--neutral" href="${esc(user.signOutUrl)}">Use a different email</a>
    </div>
  </div>`;
}

async function start() {
  try {
    const { user } = await api('/me');
    store.me = user;
    showUser(user);
    if (!user.role) return noAccess(user);
    document.getElementById('main-nav').hidden = false;
    await store.load();
    await render();
  } catch (err) {
    if (err.status === 401) return; // redirecting to sign-in
    view.innerHTML = `<div class="ui-alert tone-danger" role="alert"><span class="ui-alert__icon" aria-hidden="true">!</span>
      <div class="ui-alert__content"><p class="ui-alert__title">${err.status === 503 ? 'Sign-in is not set up' : 'Could not reach the server'}</p><p class="ui-alert__body">${esc(err.message)}</p></div></div>`;
  }
}

window.addEventListener('hashchange', () => store.me?.role && render({ focus: true }));
start();
