-- Demo data, loaded by `npm run demo` on top of a fresh local database.
-- Only for local presentations: emails use the reserved .test domain.

-- Demo coordinator (also the account the demo script uses to prepare the week).
INSERT INTO admins (email, added_by) VALUES ('mmoreno@demo.test', 'demo');

-- Every student gets a sign-in email: torry@demo.test, kristine@demo.test, …
UPDATE students SET email = lower(first_name) || '@demo.test' WHERE is_placeholder = 0;

-- Availability exceptions from the office's current spreadsheet notes
-- (clipped to student hours, 8:00 AM – 4:00 PM).
DELETE FROM availability
 WHERE student_id = (SELECT id FROM students WHERE first_name = 'Torry') AND weekday IN (1, 5);
INSERT INTO availability (student_id, weekday, start_min, end_min)
SELECT id, 1, 810, 960 FROM students WHERE first_name = 'Torry'      -- Mon 1:30 – 4:00
UNION ALL
SELECT id, 5, 600, 870 FROM students WHERE first_name = 'Torry';     -- Fri 10:00 – 2:30

DELETE FROM availability
 WHERE student_id = (SELECT id FROM students WHERE first_name = 'Kristine') AND weekday = 3;
INSERT INTO availability (student_id, weekday, start_min, end_min)
SELECT id, 3, 750, 960 FROM students WHERE first_name = 'Kristine';  -- Wed 12:30 – 4:00

DELETE FROM availability
 WHERE student_id = (SELECT id FROM students WHERE first_name = 'Towanda') AND weekday IN (1, 4);
INSERT INTO availability (student_id, weekday, start_min, end_min)
SELECT id, 1, 630, 960 FROM students WHERE first_name = 'Towanda'    -- Mon 10:30 – 4:00
UNION ALL
SELECT id, 4, 630, 960 FROM students WHERE first_name = 'Towanda';   -- Thu 10:30 – 4:00
