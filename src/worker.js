// sw_scheduler API. Static files in public/ are served by Workers Assets;
// only /api/* reaches this Worker (see run_worker_first in wrangler.jsonc).
// Every route declares who may call it: 'admin' (default), 'user' (admin or
// student, with checks inside the handler) or 'public' (dev sign-in only).
// The browser UI hides admin controls, but this file is what enforces access.

import { generateSchedule, findGaps } from '../public/shared/scheduler.js';
import { addDays, isISODate, mondayOf, weekDates, weekdayOf, mergeRanges, rangeCovered, todayISO } from '../public/shared/time.js';
import { AuthError, identify, roleFor, parseEmailList, normalizeEmail, devAuthEnabled } from './auth.js';
import {
  all, first, run, batch, getSettings, getStudents, getStudent, getTasks, getAssignments,
  getHolidays, getPlaceholder, toAbsence, toAssignment, toTask,
} from './db.js';

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

async function body(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, 'Request body must be JSON.');
  }
}

const routes = [];
/** access: 'admin' (default) | 'user' (admin or student) | 'public' */
const route = (method, pattern, handler, access = 'admin') => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$');
  routes.push({ method, pattern, re, keys, handler, access });
};

/** Looks up the role for a verified email. */
async function resolveUser(db, env, email) {
  const [adminRows, studentRows] = await Promise.all([
    all(db, 'SELECT email FROM admins'),
    all(db, "SELECT id, email, active, is_placeholder FROM students WHERE email <> ''"),
  ]);
  const { role, studentId } = roleFor(email, {
    admins: adminRows.map((r) => r.email),
    bootstrapAdmins: parseEmailList(env.ADMIN_EMAILS),
    students: studentRows.map((r) => ({ id: r.id, email: r.email, active: !!r.active, isPlaceholder: !!r.is_placeholder })),
  });
  return { email, role, studentId };
}

const signOutUrl = (env, url) => (devAuthEnabled(env, url) ? '/api/dev/logout' : '/cdn-cgi/access/logout');

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    for (const r of routes) {
      if (r.method !== request.method) continue;
      const m = url.pathname.match(r.re);
      if (!m) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      try {
        let user = null;
        if (r.access !== 'public') {
          const email = await identify(request, env, url);
          user = await resolveUser(env.DB, env, email);
          user.signOutUrl = signOutUrl(env, url);
          if (r.access === 'admin' && user.role !== 'admin') {
            throw new HttpError(403, user.role ? 'Only the coordinator can do this.' : 'Your email is not registered in the scheduler.', { code: user.role ? 'forbidden' : 'not_registered' });
          }
          if (r.access === 'user' && !user.role && r.pattern !== '/api/me') {
            throw new HttpError(403, 'Your email is not registered in the scheduler.', { code: 'not_registered' });
          }
        }
        return await r.handler({ request, env, db: env.DB, url, params, user });
      } catch (err) {
        if (err instanceof AuthError) return json({ error: err.message, code: err.code }, err.status);
        if (err instanceof HttpError) return json({ error: err.message, ...err.extra }, err.status);
        console.error(err);
        return json({ error: 'Something went wrong on the server.' }, 500);
      }
    }
    return json({ error: 'Not found' }, 404);
  },
};

const isAdmin = (user) => user?.role === 'admin';

function requireSelfOrAdmin(user, studentId) {
  if (isAdmin(user) || (user?.studentId && user.studentId === studentId)) return;
  throw new HttpError(403, 'You can only see your own information.', { code: 'forbidden' });
}

/** What a student may see about other students. */
const publicStudent = (s) => ({
  id: s.id,
  firstName: s.firstName,
  lastName: s.lastName,
  isPlaceholder: s.isPlaceholder,
  active: s.active,
  weeklyCapMin: s.weeklyCapMin,
});

const visibleStudent = (user, s) => (isAdmin(user) || s.id === user?.studentId ? s : publicStudent(s));

// ---------------------------------------------------------------------------
// Validation helpers

const text = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function intParam(v, name) {
  const n = Number(v);
  if (!Number.isInteger(n)) throw new HttpError(400, `${name} must be a whole number.`);
  return n;
}

function requireDate(v, name = 'date') {
  if (!isISODate(v)) throw new HttpError(400, `${name} must be a date (YYYY-MM-DD).`);
  return v;
}

function requireWeekday(date) {
  if (weekdayOf(date) > 5) throw new HttpError(400, 'The office schedule only covers Monday to Friday.');
  return date;
}

function requireMonday(v) {
  requireDate(v, 'week');
  if (weekdayOf(v) !== 1) throw new HttpError(400, 'A week starts on a Monday.');
  return v;
}

function requireTimeRange(start, end, settings, { clampToDay = true } = {}) {
  const s = intParam(start, 'start');
  const e = intParam(end, 'end');
  const step = settings.slotMinutes;
  if (s % step || e % step) throw new HttpError(400, `Times must be on ${step}-minute steps.`);
  if (e <= s) throw new HttpError(400, 'End time must be after start time.');
  if (clampToDay && (s < settings.dayStart || e > settings.dayEnd)) {
    throw new HttpError(400, 'Times must be within student hours.');
  }
  if (s < 0 || e > 1440) throw new HttpError(400, 'Times must be within the day.');
  return [s, e];
}

