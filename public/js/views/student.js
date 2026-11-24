// Student profile: details, availability, personal schedule, absences.
import { api, store } from '../api.js';
import { esc, icon, fullName, initials, avatarTone, hours, toast, showError, timeSelect, progress, emptyState } from '../ui.js';
import {
  addDays, mondayOf, todayISO, isISODate, weekDates, weekdayOf, formatWeekRange, formatDateLong, formatDateShort,
  formatRange, WEEKDAY_NAMES, WEEKDAYS,
} from '../../shared/time.js';
import { calendar, dot, weekNav } from './common.js';

const TABS = [
  ['profile', 'Profile'],
  ['availability', 'Availability'],
  ['schedule', 'Schedule'],
  ['absences', 'Absences'],
];

export async function render({ root, parts, query, setQuery, navigate }) {
  const isNew = parts[1] === 'new';
  let s;
  if (isNew) {
    s = { firstName: '', lastName: '', email: '', phone: '', studentId: '', weeklyCapMin: 1200, active: true, notes: '', availability: [] };
  } else {
    s = (await api(`/students/${encodeURIComponent(parts[1])}`)).student;
  }
  const tabs = isNew ? [TABS[0]] : s.isPlaceholder ? [TABS[0], TABS[2]] : TABS;
  const tab = tabs.some(([k]) => k === query.get('tab')) ? query.get('tab') : isNew ? 'profile' : 'schedule';

  root.innerHTML = `
    <div class="ui-page-header">
      <div class="ui-cell-person">
        <span class="ui-avatar ui-avatar--lg tone-${avatarTone(s)}" aria-hidden="true">${esc(initials(s) || '+')}</span>
        <div>
          <h1 class="ui-page-title" tabindex="-1">${isNew ? 'Add student' : esc(fullName(s))}</h1>
          ${isNew ? '<p class="app-secondary">New students start available Monday to Friday, all student hours.</p>' : `<div class="app-row">
            ${s.isPlaceholder ? '<span class="ui-badge ui-badge--outline ui-badge--sm tone-warning">Placeholder</span>' : s.active ? '<span class="ui-status tone-success">Active</span>' : '<span class="ui-status tone-neutral">Inactive</span>'}
            <span class="ui-badge ui-badge--soft ui-badge--sm tone-info">${hours(s.weeklyCapMin)} / week</span>
          </div>`}
        </div>
      </div>
      ${store.isAdmin ? `<nav aria-label="Breadcrumb"><ol class="ui-breadcrumb"><li><a href="#/students">Students</a></li><li aria-current="page">${isNew ? 'New' : esc(fullName(s))}</li></ol></nav>` : '<span class="ui-badge ui-badge--soft tone-success">Your profile</span>'}
    </div>
    ${tabs.length > 1 ? `<div class="ui-tabs" role="tablist" aria-label="Student sections">${tabs.map(([k, label]) => `<button type="button" role="tab" id="tab-${k}" aria-controls="panel" aria-selected="${k === tab}" data-tab="${k}" tabindex="${k === tab ? 0 : -1}">${label}</button>`).join('')}</div>` : ''}
    <div id="panel" role="tabpanel" aria-labelledby="tab-${tab}" class="app-stack app-stack--lg"></div>`;

  const tablist = root.querySelector('[role="tablist"]');
  tablist?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) setQuery({ tab: b.dataset.tab });
  });
  tablist?.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const keys = tabs.map(([k]) => k);
    const i = keys.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : -1);
    setQuery({ tab: keys[(i + keys.length) % keys.length] }).then(() => document.querySelector('[role="tab"][aria-selected="true"]')?.focus());
  });

  const panel = root.querySelector('#panel');
  if (tab === 'profile') (store.isAdmin ? profileTab(panel, s, { isNew, navigate }) : profileReadOnly(panel, s));
  if (tab === 'availability') (store.isAdmin ? availabilityTab(panel, s) : availabilityReadOnly(panel, s));
  if (tab === 'schedule') await scheduleTab(panel, s, query);
  if (tab === 'absences') await absencesTab(panel, s);
}

// ---------------------------------------------------------------------------
// Students see their own details and availability; only the coordinator edits them.

