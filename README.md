# sw_scheduler

Scheduler for the Financial Aid Office at Los Angeles City College. The student workers module is built; a staff scheduling module is planned next in the same app.

- Student profiles (name, contact, student ID, weekly hours, notes) and weekly availability.
- Automatic weekly schedule, Monday–Friday 8:00 AM – 4:00 PM, that respects availability, weekly hours (20 h; Towanda 25 h) and task priorities, rotating tasks every 2 hours.
- Week view (by student or by task), day view (one column per task position) and each student's own schedule.
- Absences: students report a day or hours off; the coordinator picks a replacement, uses ToFill, or leaves it uncovered.
- ToFill: placeholder (max 20 h/week) for required positions nobody can take; replace it with a real student later.
- Sign-in with a one-time code by email (Cloudflare Access). Coordinators (admins) manage everything; students see their own schedule, the team schedule (read-only, names only) and report or cancel their own absences.

## Stack

Cloudflare Workers (static assets + API) and Cloudflare D1 (SQLite). No framework and no build step: plain HTML/CSS/JS using the design system in `design-system/`.

```
public/           static app (index.html, css/, js/, shared/)
public/shared/    code used by both the browser and the Worker (scheduler, time helpers)
src/              Worker API (/api/*)
migrations/       D1 schema and seed data
tests/            node --test unit tests (scheduler, sign-in)
scripts/          design-system copy, demo setup (demo.mjs, demo-data.sql)
design-system/    tokens.css, components.css, README (source of truth for UI)
```

## Local development

Requires Node.js 20+.

```bash
npm install
```

```bash
cp .dev.vars.example .dev.vars
```

```bash
npm run dev
```

Open http://localhost:8787. Locally there is no Cloudflare Access: you land on a **dev sign-in** page where you pick who to sign in as (the admin from `ADMIN_EMAILS` in `.dev.vars`, or any student with an email on their profile). `npm run dev` copies the design system into `public/design-system/`, applies the D1 migrations to a local database in `.wrangler/` and starts the Worker.

```bash
npm test
```

To start over with a clean local database, stop the dev server and delete `.wrangler/state`.

### Demo for presentations

```bash
npm run demo
```

Resets the **local** database (never Cloudflare), gives every student a `<first name>@demo.test` email, loads the availability exceptions from the office notes, generates the current week, and prepares two absences: one already covered (a replacement plus ToFill) and one still pending. Then it keeps the app running at http://localhost:8787. Sign in as the coordinator `mmoreno@demo.test` or as any student, e.g. `torry@demo.test`. Stop with Ctrl+C; run it again to start the presentation over. Stop `npm run dev` first, since both use port 8787.

Suggested walkthrough: Week (stats, uncovered positions, by student / by task) → Day (spreadsheet-like view, edit a shift) → Absences (cover Irene's pending absence) → Replace ToFill → Students (Torry's availability) → Admins → sign out and sign in as Torry (own schedule, team schedule without private data, report and cancel an absence).

## Scheduling rules

| Task | Rule |
|---|---|
| Welcome Center | Priority 1. At least 1 person every slot, up to 4. Gets the extra hours. |
| Cranium Café | Priority 2. 1 person every slot. |
| Phones & Emails | Priority 3. 1 person every slot (one person handles both). |
| Scanning | Priority 4. 1 hour per day, at the time with the most spare people. |
| Voice mail | Reference only; never auto-assigned. Assign by hand. |

All of these are editable on the **Tasks** page. Regenerating a week keeps manual edits, absences and their replacements. Absent hours count toward the student's weekly hours.

## Sign-in and roles

| | Coordinator (admin) | Student |
|---|---|---|
| Who | Emails in the `ADMIN_EMAILS` secret or added on **Settings → Admins** | Active student whose profile email matches |
| Can | Everything | See own profile, availability and schedule; see the team week/day schedule (names only); report absences for today or later; cancel own absence while it still needs cover |

The Worker enforces this on every API call; the UI only hides controls. A student without an email on their profile can't sign in. An email that isn't registered sees a "You don't have access yet" page.

How it works in production: Cloudflare Access sends a one-time code by email and forwards a signed token (`Cf-Access-Jwt-Assertion`). The Worker verifies that token (signature, issuer `TEAM_DOMAIN`, audience `POLICY_AUD`, expiry) before anything else, so a request that bypasses Access gets 401. If `TEAM_DOMAIN` isn't set and dev sign-in isn't enabled, the API answers 503 instead of opening up.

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
5. Turn on sign-in. In the Cloudflare dashboard open the Worker → Settings → Domains & Routes and enable **Cloudflare Access** for the `workers.dev` URL (menu names may change). Use the **One-time PIN** login method and an **Allow → Everyone** policy: the app's own list (students' emails + admins) decides who gets in.
6. Copy the **team domain** and **AUD tag** shown when Access is enabled into `wrangler.jsonc` → `vars.TEAM_DOMAIN` and `vars.POLICY_AUD`. Store the coordinator email(s) as a secret, so they stay out of this public repo, then deploy again:
   ```bash
   npx wrangler secret put ADMIN_EMAILS
   ```

The app is served at `https://sw-scheduler.<account>.workers.dev`. Each person who signs in uses one of the 50 free Zero Trust seats; remove people who left under Zero Trust → Users.

## Roadmap

- Staff scheduling module: assign permanent staff to the Counter, Cranium Café and Backup around their contract shifts, lunches, remote days and liaison hours, with daily exceptions instead of a new schedule every day.
- Clock in / clock out.