function capMinutes(v) {
  const n = intParam(v, 'weeklyCapMin');
  if (n < 0 || n > 2400 || n % 30) throw new HttpError(400, 'Weekly hours must be between 0 and 40, in half-hour steps.');
  return n;
}

const TONES = ['primary', 'secondary', 'success', 'warning', 'danger', 'info', 'neutral'];

// ---------------------------------------------------------------------------
// Bootstrap and settings

route('GET', '/api/me', async ({ user }) => json({ user }), 'user');

route('GET', '/api/bootstrap', async ({ db, user }) => {
  const [settings, tasks, students] = await Promise.all([getSettings(db), getTasks(db), getStudents(db, { includeInactive: isAdmin(user) })]);
  return json({ settings, tasks, students: students.map((s) => visibleStudent(user, s)), user });
}, 'user');

// ---------------------------------------------------------------------------
// Students

function studentFields(input, { partial = false } = {}) {
  const out = {};
  if (!partial || 'firstName' in input) {
    out.first_name = text(input.firstName, 80);
    if (!out.first_name) throw new HttpError(400, 'First name is required.');
  }
  if (!partial || 'lastName' in input) out.last_name = text(input.lastName, 80);
  if (!partial || 'email' in input) {
    out.email = text(input.email, 160);
    if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw new HttpError(400, 'Enter a valid email address.');
  }
  if (!partial || 'phone' in input) out.phone = text(input.phone, 40);
  if (!partial || 'studentId' in input) out.student_id = text(input.studentId, 40);
  if (!partial || 'notes' in input) out.notes = text(input.notes, 2000);
  if ('weeklyCapMin' in input) out.weekly_cap_min = capMinutes(input.weeklyCapMin);
  if ('active' in input) out.active = input.active ? 1 : 0;
  return out;
}

route('GET', '/api/students', async ({ db, url }) => {
  return json({ students: await getStudents(db, { includeInactive: url.searchParams.get('all') === '1' }) });
});

async function requireUniqueEmail(db, email, ignoreId = null) {
  if (!email) return;
  const dup = await first(db, "SELECT id, first_name FROM students WHERE email <> '' AND lower(email) = lower(?) AND id IS NOT ?", email, ignoreId);
  if (dup) throw new HttpError(409, `${dup.first_name} already uses this email. Each student needs their own email to sign in.`);
}

route('POST', '/api/students', async ({ db, request }) => {
  const input = await body(request);
  const fields = studentFields(input);
  await requireUniqueEmail(db, fields.email);
  fields.weekly_cap_min ??= 1200;
  const cols = Object.keys(fields);
  const res = await run(db, `INSERT INTO students (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...Object.values(fields));
  const id = res.meta.last_row_id;
  const settings = await getSettings(db);
  // New students start available all week; exceptions are edited on their profile.
  await batch(db, [1, 2, 3, 4, 5].map((w) =>
    db.prepare('INSERT INTO availability (student_id, weekday, start_min, end_min) VALUES (?, ?, ?, ?)').bind(id, w, settings.dayStart, settings.dayEnd),
  ));
  return json({ student: await getStudent(db, id) }, 201);
});

route('GET', '/api/students/:id', async ({ db, params, user }) => {
  const id = intParam(params.id, 'id');
  requireSelfOrAdmin(user, id);
  const student = await getStudent(db, id);
  if (!student) throw new HttpError(404, 'Student not found.');
  return json({ student });
}, 'user');

route('PUT', '/api/students/:id', async ({ db, request, params }) => {
  const id = intParam(params.id, 'id');
  const current = await getStudent(db, id);
  if (!current) throw new HttpError(404, 'Student not found.');
  const fields = studentFields(await body(request), { partial: true });
  if (current.isPlaceholder) delete fields.active;
  if ('email' in fields) await requireUniqueEmail(db, fields.email, id);
  const cols = Object.keys(fields);
  if (cols.length) {
    await run(db, `UPDATE students SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...Object.values(fields), id);
  }
  return json({ student: await getStudent(db, id) });
});

route('PUT', '/api/students/:id/availability', async ({ db, request, params }) => {
  const id = intParam(params.id, 'id');
  const student = await getStudent(db, id);
  if (!student) throw new HttpError(404, 'Student not found.');
  if (student.isPlaceholder) throw new HttpError(400, 'ToFill has no availability.');
  const settings = await getSettings(db);
  const input = await body(request);
  if (!Array.isArray(input.ranges)) throw new HttpError(400, 'ranges must be a list.');
  const byDay = new Map();
  for (const r of input.ranges) {
    const weekday = intParam(r.weekday, 'weekday');
    if (weekday < 1 || weekday > 5) throw new HttpError(400, 'weekday must be 1 (Monday) to 5 (Friday).');
    const [start, end] = requireTimeRange(r.start, r.end, settings);
    byDay.set(weekday, [...(byDay.get(weekday) || []), { start, end }]);
  }
  const statements = [db.prepare('DELETE FROM availability WHERE student_id = ?').bind(id)];
  for (const [weekday, ranges] of byDay) {
    for (const r of mergeRanges(ranges)) {
      statements.push(
        db.prepare('INSERT INTO availability (student_id, weekday, start_min, end_min) VALUES (?, ?, ?, ?)').bind(id, weekday, r.start, r.end),
      );
    }
  }
  await db.batch(statements);
  return json({ student: await getStudent(db, id) });
});

