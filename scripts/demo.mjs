// `npm run demo`: resets the LOCAL database, loads demo data, starts the app and
// prepares a ready-to-present week through the real API. Never touches Cloudflare.
//
//   1. Fresh local D1 (.wrangler/state) + migrations + scripts/demo-data.sql
//   2. Starts `wrangler dev` on http://localhost:8787 (Ctrl+C stops it)
//   3. As the coordinator: generates the current week, reports two absences,
//      covers one of them (a replacement + ToFill) and leaves the other pending.
// Run it again at any time to start the presentation over.

import { spawn, execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addDays, formatDateLong, formatWeekRange, mondayOf, todayISO, workingDay } from '../public/shared/time.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8787;
const BASE = `http://localhost:${PORT}`;

const step = (msg) => console.log(`\n▶ ${msg}`);
const fail = (msg) => {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
};

// stdin is not a terminal, so wrangler applies migrations without asking.
// Output is hidden unless a command fails, so the demo log stays readable.
const wrangler = (args) => {
  try {
    execFileSync('npx', ['wrangler', ...args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    process.stderr.write(String(err.stdout || '') + String(err.stderr || ''));
    fail(`wrangler ${args.join(' ')} failed.`);
  }
};

function portFree(port) {
  return new Promise((resolve) => {
    const srv = createServer()
      .once('error', () => resolve(false))
      .once('listening', () => srv.close(() => resolve(true)))
      .listen(port, '127.0.0.1');
  });
}

function devVars() {
  const file = join(root, '.dev.vars');
  if (!existsSync(file)) copyFileSync(join(root, '.dev.vars.example'), file);
  const vars = Object.fromEntries(
    readFileSync(file, 'utf8')
      .split('\n')
      .filter((l) => l.trim() && !l.trim().startsWith('#') && l.includes('='))
      .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
  );
  if (vars.DEV_AUTH !== '1') fail('.dev.vars must contain DEV_AUTH=1 for the demo sign-in page.');
  const admin = (vars.ADMIN_EMAILS || '').split(/[,\s]+/).find(Boolean);
  if (!admin) fail('.dev.vars must contain ADMIN_EMAILS with at least one email.');
  return { admin: admin.toLowerCase() };
}

async function waitForServer(child) {
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) fail('The dev server stopped while starting. See the messages above.');
    try {
      const res = await fetch(`${BASE}/api/me`);
      if (res.status === 401 || res.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  fail('The dev server did not start within 60 seconds.');
}

async function main() {
  if (!(await portFree(PORT))) {
    fail(`Port ${PORT} is in use. Stop the running app first (Ctrl+C in its terminal), then run npm run demo again.`);
  }
  const { admin } = devVars();

  step('Resetting the local database (only .wrangler/state on this computer)');
  rmSync(join(root, '.wrangler', 'state', 'v3', 'd1'), { recursive: true, force: true });
  wrangler(['d1', 'migrations', 'apply', 'DB', '--local']);
  wrangler(['d1', 'execute', 'DB', '--local', '--file', 'scripts/demo-data.sql']);

  step(`Starting the app on ${BASE}`);
  const child = spawn('npx', ['wrangler', 'dev', '--port', String(PORT)], { cwd: root, stdio: ['inherit', 'ignore', 'inherit'] });
  const stop = () => child.kill('SIGINT');
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  child.on('exit', (code) => process.exit(code ?? 0));
  await waitForServer(child);

  const api = async (method, path, body) => {
    const res = await fetch(`${BASE}/api${path}`, {
      method,
      headers: { cookie: `dev_email=${encodeURIComponent(admin)}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${path}: ${data.error || res.status}`);
    return data;
  };

  try {
    const monday = mondayOf(workingDay(todayISO()));
    const thursday = addDays(monday, 3);
    const friday = addDays(monday, 4);
    const { students } = await api('GET', '/students');
    const byName = (n) => students.find((s) => s.firstName === n);

    step(`Generating the week of ${formatWeekRange(monday)}`);
    await api('POST', `/weeks/${monday}/generate`);

    step(`Kristine reports she is sick on ${formatDateLong(thursday)} (covered)`);
    const { absence } = await api('POST', '/absences', { studentId: byName('Kristine').id, date: thursday, start: 480, end: 960, reason: 'Sick' });
    for (const [i, piece] of absence.pieces.entries()) {
      const replacement = piece.suggestions?.[0];
      if (i === 0 && replacement) {
        await api('POST', `/absences/${absence.id}/resolve`, { assignmentId: piece.id, action: 'replace', studentId: replacement.studentId, force: true });
      } else {
        await api('POST', `/absences/${absence.id}/resolve`, { assignmentId: piece.id, action: 'tofill', force: true });
      }
    }

    step(`Irene reports a doctor appointment on ${formatDateLong(friday)}, 12:00 – 4:00 PM (needs cover)`);
    await api('POST', '/absences', { studentId: byName('Irene').id, date: friday, start: 720, end: 960, reason: 'Doctor appointment' });
  } catch (err) {
    stop();
    fail(`Could not prepare the demo: ${err.message}`);
  }

  const monday = mondayOf(workingDay(todayISO()));
  console.log(`
────────────────────────────────────────────────────────────
  Demo ready: ${BASE}

  Sign in as (the page lists everyone):
    Coordinator   ${admin}
    Student       torry@demo.test  (or any <first name>@demo.test)

  Week:      ${BASE}/#/week/${monday}
  Absences:  ${BASE}/#/absences?week=${monday}

  Ctrl+C stops the app. Run "npm run demo" again to start over.
────────────────────────────────────────────────────────────
`);
}

main();
