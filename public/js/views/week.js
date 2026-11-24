// Week view: whole team, by student or by task.
import { api, store } from '../api.js';
import { esc, icon, fullName, hours, modal, confirmDialog, toast, showError, progress, emptyState } from '../ui.js';
import { addDays, mondayOf, todayISO, formatWeekRange, formatDateShort, isISODate, WEEKDAYS, formatRange } from '../../shared/time.js';
import { segment, gapSegment, personCell, weekNav, alertHtml, statCard, dot } from './common.js';

export async function render({ root, parts, query, rerender, setQuery }) {
  const monday = mondayOf(isISODate(parts[1]) ? parts[1] : todayISO());
  const mode = query.get('view') === 'task' ? 'task' : 'student';
  const week = await api(`/weeks/${monday}`);
  // Result of the last action on this week, shown once.
  let lastResult = null;
  try {
    lastResult = sessionStorage.getItem(`gen:${monday}`);
    sessionStorage.removeItem(`gen:${monday}`);
  } catch {
    // storage unavailable
  }
  const real = store.activeStudents;
  const ph = store.placeholder;
  const tofillMin = ph ? week.totals[ph.id]?.scheduledMin || 0 : 0;
  const scheduledMin = real.reduce((n, s) => n + (week.totals[s.id]?.scheduledMin || 0), 0);
  const capMin = real.reduce((n, s) => n + s.weeklyCapMin, 0);
  const gapMin = week.gaps.reduce((n, g) => n + (g.daily ? g.minutes : g.end - g.start), 0);
  const pendingAbs = week.absences.filter((a) => a.resolution === 'pending').length;
  const workDates = week.dates.filter((d) => !d.holiday);
  const underCap = real.filter((s) => (week.totals[s.id]?.scheduledMin || 0) + (week.totals[s.id]?.absentMin || 0) < s.weeklyCapMin);
  const admin = store.isAdmin;

  root.innerHTML = `
    <div class="ui-page-header">
      <div><h1 class="ui-page-title" tabindex="-1">Week schedule</h1><p class="app-secondary">Monday to Friday, student hours ${esc(formatRange(store.settings.dayStart, store.settings.dayEnd))}</p></div>
      ${admin ? `<div class="app-row">
        ${week.generated ? `<button class="ui-btn ui-btn--neutral" data-act="copy">${icon('copy', { sm: true })}Copy previous week</button>` : ''}
        ${tofillMin ? `<button class="ui-btn ui-btn--soft tone-warning" data-act="replace">${icon('swap', { sm: true })}Replace ToFill</button>` : ''}
        <button class="ui-btn" data-act="generate">${icon('spark', { sm: true })}${week.generated ? 'Regenerate' : 'Generate schedule'}</button>
      </div>` : `<a class="ui-btn ui-btn--neutral" href="#/students/${store.me.studentId}?tab=schedule&week=${monday}">${icon('clock', { sm: true })}My schedule</a>`}
    </div>

    ${admin && week.generated ? `<div class="ui-grid">
      ${statCard({ label: 'Student hours scheduled', value: hours(scheduledMin), meta: `of ${hours(capMin)} available`, tone: 'primary', iconName: 'clock' })}
      ${statCard({ label: 'ToFill hours', value: hours(tofillMin), meta: tofillMin ? 'Open positions to hire or cover' : 'No open positions', tone: tofillMin ? 'warning' : 'success', iconName: 'users' })}
      ${statCard({ label: 'Uncovered', value: hours(gapMin), meta: gapMin ? 'Required positions with nobody' : 'Every required position covered', tone: gapMin ? 'danger' : 'success', iconName: 'alert' })}
      ${statCard({ label: 'Absences this week', value: String(week.absences.length), meta: pendingAbs ? `<a class="ui-link" href="#/absences?week=${monday}">${pendingAbs} need a decision</a>` : 'All handled', tone: pendingAbs ? 'warning' : 'info', iconName: 'list' })}
    </div>` : ''}

    ${lastResult ? `<div class="ui-alert tone-success" role="status"><span class="ui-alert__icon" aria-hidden="true">${icon('check', { sm: true })}</span><div class="ui-alert__content"><p class="ui-alert__body">${esc(lastResult)}</p></div><button class="ui-alert__close" data-act="dismiss" aria-label="Dismiss">${icon('x', { sm: true })}</button></div>` : ''}
    ${admin && week.gaps.length ? alertHtml({
      tone: 'danger',
      title: `${week.gaps.length} uncovered ${week.gaps.length === 1 ? 'position' : 'positions'}`,
      body: `<ul class="app-gap-list">${week.gaps.slice(0, 8).map((g) => `<li>${esc(formatDateShort(g.date))} · ${g.daily ? `${hours(g.minutes)} missing` : esc(formatRange(g.start, g.end))} · ${esc(store.task(g.taskId)?.name || '')}</li>`).join('')}${week.gaps.length > 8 ? `<li>and ${week.gaps.length - 8} more</li>` : ''}</ul>`,
    }) : ''}
    ${admin && week.generated && underCap.length ? alertHtml({
      tone: 'warning',
      title: 'Below weekly hours',
      body: underCap.map((s) => `${esc(fullName(s))}: ${hours((week.totals[s.id]?.scheduledMin || 0) + (week.totals[s.id]?.absentMin || 0))} of ${hours(s.weeklyCapMin)}`).join(' · ') + `. Check their availability${workDates.length < 5 ? ', or regenerate to spread hours over the open days' : ''}.`,
    }) : ''}

    <section class="ui-card">
      <header class="ui-card__header">
        ${weekNav({
          label: formatWeekRange(monday),
          prevHref: `#/week/${addDays(monday, -7)}${mode === 'task' ? '?view=task' : ''}`,
          nextHref: `#/week/${addDays(monday, 7)}${mode === 'task' ? '?view=task' : ''}`,
          todayHref: `#/week${mode === 'task' ? '?view=task' : ''}`,
        })}
        <div class="ui-segmented ui-segmented--sm" role="group" aria-label="Group schedule by">
          <button type="button" data-mode="student" aria-pressed="${mode === 'student'}">By student</button>
          <button type="button" data-mode="task" aria-pressed="${mode === 'task'}">By task</button>
        </div>
      </header>
      <div class="ui-card__body ui-table-wrap app-clip">
        ${week.generated || workDates.length < 5
          ? (mode === 'student' ? byStudent(week, monday) : byTask(week, monday))
          : admin ? emptyState({
            title: 'No schedule for this week yet',
            body: 'Generate it from each student’s availability, or copy the previous week.',
            action: `<div class="app-row"><button class="ui-btn ui-btn--neutral" data-act="copy">${icon('copy', { sm: true })}Copy previous week</button><button class="ui-btn" data-act="generate">${icon('spark', { sm: true })}Generate schedule</button></div>`,
          }) : emptyState({ title: 'No schedule for this week yet', body: 'The coordinator hasn’t published this week. Check back later.' })}
      </div>
    </section>`;

  root.addEventListener('click', async (e) => {
    const modeBtn = e.target.closest('[data-mode]');
    if (modeBtn) return setQuery({ view: modeBtn.dataset.mode === 'task' ? 'task' : null });
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act || (!admin && act !== 'dismiss')) return;
    try {
      if (act === 'dismiss') return e.target.closest('.ui-alert').remove();
      if (act === 'generate') await generate(week, monday);
      if (act === 'copy') await copyPrevious(week, monday);
      if (act === 'replace') await replaceToFill(week, monday);
      rerender();
    } catch (err) {
      showError(err);
    }
  });
}

function dayHeader(d) {
  return `<div class="app-day-head"><a href="#/day/${d.date}">${WEEKDAYS[d.weekday - 1]}</a><span class="app-muted">${esc(formatDateShort(d.date).split(', ')[1])}</span>${d.holiday ? `<span class="ui-badge ui-badge--soft ui-badge--sm tone-neutral">${esc(d.holiday)}</span>` : ''}</div>`;
}

function byStudent(week, monday) {
  const ph = store.placeholder;
  const rows = [...store.activeStudents];
  if (ph && week.assignments.some((a) => a.studentId === ph.id)) rows.push(ph);
  return `<table class="ui-table app-table-wide">
    <thead><tr><th scope="col" class="app-col-name">Student</th>${week.dates.map((d) => `<th scope="col">${dayHeader(d)}</th>`).join('')}<th scope="col" class="app-col-hours">Hours</th></tr></thead>
    <tbody>${rows.map((s) => {
      const t = week.totals[s.id] || { scheduledMin: 0, absentMin: 0 };
      const cells = week.dates.map((d) => {
        if (d.holiday) return '<td><span class="app-muted">Closed</span></td>';
        const mine = week.assignments.filter((a) => a.studentId === s.id && a.date === d.date);
        return `<td>${mine.length ? `<div class="app-segs">${mine.map((a) => segment(a, { week: monday })).join('')}</div>` : '<span class="app-muted">—</span>'}</td>`;
      }).join('');
      const worked = t.scheduledMin;
      const tone = s.isPlaceholder ? 'warning' : worked + t.absentMin >= s.weeklyCapMin ? 'success' : 'warning';
      return `<tr${s.isPlaceholder ? ' class="app-row-tofill"' : ''}>
        <th scope="row">${personCell(s, { week: monday, meta: s.isPlaceholder ? 'Open positions' : '' })}</th>
        ${cells}
        <td class="app-col-hours"><div class="ui-progress-label"><span>${hours(worked)}</span><span>${s.isPlaceholder ? `max ${hours(s.weeklyCapMin)}` : `of ${hours(s.weeklyCapMin)}`}</span></div>
          ${progress({ value: worked, max: s.weeklyCapMin, label: `${fullName(s)} hours`, tone })}
          ${t.absentMin ? `<span class="app-muted">${hours(t.absentMin)} absent</span>` : ''}</td>
      </tr>`;
    }).join('')}</tbody>
  </table>`;
}

function byTask(week, monday) {
  return `<table class="ui-table app-table-wide">
    <thead><tr><th scope="col" class="app-col-name">Task</th>${week.dates.map((d) => `<th scope="col">${dayHeader(d)}</th>`).join('')}</tr></thead>
    <tbody>${store.activeTasks.map((t) => {
      const cells = week.dates.map((d) => {
        if (d.holiday) return '<td><span class="app-muted">Closed</span></td>';
        const items = week.assignments.filter((a) => a.taskId === t.id && a.date === d.date);
        const gaps = week.gaps.filter((g) => g.taskId === t.id && g.date === d.date);
        const html = [...items.map((a) => segment(a, { label: 'student', week: monday })), ...gaps.map(gapSegment)].join('');
        return `<td>${html ? `<div class="app-segs">${html}</div>` : `<span class="app-muted">${t.autoAssign ? '—' : 'Manual only'}</span>`}</td>`;
      }).join('');
      return `<tr><th scope="row"><span class="app-row">${dot(t.tone)}<span class="app-strong">${esc(t.name)}</span></span></th>${cells}</tr>`;
    }).join('')}</tbody>
  </table>`;
}

async function generate(week, monday) {
  if (week.generated) {
    const ok = await confirmDialog({
      title: 'Regenerate this week?',
      message: 'Automatic assignments are rebuilt from current availability. Manual edits, absences and their replacements are kept.',
      confirmLabel: 'Regenerate',
    });
    if (!ok) return;
  }
  const res = await api(`/weeks/${monday}/generate`, { method: 'POST' });
  const s = res.summary;
  const parts = [`Schedule generated for ${formatWeekRange(monday)}.`];
  if (s.toFillMinutes) parts.push(`ToFill holds ${hours(s.toFillMinutes)}.`);
  if (s.underCap.length) parts.push(`${s.underCap.length} student(s) below their weekly hours.`);
  if (s.kept) parts.push(`${s.kept} manual or absence entries kept.`);
  remember(monday, parts.join(' '));
  toast('Schedule generated');
}

async function copyPrevious(week, monday) {
  const ok = await confirmDialog({
    title: 'Copy the previous week?',
    message: `Assignments from ${formatWeekRange(addDays(monday, -7))} are copied into this week. Automatic assignments already here are replaced; manual edits and absences are kept. Entries that no longer fit availability are skipped.`,
    confirmLabel: 'Copy week',
  });
  if (!ok) return;
  const res = await api(`/weeks/${monday}/copy-previous`, { method: 'POST' });
  remember(monday, `Copied ${res.summary.copied} assignments from the previous week${res.summary.skipped ? `, skipped ${res.summary.skipped} that no longer fit` : ''}.`);
  toast('Week copied');
}

async function replaceToFill(week, monday) {
  const ph = store.placeholder;
  const pieces = week.assignments.filter((a) => a.studentId === ph.id && a.status === 'scheduled');
  const options = store.activeStudents
    .map((s) => {
      const used = (week.totals[s.id]?.scheduledMin || 0) + (week.totals[s.id]?.absentMin || 0);
      return `<option value="${s.id}">${esc(fullName(s))} — ${hours(Math.max(0, s.weeklyCapMin - used))} left</option>`;
    })
    .join('');
  const result = await modal({
    title: 'Replace ToFill with a student',
    wide: true,
    body: `<div class="app-stack">
      <p class="app-secondary">Choose who covers these open positions. Only the times that fit the student’s availability and weekly hours are moved. New student? <a class="ui-link" href="#/students/new">Add them first</a>.</p>
      <div class="ui-field"><label class="ui-label" for="rt-student">Student</label><select class="ui-select" id="rt-student" name="studentId" required>${options}</select></div>
      <fieldset class="ui-fieldset"><legend class="ui-label">ToFill positions</legend>
        <div class="app-stack app-stack--sm">${pieces.map((a) => `<label class="ui-check"><input type="checkbox" name="a${a.id}" value="${a.id}" checked> ${esc(formatDateShort(a.date))} · ${esc(formatRange(a.start, a.end))} · ${esc(store.task(a.taskId)?.name || '')}</label>`).join('')}</div>
      </fieldset>
    </div>`,
    actions: [
      { label: 'Cancel', value: '', className: 'ui-btn--neutral' },
      { label: 'Replace', value: 'replace', submit: true },
    ],
  });
  if (!result) return;
  const ids = Object.entries(result.data).filter(([k]) => k.startsWith('a')).map(([, v]) => Number(v));
  if (!ids.length) return toast('No positions selected', 'warning');
  const res = await api(`/weeks/${monday}/replace-tofill`, { method: 'POST', body: { studentId: Number(result.data.studentId), assignmentIds: ids } });
  const moved = res.summary.moved.length;
  const left = res.summary.notMoved.length;
  const name = fullName(store.student(Number(result.data.studentId)));
  remember(monday, `${name} now covers ${moved} ToFill ${moved === 1 ? 'position' : 'positions'}.${left ? ` ${left} did not fit their availability, schedule or weekly hours.` : ''}`);
  toast(moved ? 'ToFill replaced' : 'Nothing could be moved', moved ? 'success' : 'warning');
}

function remember(monday, message) {
  try {
    sessionStorage.setItem(`gen:${monday}`, message);
  } catch {
    // storage unavailable; the toast still confirms the action
  }
}
