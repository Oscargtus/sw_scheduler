// Absences: report, review and cover.
import { api, store } from '../api.js';
import { esc, icon, fullName, hours, toast, showError, confirmDialog, withConfirm, timeSelect, emptyState } from '../ui.js';
import { addDays, mondayOf, todayISO, workingDay, isISODate, weekdayOf, formatWeekRange, formatDateLong, formatRange } from '../../shared/time.js';
import { dot, weekNav, studentLink } from './common.js';

export async function render({ root, query, setQuery, rerender }) {
  const selectedId = Number(query.get('id')) || null;
  let detail = null;
  if (selectedId) {
    try {
      detail = (await api(`/absences/${selectedId}`)).absence;
    } catch {
      detail = null;
    }
  }
  const monday = mondayOf(isISODate(query.get('week')) ? query.get('week') : detail?.date || todayISO());
  const { absences } = await api(`/absences?from=${monday}&to=${addDays(monday, 4)}`);
  const preStudent = Number(query.get('student')) || '';
  const preDate = isISODate(query.get('date')) ? query.get('date') : workingDay(todayISO());
  const { dayStart, dayEnd } = store.settings;
  const q = (w) => `#/absences?week=${w}`;

  root.innerHTML = `
    <div class="ui-page-header">
      <div><h1 class="ui-page-title" tabindex="-1">${store.isAdmin ? 'Absences' : 'My absences'}</h1><p class="app-secondary">${store.isAdmin
        ? 'Students report the days or hours they can’t come in. Their shifts are marked absent so someone else can cover.'
        : 'Let the office know when you can’t come in. The coordinator will find someone to cover your shift.'}</p></div>
    </div>
    ${detail ? detailCard(detail) : ''}
    <div class="ui-grid" style="--ui-grid-min: 340px">
      <form class="ui-card" id="report" novalidate>
        <header class="ui-card__header"><h2 class="ui-card__title">Report an absence</h2></header>
        <div class="ui-card__body app-stack">
          ${store.isAdmin ? `<div class="ui-field"><label class="ui-label" for="ab-student">Student</label>
            <select class="ui-select" id="ab-student" name="studentId" required>
              <option value="">Choose a student</option>
              ${store.activeStudents.map((s) => `<option value="${s.id}"${s.id === preStudent ? ' selected' : ''}>${esc(fullName(s))}</option>`).join('')}
            </select></div>` : `<input type="hidden" name="studentId" value="${store.me.studentId}"><p class="app-secondary">Reporting for <span class="app-strong">${esc(fullName(store.student(store.me.studentId)))}</span></p>`}
          <div class="ui-field"><label class="ui-label" for="ab-date">Date</label><input class="ui-input" id="ab-date" name="date" type="date" value="${preDate}"${store.isAdmin ? '' : ` min="${todayISO()}"`} required></div>
          <label class="ui-check"><input type="checkbox" name="fullDay" id="ab-full" checked> Whole day</label>
          <div class="app-form-grid" id="ab-times" hidden>
            <div class="ui-field"><label class="ui-label" for="ab-start">From</label>${timeSelect({ id: 'ab-start', name: 'start', value: dayStart, from: dayStart, to: dayEnd - 30 })}</div>
            <div class="ui-field"><label class="ui-label" for="ab-end">To</label>${timeSelect({ id: 'ab-end', name: 'end', value: dayEnd, from: dayStart + 30, to: dayEnd })}</div>
          </div>
          <div class="ui-field"><label class="ui-label" for="ab-reason">Reason <span class="ui-label__optional">(optional)</span></label><textarea class="ui-textarea" id="ab-reason" name="reason" rows="2" maxlength="500"></textarea></div>
          <p class="ui-hint ui-hint--error" id="ab-error" hidden></p>
        </div>
        <footer class="ui-card__footer"><button class="ui-btn" type="submit">Report absence</button></footer>
      </form>

      <section class="ui-card">
        <header class="ui-card__header">${weekNav({ label: formatWeekRange(monday), prevHref: q(addDays(monday, -7)), nextHref: q(addDays(monday, 7)), todayHref: '#/absences' })}</header>
        <div class="ui-card__body">
          ${absences.length ? `<ul class="ui-list">${absences.map((a) => `<li class="ui-list__item">
              <div class="ui-list__main">
                <span class="ui-list__title">${esc(fullName(store.student(a.studentId)))}</span>
                <span class="ui-list__meta">${esc(formatDateLong(a.date))} · ${a.end - a.start >= dayEnd - dayStart ? 'Whole day' : esc(formatRange(a.start, a.end))}${a.reason ? ` · ${esc(a.reason)}` : ''}</span>
              </div>
              ${a.resolution === 'pending' ? '<span class="ui-status tone-warning">Needs cover</span>' : '<span class="ui-status tone-success">Handled</span>'}
              <a class="ui-btn ui-btn--ghost ui-btn--sm" href="#/absences?id=${a.id}&week=${monday}"${a.id === selectedId ? ' aria-current="true"' : ''}>Review</a>
            </li>`).join('')}</ul>` : emptyState({ title: 'No absences this week', iconName: 'check' })}
        </div>
      </section>
    </div>`;

  const form = root.querySelector('#report');
  const full = form.querySelector('#ab-full');
  full.addEventListener('change', () => { form.querySelector('#ab-times').hidden = full.checked; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = form.querySelector('#ab-error');
    err.hidden = true;
    const data = Object.fromEntries(new FormData(form).entries());
    const fail = (msg, field) => {
      err.textContent = msg;
      err.hidden = false;
      if (field) { field.setAttribute('aria-invalid', 'true'); field.focus(); }
    };
    form.querySelectorAll('[aria-invalid]').forEach((f) => f.removeAttribute('aria-invalid'));
    if (!data.studentId) return fail('Choose a student.', form.querySelector('#ab-student'));
    if (!isISODate(data.date)) return fail('Choose a date.', form.querySelector('#ab-date'));
    if (weekdayOf(data.date) > 5) return fail('Choose a weekday (Monday to Friday).', form.querySelector('#ab-date'));
    const start = full.checked ? dayStart : Number(data.start);
    const end = full.checked ? dayEnd : Number(data.end);
    if (end <= start) return fail('End time must be after start time.', form.querySelector('#ab-end'));
    try {
      const res = await api('/absences', { method: 'POST', body: { studentId: Number(data.studentId), date: data.date, start, end, reason: data.reason } });
      toast('Absence reported');
      setQuery({ id: res.absence.id, week: mondayOf(data.date), student: null, date: null });
    } catch (ex) {
      fail(ex.message);
    }
  });

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cover]');
    if (!b || (!store.isAdmin && b.dataset.cover !== 'delete')) return;
    const pieceId = Number(b.dataset.piece);
    const action = b.dataset.cover;
    try {
      if (action === 'delete') {
        const ok = store.isAdmin
          ? await confirmDialog({ title: 'Delete this absence?', message: 'The student’s shifts go back to normal and any replacements are removed.', confirmLabel: 'Delete absence', danger: true })
          : await confirmDialog({ title: 'Cancel this absence?', message: 'Your shifts go back on the schedule as before.', confirmLabel: 'Cancel absence', cancelLabel: 'Keep it', danger: true });
        if (!ok) return;
        await api(`/absences/${detail.id}`, { method: 'DELETE' });
        toast(store.isAdmin ? 'Absence deleted' : 'Absence cancelled');
        return setQuery({ id: null });
      }
      const body = { assignmentId: pieceId, action };
      if (action === 'replace') {
        const sel = root.querySelector(`#rep-${pieceId}`);
        if (!sel.value) return toast('Choose who covers this time.', 'warning');
        body.studentId = Number(sel.value);
      }
      const done = await withConfirm((force) => api(`/absences/${detail.id}/resolve`, { method: 'POST', body: { ...body, force } }));
      if (!done) return;
      toast(action === 'replace' ? 'Replacement assigned' : action === 'tofill' ? 'Assigned to ToFill' : action === 'uncovered' ? 'Left uncovered' : 'Decision cleared');
      rerender();
    } catch (err) {
      showError(err);
    }
  });
}

