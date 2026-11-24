// Day view: one column per task position, like the office spreadsheet.
import { api, store } from '../api.js';
import { esc, icon, fullName, modal, confirmDialog, toast, showError, withConfirm, timeSelect, emptyState } from '../ui.js';
import { addDays, mondayOf, todayISO, workingDay, weekdayOf, formatDateLong, isISODate, formatRange } from '../../shared/time.js';
import { calendar, dot, alertHtml } from './common.js';

/** Spread overlapping items into lanes (interval partitioning). */
function lanes(items, minLanes) {
  const out = Array.from({ length: Math.max(1, minLanes) }, () => []);
  for (const it of [...items].sort((a, b) => a.start - b.start || a.end - b.end)) {
    let lane = out.find((l) => !l.some((x) => x.start < it.end && it.start < x.end));
    if (!lane) out.push((lane = []));
    lane.push(it);
  }
  return out;
}

export async function render({ root, parts, rerender }) {
  const date = workingDay(isISODate(parts[1]) ? parts[1] : todayISO());
  const monday = mondayOf(date);
  const week = await api(`/weeks/${monday}`);
  const info = week.dates.find((d) => d.date === date);
  const settings = store.settings;
  const today = workingDay(todayISO());
  const prev = weekdayOf(date) === 1 ? addDays(date, -3) : addDays(date, -1);
  const next = weekdayOf(date) === 5 ? addDays(date, 3) : addDays(date, 1);
  const dayAssignments = week.assignments.filter((a) => a.date === date);
  const dayGaps = week.gaps.filter((g) => g.date === date && !g.daily);
  const dailyGaps = week.gaps.filter((g) => g.date === date && g.daily);

  const admin = store.isAdmin;
  const me = store.me.studentId;
  const columns = [];
  for (const t of store.activeTasks) {
    const items = [
      ...dayAssignments.filter((a) => a.taskId === t.id).map((a) => ({ ...a, kind: 'a' })),
      ...dayGaps.filter((g) => g.taskId === t.id).map((g) => ({ ...g, kind: 'gap' })),
    ];
    const minLanes = t.isOverflow ? Math.min(t.maxPerSlot, 2) : 1;
    lanes(items, minLanes).forEach((lane, i) => {
      columns.push({
        head: `<span class="app-cal-head-label">${i === 0 ? `${dot(t.tone)}${esc(t.name)}` : `<span class="ui-sr-only">${esc(t.name)} </span>&nbsp;`}</span>`,
        className: admin ? 'app-cal-lane' : '',
        attrs: `data-task="${t.id}" aria-label="${esc(t.name)}"`,
        events: lane.map((it) => {
          if (it.kind === 'gap') {
            return { start: it.start, end: it.end, tone: 'danger', className: 'app-event--gap', title: 'Uncovered', tag: admin ? 'button' : 'div', attrs: `data-gap="${t.id}" data-start="${it.start}" data-end="${it.end}" aria-label="Uncovered ${esc(t.name)} ${esc(formatRange(it.start, it.end))}, add someone"` };
          }
          const s = store.student(it.studentId);
          const absent = it.status === 'absent';
          return {
            start: it.start,
            end: it.end,
            tone: s?.isPlaceholder ? 'danger' : t.tone,
            title: `${esc(fullName(s))}${absent ? ' · absent' : ''}`,
            tag: admin ? 'button' : 'div',
            className: [absent ? 'app-event--absent' : '', !admin && it.studentId === me ? 'app-event--mine' : ''].filter(Boolean).join(' '),
            attrs: `data-id="${it.id}" aria-label="${esc(fullName(s))}, ${esc(t.name)}, ${esc(formatRange(it.start, it.end))}${absent ? ', absent' : ''}"`,
          };
        }),
      });
    });
  }

  root.innerHTML = `
    <div class="ui-page-header">
      <div><h1 class="ui-page-title" tabindex="-1">Day schedule</h1><p class="app-secondary">${esc(formatDateLong(date))}</p></div>
      <div class="app-row">
        ${!admin ? '' : info?.holiday
          ? `<button class="ui-btn ui-btn--neutral" data-act="reopen">Reopen office</button>`
          : `<button class="ui-btn ui-btn--neutral" data-act="close">Mark office closed</button>
             <button class="ui-btn" data-act="add">${icon('plus', { sm: true })}Add assignment</button>`}
      </div>
    </div>
    ${dailyGaps.length ? alertHtml({ tone: 'warning', title: 'Daily requirement not met', body: dailyGaps.map((g) => `${esc(store.task(g.taskId)?.name || '')}: ${Math.round(g.minutes / 6) / 10} h still needed today.`).join(' ') }) : ''}
    <section class="ui-card">
      <header class="ui-card__header">
        <div class="app-row">
          <a class="ui-btn ui-btn--neutral ui-btn--sm" href="#/day/${today}">Today</a>
          <a class="ui-btn ui-btn--neutral ui-btn--sm ui-btn--icon" href="#/day/${prev}" aria-label="Previous day">${icon('left', { sm: true })}</a>
          <a class="ui-btn ui-btn--neutral ui-btn--sm ui-btn--icon" href="#/day/${next}" aria-label="Next day">${icon('right', { sm: true })}</a>
          <h2 class="ui-card__title">${esc(formatDateLong(date))}</h2>
        </div>
        <a class="ui-link" href="#/week/${monday}">Week view</a>
      </header>
      <div class="ui-card__body ui-table-wrap app-clip">
        ${info?.holiday
          ? emptyState({ title: `Office closed · ${info.holiday}`, body: 'No student shifts are scheduled on this day.' })
          : !dayAssignments.length && !dayGaps.length
            ? emptyState({ title: 'Nothing scheduled', body: admin ? 'Generate the week schedule first, or add assignments by hand.' : 'The coordinator hasn’t published this day yet.', action: admin ? `<a class="ui-btn" href="#/week/${monday}">Go to week</a>` : '' })
            : calendar({ columns, settings })}
      </div>
      ${info?.holiday || !admin ? '' : `<footer class="ui-card__footer"><p class="app-muted">Click an empty spot in a column to add someone there. Click a name to change or remove it.</p></footer>`}
    </section>`;

  root.addEventListener('click', async (e) => {
    if (!admin) return;
    try {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'add') return (await editAssignment({ date })) && rerender();
      if (act === 'close') {
        const label = await modal({
          title: 'Mark office closed',
          body: `<div class="ui-field"><label class="ui-label" for="h-label">Reason</label><input class="ui-input" id="h-label" name="label" value="Holiday" maxlength="80"></div>
                 <p class="ui-hint">All shifts on ${esc(formatDateLong(date))} are removed.</p>`,
          actions: [{ label: 'Cancel', value: '', className: 'ui-btn--neutral' }, { label: 'Mark closed', value: 'ok', submit: true }],
        });
        if (!label) return;
        await api('/holidays', { method: 'POST', body: { date, label: label.data.label } });
        toast('Office marked closed');
        return rerender();
      }
      if (act === 'reopen') {
        await api(`/holidays/${date}`, { method: 'DELETE' });
        toast('Office reopened. Regenerate the week to schedule this day.');
        return rerender();
      }
      const ev = e.target.closest('[data-id]');
      if (ev) {
        const a = dayAssignments.find((x) => x.id === Number(ev.dataset.id));
        return (await editAssignment({ date, assignment: a })) && rerender();
      }
      const gap = e.target.closest('[data-gap]');
      if (gap) {
        return (await editAssignment({ date, taskId: Number(gap.dataset.gap), start: Number(gap.dataset.start), end: Number(gap.dataset.end) })) && rerender();
      }
      const col = e.target.closest('.app-cal-lane');
      if (col && e.target === col) {
        const rect = col.getBoundingClientRect();
        const hourH = col.offsetHeight / ((settings.dayEnd - settings.dayStart) / 60);
        const raw = settings.dayStart + ((e.clientY - rect.top) / hourH) * 60;
        const start = Math.min(settings.dayEnd - 60, Math.max(settings.dayStart, Math.floor(raw / 30) * 30));
        return (await editAssignment({ date, taskId: Number(col.dataset.task), start, end: start + 60 })) && rerender();
      }
    } catch (err) {
      showError(err);
    }
  });
}

