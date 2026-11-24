// D1 access helpers and row mappers (snake_case rows → camelCase JSON).

export const toStudent = (r) => ({
  id: r.id,
  firstName: r.first_name,
  lastName: r.last_name,
  email: r.email,
  phone: r.phone,
  studentId: r.student_id,
  weeklyCapMin: r.weekly_cap_min,
  isPlaceholder: !!r.is_placeholder,
  active: !!r.active,
  notes: r.notes,
});

export const toTask = (r) => ({
  id: r.id,
  name: r.name,
  tone: r.tone,
  priority: r.priority,
  minPerSlot: r.min_per_slot,
  maxPerSlot: r.max_per_slot,
  dailyMinRequired: r.daily_min_required,
  autoAssign: !!r.auto_assign,
  isOverflow: !!r.is_overflow,
  sortOrder: r.sort_order,
  active: !!r.active,
});

export const toAssignment = (r) => ({
  id: r.id,
  date: r.date,
  studentId: r.student_id,
  taskId: r.task_id,
  start: r.start_min,
  end: r.end_min,
  source: r.source,
  locked: !!r.locked,
  status: r.status,
  absenceId: r.absence_id,
  coverStatus: r.cover_status,
  replacementFor: r.replacement_for,
});

export const toAbsence = (r) => ({
  id: r.id,
  studentId: r.student_id,
  date: r.date,
  start: r.start_min,
  end: r.end_min,
  reason: r.reason,
  reportedAt: r.reported_at,
  resolution: r.resolution,
});

export async function all(db, sql, ...params) {
  const { results } = await db.prepare(sql).bind(...params).all();
  return results;
}

export async function first(db, sql, ...params) {
  return db.prepare(sql).bind(...params).first();
}

export async function run(db, sql, ...params) {
  return db.prepare(sql).bind(...params).run();
}

/** Run prepared statements in batches (D1 batches are atomic per call). */
export async function batch(db, statements, size = 50) {
  for (let i = 0; i < statements.length; i += size) {
    await db.batch(statements.slice(i, i + size));
  }
}

export async function getSettings(db) {
  const rows = await all(db, 'SELECT key, value FROM settings');
  const map = Object.fromEntries(rows.map((r) => [r.key, Number(r.value)]));
  return {
    dayStart: map.day_start ?? 480,
    dayEnd: map.day_end ?? 960,
    slotMinutes: map.slot_minutes ?? 30,
    rotationMinutes: map.rotation_minutes ?? 120,
    minSegmentMinutes: map.min_segment_minutes ?? 60,
  };
}

export async function getStudents(db, { includeInactive = false } = {}) {
  const rows = await all(
    db,
    `SELECT * FROM students ${includeInactive ? '' : 'WHERE active = 1'}
     ORDER BY is_placeholder, first_name COLLATE NOCASE, last_name COLLATE NOCASE`,
  );
  const ranges = await all(db, 'SELECT student_id, weekday, start_min, end_min FROM availability ORDER BY weekday, start_min');
  return rows.map((r) => ({
    ...toStudent(r),
    availability: ranges
      .filter((a) => a.student_id === r.id)
      .map((a) => ({ weekday: a.weekday, start: a.start_min, end: a.end_min })),
  }));
}

export async function getStudent(db, id) {
  const row = await first(db, 'SELECT * FROM students WHERE id = ?', id);
  if (!row) return null;
  const ranges = await all(
    db,
    'SELECT weekday, start_min, end_min FROM availability WHERE student_id = ? ORDER BY weekday, start_min',
    id,
  );
  return { ...toStudent(row), availability: ranges.map((a) => ({ weekday: a.weekday, start: a.start_min, end: a.end_min })) };
}

export async function getTasks(db, { activeOnly = false } = {}) {
  const rows = await all(db, `SELECT * FROM tasks ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY sort_order, id`);
  return rows.map(toTask);
}

export async function getAssignments(db, from, to) {
  const rows = await all(db, 'SELECT * FROM assignments WHERE date BETWEEN ? AND ? ORDER BY date, start_min, task_id, id', from, to);
  return rows.map(toAssignment);
}

export async function getHolidays(db, from, to) {
  return all(db, 'SELECT date, label FROM holidays WHERE date BETWEEN ? AND ? ORDER BY date', from, to);
}

export async function getPlaceholder(db) {
  const row = await first(db, 'SELECT * FROM students WHERE is_placeholder = 1 ORDER BY id LIMIT 1');
  return row ? toStudent(row) : null;
}