// ---------------------------------------------------------------------------
// Tasks

function taskFields(input) {
  const out = {};
  if ('name' in input) {
    out.name = text(input.name, 60);
    if (!out.name) throw new HttpError(400, 'Task name is required.');
  }
  if ('tone' in input) {
    if (!TONES.includes(input.tone)) throw new HttpError(400, 'Unknown color.');
    out.tone = input.tone;
  }
  for (const [key, col, min, max] of [
    ['priority', 'priority', 1, 99],
    ['minPerSlot', 'min_per_slot', 0, 10],
    ['maxPerSlot', 'max_per_slot', 1, 10],
    ['dailyMinRequired', 'daily_min_required', 0, 480],
    ['sortOrder', 'sort_order', 0, 999],
  ]) {
    if (key in input) {
      const n = intParam(input[key], key);
      if (n < min || n > max) throw new HttpError(400, `${key} must be between ${min} and ${max}.`);
      out[col] = n;
    }
  }
  if ('autoAssign' in input) out.auto_assign = input.autoAssign ? 1 : 0;
  if ('isOverflow' in input) out.is_overflow = input.isOverflow ? 1 : 0;
  if ('active' in input) out.active = input.active ? 1 : 0;
  if (out.min_per_slot !== undefined && out.max_per_slot !== undefined && out.min_per_slot > out.max_per_slot) {
    throw new HttpError(400, 'Minimum people per slot cannot be more than the maximum.');
  }
  return out;
}

route('GET', '/api/tasks', async ({ db }) => json({ tasks: await getTasks(db) }), 'user');

