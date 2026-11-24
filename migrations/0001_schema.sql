-- sw_scheduler schema. Times are minutes after midnight (480 = 8:00 AM).
-- Dates are 'YYYY-MM-DD' strings in office local time (America/Los_Angeles).

CREATE TABLE students (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name      TEXT    NOT NULL,
  last_name       TEXT    NOT NULL DEFAULT '',
  email           TEXT    NOT NULL DEFAULT '',
  phone           TEXT    NOT NULL DEFAULT '',
  student_id      TEXT    NOT NULL DEFAULT '',
  weekly_cap_min  INTEGER NOT NULL DEFAULT 1200,          -- 20 h
  is_placeholder  INTEGER NOT NULL DEFAULT 0,             -- 1 = ToFill
  active          INTEGER NOT NULL DEFAULT 1,
  notes           TEXT    NOT NULL DEFAULT '',
  created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Ranges when a student CAN work. No rows for a weekday = not available that day.
CREATE TABLE availability (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  weekday    INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 5),  -- 1 = Monday
  start_min  INTEGER NOT NULL,
  end_min    INTEGER NOT NULL,
  CHECK (end_min > start_min)
);
CREATE INDEX idx_availability_student ON availability(student_id);

CREATE TABLE tasks (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  name               TEXT    NOT NULL,
  tone               TEXT    NOT NULL DEFAULT 'primary',   -- design-system tone-* class
  priority           INTEGER NOT NULL,                     -- 1 = filled first
  min_per_slot       INTEGER NOT NULL DEFAULT 0,           -- people needed every slot
  max_per_slot       INTEGER NOT NULL DEFAULT 1,
  daily_min_required INTEGER NOT NULL DEFAULT 0,           -- minutes per day (Scanning = 60)
  auto_assign        INTEGER NOT NULL DEFAULT 1,           -- 0 = reference only (Voice mail)
  is_overflow        INTEGER NOT NULL DEFAULT 0,           -- 1 = receives leftover hours (Welcome Center)
  sort_order         INTEGER NOT NULL DEFAULT 0,
  active             INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE holidays (
  date  TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT 'Office closed'
);

CREATE TABLE assignments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  date       TEXT    NOT NULL,
  student_id INTEGER NOT NULL REFERENCES students(id),
  task_id    INTEGER NOT NULL REFERENCES tasks(id),
  start_min  INTEGER NOT NULL,
  end_min    INTEGER NOT NULL,
  source     TEXT    NOT NULL DEFAULT 'auto' CHECK (source IN ('auto', 'manual')),
  locked     INTEGER NOT NULL DEFAULT 0,
  status     TEXT    NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'absent')),
  absence_id INTEGER REFERENCES absences(id) ON DELETE SET NULL,
  -- For an absent piece: how the gap was handled ('' pending, 'replaced', 'tofill', 'uncovered').
  cover_status    TEXT    NOT NULL DEFAULT '',
  -- For a replacement: the absent assignment it covers.
  replacement_for INTEGER REFERENCES assignments(id) ON DELETE CASCADE,
  CHECK (end_min > start_min)
);
CREATE INDEX idx_assignments_date ON assignments(date);
CREATE INDEX idx_assignments_student ON assignments(student_id, date);

CREATE TABLE absences (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id  INTEGER NOT NULL REFERENCES students(id),
  date        TEXT    NOT NULL,
  start_min   INTEGER NOT NULL,
  end_min     INTEGER NOT NULL,
  reason      TEXT    NOT NULL DEFAULT '',
  reported_at TEXT    NOT NULL DEFAULT (datetime('now')),
  resolution  TEXT    NOT NULL DEFAULT 'pending'
              CHECK (resolution IN ('pending', 'resolved')),
  CHECK (end_min > start_min)
);
CREATE INDEX idx_absences_date ON absences(date);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
