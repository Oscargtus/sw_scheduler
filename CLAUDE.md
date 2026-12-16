# time_scheduler

sw_scheduler: a scheduler for FAO (Financial Aid Office, Los Angeles City College) student workers. UI text is in English. The UI is defined by the design system in `design-system/`.

## App structure

- Cloudflare Worker + static assets + D1. No framework, no build step. Config in `wrangler.jsonc`.
- `public/` static app: `index.html` shell, `js/app.js` hash router, `js/views/*` one module per page, `css/app.css` (app-* classes only).
- `public/shared/` runs in both browser and Worker: `scheduler.js` (pure, deterministic generator) and `time.js`.
- `src/worker.js` JSON API under `/api/*`; `src/db.js` D1 helpers.
- `migrations/` D1 schema + seed. Times are minutes after midnight; dates are `YYYY-MM-DD` strings.
- `public/design-system/` is a gitignored copy made by `npm run copy-ds`; edit `design-system/` instead.
- Auth: `src/auth.js` verifies the Cloudflare Access JWT (or the dev cookie locally) and decides the role; every route in `src/worker.js` declares its access (`'admin'` is the default, `'user'` routes check ownership inside). Never rely on the UI for permissions; students must never receive other students' email, phone, student ID, notes or absence reasons. Local sign-in needs `.dev.vars` (copy `.dev.vars.example`).
- Scheduling rules (priorities, ToFill, rotation, absences) are summarized in `README.md`. Change generator behavior in `scheduler.js` and cover it in `tests/scheduler.test.js`.

## Repository

- GitHub repository: `Oscargtus/sw_scheduler` (public), remote `origin`, branch `main`. This folder is the project root.
- Never commit the WowDash template folders (licensed third-party code) — keep them out of the repo.

## Design system — source of truth

- **Read `design-system/README.md` before writing any UI.** It lists every token and component class. Open `tokens.css` / `components.css` only when you need a detail the README doesn't cover.
- `design-system/demo.html` is the reference app page (shell, calendar, forms, toast, dark mode). Copy markup patterns from it.
- Load order on every page: Inter font → `tokens.css` → `components.css` → app CSS.

## UI rules

- Build UI from existing `ui-*` classes. Before writing new CSS, check the README for a component that already does it.
- No hard-coded colors, spacing, radii, font sizes or shadows in app code — use `var(--token)`. If a needed value doesn't exist, ask before adding a token.
- Color variants via `tone-*` classes; state via ARIA attributes (`aria-current`, `aria-pressed`, `aria-selected`, `aria-checked`, `aria-invalid`); layout state via `is-*` classes.
- New app-specific components: put them in the app's own CSS file, prefix them `app-`, and build them only from tokens. If one turns out reusable, propose moving it into `design-system/components.css` (prefix `ui-`) and documenting it in the README.
- Dark mode is `data-theme="dark"` on `<html>`; everything must work in both themes.
- Accessibility: icon-only buttons get `aria-label`, decorative icons `aria-hidden="true"`, keep visible focus (`--focus-ring*`).

## Editing the design system

- Do not change `design-system/tokens.css` or existing `ui-*` classes without asking — the whole app depends on them.
- When you add or change a component, update `design-system/README.md` and, if visual, `demo.html` in the same change.

## Out of scope

- The original WowDash admin templates were only used to extract the design system. Don't search, read or copy from them, even if they're still on disk.

## Commands

```bash
npm run dev      # app at http://localhost:8787 (local D1 in .wrangler/; dev sign-in page)
npm run demo     # resets the LOCAL db, loads demo data (scripts/demo-data.sql) and a ready week
npm test         # scheduler unit tests
```

Design-system demo only:
```bash
python3 -m http.server 8765 --directory design-system
```
Then open http://localhost:8765/demo.html.

## Deployment

- Separate Cloudflare account for this app (not the owner's blog account). Run `npx wrangler whoami` before any `--remote` or `deploy` command and stop if it's the wrong account.
- Production sign-in needs `TEAM_DOMAIN` and `POLICY_AUD` in `wrangler.jsonc` `vars` and the `ADMIN_EMAILS` secret (`npx wrangler secret put ADMIN_EMAILS`; never commit emails, the repo is public). Without them the API answers 503.
- Production: Worker and D1 database `sw-scheduler`, URL https://sw-scheduler.sw-scheduler.workers.dev.
