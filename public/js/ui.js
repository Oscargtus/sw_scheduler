// Small UI helpers: escaping, icons, toasts, modals, form widgets.
import { formatTime, timeOptions } from '../shared/time.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export const icon = (name, { sm = false } = {}) =>
  `<svg class="ui-icon${sm ? ' ui-icon--sm' : ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

export const fullName = (s) => (s ? [s.firstName, s.lastName].filter(Boolean).join(' ') : 'Unknown');

export const initials = (s) =>
  ((s?.firstName?.[0] || '') + (s?.lastName?.[0] || s?.firstName?.[1] || '')).toUpperCase();

const AVATAR_TONES = ['primary', 'secondary', 'success', 'warning', 'info'];
export const avatarTone = (s) => (s?.isPlaceholder ? 'danger' : AVATAR_TONES[(s?.id || 0) % AVATAR_TONES.length]);

export const hours = (min) => {
  const h = Math.round((min / 60) * 10) / 10;
  return `${h} h`;
};

export function toast(message, tone = 'success') {
  const region = document.getElementById('toasts');
  const t = document.createElement('div');
  t.className = `ui-toast tone-${tone}`;
  t.setAttribute('role', tone === 'danger' ? 'alert' : 'status');
  t.innerHTML = `<span class="ui-toast__icon">${icon(tone === 'danger' ? 'alert' : 'check')}</span><span class="ui-toast__message">${esc(message)}</span>`;
  region.appendChild(t);
  setTimeout(() => t.remove(), tone === 'danger' ? 7000 : 4000);
}

/**
 * Opens a ui-modal. `body` is HTML. Buttons in the footer with data-value
 * resolve the promise with that value; a <form> inside resolves with its
 * FormData-like object when submitted via a [type=submit] button.
 * `onReady(dialog)` lets callers wire extra behavior.
 */
export function modal({ title, body, actions = [], onReady, wide = false }) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'ui-modal';
    if (wide) dialog.style.width = 'min(720px, calc(100vw - var(--space-8)))';
    const titleId = `m-${Math.random().toString(36).slice(2)}`;
    dialog.setAttribute('aria-labelledby', titleId);
    dialog.innerHTML = `
      <form method="dialog" class="app-modal-form">
        <header class="ui-modal__header">
          <h2 class="ui-modal__title" id="${titleId}">${esc(title)}</h2>
          <button type="button" class="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm" data-value="" aria-label="Close">${icon('x')}</button>
        </header>
        <div class="ui-modal__body">${body}</div>
        ${actions.length ? `<footer class="ui-modal__footer">${actions
          .map((a) => `<button type="${a.submit ? 'submit' : 'button'}" class="ui-btn ${a.className || ''}" data-value="${esc(a.value)}">${esc(a.label)}</button>`)
          .join('')}</footer>` : ''}
      </form>`;
    document.body.appendChild(dialog);
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    const form = dialog.querySelector('form');
    dialog.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-value]');
      if (b && b.type !== 'submit') finish(b.dataset.value || null);
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const submitter = e.submitter;
      const data = Object.fromEntries(new FormData(form).entries());
      finish({ action: submitter?.dataset.value || 'submit', data, form });
    });
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
    dialog.showModal();
    onReady?.(dialog, finish);
  });
}

export async function confirmDialog({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false }) {
  const value = await modal({
    title,
    body: `<p class="app-secondary">${esc(message)}</p>`,
    actions: [
      { label: cancelLabel, value: 'cancel', className: 'ui-btn--neutral' },
      { label: confirmLabel, value: 'ok', className: danger ? 'ui-btn--danger-soft' : '' },
    ],
  });
  return value === 'ok';
}

/**
 * Runs `send(force)`; if the server asks for confirmation (409 + needsConfirm),
 * shows the warnings and retries with force = true.
 */
export async function withConfirm(send) {
  try {
    return await send(false);
  } catch (err) {
    if (err.status === 409 && err.data?.needsConfirm) {
      const ok = await confirmDialog({
        title: 'Save anyway?',
        message: err.data.warnings.join(' '),
        confirmLabel: 'Save anyway',
      });
      if (!ok) return null;
      return send(true);
    }
    throw err;
  }
}

export function timeSelect({ id, name, value, from, to, label, step = 30, className = 'ui-select' }) {
  const opts = timeOptions(from, to, step)
    .map((t) => `<option value="${t}"${t === value ? ' selected' : ''}>${formatTime(t)}</option>`)
    .join('');
  return `<select class="${className}" id="${id}" name="${name}"${label ? ` aria-label="${esc(label)}"` : ''}>${opts}</select>`;
}

export function emptyState({ title, body, iconName = 'cal', action = '' }) {
  return `<div class="ui-empty">
    <span class="ui-empty__icon">${icon(iconName)}</span>
    <p class="ui-empty__title">${esc(title)}</p>
    ${body ? `<p class="ui-empty__body">${esc(body)}</p>` : ''}
    ${action}
  </div>`;
}

export function progress({ value, max, label, tone }) {
  const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return `<div class="ui-progress ui-progress--sm tone-${tone}" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(label)}"><div class="ui-progress__bar" style="width:${pct}%"></div></div>`;
}

export function showError(err) {
  toast(err?.message || 'Something went wrong.', 'danger');
}