function detailCard(a) {
  const s = store.student(a.studentId);
  const { dayStart, dayEnd } = store.settings;
  const admin = store.isAdmin;
  const canCancel = admin || (a.resolution === 'pending' && a.date >= todayISO());
  const pieceRow = (p) => {
    const task = store.task(p.taskId);
    const when = `<span class="app-row">${dot(task?.tone || 'neutral')}<span class="app-strong">${esc(formatRange(p.start, p.end))}</span><span class="app-secondary">${esc(task?.name || '')}</span></span>`;
    if (!admin) {
      const label = !p.coverStatus ? ['warning', 'Waiting for cover'] : p.coverStatus === 'uncovered' ? ['neutral', 'Not covered'] : ['success', 'Covered'];
      return `<div class="app-piece">${when}<span class="ui-status tone-${label[0]}">${label[1]}</span></div>`;
    }
    if (p.coverStatus) {
      const text = p.coverStatus === 'replaced'
        ? `Covered by ${studentLink(p.replacement?.studentId)}`
        : p.coverStatus === 'tofill' ? 'Assigned to ToFill' : 'Left uncovered';
      const tone = p.coverStatus === 'uncovered' ? 'danger' : p.coverStatus === 'tofill' ? 'warning' : 'success';
      return `<div class="app-piece">${when}<span class="ui-status tone-${tone}">${p.coverStatus === 'replaced' ? 'Covered' : p.coverStatus === 'tofill' ? 'ToFill' : 'Uncovered'}</span><span class="app-secondary app-grow">${text}</span>
        <button type="button" class="ui-btn ui-btn--ghost ui-btn--sm" data-cover="reset" data-piece="${p.id}">Change</button></div>`;
    }
    const opts = (p.suggestions || []).map((c) => {
      const st = store.student(c.studentId);
      return `<option value="${c.studentId}">${esc(fullName(st))} — ${c.overCap ? 'already at weekly hours, would go over' : `${hours(c.remainingMin)} left`}</option>`;
    }).join('');
    return `<div class="app-piece">${when}
      <div class="app-row app-grow app-row--end">
        <label class="ui-sr-only" for="rep-${p.id}">Replacement for ${esc(formatRange(p.start, p.end))}</label>
        <select class="ui-select ui-select--sm" id="rep-${p.id}">${opts ? `<option value="">Choose a replacement</option>${opts}` : '<option value="">Nobody else is free then</option>'}</select>
        <button type="button" class="ui-btn ui-btn--sm" data-cover="replace" data-piece="${p.id}"${opts ? '' : ' disabled'}>Assign</button>
        <button type="button" class="ui-btn ui-btn--soft ui-btn--sm tone-warning" data-cover="tofill" data-piece="${p.id}">Use ToFill</button>
        <button type="button" class="ui-btn ui-btn--ghost ui-btn--sm" data-cover="uncovered" data-piece="${p.id}">Leave uncovered</button>
      </div></div>`;
  };
  return `<section class="ui-card" aria-labelledby="abs-title">
    <header class="ui-card__header">
      <div><h2 class="ui-card__title" id="abs-title">${esc(fullName(s))} · ${esc(formatDateLong(a.date))}</h2>
        <p class="app-muted">${a.end - a.start >= dayEnd - dayStart ? 'Whole day' : esc(formatRange(a.start, a.end))}${a.reason ? ` · ${esc(a.reason)}` : ''} · reported ${esc(a.reportedAt.slice(0, 16).replace('T', ' '))} UTC</p></div>
      <div class="app-row">
        ${a.resolution === 'pending' ? '<span class="ui-status tone-warning">Needs cover</span>' : '<span class="ui-status tone-success">Handled</span>'}
        ${canCancel ? `<button type="button" class="ui-btn ui-btn--danger-soft ui-btn--sm" data-cover="delete">${icon('x', { sm: true })}${admin ? 'Delete' : 'Cancel absence'}</button>` : ''}
      </div>
    </header>
    <div class="ui-card__body">
      ${a.pieces.length
        ? a.pieces.map(pieceRow).join('')
        : `<p class="app-secondary">No scheduled shifts were affected. If this week is generated later, ${esc(s?.firstName || 'the student')} won’t be scheduled during this time.</p>`}
    </div>
  </section>`;
}
