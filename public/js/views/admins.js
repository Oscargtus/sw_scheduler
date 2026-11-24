// Admins: who can manage students, schedules and absences.
import { api, store } from '../api.js';
import { esc, icon, toast, showError, confirmDialog } from '../ui.js';

export async function render({ root, rerender }) {
  const { admins } = await api('/admins');

  root.innerHTML = `
    <div class="ui-page-header">
      <div><h1 class="ui-page-title" tabindex="-1">Admins</h1>
      <p class="app-secondary">Admins sign in with a one-time code sent to their email and can manage everything. Students sign in with the email on their profile.</p></div>
    </div>
    <section class="ui-card">
      <header class="ui-card__header"><h2 class="ui-card__title">Current admins</h2></header>
      <div class="ui-card__body">
        <ul class="ui-list">${admins.map((a) => `<li class="ui-list__item">
          <div class="ui-list__main">
            <span class="ui-list__title">${esc(a.email)}${a.email === store.me.email ? ' <span class="ui-badge ui-badge--soft ui-badge--sm tone-primary">You</span>' : ''}</span>
            <span class="ui-list__meta">${a.source === 'config' ? 'Set in the app configuration (ADMIN_EMAILS)' : `Added by ${esc(a.addedBy || 'unknown')}`}</span>
          </div>
          ${a.source === 'app' && a.email !== store.me.email
            ? `<button type="button" class="ui-btn ui-btn--ghost ui-btn--sm" data-remove="${esc(a.email)}">Remove<span class="ui-sr-only"> ${esc(a.email)}</span></button>`
            : ''}
        </li>`).join('')}</ul>
      </div>
    </section>
    <form class="ui-card" id="add-admin" novalidate>
      <header class="ui-card__header"><h2 class="ui-card__title">Add an admin</h2></header>
      <div class="ui-card__body app-stack">
        <div class="ui-field"><label class="ui-label" for="ad-email">Email</label>
          <input class="ui-input" id="ad-email" name="email" type="email" required maxlength="160" autocomplete="off" aria-describedby="ad-hint">
          <p class="ui-hint" id="ad-hint">They can sign in right away with a code sent to this email.</p></div>
        <p class="ui-hint ui-hint--error" id="ad-error" hidden></p>
      </div>
      <footer class="ui-card__footer"><button class="ui-btn" type="submit">${icon('plus', { sm: true })}Add admin</button></footer>
    </form>`;

  root.querySelector('#add-admin').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = root.querySelector('#ad-email');
    const err = root.querySelector('#ad-error');
    err.hidden = true;
    input.removeAttribute('aria-invalid');
    try {
      await api('/admins', { method: 'POST', body: { email: input.value } });
      toast(`${input.value.trim()} is now an admin`);
      rerender();
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    }
  });

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-remove]');
    if (!b) return;
    const email = b.dataset.remove;
    const ok = await confirmDialog({ title: 'Remove admin?', message: `${email} will no longer be able to manage the scheduler.`, confirmLabel: 'Remove', danger: true });
    if (!ok) return;
    try {
      await api(`/admins/${encodeURIComponent(email)}`, { method: 'DELETE' });
      toast('Admin removed');
      rerender();
    } catch (ex) {
      showError(ex);
    }
  });
}
