export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const ZONE = "Europe/Istanbul";
const turkeyOffset = 3 * HOUR;
const prefix = "ybst-study-interval:";
const calendar = new Intl.DateTimeFormat("tr-TR", { timeZone: ZONE, day: "numeric", month: "short" });
const longCalendar = new Intl.DateTimeFormat("tr-TR", { timeZone: ZONE, day: "numeric", month: "long", year: "numeric" });
const monthAndYear = new Intl.DateTimeFormat("tr-TR", { timeZone: ZONE, month: "long", year: "numeric" });
const month = new Intl.DateTimeFormat("tr-TR", { timeZone: ZONE, month: "short" });
const weekday = new Intl.DateTimeFormat("tr-TR", { timeZone: ZONE, weekday: "short" });

export function dateKey(moment = Date.now()) {
  return new Date(moment + turkeyOffset).toISOString().slice(0, 10);
}

export function dateStart(key) {
  const value = Date.parse(key + "T00:00:00+03:00");
  return Number.isFinite(value) && dateKey(value) === key ? value : NaN;
}

export function weekStart(moment) {
  const day = dateStart(dateKey(moment));
  const weekdayNumber = new Date(day + turkeyOffset).getUTCDay();
  return day - ((weekdayNumber + 6) % 7) * DAY;
}

export function studyPeriod(kind, anchor) {
  const wall = new Date(anchor + turkeyOffset);
  const year = wall.getUTCFullYear();
  const index = wall.getUTCMonth();
  const bound = (y, m) => Date.UTC(y, m, 1) - turkeyOffset;
  const bucket = (start, end, label, detail = label) => ({ start, end, label, detail, focus: 0, break: 0 });
  const day = dateStart(dateKey(anchor));
  if (kind === "day") {
    const buckets = Array.from({ length: 24 }, (_, hour) => {
      const start = day + hour * HOUR;
      return bucket(start, start + HOUR, String(hour).padStart(2, "0") + ":00");
    });
    return { start: day, end: day + DAY, label: longCalendar.format(day), buckets };
  }
  if (kind === "week") {
    const start = weekStart(anchor);
    const buckets = Array.from({ length: 7 }, (_, dayIndex) => {
      const date = start + dayIndex * DAY;
      return bucket(date, date + DAY, weekday.format(date), calendar.format(date));
    });
    return { start, end: start + 7 * DAY, label: calendar.format(start) + " – " + longCalendar.format(start + 6 * DAY), buckets };
  }
  if (kind === "month") {
    const start = bound(year, index);
    const end = bound(year, index + 1);
    const buckets = Array.from({ length: (end - start) / DAY }, (_, dayIndex) => {
      const date = start + dayIndex * DAY;
      return bucket(date, date + DAY, String(dayIndex + 1), calendar.format(date));
    });
    return { start, end, label: monthAndYear.format(start), buckets };
  }
  const buckets = Array.from({ length: 12 }, (_, i) => {
    const start = bound(year, i);
    return bucket(start, bound(year, i + 1), month.format(start));
  });
  return { start: bound(year, 0), end: bound(year + 1, 0), label: String(year), buckets };
}

export function durationLabel(ms) {
  const seconds = Math.floor(Math.max(0, ms || 0) / 1000);
  const units = [
    [Math.floor(seconds / 3600), "sa"],
    [Math.floor(seconds % 3600 / 60), "dk"],
    [seconds % 60, "sn"],
  ];
  return units.filter(([value]) => value > 0).map(([value, unit]) => value + " " + unit).join(" ") || "0 sn";
}

export function saveStudyInterval({ id, room, subject = "", mode, from, to }) {
  if (!id || !Number.isFinite(from) || !Number.isFinite(to) || to <= from) return;
  try {
    localStorage.setItem(prefix + id, JSON.stringify({ room, subject, mode, from, to }));
  } catch {
    // The timer can continue in browsers configured to block persistent storage.
  }
}

export function studyIntervals() {
  const intervals = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      try {
        const interval = JSON.parse(localStorage.getItem(key));
        if (interval && ["focus", "break"].includes(interval.mode) &&
            Number.isFinite(interval.from) && Number.isFinite(interval.to) && interval.to > interval.from) {
          intervals.push(interval);
        }
      } catch {
        // Skip entries damaged by a browser storage restore.
      }
    }
  } catch {
    // An empty history also works when persistent storage is unavailable.
  }
  return intervals;
}

export function summarizeStudy(period, intervals, room, selectedSubject = null) {
  const subjects = new Map();
  const buckets = period.buckets.map((bucket) => ({ ...bucket }));
  const totals = { focus: 0, break: 0 };
  for (const interval of intervals) {
    if (interval.room !== room || interval.to <= period.start || interval.from >= period.end) continue;
    const from = Math.max(interval.from, period.start);
    const to = Math.min(interval.to, period.end);
    const subject = interval.subject || "";
    const bySubject = subjects.get(subject) ?? { subject, focus: 0, break: 0 };
    bySubject[interval.mode] += to - from;
    subjects.set(subject, bySubject);
    if (selectedSubject !== null && selectedSubject !== subject) continue;
    totals[interval.mode] += to - from;
    for (const bucket of buckets) {
      const overlap = Math.min(to, bucket.end) - Math.max(from, bucket.start);
      if (overlap > 0) bucket[interval.mode] += overlap;
    }
  }
  return { buckets, totals, subjects: Array.from(subjects.values()).sort((a, b) => b.focus + b.break - a.focus - a.break) };
}
