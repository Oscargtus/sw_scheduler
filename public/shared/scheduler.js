// Weekly schedule generator. Pure and deterministic: same input → same output.
//
// The day is a grid of slots (30 min by default) grouped into rotation blocks
// (2 h by default). Phases, in order:
//   1. Coverage  – every task with min_per_slot > 0 gets its minimum in every
//                  slot, scarcest blocks first, tasks by priority.
//   2. Daily     – tasks with daily_min_required (Scanning: 1 h/day) get one
//                  run per day at the time with the most spare students.
//   3. Overflow  – students still under their weekly cap are added to the
//                  overflow task (Welcome Center) up to its max_per_slot.
//   4. ToFill    – required positions still empty go to the placeholder, up
//                  to its weekly cap. Whatever is left is reported uncovered.
//
// Students switch tasks between rotation blocks when possible, keep their day
// in one continuous shift when possible, and spread hours across the week.
// A run shorter than min_segment is only allowed when it extends a shift.

/**
 * @typedef {{ weekday: number, start: number, end: number }} Range
 * @typedef {{ id: number, capMin: number, isPlaceholder?: boolean, availability: Range[] }} Student
 * @typedef {{ id: number, priority: number, minPerSlot: number, maxPerSlot: number,
 *             dailyMinRequired: number, autoAssign: boolean, isOverflow: boolean }} Task
 * @typedef {{ date: string, studentId: number, taskId: number, start: number, end: number,
 *             status?: 'scheduled' | 'absent' }} Assignment
 */

export const DEFAULT_SETTINGS = {
  dayStart: 480,
  dayEnd: 960,
  slotMinutes: 30,
  rotationMinutes: 120,
  minSegmentMinutes: 60,
};

/**
 * @param {{
 *   dates: { date: string, weekday: number }[],   // working (non-holiday) dates
 *   students: Student[],
 *   tasks: Task[],
 *   fixed?: Assignment[],                          // kept as is (manual, locked, absent)
 *   absences?: { date: string, studentId: number, start: number, end: number }[],
 *   settings?: Partial<typeof DEFAULT_SETTINGS>,
 * }} input
 */
