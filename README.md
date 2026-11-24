# sw_scheduler

Student worker scheduler for the Financial Aid Office at Los Angeles City College.

- Student profiles (name, contact, student ID, weekly hours, notes) and weekly availability.
- Automatic weekly schedule, Monday–Friday 8:00 AM – 4:00 PM, that respects availability, weekly hours (20 h; Towanda 25 h) and task priorities, rotating tasks every 2 hours.
- Week view (by student or by task), day view (one column per task position) and each student's own schedule.
- Absences: students report a day or hours off; the coordinator picks a replacement, uses ToFill, or leaves it uncovered.
- ToFill: placeholder (max 20 h/week) for required positions nobody can take; replace it with a real student later.

## Stack

Cloudflare Workers (static assets + API) and Cloudflare D1 (SQLite). No framework and no build step: plain HTML/CSS/JS using the design system in `design-system/`.

```
public/           static app (index.html, css/, js/, shared/)
public/shared/    code used by both the browser and the Worker (scheduler, time helpers)
src/              Worker API (/api/*)
migrations/       D1 schema and seed data
tests/            node --test unit tests for the scheduler
design-system/    tokens.css, components.css, README (source of truth for UI)
```

## Local development

Requires Node.js 20+.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:8787. `npm run dev` copies the design system into `public/design-system/`, applies the D1 migrations to a local database in `.wrangler/` and starts the Worker.

```bash
npm test
```

To start over with a clean local database, stop the dev server and delete `.wrangler/state`.

## Scheduling rules

| Task | Rule |
|---|---|
| Welcome Center | Priority 1. At least 1 person every slot, up to 4. Gets the extra hours. |
| Cranium Café | Priority 2. 1 person every slot. |
| Phones & Emails | Priority 3. 1 person every slot (one person handles both). |
| Scanning | Priority 4. 1 hour per day, at the time with the most spare people. |
| Voice mail | Reference only; never auto-assigned. Assign by hand. |

All of these are editable on the **Tasks** page. Regenerating a week keeps manual edits, absences and their replacements. Absent hours count toward the student's weekly hours.

## Deploying to Cloudflare

Use a Cloudflare account dedicated to this app (not a personal or blog account), with an email that won't expire.

1. Log in with that account (check with `npx wrangler whoami`):
   ```bash
   npx wrangler login
   ```
2. Create the database and copy the printed `database_id` into `wrangler.jsonc`:
   ```bash
   npx wrangler d1 create sw-scheduler
   ```
3. Create the tables and seed data:
   ```bash
   npm run db:migrate:remote
   ```
4. Deploy:
   ```bash
   npm run deploy
   ```

The app is served at `https://sw-scheduler.<account>.workers.dev`.

### Protect it before sharing

The app has no login yet and student profiles include phone, email and student ID. Before sharing the link, turn on **Cloudflare Access** (Zero Trust, free up to 50 users) for the Worker's `workers.dev` URL (in the dashboard under the Worker's Settings → Domains & Routes; menu names may change), and allow only the office and student emails with a one-time PIN by email.

## Roadmap

- Login and roles (admin vs. student), so students only see their own schedule.
- Clock in / clock out.
