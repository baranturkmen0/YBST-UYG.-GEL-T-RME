import { inForeground, watchBackground } from "./foreground.js";
import { resolveRoom, studyRooms } from "./study-rooms.js";

const storageKey = "ybst-shared-timers-v1";
const platformPaths = new Set([
  ...Object.values(studyRooms).map(({ path }) => path),
  "/admin", "/gecmis", "/bireysel", "/program",
]);
const clocks = new Map();
const requests = new Set();
let internalNavigationUntil = 0;

try {
  const saved = JSON.parse(sessionStorage.getItem(storageKey));
  for (const clock of saved ?? []) {
    if (resolveRoom(clock.room) && typeof clock.roundId === "string" && typeof clock.controller === "string") {
      clocks.set(clock.room, clock);
    }
  }
} catch {
  // The open tab can still control its clock when session storage is unavailable.
}

function saveClocks() {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(Array.from(clocks.values())));
  } catch {
    // Keep the current tab's records in memory.
  }
}

export function forgetRoomClock(room, controller) {
  const clock = clocks.get(room);
  if (clock && (!controller || clock.controller === controller)) {
    clocks.delete(room);
    saveClocks();
  }
}

async function sendPause(clock, changed) {
  const { room, roundId, controller } = clock;
  if (requests.has(controller)) return;
  requests.add(controller);
  try {
    const response = await fetch("/api/room?" + new URLSearchParams({ room }), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intent: "admin.timer", action: "background", roundId, controller }),
      keepalive: true,
    });
    if (response.ok || response.status === 401 || response.status === 409) {
      forgetRoomClock(room, controller);
      changed();
    }
  } catch {
    // The recorded request can be retried when the tab is focused or reconnects.
  } finally {
    requests.delete(controller);
  }
}

let onClockUpdate = () => {};

function pauseOnDeparture() {
  if (Date.now() < internalNavigationUntil || clocks.size === 0) return;
  for (const clock of clocks.values()) clock.pauseRequested = true;
  saveClocks();
  retryPending();
}

function retryPending() {
  for (const clock of clocks.values()) {
    if (clock.pauseRequested) void sendPause(clock, onClockUpdate);
  }
}

export function ownRoomClock(room, roundId, controller) {
  clocks.set(room, { room, roundId, controller });
  saveClocks();
  if (!inForeground()) pauseOnDeparture();
}

function markInternalNavigation(url) {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (url.origin !== location.origin || !platformPaths.has(path)) return;
  if (url.pathname === location.pathname && url.search === location.search) return;
  internalNavigationUntil = Date.now() + 1600;
}

export function navigateInPlatform(href) {
  markInternalNavigation(new URL(href, location.origin));
  location.assign(href);
}

export function watchSharedTimers(changed) {
  onClockUpdate = changed;
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("a[href]");
    if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
    markInternalNavigation(new URL(link.href));
  });
  watchBackground(pauseOnDeparture);
  window.addEventListener("focus", retryPending);
  window.addEventListener("online", retryPending);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) retryPending();
  });
  retryPending();
}