export function generateSchedule(input) {
  const cfg = { ...DEFAULT_SETTINGS, ...(input.settings || {}) };
  const { dayStart, slotMinutes: slot } = cfg;
  const S = Math.floor((cfg.dayEnd - cfg.dayStart) / slot);
  const B = Math.max(1, Math.round(cfg.rotationMinutes / slot));
  const nBlocks = Math.ceil(S / B);
  const minSeg = Math.max(1, Math.ceil(cfg.minSegmentMinutes / slot));
  const dates = input.dates;
  const D = dates.length;
  const dateIndex = new Map(dates.map((d, i) => [d.date, i]));
  const tasks = [...input.tasks].sort((a, b) => a.priority - b.priority || a.id - b.id);
  const T = tasks.length;
  const taskIndex = new Map(tasks.map((t, i) => [t.id, i]));

  const slotStart = (s) => dayStart + s * slot;
  const slotsOf = (start, end) => {
    const a = Math.max(0, Math.floor((start - dayStart) / slot));
    const b = Math.min(S, Math.ceil((end - dayStart) / slot));
    return [a, b];
  };
  const grid = (fill) => Array.from({ length: D }, () => new Array(S).fill(fill));

  // coverage[d][s][ti] = people on task ti in slot s of day d
  const cov = Array.from({ length: D }, () => Array.from({ length: S }, () => new Array(T).fill(0)));

  const states = [];
  const byId = new Map();
  for (const st of input.students) {
    const state = {
      id: st.id,
      placeholder: !!st.isPlaceholder,
      cap: Math.floor(st.capMin / slot),
      used: 0,
      avail: grid(false),
      work: grid(0), // task id or 0
      gen: grid(false), // slot produced by this run (vs fixed)
      flex: 0,
    };
    for (let d = 0; d < D; d++) {
      for (const r of st.availability || []) {
        if (r.weekday !== dates[d].weekday) continue;
        for (let s = 0; s < S; s++) {
          if (slotStart(s) >= r.start && slotStart(s) + slot <= r.end) state.avail[d][s] = true;
        }
      }
    }
    states.push(state);
    byId.set(st.id, state);
  }

  for (const a of input.absences || []) {
    const st = byId.get(a.studentId);
    const d = dateIndex.get(a.date);
    if (!st || d === undefined) continue;
    const [s0, s1] = slotsOf(a.start, a.end);
    for (let s = s0; s < s1; s++) st.avail[d][s] = false;
  }

  // Placeholder (ToFill) may hold several positions at once, so it is tracked apart.
  const placeholder = states.find((s) => s.placeholder) || null;
  const phSlots = Array.from({ length: D }, () => Array.from({ length: S }, () => new Set()));
  const phGen = Array.from({ length: D }, () => Array.from({ length: S }, () => new Set()));

  for (const a of input.fixed || []) {
    const st = byId.get(a.studentId);
    const d = dateIndex.get(a.date);
    const ti = taskIndex.get(a.taskId);
    if (!st || d === undefined) continue;
    const [s0, s1] = slotsOf(a.start, a.end);
    for (let s = s0; s < s1; s++) {
      st.used++;
      if (a.status === 'absent') {
        st.avail[d][s] = false;
        continue;
      }
      if (ti !== undefined) cov[d][s][ti]++;
      if (st.placeholder) phSlots[d][s].add(a.taskId);
      else st.work[d][s] = a.taskId;
    }
  }

  const real = states.filter((s) => !s.placeholder);
  for (const st of real) {
    for (let d = 0; d < D; d++) for (let s = 0; s < S; s++) if (st.avail[d][s]) st.flex++;
  }
  const maxFlex = Math.max(1, ...real.map((s) => s.flex));
  const capTotal = (st) => Math.max(1, st.cap);
  const dailyTarget = (st) => (D ? st.cap / D : st.cap); // in slots

  const isFree = (st, d, s) => st.avail[d][s] && !st.work[d][s];
  const worksAt = (st, d, s) => s >= 0 && s < S && !!st.work[d][s];
  const dayLoad = (st, d) => st.work[d].reduce((n, w) => n + (w ? 1 : 0), 0);
  const blockRange = (b) => [b * B, Math.min(S, (b + 1) * B)];

  function assign(st, d, a, e, taskId) {
    const ti = taskIndex.get(taskId);
    for (let s = a; s < e; s++) {
      st.work[d][s] = taskId;
      st.gen[d][s] = true;
      cov[d][s][ti]++;
    }
    st.used += e - a;
  }

  /** Maximal runs inside block b where the student is free and `wanted(s)` holds. */
  function candidateRuns(st, d, b, wanted) {
    const remaining = st.cap - st.used;
    if (remaining <= 0) return [];
    const [b0, b1] = blockRange(b);
    const runs = [];
    let s = b0;
    while (s < b1) {
      if (!(isFree(st, d, s) && wanted(s))) { s++; continue; }
      let e = s;
      while (e < b1 && isFree(st, d, e) && wanted(e)) e++;
      let a = s;
      let end = e;
      if (end - a > remaining) {
        // Keep the part that touches existing work so the shift stays continuous.
        if (worksAt(st, d, end) && !worksAt(st, d, a - 1)) a = end - remaining;
        else end = a + remaining;
      }
      const extendsShift = worksAt(st, d, a - 1) || worksAt(st, d, end);
      if (end - a >= minSeg || extendsShift) runs.push([a, end]);
      s = e;
    }
    return runs;
  }

  function sameTaskNearby(st, d, b, taskId) {
    for (const nb of [b - 1, b + 1]) {
      if (nb < 0 || nb >= nBlocks) continue;
      const [n0, n1] = blockRange(nb);
      for (let s = n0; s < n1; s++) if (st.work[d][s] === taskId) return true;
    }
    return false;
  }

  function baseScore(st, d, a, e, taskId, b) {
    let score = ((st.cap - st.used) / capTotal(st)) * 20;
    const load = dayLoad(st, d);
    const adjacent = worksAt(st, d, a - 1) || worksAt(st, d, e);
    if (adjacent) score += 8;
    else if (load > 0) score -= 10; // split shift
    if (sameTaskNearby(st, d, b, taskId)) score -= 12; // rotate every block
    const over = load + (e - a) - dailyTarget(st);
    const tolerance = 60 / slot;
    if (over > tolerance) score -= ((over * slot) / 60) * 6;
    score += (1 - st.flex / maxFlex) * 6; // use limited-availability students where they can work
    return score;
  }

  function pickBest(candidates) {
    candidates.sort((x, y) => y.score - x.score || x.st.id - y.st.id || x.a - y.a);
    return candidates[0] || null;
  }

  // ---- Phase 1: minimum coverage ------------------------------------------
  const coverageTasks = tasks.filter((t) => t.autoAssign && t.minPerSlot > 0);
  const units = [];
  for (let d = 0; d < D; d++) {
    for (let b = 0; b < nBlocks; b++) {
      const [b0, b1] = blockRange(b);
      let scarcity = 0;
      for (const st of real) {
        let n = 0;
        for (let s = b0; s < b1; s++) if (st.avail[d][s]) n++;
        scarcity += n / (b1 - b0);
      }
      units.push({ d, b, scarcity });
    }
  }
  units.sort((x, y) => x.scarcity - y.scarcity || x.d - y.d || x.b - y.b);

  for (const { d, b } of units) {
    const [b0, b1] = blockRange(b);
    for (const task of coverageTasks) {
      const ti = taskIndex.get(task.id);
      const wanted = (s) => cov[d][s][ti] < task.minPerSlot;
      for (let guard = 0; guard < S * 4; guard++) {
        let need = false;
        for (let s = b0; s < b1; s++) if (wanted(s)) need = true;
        if (!need) break;
        const candidates = [];
        for (const st of real) {
          for (const [a, e] of candidateRuns(st, d, b, wanted)) {
            const score = (e - a) * 10 + baseScore(st, d, a, e, task.id, b);
            candidates.push({ st, a, e, score });
          }
        }
        const best = pickBest(candidates);
        if (!best) break;
        assign(best.st, d, best.a, best.e, task.id);
      }
    }
  }

  // ---- Phase 2: daily requirements (e.g. Scanning 1 h/day) -----------------
  const dailyTasks = tasks.filter((t) => t.autoAssign && t.dailyMinRequired > 0);
  const coveredSlots = (d, ti) => cov[d].reduce((n, row) => n + (row[ti] > 0 ? 1 : 0), 0);
  for (let d = 0; d < D; d++) {
    for (const task of dailyTasks) {
      const ti = taskIndex.get(task.id);
      const len = Math.ceil(task.dailyMinRequired / slot) - coveredSlots(d, ti);
      if (len <= 0) continue;
      const options = [];
      for (let a = 0; a + len <= S; a++) {
        const e = a + len;
        let open = true;
        for (let s = a; s < e; s++) if (cov[d][s][ti] >= task.maxPerSlot) open = false;
        if (!open) continue;
        const free = real.filter((st) => {
          if (st.cap - st.used < len) return false;
          for (let s = a; s < e; s++) if (!isFree(st, d, s)) return false;
          return len >= minSeg || worksAt(st, d, a - 1) || worksAt(st, d, e);
        });
        const b = Math.floor(a / B);
        for (const st of free) {
          options.push({ st, a, e, score: free.length * 10 + baseScore(st, d, a, e, task.id, b) });
        }
      }
      const best = pickBest(options);
      if (best) assign(best.st, d, best.a, best.e, task.id);
    }
  }

  // ---- Phase 3: overflow (fill students up to their weekly cap) ------------
  const overflowTasks = tasks.filter((t) => t.autoAssign && t.isOverflow);
  for (let round = 0; round < S * D; round++) {
    let progress = false;
    const order = [...real].sort(
      (x, y) => (y.cap - y.used) / capTotal(y) - (x.cap - x.used) / capTotal(x) || x.id - y.id,
    );
    for (const st of order) {
      if (st.cap - st.used <= 0) continue;
      const candidates = [];
      for (const task of overflowTasks) {
        const ti = taskIndex.get(task.id);
        for (let d = 0; d < D; d++) {
          const open = (s) => cov[d][s][ti] < task.maxPerSlot;
          for (let b = 0; b < nBlocks; b++) {
            for (const [a, e] of candidateRuns(st, d, b, open)) {
              let crowd = 0;
              for (let s = a; s < e; s++) crowd += cov[d][s][ti];
              const score = (e - a) * 2 - (crowd / (e - a)) * 3 + baseScore(st, d, a, e, task.id, b);
              candidates.push({ st, d, a, e, taskId: task.id, score });
            }
          }
        }
      }
      candidates.sort((x, y) => y.score - x.score || x.d - y.d || x.a - y.a);
      const best = candidates[0];
      if (best) {
        assign(st, best.d, best.a, best.e, best.taskId);
        progress = true;
      }
    }
    if (!progress) break;
  }

  // ---- Phase 4: ToFill placeholder for required positions still empty ------
  const uncovered = [];
  const phAdd = (d, s, task) => {
    phSlots[d][s].add(task.id);
    phGen[d][s].add(task.id);
    cov[d][s][taskIndex.get(task.id)]++;
    placeholder.used++;
  };
  for (const task of coverageTasks) {
    const ti = taskIndex.get(task.id);
    for (let d = 0; d < D; d++) {
      for (let s = 0; s < S; s++) {
        while (cov[d][s][ti] < task.minPerSlot) {
          if (!placeholder || placeholder.used >= placeholder.cap || phSlots[d][s].has(task.id)) {
            uncovered.push({ d, s, taskId: task.id });
            break;
          }
          phAdd(d, s, task);
        }
      }
    }
  }
  for (const task of dailyTasks) {
    const ti = taskIndex.get(task.id);
    for (let d = 0; d < D; d++) {
      let missing = Math.ceil(task.dailyMinRequired / slot) - coveredSlots(d, ti);
      if (missing <= 0) continue;
      for (let s = 0; s < S && missing > 0; s++) {
        if (cov[d][s][ti] >= task.maxPerSlot) continue;
        if (!placeholder || placeholder.used >= placeholder.cap) break;
        phAdd(d, s, task);
        missing--;
      }
      for (let k = 0; k < missing; k++) uncovered.push({ d, s: -1, taskId: task.id, daily: true });
    }
  }

  // ---- Output ----------------------------------------------------------------
  const assignments = [];
  for (const st of real) {
    for (let d = 0; d < D; d++) {
      let s = 0;
      while (s < S) {
        if (!st.gen[d][s]) { s++; continue; }
        const taskId = st.work[d][s];
        let e = s;
        while (e < S && st.gen[d][e] && st.work[d][e] === taskId) e++;
        assignments.push({ date: dates[d].date, studentId: st.id, taskId, start: slotStart(s), end: slotStart(e) });
        s = e;
      }
    }
  }
  if (placeholder) {
    for (let d = 0; d < D; d++) {
      for (const task of tasks) {
        let s = 0;
        while (s < S) {
          if (!phGen[d][s].has(task.id)) { s++; continue; }
          let e = s;
          while (e < S && phGen[d][e].has(task.id)) e++;
          assignments.push({ date: dates[d].date, studentId: placeholder.id, taskId: task.id, start: slotStart(s), end: slotStart(e) });
          s = e;
        }
      }
    }
  }
  assignments.sort((x, y) => x.date.localeCompare(y.date) || x.start - y.start || x.taskId - y.taskId || x.studentId - y.studentId);

  // Merge uncovered slots into ranges.
  const gaps = [];
  for (const u of uncovered) {
    const date = dates[u.d].date;
    if (u.daily) {
      const g = gaps.find((x) => x.daily && x.date === date && x.taskId === u.taskId);
      if (g) g.minutes += slot;
      else gaps.push({ date, taskId: u.taskId, daily: true, minutes: slot });
      continue;
    }
    const start = slotStart(u.s);
    const g = gaps.find((x) => !x.daily && x.date === date && x.taskId === u.taskId && x.end === start);
    if (g) g.end = start + slot;
    else gaps.push({ date, taskId: u.taskId, start, end: start + slot });
  }

  const totals = {};
  for (const st of states) totals[st.id] = st.used * slot;
  const underCap = real
    .filter((st) => st.used < st.cap)
    .map((st) => ({ studentId: st.id, minutes: st.used * slot, capMin: st.cap * slot }));

  return {
    assignments,
    uncovered: gaps,
    totals,
    underCap,
    toFillMinutes: placeholder ? placeholder.used * slot : 0,
  };
}