function profileReadOnly(panel, s) {
  const row = (label, value) => `<dt>${label}</dt><dd>${value ? esc(value) : '<span class="app-muted">—</span>'}</dd>`;
  panel.innerHTML = `
    <section class="ui-card">
      <header class="ui-card__header"><h2 class="ui-card__title">Your details</h2></header>
      <div class="ui-card__body app-stack">
        <dl class="app-dl">
          ${row('Name', fullName(s))}${row('Email', s.email)}${row('Phone', s.phone)}${row('Student ID', s.studentId)}${row('Weekly hours', hours(s.weeklyCapMin))}
        </dl>
        <p class="app-muted">Something wrong? Ask the Financial Aid Office coordinator to update it.</p>
      </div>
    </section>`;
}

function availabilityReadOnly(panel, s) {
  panel.innerHTML = `
    <section class="ui-card">
      <header class="ui-card__header"><h2 class="ui-card__title">Your availability</h2></header>
      <div class="ui-card__body app-stack">
        <dl class="app-dl">${[1, 2, 3, 4, 5].map((w) => {
          const ranges = s.availability.filter((r) => r.weekday === w);
          return `<dt>${WEEKDAY_NAMES[w - 1]}</dt><dd>${ranges.length ? ranges.map((r) => esc(formatRange(r.start, r.end))).join(', ') : '<span class="app-muted">Not available</span>'}</dd>`;
        }).join('')}</dl>
        <p class="app-muted">The schedule only uses these times. If your classes change, tell the coordinator so they can update it.</p>
      </div>
    </section>`;
}

// ---------------------------------------------------------------------------

function profileTab(panel, s, { isNew, navigate }) {
  const capHours = s.weeklyCapMin / 60;
  const ro = s.isPlaceholder;
  panel.innerHTML = `
    <form class="ui-card" novalidate>
      <header class="ui-card__header"><h2 class="ui-card__title">Student details</h2></header>
      <div class="ui-card__body app-form-grid">
        <div class="ui-field"><label class="ui-label" for="p-first">First name</label><input class="ui-input" id="p-first" name="firstName" value="${esc(s.firstName)}" required maxlength="80" autocomplete="off"${ro ? ' readonly' : ''}></div>
        <div class="ui-field"><label class="ui-label" for="p-last">Last name</label><input class="ui-input" id="p-last" name="lastName" value="${esc(s.lastName)}" maxlength="80" autocomplete="off"${ro ? ' readonly' : ''}></div>
        ${ro ? '' : `
        <div class="ui-field"><label class="ui-label" for="p-email">Email</label><input class="ui-input" id="p-email" name="email" type="email" value="${esc(s.email)}" maxlength="160" autocomplete="off" aria-describedby="p-email-hint"><p class="ui-hint" id="p-email-hint">${s.email ? 'Used to sign in with a one-time code.' : 'Without an email this student can’t sign in to see their schedule.'}</p></div>
        <div class="ui-field"><label class="ui-label" for="p-phone">Phone <span class="ui-label__optional">(optional)</span></label><input class="ui-input" id="p-phone" name="phone" type="tel" value="${esc(s.phone)}" maxlength="40" autocomplete="off"></div>
        <div class="ui-field"><label class="ui-label" for="p-sid">Student ID <span class="ui-label__optional">(optional)</span></label><input class="ui-input" id="p-sid" name="studentId" value="${esc(s.studentId)}" maxlength="40" autocomplete="off"></div>`}
        <div class="ui-field"><label class="ui-label" for="p-cap">${ro ? 'Maximum hours per week' : 'Weekly hours'}</label>
          <div class="ui-input-group"><input class="ui-input" id="p-cap" name="weeklyHours" type="number" min="0" max="40" step="0.5" value="${capHours}" required><span class="ui-addon">h / week</span></div>
          <p class="ui-hint">${ro ? 'ToFill covers at most this many hours of open positions.' : 'Standard is 20 h; Towanda has 25 h.'}</p></div>
        ${ro ? '' : `<div class="ui-field"><span class="ui-label" id="p-active-l">Status</span>
          <div class="ui-switch-row"><span>Active (included in schedules)</span><button type="button" class="ui-switch" role="switch" aria-labelledby="p-active-l" aria-checked="${s.active}" data-switch="active"></button></div></div>`}
        <div class="ui-field app-form-grid--full"><label class="ui-label" for="p-notes">Notes <span class="ui-label__optional">(optional)</span></label><textarea class="ui-textarea" id="p-notes" name="notes" rows="3" maxlength="2000">${esc(s.notes)}</textarea></div>
        <p class="ui-hint ui-hint--error app-form-grid--full" id="p-error" hidden></p>
      </div>
      <footer class="ui-card__footer">
        <a class="ui-btn ui-btn--neutral" href="#/students">Cancel</a>
        <button class="ui-btn" type="submit">${isNew ? 'Add student' : 'Save changes'}</button>
      </footer>
    </form>`;

  const form = panel.querySelector('form');
  const sw = form.querySelector('[data-switch="active"]');
  sw?.addEventListener('click', () => sw.setAttribute('aria-checked', String(sw.getAttribute('aria-checked') !== 'true')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = form.querySelector('#p-error');
    const first = form.querySelector('#p-first');
    err.hidden = true;
    first.removeAttribute('aria-invalid');
    const data = Object.fromEntries(new FormData(form).entries());
    if (!data.firstName.trim()) {
      first.setAttribute('aria-invalid', 'true');
      err.textContent = 'First name is required.';
      err.hidden = false;
      first.focus();
      return;
    }
    const body = {
      firstName: data.firstName,
      lastName: data.lastName ?? '',
      notes: data.notes ?? '',
      weeklyCapMin: Math.round(Number(data.weeklyHours) * 2) * 30,
    };
    if (!ro) Object.assign(body, { email: data.email, phone: data.phone, studentId: data.studentId, active: sw.getAttribute('aria-checked') === 'true' });
    try {
      const res = await api(isNew ? '/students' : `/students/${s.id}`, { method: isNew ? 'POST' : 'PUT', body });
      await store.load();
      toast(isNew ? `${fullName(res.student)} added` : 'Changes saved');
      navigate(`#/students/${res.student.id}?tab=${isNew ? 'availability' : 'profile'}`);
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    }
  });
}

