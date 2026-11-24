import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSchedule, findGaps, DEFAULT_SETTINGS } from '../public/shared/scheduler.js';
import { weekDates, weekdayOf, formatRange, formatHours, mondayOf, rangeCovered } from '../public/shared/time.js';

const MONDAY = '2026-11-23';
const DAY = { start: 480, end: 960 };

const TASKS = [
  { id: 1, name: 'Welcome Center', priority: 1, minPerSlot: 1, maxPerSlot: 4, dailyMinRequired: 0, autoAssign: true, isOverflow: true },
  { id: 2, name: 'Cranium Café', priority: 2, minPerSlot: 1, maxPerSlot: 1, dailyMinRequired: 0, autoAssign: true, isOverflow: false },
  { id: 3, name: 'Phones & Emails', priority: 3, minPerSlot: 1, maxPerSlot: 1, dailyMinRequired: 0, autoAssign: true, isOverflow: false },
  { id: 4, name: 'Scanning', priority: 4, minPerSlot: 0, maxPerSlot: 1, dailyMinRequired: 60, autoAssign: true, isOverflow: false },
  { id: 5, name: 'Voice mail', priority: 5, minPerSlot: 0, maxPerSlot: 1, dailyMinRequired: 0, autoAssign: false, isOverflow: false },
];

const allWeek = () => [1, 2, 3, 4, 5].map((weekday) => ({ weekday, ...DAY }));
const NAMES = ['Tauhid', 'Kristine', 'Lydia', 'Irene', 'Sergio', 'Torry', 'Towanda'];
const TOFILL_ID = 8;

function students(overrides = {}) {
  const list = NAMES.map((name, i) => ({
    id: i + 1,
    name,
    capMin: name === 'Towanda' ? 1500 : 1200,
    availability: overrides[name] ?? allWeek(),
  }));
  list.push({ id: TOFILL_ID, name: 'ToFill', capMin: 1200, isPlaceholder: true, availability: [] });
  return list;
}

const dates = (holidays = []) =>
  weekDates(MONDAY).filter((d) => !holidays.includes(d)).map((date) => ({ date, weekday: weekdayOf(date) }));

function run(input) {
  return generateSchedule({ dates: dates(), tasks: TASKS, settings: DEFAULT_SETTINGS, ...input });
}

function coverageAt(assignments, date, t, taskId) {
  return assignments.filter((a) => a.date === date && a.taskId === taskId && a.start <= t && a.end >= t + 30).length;
}

function assertInvariants(result, studentList, extraFixed = []) {
  const all = [...result.assignments, ...extraFixed];
  const byStudent = new Map();
  for (const a of all) {
    assert.ok(a.end > a.start, 'positive length');
    assert.ok(a.start >= DAY.start && a.end <= DAY.end, 'inside student hours');
    if (a.studentId === TOFILL_ID) continue;
    const list = byStudent.get(a.studentId) || [];
    for (const b of list) {
      const clash = a.date === b.date && a.start < b.end && b.start < a.end;
      assert.ok(!clash, `student ${a.studentId} double-booked on ${a.date}`);
    }
    list.push(a);
    byStudent.set(a.studentId, list);
  }
  for (const st of studentList) {
    const mine = all.filter((a) => a.studentId === st.id);
    const total = mine.reduce((n, a) => n + a.end - a.start, 0);
    assert.ok(total <= st.capMin, `${st.name} over cap: ${total}`);
    if (st.isPlaceholder) continue;
    for (const a of result.assignments.filter((x) => x.studentId === st.id)) {
      const ranges = st.availability.filter((r) => r.weekday === weekdayOf(a.date));
      assert.ok(rangeCovered(ranges, a.start, a.end), `${st.name} scheduled outside availability ${a.date} ${a.start}-${a.end}`);
    }
  }
  assert.equal(all.filter((a) => a.taskId === 5 && !extraFixed.includes(a)).length, 0, 'Voice mail is never auto-assigned');
}