route('PUT', '/api/tasks', async ({ db, request }) => {
  const input = await body(request);
  if (!Array.isArray(input.tasks)) throw new HttpError(400, 'tasks must be a list.');
  const statements = input.tasks.map((t) => {
    const id = intParam(t.id, 'id');
    const fields = taskFields(t);
    const cols = Object.keys(fields);
    if (!cols.length) return null;
    return db.prepare(`UPDATE tasks SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).bind(...Object.values(fields), id);
  }).filter(Boolean);
  if (statements.length) await db.batch(statements);
  return json({ tasks: await getTasks(db) });
});

route('POST', '/api/tasks', async ({ db, request }) => {
  const input = await body(request);
  const fields = taskFields({ tone: 'neutral', priority: 10, minPerSlot: 0, maxPerSlot: 1, dailyMinRequired: 0, autoAssign: false, ...input });
  if (!fields.name) throw new HttpError(400, 'Task name is required.');
  const max = await first(db, 'SELECT COALESCE(MAX(sort_order), 0) AS m FROM tasks');
  fields.sort_order ??= max.m + 1;
  const cols = Object.keys(fields);
  const res = await run(db, `INSERT INTO tasks (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...Object.values(fields));
  const row = await first(db, 'SELECT * FROM tasks WHERE id = ?', res.meta.last_row_id);
  return json({ task: toTask(row) }, 201);
});

// ---------------------------------------------------------------------------
// Weeks

async function weekPayload(db, monday) {
  const from = monday;
  const to = addDays(monday, 4);
  const [settings, tasks, assignments, holidays, absenceRows] = await Promise.all([
    getSettings(db),
    getTasks(db),
    getAssignments(db, from, to),
    getHolidays(db, from, to),
    all(db, 'SELECT * FROM absences WHERE date BETWEEN ? AND ? ORDER BY date, start_min', from, to),
  ]);
  const holidayMap = new Map(holidays.map((h) => [h.date, h.label]));
  const dates = weekDates(monday).map((date) => ({ date, weekday: weekdayOf(date), holiday: holidayMap.get(date) || null }));
  const totals = {};
  for (const a of assignments) {
    const t = (totals[a.studentId] ??= { scheduledMin: 0, absentMin: 0 });
    if (a.status === 'absent') t.absentMin += a.end - a.start;
    else t.scheduledMin += a.end - a.start;
  }
  // Gaps only make sense once the week has a schedule.
  const gaps = assignments.length
    ? findGaps({ dates: dates.filter((d) => !d.holiday), tasks: tasks.filter((t) => t.active), assignments, settings })
    : [];
  return { monday, dates, assignments, absences: absenceRows.map(toAbsence), totals, gaps, generated: assignments.length > 0 };
}

route('GET', '/api/weeks/:monday', async ({ db, params, user }) => {
  const week = await weekPayload(db, requireMonday(params.monday));
  if (!isAdmin(user)) {
    // Students see that a classmate is absent, not why.
    week.absences = week.absences.map((a) => (a.studentId === user.studentId ? a : { ...a, reason: '' }));
  }
  return json(week);
}, 'user');

/** Assignments a regeneration must keep: manual edits, locked cells, absences and their replacements. */
const KEEP_SQL = `(locked = 1 OR source = 'manual' OR status = 'absent' OR replacement_for IS NOT NULL)`;

route('POST', '/api/weeks/:monday/generate', async ({ db, params }) => {
  const monday = requireMonday(params.monday);
  const from = monday;
  const to = addDays(monday, 4);
  const [settings, students, tasks, holidays, absences] = await Promise.all([
    getSettings(db),
    getStudents(db),
    getTasks(db, { activeOnly: true }),
    getHolidays(db, from, to),
    all(db, 'SELECT * FROM absences WHERE date BETWEEN ? AND ?', from, to),
  ]);
  await run(db, `DELETE FROM assignments WHERE date BETWEEN ? AND ? AND NOT ${KEEP_SQL}`, from, to);
  const kept = await getAssignments(db, from, to);
  const holidaySet = new Set(holidays.map((h) => h.date));
  const dates = weekDates(monday).filter((d) => !holidaySet.has(d)).map((date) => ({ date, weekday: weekdayOf(date) }));

  const result = generateSchedule({
    dates,
    students: students.map((s) => ({ id: s.id, capMin: s.weeklyCapMin, isPlaceholder: s.isPlaceholder, availability: s.availability })),
    tasks,
    fixed: kept,
    absences: absences.map((a) => ({ date: a.date, studentId: a.student_id, start: a.start_min, end: a.end_min })),
    settings,
  });

  await batch(db, result.assignments.map((a) =>
    db.prepare(
      `INSERT INTO assignments (date, student_id, task_id, start_min, end_min, source, locked) VALUES (?, ?, ?, ?, ?, 'auto', 0)`,
    ).bind(a.date, a.studentId, a.taskId, a.start, a.end),
  ));

  return json({
    ...(await weekPayload(db, monday)),
    summary: { underCap: result.underCap, toFillMinutes: result.toFillMinutes, kept: kept.length, created: result.assignments.length },
  });
});

/** True if the student can take [start, end) on date without conflicts. Returns a reason string otherwise. */
async function blockingReason(db, { student, date, start, end, ignoreId = null }) {
  if (!student.active) return 'inactive';
  if (student.isPlaceholder) return null;
  const ranges = student.availability.filter((r) => r.weekday === weekdayOf(date));
  if (!rangeCovered(ranges, start, end)) return 'unavailable';
  const clash = await first(
    db,
    `SELECT id FROM assignments WHERE student_id = ? AND date = ? AND status = 'scheduled'
       AND start_min < ? AND end_min > ? AND id IS NOT ?`,
    student.id, date, end, start, ignoreId,
  );
  if (clash) return 'busy';
  const absent = await first(
    db,
    'SELECT id FROM absences WHERE student_id = ? AND date = ? AND start_min < ? AND end_min > ?',
    student.id, date, end, start,
  );
  if (absent) return 'absent';
  const monday = mondayOf(date);
  const used = await first(
    db,
    `SELECT COALESCE(SUM(end_min - start_min), 0) AS m FROM assignments
      WHERE student_id = ? AND date BETWEEN ? AND ? AND id IS NOT ?`,
    student.id, monday, addDays(monday, 4), ignoreId,
  );
  if (used.m + (end - start) > student.weeklyCapMin) return 'cap';
  return null;
}

route('POST', '/api/weeks/:monday/copy-previous', async ({ db, params }) => {
  const monday = requireMonday(params.monday);
  const prevMonday = addDays(monday, -7);
  const [settings, students, holidays, prev] = await Promise.all([
    getSettings(db),
    getStudents(db, { includeInactive: true }),
    getHolidays(db, monday, addDays(monday, 4)),
    getAssignments(db, prevMonday, addDays(prevMonday, 4)),
  ]);
  const source = prev.filter((a) => a.status === 'scheduled');
  if (!source.length) throw new HttpError(400, 'The previous week has no schedule to copy.');
  await run(db, `DELETE FROM assignments WHERE date BETWEEN ? AND ? AND NOT ${KEEP_SQL}`, monday, addDays(monday, 4));
  const holidaySet = new Set(holidays.map((h) => h.date));
  const byId = new Map(students.map((s) => [s.id, s]));
  let copied = 0;
  let skipped = 0;
  for (const a of source) {
    const date = addDays(a.date, 7);
    const student = byId.get(a.studentId);
    const reason = holidaySet.has(date) || !student
      ? 'holiday'
      : await blockingReason(db, { student, date, start: a.start, end: a.end });
    if (reason) { skipped++; continue; }
    await run(
      db,
      `INSERT INTO assignments (date, student_id, task_id, start_min, end_min, source, locked) VALUES (?, ?, ?, ?, ?, 'auto', 0)`,
      date, a.studentId, a.taskId, a.start, a.end,
    );
    copied++;
  }
  return json({ ...(await weekPayload(db, monday)), summary: { copied, skipped } });
});

route('POST', '/api/weeks/:monday/replace-tofill', async ({ db, request, params }) => {
  const monday = requireMonday(params.monday);
  const input = await body(request);
  const student = await getStudent(db, intParam(input.studentId, 'studentId'));
  if (!student || student.isPlaceholder) throw new HttpError(400, 'Choose a real student.');
  const placeholder = await getPlaceholder(db);
  const settings = await getSettings(db);
  let pieces = (await getAssignments(db, monday, addDays(monday, 4)))
    .filter((a) => a.studentId === placeholder?.id && a.status === 'scheduled');
  if (Array.isArray(input.assignmentIds)) {
    const wanted = new Set(input.assignmentIds.map(Number));
    pieces = pieces.filter((a) => wanted.has(a.id));
  }
  const moved = [];
  const notMoved = [];
  for (const a of pieces) {
    const reason = await blockingReason(db, { student, date: a.date, start: a.start, end: a.end, ignoreId: a.id });
    if (reason) { notMoved.push({ id: a.id, reason }); continue; }
    await run(db, `UPDATE assignments SET student_id = ?, source = 'manual', locked = 1 WHERE id = ?`, student.id, a.id);
    moved.push(a.id);
  }
  return json({ ...(await weekPayload(db, monday)), summary: { moved, notMoved } });
});

// ---------------------------------------------------------------------------
// Assignments (manual edits)

const REASON_TEXT = {
  inactive: 'This student is inactive.',
  unavailable: 'This is outside the student’s availability.',
  busy: 'The student already has an assignment at this time.',
  absent: 'The student reported an absence at this time.',
  cap: 'This puts the student over their weekly hours.',
};

async function checkAssignment(db, input, { ignoreId = null } = {}) {
  const settings = await getSettings(db);
  const date = requireWeekday(requireDate(input.date));
  const [start, end] = requireTimeRange(input.start, input.end, settings);
  const student = await getStudent(db, intParam(input.studentId, 'studentId'));
  if (!student) throw new HttpError(400, 'Student not found.');
  const task = await first(db, 'SELECT * FROM tasks WHERE id = ?', intParam(input.taskId, 'taskId'));
  if (!task) throw new HttpError(400, 'Task not found.');
  const reason = await blockingReason(db, { student, date, start, end, ignoreId });
  if (reason === 'busy') throw new HttpError(409, REASON_TEXT.busy);
  const warnings = [];
  if (reason) warnings.push(REASON_TEXT[reason]);
  const holiday = await first(db, 'SELECT label FROM holidays WHERE date = ?', date);
  if (holiday) warnings.push(`The office is marked closed that day (${holiday.label}).`);
  const crowd = await first(
    db,
    `SELECT COUNT(*) AS n FROM assignments WHERE task_id = ? AND date = ? AND status = 'scheduled'
       AND start_min < ? AND end_min > ? AND id IS NOT ?`,
    task.id, date, end, start, ignoreId,
  );
  if (crowd.n >= task.max_per_slot) warnings.push(`${task.name} already has its maximum of ${task.max_per_slot} at this time.`);
  if (warnings.length && !input.force) throw new HttpError(409, warnings.join(' '), { warnings, needsConfirm: true });
  return { date, start, end, studentId: student.id, taskId: task.id };
}

route('POST', '/api/assignments', async ({ db, request }) => {
  const a = await checkAssignment(db, await body(request));
  const res = await run(
    db,
    `INSERT INTO assignments (date, student_id, task_id, start_min, end_min, source, locked) VALUES (?, ?, ?, ?, ?, 'manual', 1)`,
    a.date, a.studentId, a.taskId, a.start, a.end,
  );
  return json({ assignment: toAssignment(await first(db, 'SELECT * FROM assignments WHERE id = ?', res.meta.last_row_id)) }, 201);
});

route('PUT', '/api/assignments/:id', async ({ db, request, params }) => {
  const id = intParam(params.id, 'id');
  const current = await first(db, 'SELECT * FROM assignments WHERE id = ?', id);
  if (!current) throw new HttpError(404, 'Assignment not found.');
  if (current.status === 'absent') throw new HttpError(400, 'Absent time is handled from the absence.');
  const a = await checkAssignment(db, { date: current.date, ...(await body(request)) }, { ignoreId: id });
  await run(
    db,
    `UPDATE assignments SET date = ?, student_id = ?, task_id = ?, start_min = ?, end_min = ?, source = 'manual', locked = 1 WHERE id = ?`,
    a.date, a.studentId, a.taskId, a.start, a.end, id,
  );
  return json({ assignment: toAssignment(await first(db, 'SELECT * FROM assignments WHERE id = ?', id)) });
});

route('DELETE', '/api/assignments/:id', async ({ db, params }) => {
  const id = intParam(params.id, 'id');
  const current = await first(db, 'SELECT * FROM assignments WHERE id = ?', id);
  if (!current) throw new HttpError(404, 'Assignment not found.');
  if (current.status === 'absent') throw new HttpError(400, 'Absent time is handled from the absence.');
  await run(db, 'DELETE FROM assignments WHERE id = ?', id);
  if (current.replacement_for) {
    // Removing a replacement reopens the absent time it covered.
    const piece = await first(db, 'SELECT absence_id FROM assignments WHERE id = ?', current.replacement_for);
    await run(db, `UPDATE assignments SET cover_status = '' WHERE id = ?`, current.replacement_for);
    await refreshAbsence(db, piece?.absence_id);
  }
  return json({ ok: true });
});

// ---------------------------------------------------------------------------
// Absences

async function absenceDetail(db, id, { withSuggestions = false } = {}) {
  const row = await first(db, 'SELECT * FROM absences WHERE id = ?', id);
  if (!row) return null;
  const pieces = (await all(db, `SELECT * FROM assignments WHERE absence_id = ? AND status = 'absent' ORDER BY start_min`, id)).map(toAssignment);
  for (const p of pieces) {
    const rep = await first(db, 'SELECT * FROM assignments WHERE replacement_for = ?', p.id);
    p.replacement = rep ? toAssignment(rep) : null;
    if (withSuggestions && !p.coverStatus) p.suggestions = await suggestionsFor(db, p, row.student_id);
  }
  return { ...toAbsence(row), pieces };
}

async function suggestionsFor(db, piece, absentStudentId) {
  const settings = await getSettings(db);
  const students = await getStudents(db);
  const out = [];
  for (const s of students) {
    if (s.isPlaceholder || s.id === absentStudentId) continue;
    const reason = await blockingReason(db, { student: s, date: piece.date, start: piece.start, end: piece.end });
    // Students at their weekly cap are still listed (flagged) so the coordinator can decide.
    if (reason && reason !== 'cap') continue;
    const monday = mondayOf(piece.date);
    const used = await first(
      db,
      'SELECT COALESCE(SUM(end_min - start_min), 0) AS m FROM assignments WHERE student_id = ? AND date BETWEEN ? AND ?',
      s.id, monday, addDays(monday, 4),
    );
    out.push({ studentId: s.id, remainingMin: s.weeklyCapMin - used.m, overCap: reason === 'cap' });
  }
  return out.sort((a, b) => a.overCap - b.overCap || b.remainingMin - a.remainingMin || a.studentId - b.studentId);
}

async function refreshAbsence(db, absenceId) {
  if (!absenceId) return;
  const open = await first(
    db,
    `SELECT COUNT(*) AS n FROM assignments WHERE absence_id = ? AND status = 'absent' AND cover_status = ''`,
    absenceId,
  );
  await run(db, 'UPDATE absences SET resolution = ? WHERE id = ?', open.n ? 'pending' : 'resolved', absenceId);
}

route('GET', '/api/absences', async ({ db, url, user }) => {
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  // Students only ever list their own absences.
  const studentId = isAdmin(user) ? url.searchParams.get('studentId') : String(user.studentId);
  const where = [];
  const args = [];
  if (from) { where.push('date >= ?'); args.push(requireDate(from, 'from')); }
  if (to) { where.push('date <= ?'); args.push(requireDate(to, 'to')); }
  if (studentId) { where.push('student_id = ?'); args.push(intParam(studentId, 'studentId')); }
  const rows = await all(db, `SELECT id FROM absences ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY date DESC, start_min`, ...args);
  const absences = [];
  for (const r of rows) absences.push(await absenceDetail(db, r.id));
  return json({ absences });
}, 'user');

route('POST', '/api/absences', async ({ db, request, user }) => {
  const input = await body(request);
  const settings = await getSettings(db);
  const studentId = isAdmin(user) ? intParam(input.studentId, 'studentId') : user.studentId;
  const student = await getStudent(db, studentId);
  if (!student || student.isPlaceholder) throw new HttpError(400, 'Choose a student.');
  const date = requireWeekday(requireDate(input.date));
  if (!isAdmin(user) && date < todayISO()) throw new HttpError(400, 'You can only report absences for today or later. Ask the coordinator to record past ones.');
  const [start, end] = requireTimeRange(input.start, input.end, settings);
  const dup = await first(
    db,
    'SELECT id FROM absences WHERE student_id = ? AND date = ? AND start_min < ? AND end_min > ?',
    student.id, date, end, start,
  );
  if (dup) throw new HttpError(409, 'An absence is already reported for that time.');
  const res = await run(
    db,
    'INSERT INTO absences (student_id, date, start_min, end_min, reason) VALUES (?, ?, ?, ?, ?)',
    student.id, date, start, end, text(input.reason, 500),
  );
  const absenceId = res.meta.last_row_id;

  // Split the student's assignments: the overlapping part becomes "absent".
  const affected = await all(
    db,
    `SELECT * FROM assignments WHERE student_id = ? AND date = ? AND status = 'scheduled' AND start_min < ? AND end_min > ?`,
    student.id, date, end, start,
  );
  const statements = [];
  const insert = (a, s, e, absent) =>
    db.prepare(
      `INSERT INTO assignments (date, student_id, task_id, start_min, end_min, source, locked, status, absence_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(a.date, a.student_id, a.task_id, s, e, a.source, a.locked, absent ? 'absent' : 'scheduled', absent ? absenceId : null);
  for (const a of affected) {
    statements.push(db.prepare('DELETE FROM assignments WHERE id = ?').bind(a.id));
    if (a.start_min < start) statements.push(insert(a, a.start_min, start, false));
    statements.push(insert(a, Math.max(a.start_min, start), Math.min(a.end_min, end), true));
    if (a.end_min > end) statements.push(insert(a, end, a.end_min, false));
  }
  if (statements.length) await db.batch(statements);
  await refreshAbsence(db, absenceId);
  return json({ absence: await absenceDetail(db, absenceId, { withSuggestions: isAdmin(user) }) }, 201);
}, 'user');

route('GET', '/api/absences/:id', async ({ db, params, user }) => {
  const absence = await absenceDetail(db, intParam(params.id, 'id'), { withSuggestions: isAdmin(user) });
  if (!absence) throw new HttpError(404, 'Absence not found.');
  requireSelfOrAdmin(user, absence.studentId);
  return json({ absence });
}, 'user');

route('POST', '/api/absences/:id/resolve', async ({ db, request, params }) => {
  const id = intParam(params.id, 'id');
  const absence = await first(db, 'SELECT * FROM absences WHERE id = ?', id);
  if (!absence) throw new HttpError(404, 'Absence not found.');
  const input = await body(request);
  const piece = await first(
    db,
    `SELECT * FROM assignments WHERE id = ? AND absence_id = ? AND status = 'absent'`,
    intParam(input.assignmentId, 'assignmentId'), id,
  );
  if (!piece) throw new HttpError(404, 'That absent time was not found.');

  // Any change starts by undoing the previous decision for this piece.
  await run(db, 'DELETE FROM assignments WHERE replacement_for = ?', piece.id);
  let status = '';
  if (input.action === 'replace' || input.action === 'tofill') {
    let studentId;
    if (input.action === 'tofill') {
      const ph = await getPlaceholder(db);
      if (!ph) throw new HttpError(400, 'There is no ToFill placeholder.');
      studentId = ph.id;
    } else {
      studentId = intParam(input.studentId, 'studentId');
    }
    const a = await checkAssignment(db, {
      date: piece.date, start: piece.start_min, end: piece.end_min, studentId, taskId: piece.task_id, force: input.force,
    });
    await run(
      db,
      `INSERT INTO assignments (date, student_id, task_id, start_min, end_min, source, locked, replacement_for)
       VALUES (?, ?, ?, ?, ?, 'manual', 1, ?)`,
      a.date, a.studentId, a.taskId, a.start, a.end, piece.id,
    );
    status = input.action === 'tofill' ? 'tofill' : 'replaced';
  } else if (input.action === 'uncovered') {
    status = 'uncovered';
  } else if (input.action !== 'reset') {
    throw new HttpError(400, 'action must be replace, tofill, uncovered or reset.');
  }
  await run(db, 'UPDATE assignments SET cover_status = ? WHERE id = ?', status, piece.id);
  await refreshAbsence(db, id);
  return json({ absence: await absenceDetail(db, id, { withSuggestions: true }) });
});

route('DELETE', '/api/absences/:id', async ({ db, params, user }) => {
  const id = intParam(params.id, 'id');
  const absence = await first(db, 'SELECT * FROM absences WHERE id = ?', id);
  if (!absence) throw new HttpError(404, 'Absence not found.');
  if (!isAdmin(user)) {
    requireSelfOrAdmin(user, absence.student_id);
    if (absence.resolution !== 'pending' || absence.date < todayISO()) {
      throw new HttpError(403, 'The coordinator already handled this absence. Ask them to change it.', { code: 'forbidden' });
    }
  }
  const pieces = await all(db, 'SELECT id FROM assignments WHERE absence_id = ?', id);
  const statements = [];
  for (const p of pieces) statements.push(db.prepare('DELETE FROM assignments WHERE replacement_for = ?').bind(p.id));
  statements.push(
    db.prepare(`UPDATE assignments SET status = 'scheduled', absence_id = NULL, cover_status = '' WHERE absence_id = ?`).bind(id),
    db.prepare('DELETE FROM absences WHERE id = ?').bind(id),
  );
  await db.batch(statements);
  return json({ ok: true });
}, 'user');

// ---------------------------------------------------------------------------
// Holidays

route('POST', '/api/holidays', async ({ db, request }) => {
  const input = await body(request);
  const date = requireWeekday(requireDate(input.date));
  const label = text(input.label, 80) || 'Office closed';
  await db.batch([
    db.prepare('INSERT INTO holidays (date, label) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET label = excluded.label').bind(date, label),
    db.prepare('DELETE FROM assignments WHERE date = ? AND replacement_for IS NOT NULL').bind(date),
    db.prepare('DELETE FROM assignments WHERE date = ?').bind(date),
  ]);
  return json({ holiday: { date, label } }, 201);
});

route('DELETE', '/api/holidays/:date', async ({ db, params }) => {
  const date = requireDate(params.date);
  await run(db, 'DELETE FROM holidays WHERE date = ?', date);
  return json({ ok: true });
});

// ---------------------------------------------------------------------------
// Admins

route('GET', '/api/admins', async ({ db, env }) => {
  const rows = await all(db, 'SELECT email, added_by, created_at FROM admins ORDER BY email');
  const config = parseEmailList(env.ADMIN_EMAILS);
  return json({
    admins: [
      ...config.map((email) => ({ email, source: 'config', addedBy: '', createdAt: '' })),
      ...rows.filter((r) => !config.includes(r.email)).map((r) => ({ email: r.email, source: 'app', addedBy: r.added_by, createdAt: r.created_at })),
    ],
  });
});

route('POST', '/api/admins', async ({ db, env, request, user }) => {
  const email = normalizeEmail((await body(request)).email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  if (parseEmailList(env.ADMIN_EMAILS).includes(email)) throw new HttpError(409, 'That email is already an admin.');
  const exists = await first(db, 'SELECT email FROM admins WHERE email = ?', email);
  if (exists) throw new HttpError(409, 'That email is already an admin.');
  await run(db, 'INSERT INTO admins (email, added_by) VALUES (?, ?)', email, user.email);
  return json({ ok: true }, 201);
});

route('DELETE', '/api/admins/:email', async ({ db, env, params, user }) => {
  const email = normalizeEmail(params.email);
  if (email === user.email) throw new HttpError(400, 'You can’t remove yourself. Ask another admin.');
  if (parseEmailList(env.ADMIN_EMAILS).includes(email)) throw new HttpError(400, 'This admin is set in the app configuration (ADMIN_EMAILS) and can only be removed there.');
  const res = await run(db, 'DELETE FROM admins WHERE email = ?', email);
  if (!res.meta.changes) throw new HttpError(404, 'Admin not found.');
  return json({ ok: true });
});

// ---------------------------------------------------------------------------
// Local development sign-in (only with DEV_AUTH=1 on localhost; never with Access configured)

const DEV_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const devEsc = (v) => String(v).replace(/[&<>"]/g, (c) => DEV_ESC[c]);

route('GET', '/api/dev/login', async ({ db, env, url }) => {
  if (!devAuthEnabled(env, url)) return json({ error: 'Not found' }, 404);
  const email = normalizeEmail(url.searchParams.get('email'));
  if (email) {
    return new Response(null, {
      status: 302,
      headers: { location: '/', 'set-cookie': `dev_email=${encodeURIComponent(email)}; Path=/; HttpOnly; SameSite=Lax` },
    });
  }
  const admins = [...new Set([...parseEmailList(env.ADMIN_EMAILS), ...(await all(db, 'SELECT email FROM admins')).map((r) => r.email)])];
  const students = await all(db, "SELECT first_name, last_name, email FROM students WHERE email <> '' AND active = 1 AND is_placeholder = 0 ORDER BY first_name");
  const link = (e, label) => `<li class="ui-list__item"><div class="ui-list__main"><span class="ui-list__title">${devEsc(label)}</span><span class="ui-list__meta">${devEsc(e)}</span></div><a class="ui-btn ui-btn--sm" href="/api/dev/login?email=${encodeURIComponent(e)}">Sign in</a></li>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dev sign-in</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="/design-system/tokens.css"><link rel="stylesheet" href="/design-system/components.css"></head>
<body style="background:var(--bg-page)"><main class="ui-content" style="max-width:640px;margin:0 auto">
<div class="ui-alert tone-warning" role="status"><span class="ui-alert__icon" aria-hidden="true">!</span><div class="ui-alert__content"><p class="ui-alert__title">Local development sign-in</p><p class="ui-alert__body">In production Cloudflare Access sends a one-time code by email instead. This page only exists on localhost with DEV_AUTH=1.</p></div></div>
<section class="ui-card"><header class="ui-card__header"><h1 class="ui-card__title">Sign in as an admin</h1></header><div class="ui-card__body"><ul class="ui-list">${admins.map((e) => link(e, 'Admin')).join('') || '<li class="ui-list__item">Set ADMIN_EMAILS in .dev.vars</li>'}</ul></div></section>
<section class="ui-card"><header class="ui-card__header"><h2 class="ui-card__title">Sign in as a student</h2></header><div class="ui-card__body"><ul class="ui-list">${students.map((s) => link(s.email, `${s.first_name} ${s.last_name}`.trim())).join('') || '<li class="ui-list__item">No student has an email yet. Add one on their profile.</li>'}</ul></div></section>
<form class="ui-card" method="get" action="/api/dev/login"><header class="ui-card__header"><h2 class="ui-card__title">Any email</h2></header><div class="ui-card__body"><div class="ui-field"><label class="ui-label" for="e">Email</label><input class="ui-input" id="e" name="email" type="email" required></div></div><footer class="ui-card__footer"><button class="ui-btn">Sign in</button></footer></form>
</main></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}, 'public');

route('GET', '/api/dev/logout', async ({ env, url }) => {
  if (!devAuthEnabled(env, url)) return json({ error: 'Not found' }, 404);
  return new Response(null, { status: 302, headers: { location: '/api/dev/login', 'set-cookie': 'dev_email=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax' } });
}, 'public');