// ---------------------------------------------------------------------------

function availabilityTab(panel, s) {
  const { dayStart, dayEnd } = store.settings;
  const state = new Map([1, 2, 3, 4, 5].map((w) => [w, s.availability.filter((r) => r.weekday === w).map((r) => ({ ...r }))]));

  const draw = () => {
    panel.innerHTML = `
      <section class="ui-card">
        <header class="ui-card__header">
          <div><h2 class="ui-card__title">Weekly availability</h2>
          <p class="app-muted">When ${esc(s.firstName)} can work. Student hours are ${esc(formatRange(dayStart, dayEnd))}. The schedule only uses these times.</p></div>
        </header>
        <div class="ui-card__body">
          ${[1, 2, 3, 4, 5].map((w) => {
            const ranges = state.get(w);
            const on = ranges.length > 0;
            return `<div class="app-avail-day">
              <div class="ui-switch-row"><span class="app-strong" id="d${w}">${WEEKDAY_NAMES[w - 1]}</span>
                <button type="button" class="ui-switch" role="switch" aria-checked="${on}" aria-labelledby="d${w}" data-day="${w}"></button></div>
              <div class="app-stack app-stack--sm">
                ${on ? ranges.map((r, i) => `<div class="app-range">
                  ${timeSelect({ id: `s${w}-${i}`, name: 'start', value: r.start, from: dayStart, to: dayEnd - 30, label: `${WEEKDAY_NAMES[w - 1]} range ${i + 1} from` })}
                  <span class="app-muted">to</span>
                  ${timeSelect({ id: `e${w}-${i}`, name: 'end', value: r.end, from: dayStart + 30, to: dayEnd, label: `${WEEKDAY_NAMES[w - 1]} range ${i + 1} to` })}
                  <button type="button" class="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm" data-remove="${w}:${i}" aria-label="Remove ${WEEKDAY_NAMES[w - 1]} range ${i + 1}">${icon('x', { sm: true })}</button>
                  ${r.end <= r.start ? '<span class="ui-hint ui-hint--error">End must be after start</span>' : ''}
                </div>`).join('') : '<span class="app-muted">Not available</span>'}
                <div class="app-row">
                  ${on ? `<button type="button" class="ui-btn ui-btn--ghost ui-btn--sm" data-add="${w}">${icon('plus', { sm: true })}Add range</button>` : ''}
                  <button type="button" class="ui-btn ui-btn--ghost ui-btn--sm" data-full="${w}">All day</button>
                </div>
              </div>
            </div>`;
          }).join('')}
        </div>
        <footer class="ui-card__footer">
          <button type="button" class="ui-btn ui-btn--neutral" data-act="reset">Reset</button>
          <button type="button" class="ui-btn" data-act="save">Save availability</button>
        </footer>
      </section>`;
  };
  draw();

  panel.addEventListener('change', (e) => {
    const m = e.target.id.match(/^([se])(\d)-(\d+)$/);
    if (!m) return;
    const r = state.get(Number(m[2]))[Number(m[3])];
    r[m[1] === 's' ? 'start' : 'end'] = Number(e.target.value);
    const focusId = e.target.id;
    draw();
    panel.querySelector(`#${focusId}`)?.focus();
  });
  panel.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const refocus = (sel) => panel.querySelector(sel)?.focus();
    if (t.dataset.day) {
      const w = Number(t.dataset.day);
      state.set(w, state.get(w).length ? [] : [{ weekday: w, start: dayStart, end: dayEnd }]);
      draw();
      return refocus(`[data-day="${w}"]`);
    }
    if (t.dataset.full) {
      const w = Number(t.dataset.full);
      state.set(w, [{ weekday: w, start: dayStart, end: dayEnd }]);
      draw();
      return refocus(`[data-full="${w}"]`);
    }
    if (t.dataset.add) {
      const w = Number(t.dataset.add);
      const last = state.get(w).at(-1);
      const start = Math.min(dayEnd - 60, last ? last.end : dayStart);
      state.get(w).push({ weekday: w, start, end: Math.min(dayEnd, start + 60) });
      draw();
      return refocus(`[data-add="${w}"]`);
    }
    if (t.dataset.remove) {
      const [w, i] = t.dataset.remove.split(':').map(Number);
      state.get(w).splice(i, 1);
      draw();
      return refocus(`[data-day="${w}"]`);
    }
    if (t.dataset.act === 'reset') {
      for (const w of [1, 2, 3, 4, 5]) state.set(w, s.availability.filter((r) => r.weekday === w).map((r) => ({ ...r })));
      draw();
      return;
    }
    if (t.dataset.act === 'save') {
      const ranges = [...state.values()].flat();
      if (ranges.some((r) => r.end <= r.start)) return toast('Fix the ranges where the end is before the start.', 'danger');
      try {
        const res = await api(`/students/${s.id}/availability`, { method: 'PUT', body: { ranges } });
        s.availability = res.student.availability;
        await store.load();
        toast('Availability saved. Regenerate the week to apply it.');
      } catch (err) {
        showError(err);
      }
    }
  });
}

