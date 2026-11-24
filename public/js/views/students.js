// Students list.
import { api, store } from '../api.js';
import { esc, icon, fullName, hours, progress } from '../ui.js';
import { mondayOf, todayISO, WEEKDAYS, formatRange } from '../../shared/time.js';
import { personCell } from './common.js';

export function availabilitySummary(s) {
  const { dayStart, dayEnd } = store.settings;
  const limited = [];
  for (let w = 1; w <= 5; w++) {
    const ranges = s.availability.filter((r) => r.weekday === w);
    const full = ranges.some((r) => r.start <= dayStart && r.end >= dayEnd);
    if (!full) limited.push(ranges.length ? `${WEEKDAYS[w - 1]} ${ranges.map((r) => formatRange(r.start, r.end)).join(', ')}` : `${WEEKDAYS[w - 1]} off`);
  }
  return limited;
}

export async function render({ root, query, setQuery }) {
  await store.load();
  const showInactive = query.get('inactive') === '1';
  const monday = mondayOf(todayISO());
  const week = await api(`/weeks/${monday}`);
  const list = store.students.filter((s) => !s.isPlaceholder && (showInactive || s.active));
  const ph = store.placeholder;

  root.innerHTML = `
    <div class="ui-page-header">
      <div><h1 class="ui-page-title" tabindex="-1">Students</h1><p class="app-secondary">${store.activeStudents.length} active student workers</p></div>
      <a class="ui-btn" href="#/students/new">${icon('plus', { sm: true })}Add student</a>
    </div>
    <section class="ui-card">
      <header class="ui-card__header">
        <h2 class="ui-card__title">Team</h2>
        <label class="ui-check"><input type="checkbox" data-act="inactive"${showInactive ? ' checked' : ''}> Show inactive</label>
      </header>
      <div class="ui-card__body ui-table-wrap app-clip">
        <table class="ui-table">
          <thead><tr>
            <th scope="col">Student</th><th scope="col">Student ID</th><th scope="col">Phone</th>
            <th scope="col">Availability</th><th scope="col" class="app-col-hours">This week</th><th scope="col">Status</th>
            <th scope="col" class="is-actions"><span class="ui-sr-only">Actions</span></th>
          </tr></thead>
          <tbody>
            ${list.map((s) => {
              const limited = availabilitySummary(s);
              const used = (week.totals[s.id]?.scheduledMin || 0) + (week.totals[s.id]?.absentMin || 0);
              return `<tr>
                <td>${personCell(s, { meta: esc(s.email || 'No email yet') })}</td>
                <td>${esc(s.studentId) || '<span class="app-muted">—</span>'}</td>
                <td class="app-nowrap">${esc(s.phone) || '<span class="app-muted">—</span>'}</td>
                <td>${limited.length ? `<span class="ui-badge ui-badge--soft ui-badge--sm tone-warning">Limited</span> <span class="app-muted">${esc(limited.join(' · '))}</span>` : '<span class="ui-badge ui-badge--soft ui-badge--sm tone-success">All week</span>'}</td>
                <td class="app-col-hours"><div class="ui-progress-label"><span>${hours(used)}</span><span>of ${hours(s.weeklyCapMin)}</span></div>${progress({ value: used, max: s.weeklyCapMin, label: `${fullName(s)} hours this week`, tone: used >= s.weeklyCapMin ? 'success' : 'warning' })}</td>
                <td>${s.active ? '<span class="ui-status tone-success">Active</span>' : '<span class="ui-status tone-neutral">Inactive</span>'}</td>
                <td class="is-actions"><a class="ui-btn ui-btn--ghost ui-btn--sm" href="#/students/${s.id}">Edit<span class="ui-sr-only"> ${esc(fullName(s))}</span></a></td>
              </tr>`;
            }).join('')}
            ${ph ? `<tr class="app-row-tofill">
              <td>${personCell(ph, { meta: 'Placeholder for open positions' })}</td>
              <td colspan="3"><span class="app-muted">Covers required positions nobody can take, up to ${hours(ph.weeklyCapMin)} a week. Replace it with a real student from the week view.</span></td>
              <td class="app-col-hours"><div class="ui-progress-label"><span>${hours(week.totals[ph.id]?.scheduledMin || 0)}</span><span>max ${hours(ph.weeklyCapMin)}</span></div>${progress({ value: week.totals[ph.id]?.scheduledMin || 0, max: ph.weeklyCapMin, label: 'ToFill hours this week', tone: 'warning' })}</td>
              <td><span class="ui-badge ui-badge--outline ui-badge--sm tone-warning">Placeholder</span></td>
              <td class="is-actions"><a class="ui-btn ui-btn--ghost ui-btn--sm" href="#/students/${ph.id}">Edit<span class="ui-sr-only"> ToFill</span></a></td>
            </tr>` : ''}
          </tbody>
        </table>
      </div>
    </section>`;

  root.querySelector('[data-act="inactive"]').addEventListener('change', (e) => setQuery({ inactive: e.target.checked ? '1' : null }));
}
