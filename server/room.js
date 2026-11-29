import { randomUUID } from "node:crypto";

const DEFAULT_MINUTES = 25;
const PARTICIPANT_LIMIT = 200;
const HISTORY_LIMIT = 12;

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function createRound(id) {
  return {
    id,
    durationMinutes: DEFAULT_MINUTES,
    startedAt: null,
    endsAt: null,
    pausedMs: null,
    finishedAt: null,
    participants: [],
  };
}

export function emptyRoom() {
  return { round: createRound("ilk-oturum"), history: [] };
}

function statusOf(round, now) {
  if (round.finishedAt !== null) return "finished";
  if (round.startedAt === null) return "waiting";
  if (round.pausedMs !== null) return "paused";
  return round.endsAt > now ? "running" : "finished";
}

function summaryOf(round) {
  return {
    id: round.id,
    startedAt: round.startedAt,
    endedAt: round.finishedAt ?? round.endsAt,
    durationMinutes: round.durationMinutes,
    participants: round.participants.map(({ name, focus }) => ({ name, focus })),
  };
}

export function presentRoom(state, participant, admin, showHistory, now) {
  const { round } = state;
  const status = statusOf(round, now);
  const finished = status === "finished";
  const ownEntry = round.participants.find(({ id }) => id === participant?.id);
  return {
    serverNow: now,
    admin,
    profile: participant?.name ? { name: participant.name } : null,
    ownEntry: ownEntry ? { name: ownEntry.name, focus: ownEntry.focus } : null,
    round: {
      id: round.id,
      status,
      startedAt: round.startedAt,
      endsAt: status === "running" ? round.endsAt : null,
      pausedMs: status === "paused" ? round.pausedMs : null,
      finishedAt: finished ? round.finishedAt ?? round.endsAt : null,
      durationMinutes: round.durationMinutes,
      participants: round.participants.map(({ id, name, focus }) => ({
        name,
        isYou: id === participant?.id,
        ...(finished ? { focus } : {}),
      })),
    },
    ...(showHistory ? {
      history: finished ? [summaryOf(round), ...state.history].slice(0, HISTORY_LIMIT) : state.history,
    } : {}),
  };
}

function checkCurrentRound(round, roundId) {
  if (round.id !== roundId) {
    throw new RequestError(409, "Oda yeni bir oturuma geçti. Lütfen yeniden dene.");
  }
}

function cleanText(value, limit, label) {
  if (typeof value !== "string") {
    throw new RequestError(400, label + " yaz.");
  }
  const text = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (!text || text.length > limit || /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(text)) {
    throw new RequestError(400, label + " 1 ile " + limit + " karakter arasında olmalı.");
  }
  return text;
}

export function saveEntry(state, body, participant, now) {
  const { round } = state;
  checkCurrentRound(round, body.roundId);
  if (statusOf(round, now) === "finished") {
    throw new RequestError(409, "Bu oturum tamamlandı. Yeni oturum açıldığında katılabilirsin.");
  }

  const name = cleanText(body.name, 32, "Görünen adın");
  const focus = cleanText(body.focus, 160, "Odak hedefin");
  const existing = round.participants.find(({ id }) => id === participant.id);
  if (existing) {
    Object.assign(existing, { name, focus });
  } else {
    if (round.participants.length >= PARTICIPANT_LIMIT) {
      throw new RequestError(409, "Bu oturumun katılımcı sınırına ulaşıldı.");
    }
    round.participants.push({ id: participant.id, name, focus });
  }
  return name;
}

export function changeRound(state, body, now) {
  const { round } = state;
  checkCurrentRound(round, body.roundId);
  const status = statusOf(round, now);
  switch (body.action) {
    case "start": {
      if (status !== "waiting") break;
      const minutes = body.minutes;
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) {
        throw new RequestError(400, "Odak süresi 1 ile 120 dakika arasında olmalı.");
      }
      round.durationMinutes = minutes;
      round.startedAt = now;
      round.endsAt = now + minutes * 60_000;
      return;
    }
    case "pause":
      if (status !== "running") break;
      round.pausedMs = round.endsAt - now;
      round.endsAt = null;
      return;
    case "resume":
      if (status !== "paused") break;
      round.endsAt = now + round.pausedMs;
      round.pausedMs = null;
      return;
    case "finish":
      if (status !== "running" && status !== "paused") break;
      round.finishedAt = now;
      round.endsAt = null;
      round.pausedMs = null;
      return;
    case "new":
      if (status !== "finished") break;
      state.history = [summaryOf(round), ...state.history].slice(0, HISTORY_LIMIT);
      state.round = createRound(randomUUID());
      return;
    default:
      throw new RequestError(400, "Geçersiz sayaç işlemi.");
  }
  throw new RequestError(409, "Sayaç değişti. Güncel durumu kontrol edip yeniden dene.");
}