// ---------------------------------------------------------------------------

async function scheduleTab(panel, s, query) {
  const monday = mondayOf(isISODate(query.get('week')) ? query.get('week') : todayISO());
  const week = await api(`/weeks/${monday}`);
  const mine = week.assignments.filter((a) => a.studentId === s.id);
  const t = week.totals[s.id] || { scheduledMin: 0, absentMin: 0 };
  const today = todayISO();
  const columns = weekDates(monday).map((date) => {
    const info = week.dates.find((d) => d.date === date);
    return {
      today: date === today,
      className: info?.holiday ? 'is-weekend' : '',
      head: `<span class="ui-cal__dow">${WEEKDAYS[weekdayOf(date) - 1]}</span><span class="ui-cal__num">${Number(date.slice(8))}</span>`,
      events: mine.filter((a) => a.date === date).map((a) => {
        const task = store.task(a.taskId);
        return {
          start: a.start, end: a.end, tone: task?.tone || 'neutral',
          className: a.status === 'absent' ? 'app-event--absent' : '',
          title: `${esc(task?.name || '')}${a.status === 'absent' ? ' · absent' : ''}`,
        };
      }),
    };
  });
  const q = (w) => `#/students/${s.id}?tab=schedule&week=${w}`;

  panel.innerHTML = `
    <section class="ui-card">
      <header class="ui-card__header">
        ${weekNav({ label: formatWeekRange(monday), prevHref: q(addDays(monday, -7)), nextHref: q(addDays(monday, 7)), todayHref: q(mondayOf(today)) })}
        <div class="app-row">
          ${s.isPlaceholder ? '' : `<a class="ui-btn ui-btn--neutral ui-btn--sm" href="#/absences?student=${s.id}&date=${week.dates.find((d) => d.date >= today)?.date || monday}">Report absence</a>`}
        </div>
      </header>
      <div class="ui-card__body app-stack">
        <div><div class="ui-progress-label"><span>${hours(t.scheduledMin)} scheduled${t.absentMin ? ` · ${hours(t.absentMin)} absent` : ''}</span><span>of ${hours(s.weeklyCapMin)}</span></div>
        ${progress({ value: t.scheduledMin + t.absentMin, max: s.weeklyCapMin, label: 'Hours this week', tone: t.scheduledMin + t.absentMin >= s.weeklyCapMin ? 'success' : 'warning' })}</div>
        ${mine.length ? `<div class="ui-table-wrap app-clip">${calendar({ columns, settings: store.settings })}</div>` : emptyState({ title: 'No assignments this week', body: week.generated ? 'Nothing scheduled for this student.' : 'The week schedule has not been generated yet.' })}
      </div>
    </section>
    ${mine.length ? `<section class="ui-card">
      <header class="ui-card__header"><h2 class="ui-card__title">Assignments</h2></header>
      <div class="ui-card__body ui-table-wrap app-clip">
        <table class="ui-table">
          <thead><tr><th scope="col">Day</th><th scope="col">Time</th><th scope="col">Task</th><th scope="col" class="is-numeric">Hours</th></tr></thead>
          <tbody>${mine.map((a) => {
            const task = store.task(a.taskId);
            return `<tr><td class="app-nowrap">${esc(formatDateShort(a.date))}</td><td class="app-nowrap">${esc(formatRange(a.start, a.end))}</td>
              <td><span class="app-row">${dot(task?.tone || 'neutral')}${esc(task?.name || '')}${a.status === 'absent' ? ' <span class="ui-badge ui-badge--soft ui-badge--sm tone-neutral">Absent</span>' : ''}</span></td>
              <td class="is-numeric">${hours(a.end - a.start)}</td></tr>`;
          }).join('')}</tbody>
        </table>
      </div>
    </section>` : ''}`;
}