test('time helpers', () => {
  assert.equal(mondayOf('2026-11-26'), MONDAY);
  assert.deepEqual(weekDates(MONDAY), ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']);
  assert.equal(weekdayOf(MONDAY), 1);
  assert.equal(formatRange(480, 600), '8:00 – 10:00 AM');
  assert.equal(formatRange(660, 780), '11:00 AM – 1:00 PM');
  assert.equal(formatHours(90), '1.5 h');
});

test('everyone available: full coverage, everyone at their cap, no ToFill', () => {
  const list = students();
  const result = run({ students: list });
  assertInvariants(result, list);

  for (const st of list.filter((s) => !s.isPlaceholder)) {
    assert.equal(result.totals[st.id], st.capMin, `${st.name} reaches cap`);
  }
  assert.equal(result.toFillMinutes, 0);
  assert.deepEqual(result.uncovered, []);

  for (const date of weekDates(MONDAY)) {
    for (let t = DAY.start; t < DAY.end; t += 30) {
      assert.ok(coverageAt(result.assignments, date, t, 1) >= 1, `Welcome ${date} ${t}`);
      assert.ok(coverageAt(result.assignments, date, t, 1) <= 4, `Welcome max ${date} ${t}`);
      assert.equal(coverageAt(result.assignments, date, t, 2), 1, `Cranium ${date} ${t}`);
      assert.equal(coverageAt(result.assignments, date, t, 3), 1, `Phones ${date} ${t}`);
      assert.ok(coverageAt(result.assignments, date, t, 4) <= 1);
    }
    const scanning = result.assignments.filter((a) => a.date === date && a.taskId === 4);
    assert.equal(scanning.reduce((n, a) => n + a.end - a.start, 0), 60, `Scanning 1 h on ${date}`);
  }
  assert.deepEqual(findGaps({ dates: dates(), tasks: TASKS, assignments: result.assignments }), []);
});

test('rotation: nobody keeps the same task for more than one 2-hour block in a row', () => {
  const result = run({ students: students() });
  const long = result.assignments.filter((a) => a.studentId !== TOFILL_ID && a.end - a.start > 120);
  assert.deepEqual(long, []);
});

test('real availability exceptions are respected', () => {
  const restricted = {
    Torry: [
      ...allWeek().filter((r) => r.weekday !== 1 && r.weekday !== 5),
      { weekday: 1, start: 810, end: 1080 }, // Mon 1:30–6:00
      { weekday: 5, start: 600, end: 870 }, // Fri 10:00–2:30
    ],
    Kristine: [...allWeek().filter((r) => r.weekday !== 3), { weekday: 3, start: 750, end: 990 }],
    Towanda: [
      ...allWeek().filter((r) => r.weekday !== 1 && r.weekday !== 4),
      { weekday: 1, start: 630, end: 1080 },
      { weekday: 4, start: 630, end: 1080 },
    ],
  };
  const list = students(restricted);
  const result = run({ students: list });
  assertInvariants(result, list);
  assert.deepEqual(result.uncovered, []);
});

test('shortage: ToFill takes required gaps up to 20 h, the rest is uncovered', () => {
  const list = students();
  const few = [list[0], list[1], list[2], list[7]];
  const result = run({ students: few });
  assertInvariants(result, few);
  assert.equal(result.toFillMinutes, 1200);
  assert.ok(result.uncovered.length > 0, 'reports uncovered positions');
  // Welcome Center (priority 1) is filled before anything else is left uncovered.
  for (const date of weekDates(MONDAY)) {
    for (let t = DAY.start; t < DAY.end; t += 30) {
      assert.ok(coverageAt(result.assignments, date, t, 1) >= 1, `Welcome ${date} ${t}`);
    }
  }
});

test('fixed assignments are kept and counted; regeneration is deterministic', () => {
  const list = students();
  const fixed = [
    { date: MONDAY, studentId: 1, taskId: 5, start: 480, end: 600, status: 'scheduled' }, // manual Voice mail
    { date: MONDAY, studentId: 2, taskId: 2, start: 600, end: 720, status: 'absent' },
  ];
  const a = run({ students: list, fixed });
  const b = run({ students: list, fixed });
  assert.deepEqual(a, b);
  assertInvariants(a, list, fixed);
  assert.equal(a.totals[1], 1200, 'fixed hours count toward the cap');
  const kristineMonday = a.assignments.filter((x) => x.studentId === 2 && x.date === MONDAY);
  assert.ok(kristineMonday.every((x) => x.end <= 600 || x.start >= 720), 'absent time stays free');
});

test('holidays and absences remove time', () => {
  const list = students();
  const result = generateSchedule({
    dates: dates(['2026-11-26', '2026-11-27']),
    students: list,
    tasks: TASKS,
    absences: [{ date: MONDAY, studentId: 3, start: 480, end: 960 }],
  });
  assertInvariants(result, list);
  assert.ok(result.assignments.every((a) => a.date < '2026-11-26'));
  assert.ok(!result.assignments.some((a) => a.studentId === 3 && a.date === MONDAY));
});
