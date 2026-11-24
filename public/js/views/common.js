// Rendering pieces shared by several views.
import { store } from '../api.js';
import { esc, icon, fullName, initials, avatarTone } from '../ui.js';
import { formatRange, formatTime } from '../../shared/time.js';

export const dot = (tone) => `<span class="ui-dot tone-${esc(tone)}" aria-hidden="true"></span>`;

export function studentLink(id, { week } = {}) {
  const s = store.student(id);
  if (!s) return 'Unknown';
  if (s.isPlaceholder || !store.canSee(s.id)) return `<span class="app-strong">${esc(fullName(s))}</span>`;
  const q = new URLSearchParams({ tab: 'schedule' });
  if (week) q.set('week', week);
  return `<a class="ui-link" href="#/students/${s.id}?${q}">${esc(fullName(s))}</a>`;
}

export function personCell(s, { week, meta = '' } = {}) {
  return `<div class="ui-cell-person">
    <span class="ui-avatar ui-avatar--sm tone-${avatarTone(s)}" aria-hidden="true">${esc(initials(s))}</span>
    <div><span class="ui-cell-person__name">${s.isPlaceholder ? esc(s.firstName) : studentLink(s.id, { week })}</span>${meta ? `<span class="ui-cell-person__meta">${meta}</span>` : ''}</div>
  </div>`;
}

/** One line in a schedule cell: "● 8:00 – 10:00 AM  Welcome Center" (or the student's name). */
export function segment(a, { label = 'task', week } = {}) {
  const task = store.task(a.taskId);
  const absent = a.status === 'absent';
  const what = label === 'task' ? esc(task?.name || 'Task') : studentLink(a.studentId, { week });
  return `<div class="app-seg${absent ? ' is-absent' : ''}">${dot(task?.tone || 'neutral')}<span class="app-seg__time">${formatRange(a.start, a.end)}</span><span>${what}${absent ? ' <span class="ui-sr-only">(absent)</span>' : ''}</span></div>`;
}

export function gapSegment(g) {
  const time = g.daily ? `${Math.round(g.minutes / 6) / 10} h missing` : formatRange(g.start, g.end);
  return `<div class="app-seg is-gap">${dot('danger')}<span class="app-seg__time">${time}</span><span>Uncovered</span></div>`;
}

export function weekNav({ label, prevHref, nextHref, todayHref, prevLabel = 'Previous week', nextLabel = 'Next week' }) {
  return `<div class="app-row">
    <a class="ui-btn ui-btn--neutral ui-btn--sm" href="${todayHref}">Today</a>
    <a class="ui-btn ui-btn--neutral ui-btn--sm ui-btn--icon" href="${prevHref}" aria-label="${esc(prevLabel)}">${icon('left', { sm: true })}</a>
    <a class="ui-btn ui-btn--neutral ui-btn--sm ui-btn--icon" href="${nextHref}" aria-label="${esc(nextLabel)}">${icon('right', { sm: true })}</a>
    <h2 class="ui-card__title">${esc(label)}</h2>
  </div>`;
}

/**
 * ui-cal grid. columns: [{ head: html, events: [{ start, end, title, meta, tone, className, attrs }] , attrs }]
 */
export function calendar({ columns, settings }) {
  const startH = settings.dayStart / 60;
  const hoursN = (settings.dayEnd - settings.dayStart) / 60;
  const times = Array.from({ length: hoursN }, (_, i) => `<span style="--h:${i}">${formatTime(settings.dayStart + i * 60, { suffix: true }).replace(':00', '')}</span>`).join('');
  return `<div class="ui-cal" style="--cal-start:${startH};--cal-hours:${hoursN};--cal-days:${columns.length}">
    <div class="ui-cal__head"><span></span>${columns.map((c) => `<div class="ui-cal__day${c.today ? ' is-today' : ''}">${c.head}</div>`).join('')}</div>
    <div class="ui-cal__body">
      <div class="ui-cal__times">${times}</div>
      ${columns.map((c) => `<div class="ui-cal__col${c.className ? ` ${c.className}` : ''}" ${c.attrs || ''}>${c.events.map(eventHtml).join('')}</div>`).join('')}
    </div>
  </div>`;
}

function eventHtml(e) {
  const tag = e.tag || 'div';
  return `<${tag} class="ui-event tone-${esc(e.tone)}${e.className ? ` ${e.className}` : ''}" style="--start:${e.start / 60};--end:${e.end / 60}" ${e.attrs || ''}${tag === 'button' ? ' type="button"' : ''}>
    <span class="ui-event__title">${e.title}</span><span class="ui-event__time">${esc(formatRange(e.start, e.end))}</span>
  </${tag}>`;
}

export function alertHtml({ tone, title, body }) {
  return `<div class="ui-alert tone-${tone}" role="status">
    <span class="ui-alert__icon" aria-hidden="true">!</span>
    <div class="ui-alert__content"><p class="ui-alert__title">${esc(title)}</p>${body ? `<div class="ui-alert__body">${body}</div>` : ''}</div>
  </div>`;
}

export function statCard({ label, value, meta = '', tone, iconName }) {
  return `<div class="ui-card ui-stat">
    <div class="ui-stat__top"><div><p class="ui-stat__label">${esc(label)}</p><p class="ui-stat__value">${esc(value)}</p></div>
    <span class="ui-stat__icon tone-${tone}">${icon(iconName)}</span></div>
    ${meta ? `<p class="ui-stat__meta">${meta}</p>` : ''}
  </div>`;
}