// ---------------------------------------------------------------------------

async function absencesTab(panel, s) {
  const { absences } = await api(`/absences?studentId=${s.id}`);
  panel.innerHTML = `
    <section class="ui-card">
      <header class="ui-card__header"><h2 class="ui-card__title">Reported absences</h2>
        <a class="ui-btn ui-btn--sm" href="#/absences?student=${s.id}">${icon('plus', { sm: true })}Report absence</a></header>
      <div class="ui-card__body ${absences.length ? 'ui-table-wrap app-clip' : ''}">
        ${absences.length ? `<table class="ui-table">
          <thead><tr><th scope="col">Date</th><th scope="col">Time</th><th scope="col">Reason</th><th scope="col">Status</th><th scope="col" class="is-actions"><span class="ui-sr-only">Actions</span></th></tr></thead>
          <tbody>${absences.map((a) => `<tr>
            <td class="app-nowrap">${esc(formatDateLong(a.date))}</td>
            <td class="app-nowrap">${esc(formatRange(a.start, a.end))}</td>
            <td>${esc(a.reason) || '<span class="app-muted">—</span>'}</td>
            <td>${a.resolution === 'pending' ? '<span class="ui-status tone-warning">Needs cover</span>' : '<span class="ui-status tone-success">Handled</span>'}</td>
            <td class="is-actions"><a class="ui-btn ui-btn--ghost ui-btn--sm" href="#/absences?id=${a.id}">Open</a></td>
          </tr>`).join('')}</tbody>
        </table>` : emptyState({ title: 'No absences reported', iconName: 'check' })}
      </div>
    </section>`;
}
