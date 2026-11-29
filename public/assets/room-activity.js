import { inForeground, watchBackground } from "./foreground.js";
import { saveStudyInterval } from "./study-data.js";

const PRESENCE_INTERVAL = 25_000;

export function watchRoomActivity(room) {
  const token = crypto.randomUUID();
  let foreground = inForeground();
  let observation;
  let segment;
  let availableSince;
  let presence;
  let lastPulse = 0;
  let sequence = 0;

  function closeSegment(until = Date.now()) {
    if (!segment) return;
    saveStudyInterval({ ...segment, to: Math.min(until, segment.deadline) });
    segment = null;
  }

  function pulse(roundId, present) {
    const started = Date.now();
    lastPulse = started;
    void fetch("/api/room?" + new URLSearchParams({ room }), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intent: "participant.attend", roundId, present, token, sequence: ++sequence }),
      keepalive: !present,
    }).then((response) => {
      if (!response.ok && lastPulse === started) lastPulse = 0;
    }).catch(() => {
      if (lastPulse === started) lastPulse = 0;
    });
  }

  function updatePresence() {
    const { round, ownEntry } = observation?.data ?? {};
    const active = foreground && ownEntry && !ownEntry.removed && round?.targetMinutes &&
      ["waiting", "running"].includes(round.status);
    if (presence && (!active || presence !== round.id)) {
      pulse(presence, false);
      presence = null;
    }
    if (active && (presence !== round.id || Date.now() - lastPulse >= PRESENCE_INTERVAL)) {
      pulse(round.id, true);
      presence = round.id;
    }
  }

  function updateSegment() {
    const { round, ownEntry, serverNow } = observation?.data ?? {};
    const now = Date.now();
    const subject = ownEntry?.subjectId || "";
    if (!foreground || !ownEntry || ownEntry.removed) {
      availableSince = null;
    } else if (availableSince?.roundId !== round.id || availableSince.subject !== subject) {
      availableSince = { roundId: round.id, subject, at: now };
    }
    const valid = availableSince && round?.status === "running" && observation.deadline > now;
    if (segment && (!valid || segment.roundId !== round.id || segment.subject !== subject)) {
      const stopped = round?.id === segment.roundId ? round.pausedAt ?? round.finishedAt : null;
      closeSegment(stopped ? observation.received + stopped - serverNow : now);
    }
    if (valid && !segment) {
      segment = {
        id: crypto.randomUUID(), roundId: round.id, room, subject, mode: "focus",
        from: Math.max(availableSince.at, observation.received + (round.activeAt ?? round.startedAt) - serverNow),
        deadline: observation.deadline,
      };
    } else if (segment && valid) {
      segment.deadline = observation.deadline;
    }
  }

  function reconcile() {
    updateSegment();
    updatePresence();
  }

  watchBackground(() => {
    foreground = false;
    reconcile();
  });
  window.addEventListener("focus", () => {
    foreground = inForeground();
    reconcile();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      foreground = inForeground();
      reconcile();
    }
  });
  setInterval(() => {
    reconcile();
    if (segment) saveStudyInterval({ ...segment, to: Math.min(Date.now(), segment.deadline) });
  }, 10_000);

  return {
    disconnect() {
      closeSegment();
      observation = null;
      availableSince = null;
      updatePresence();
    },
    update(data) {
      const received = Date.now();
      observation = { data, received, deadline: received + data.round.endsAt - data.serverNow };
      reconcile();
    },
  };
}
