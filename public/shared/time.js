// Time and date helpers shared by the browser app and the Worker.
// Times are minutes after midnight (480 = 8:00 AM). Dates are 'YYYY-MM-DD'
// strings handled in UTC so no time-zone shifts can creep in.

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isISODate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const d = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function toDate(iso) {
  return new Date(iso + 'T00:00:00Z');
}

function fromDate(d) {
  return d.toISOString().slice(0, 10);
}

export function addDays(iso, days) {
  const d = toDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return fromDate(d);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function weekdayOf(iso) {
  const day = toDate(iso).getUTCDay();
  return day === 0 ? 7 : day;
}

export function mondayOf(iso) {
  return addDays(iso, 1 - weekdayOf(iso));
}

/** The five working dates (Mon–Fri) of the week that starts on `monday`. */
export function weekDates(monday) {
  return [0, 1, 2, 3, 4].map((i) => addDays(monday, i));
}

/** Today's date in the office time zone. */
export function todayISO(timeZone = 'America/Los_Angeles') {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** Nearest working day: weekends roll forward to Monday. */
export function workingDay(iso) {
  const w = weekdayOf(iso);
  return w === 6 ? addDays(iso, 2) : w === 7 ? addDays(iso, 1) : iso;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Mon, Nov 23" */
export function formatDateShort(iso) {
  const d = toDate(iso);
  return `${WEEKDAYS[weekdayOf(iso) - 1] ?? ''}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`.replace(/^, /, '');
}

/** "Monday, November 23, 2026" */
export function formatDateLong(iso) {
  const d = toDate(iso);
  const name = WEEKDAY_NAMES[weekdayOf(iso) - 1] ?? (weekdayOf(iso) === 6 ? 'Saturday' : 'Sunday');
  return `${name}, ${MONTHS_LONG[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

/** "Nov 23 – 27, 2026" or "Nov 30 – Dec 4, 2026" */
export function formatWeekRange(monday) {
  const a = toDate(monday);
  const b = toDate(addDays(monday, 4));
  const left = `${MONTHS[a.getUTCMonth()]} ${a.getUTCDate()}`;
  const right = a.getUTCMonth() === b.getUTCMonth() ? `${b.getUTCDate()}` : `${MONTHS[b.getUTCMonth()]} ${b.getUTCDate()}`;
  return `${left} – ${right}, ${b.getUTCFullYear()}`;
}

/** 810 → "1:30 PM"; with { suffix: false } → "1:30" */
export function formatTime(min, { suffix = true } = {}) {
  const h24 = Math.floor(min / 60);
  const m = min % 60;
  const h12 = ((h24 + 11) % 12) + 1;
  const base = `${h12}:${String(m).padStart(2, '0')}`;
  return suffix ? `${base} ${h24 < 12 ? 'AM' : 'PM'}` : base;
}

/** "8:00 – 10:00 AM", "11:00 AM – 1:00 PM" */
export function formatRange(start, end) {
  if ((start < 720) === (end < 720)) return `${formatTime(start, { suffix: false })} – ${formatTime(end)}`;
  return `${formatTime(start)} – ${formatTime(end)}`;
}

/** 90 → "1.5 h", 1200 → "20 h" */
export function formatHours(min) {
  const h = Math.round((min / 60) * 10) / 10;
  return `${h} h`;
}

/** Options every `step` minutes from `from` to `to` inclusive. */
export function timeOptions(from, to, step = 30) {
  const out = [];
  for (let t = from; t <= to; t += step) out.push(t);
  return out;
}

export function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

/** Sort and merge overlapping or touching ranges: [{start, end}] */
export function mergeRanges(ranges) {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push({ start: r.start, end: r.end });
  }
  return out;
}

/** True if [start, end) is fully inside the union of `ranges`. */
export function rangeCovered(ranges, start, end) {
  return mergeRanges(ranges).some((r) => r.start <= start && r.end >= end);
}