/**
 * Required positions that nobody covers in a stored schedule.
 * Mirrors phase 1/2 requirements so the week view can show gaps after edits.
 */
export function findGaps({ dates, tasks, assignments, settings }) {
  const cfg = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  const slot = cfg.slotMinutes;
  const gaps = [];
  for (const { date } of dates) {
    const today = assignments.filter((a) => a.date === date && a.status !== 'absent');
    for (const task of tasks) {
      if (!task.autoAssign) continue;
      const mine = today.filter((a) => a.taskId === task.id);
      if (task.minPerSlot > 0) {
        let open = null;
        for (let t = cfg.dayStart; t < cfg.dayEnd; t += slot) {
          const n = mine.filter((a) => a.start <= t && a.end >= t + slot).length;
          if (n < task.minPerSlot) {
            if (open && open.end === t) open.end = t + slot;
            else gaps.push((open = { date, taskId: task.id, start: t, end: t + slot }));
          }
        }
      }
      if (task.dailyMinRequired > 0) {
        const covered = mine.reduce((n, a) => n + (a.end - a.start), 0);
        if (covered < task.dailyMinRequired) {
          gaps.push({ date, taskId: task.id, daily: true, minutes: task.dailyMinRequired - covered });
        }
      }
    }
  }
  return gaps;
}
