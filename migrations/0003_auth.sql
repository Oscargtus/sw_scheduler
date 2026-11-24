-- Sign-in: admins are matched by email (plus ADMIN_EMAILS in the Worker config);
-- students are matched by the email on their profile.

CREATE TABLE admins (
  email      TEXT PRIMARY KEY,                       -- stored lowercase
  added_by   TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One email = one student (case-insensitive). Empty emails are allowed.
CREATE UNIQUE INDEX idx_students_email ON students (lower(email)) WHERE email <> '';