/** Add or edit one assignment. Resolves true when something was saved. */
export async function editAssignment({ date, assignment, taskId, start, end }) {
  const settings = store.settings;
  if (assignment?.status === 'absent') {
    await modal({
      title: 'Absent time',
      body: `<p class="app-secondary">${esc(fullName(store.student(assignment.studentId)))} reported an absence for ${esc(formatRange(assignment.start, assignment.end))}. Cover it from the absence.</p>`,
      actions: [{ label: 'Close', value: '', className: 'ui-btn--neutral' }],
      onReady: (dialog) => {
        const footer = dialog.querySelector('.ui-modal__footer');
        footer.insertAdjacentHTML('beforeend', `<a class="ui-btn" href="#/absences?id=${assignment.absenceId}">Open absence</a>`);
        footer.querySelector('a').addEventListener('click', () => dialog.close());
      },
    });
    return false;
  }
  const a = assignment || { studentId: '', taskId: taskId ?? store.activeTasks[0]?.id, start: start ?? settings.dayStart, end: end ?? settings.dayStart + 60 };
  const people = [...store.activeStudents, store.placeholder].filter(Boolean);
  const result = await modal({
    title: assignment ? 'Edit assignment' : 'Add assignment',
    body: `<div class="app-stack">
      <p class="app-secondary">${esc(formatDateLong(date))}</p>
      <div class="ui-field"><label class="ui-label" for="as-student">Student</label>
        <select class="ui-select" id="as-student" name="studentId" required>
          <option value="">Choose a student</option>
          ${people.map((s) => `<option value="${s.id}"${s.id === a.studentId ? ' selected' : ''}>${esc(fullName(s))}</option>`).join('')}
        </select></div>
      <div class="ui-field"><label class="ui-label" for="as-task">Task</label>
        <select class="ui-select" id="as-task" name="taskId">${store.activeTasks.map((t) => `<option value="${t.id}"${t.id === a.taskId ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
      <div class="app-form-grid">
        <div class="ui-field"><label class="ui-label" for="as-start">From</label>${timeSelect({ id: 'as-start', name: 'start', value: a.start, from: settings.dayStart, to: settings.dayEnd - 30 })}</div>
        <div class="ui-field"><label class="ui-label" for="as-end">To</label>${timeSelect({ id: 'as-end', name: 'end', value: a.end, from: settings.dayStart + 30, to: settings.dayEnd })}</div>
      </div>
      ${assignment ? `<p class="ui-hint">Saving marks this as a manual assignment; regenerating the week keeps it.</p>` : ''}
    </div>`,
    actions: [
      ...(assignment ? [{ label: 'Remove', value: 'delete', className: 'ui-btn--danger-soft' }] : []),
      { label: 'Cancel', value: '', className: 'ui-btn--neutral' },
      { label: 'Save', value: 'save', submit: true },
    ],
  });
  if (!result) return false;
  if (result === 'delete') {
    const ok = await confirmDialog({ title: 'Remove assignment?', message: 'This time slot will be left open.', confirmLabel: 'Remove', danger: true });
    if (!ok) return false;
    await api(`/assignments/${assignment.id}`, { method: 'DELETE' });
    toast('Assignment removed');
    return true;
  }
  const body = {
    date,
    studentId: Number(result.data.studentId),
    taskId: Number(result.data.taskId),
    start: Number(result.data.start),
    end: Number(result.data.end),
  };
  if (body.end <= body.start) {
    toast('End time must be after start time.', 'danger');
    return false;
  }
  const saved = await withConfirm((force) =>
    api(assignment ? `/assignments/${assignment.id}` : '/assignments', { method: assignment ? 'PUT' : 'POST', body: { ...body, force } }),
  );
  if (!saved) return false;
  toast(assignment ? 'Assignment updated' : 'Assignment added');
  return true;
}
