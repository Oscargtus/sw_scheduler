-- Initial data: current student workers (first names only for now), the ToFill
-- placeholder, the office tasks and scheduling settings.
-- Everyone starts available Monday-Friday 8:00 AM - 4:00 PM.

INSERT INTO students (first_name, weekly_cap_min) VALUES
  ('Tauhid',   1200),
  ('Kristine', 1200),
  ('Lydia',    1200),
  ('Irene',    1200),
  ('Sergio',   1200),
  ('Torry',    1200),
  ('Towanda',  1500);   -- 25 h

INSERT INTO students (first_name, weekly_cap_min, is_placeholder, notes) VALUES
  ('ToFill', 1200, 1, 'Placeholder for open positions. Replace with a real student when someone covers these hours.');

INSERT INTO availability (student_id, weekday, start_min, end_min)
SELECT s.id, d.weekday, 480, 960
FROM students s
CROSS JOIN (SELECT 1 AS weekday UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5) d
WHERE s.is_placeholder = 0;

INSERT INTO tasks (name, tone, priority, min_per_slot, max_per_slot, daily_min_required, auto_assign, is_overflow, sort_order) VALUES
  ('Welcome Center',   'success',   1, 1, 4, 0,  1, 1, 1),
  ('Cranium Café',     'secondary', 2, 1, 1, 0,  1, 0, 2),
  ('Phones & Emails',  'warning',   3, 1, 1, 0,  1, 0, 3),
  ('Scanning',         'info',      4, 0, 1, 60, 1, 0, 4),
  ('Voice mail',       'neutral',   5, 0, 1, 0,  0, 0, 5);

INSERT INTO settings (key, value) VALUES
  ('day_start', '480'),        -- 8:00 AM, first hour students work
  ('day_end', '960'),          -- 4:00 PM, last hour students work
  ('slot_minutes', '30'),
  ('rotation_minutes', '120'), -- students rotate tasks every 2 hours
  ('min_segment_minutes', '60');
