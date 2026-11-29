import { randomUUID } from "node:crypto";
import { studyRooms, subjectLabel } from "../public/assets/study-rooms.js";

const DEFAULT_MINUTES = 25;
const PARTICIPANT_LIMIT = 200;
const HISTORY_LIMIT = 12;
const PRESENCE_WINDOW = 38_000;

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

export function emptyRoom(roomKey = "ybst") {
  const id = roomKey === "ybst" ? "ilk-oturum" : roomKey + "-ilk-oturum";
  return { round: createRound(id), history: [] };
}

function statusOf(round, now) {
  if (round.finishedAt !== null) return "finished";
  if (round.startedAt === null) return "waiting";
  if (round.pausedMs !== null) return "paused";
  return round.endsAt > now ? "running" : "finished";
}

function activeElapsed(round, now) {
  if (round.startedAt === null) return 0;
  const total = round.durationMinutes * 60_000;
  if (round.finishedAt !== null) return round.finishedElapsedMs ?? 0;
  return Math.max(0, total - (round.pausedMs ?? Math.max(0, round.endsAt - now)));
}

function attendedMs(round, entry, now) {
  const time = entry.attendance;
  if (!time) return null;
  if (!Number.isFinite(time.seenAt)) return time.ms;
  const overlap = Math.min(now, time.seenAt + PRESENCE_WINDOW) -
    Math.max(time.seenAt, round.startedAt ?? now);
  const recent = Math.min(overlap, activeElapsed(round, now) - time.elapsed);
  return time.ms + Math.max(0, recent);
}

function mayRemove(round, entry, now) {
  const measured = attendedMs(round, entry, now);
  return !entry.removed && round.targetMinutes > 0 && statusOf(round, now) !== "waiting" &&
    measured !== null && measured < round.targetMinutes * 60_000;
}

export function recordPresence(state, body, participant, now) {
  const { round } = state;
  checkCurrentRound(round, body.roundId);
  if (typeof body.present !== "boolean" || typeof body.token !== "string" || !/^[a-f\d-]{36}$/i.test(body.token) ||
      !Number.isSafeInteger(body.sequence) || body.sequence < 1) {
    throw new RequestError(400, "Geçersiz katılım bildirimi.");
  }
  const entry = round.participants.find(({ id }) => id === participant.id);
  if (!entry || entry.removed) throw new RequestError(403, "Bu oturumda etkin bir katılım kaydın gerekli.");
  if (!round.targetMinutes) return;
  const current = entry.attendance;
  if (current?.token === body.token && body.sequence <= current.sequence) return;
  if (!body.present && current?.token !== body.token) return;
  const status = statusOf(round, now);
  const present = body.present && ["waiting", "running"].includes(status);
  entry.attendance = {
    ms: attendedMs(round, entry, now) ?? 0,
    token: body.token,
    sequence: body.sequence,
    ...(present ? { seenAt: now, elapsed: activeElapsed(round, now) } : {}),
  };
}

export function changeMembership(state, body, now) {
  const { round } = state;
  checkCurrentRound(round, body.roundId);
  const entry = round.participants.find(({ id }) => id === body.entryId);
  if (!entry) throw new RequestError(404, "Katılım kaydı bulunamadı.");
  if (typeof body.removed !== "boolean") throw new RequestError(400, "Geçersiz oda işlemi.");
  if (body.removed && !mayRemove(round, entry, now)) {
    throw new RequestError(409, "Yalnızca hedefin altında ölçümü olan katılımcılar çıkarılabilir.");
  }
  if (body.removed) entry.attendance = { ms: attendedMs(round, entry, now) };
  entry.removed = body.removed;
}

function summaryOf(round) {
  return {
    id: round.id,
    startedAt: round.startedAt,
    endedAt: round.finishedAt ?? round.endsAt,
    durationMinutes: round.durationMinutes,
    ...(round.targetMinutes ? { targetMinutes: round.targetMinutes } : {}),
    participants: round.participants.map((entry) => ({
      ...entry,
      attendedMs: attendedMs(round, entry, round.finishedAt ?? round.endsAt),
    })),
  };
}

function entryDetails(entry, room) {
  const subject = subjectLabel(room, entry.subject);
  return { name: entry.name, focus: entry.focus, ...(subject ? { subject } : {}) };
}

function legacyId(index) {
  return "eski-kayit-" + index;
}

function moderationOf(state, target, room, now) {
  const { round, history } = state;
  const selected = target === "current" ? round : history.find(({ id }) => id === target);
  return {
    roundId: selected?.id ?? null,
    targetMinutes: selected?.targetMinutes ?? 0,
    archived: history.map(({ id, endedAt }) => ({ id, endedAt })),
    entries: selected?.participants.map((entry, index) => ({
      ...entryDetails(entry, room),
      id: entry.id ?? legacyId(index),
      hidden: Boolean(entry.hidden),
      attendedMs: selected === round ? attendedMs(round, entry, now) : entry.attendedMs ?? null,
      ...(selected === round && entry.removed ? { removed: true } : {}),
      canRemove: selected === round && mayRemove(round, entry, now),
    })) ?? [],
  };
}

export function presentRoom(state, participant, admin, showHistory, now, { roomKey = "ybst", manage = null } = {}) {
  const room = studyRooms[roomKey];
  const { round } = state;
  const status = statusOf(round, now);
  const finished = status === "finished";
  const ownEntry = round.participants.find(({ id }) => id === participant?.id);
  const visible = (entries) => entries.filter(({ hidden, removed }) => !hidden && !removed);
  const archive = finished ? [summaryOf(round), ...state.history] : state.history;
  return {
    serverNow: now,
    admin,
    profile: participant?.name && (participant.room ?? "ybst") === roomKey ? { name: participant.name } : null,
    ownEntry: ownEntry ? {
      ...entryDetails(ownEntry, room),
      ...(ownEntry.subject ? { subjectId: ownEntry.subject } : {}),
      ...(ownEntry.hidden ? { hidden: true } : {}),
      ...(ownEntry.removed ? { removed: true } : {}),
      ...(round.targetMinutes ? { attendedMs: attendedMs(round, ownEntry, now) } : {}),
    } : null,
    round: {
      id: round.id,
      status,
      startedAt: round.startedAt,
      endsAt: status === "running" ? round.endsAt : null,
      ...(status === "running" ? { activeAt: round.activeAt ?? round.startedAt } : {}),
      pausedMs: status === "paused" ? round.pausedMs : null,
      ...(status === "paused" && round.pausedAt ? { pausedAt: round.pausedAt } : {}),
      ...(round.targetMinutes ? { targetMinutes: round.targetMinutes } : {}),
      ...(status === "paused" && round.pausedInBackground ? { pausedInBackground: true } : {}),
      finishedAt: finished ? round.finishedAt ?? round.endsAt : null,
      durationMinutes: round.durationMinutes,
      participants: visible(round.participants).map((entry) => ({
        ...(finished ? entryDetails(entry, room) : { name: entry.name }),
        isYou: entry.id === participant?.id,
      })),
    },
    ...(showHistory ? {
      history: archive.slice(0, HISTORY_LIMIT).map((item) => ({
        ...item,
        participants: visible(item.participants).map((entry) => entryDetails(entry, room)),
      })),
    } : {}),
    ...(admin && manage ? { moderation: moderationOf(state, manage, room, now) } : {}),
  };
}

function checkCurrentRound(round, roundId) {
  if (round.id !== roundId) {
    throw new RequestError(409, "Oda yeni bir oturuma geçti. Lütfen yeniden dene.");
  }
}

export function cleanText(value, limit, label) {
  if (typeof value !== "string") {
    throw new RequestError(400, label + " yaz.");
  }
  const text = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (!text || text.length > limit || /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(text)) {
    throw new RequestError(400, label + " 1 ile " + limit + " karakter arasında olmalı.");
  }
  return text;
}

export function checkContactDetails(value, message = "Takma ad ve hedef alanına telefon, e-posta veya bağlantı yazmadan tekrar dene.") {
  const linkOrEmail = /@|https?:\/\/|www\.|\b[\p{L}\d-]+\.(?:com|org|net|edu|gov|tr|io|me|gg|ly)\b/iu;
  const phone = /(?:\+?90[\s.-]*)?\b0?[\s(]*[2-5]\d{2}\)?(?:[\s.-]*\d){7}\b/u;
  if (linkOrEmail.test(value) || phone.test(value)) {
    throw new RequestError(400, message);
  }
}

export function saveEntry(state, body, participant, now, roomKey = "ybst") {
  const { round } = state;
  checkCurrentRound(round, body.roundId);
  if (statusOf(round, now) === "finished") {
    throw new RequestError(409, "Bu oturum tamamlandı. Yeni oturum açıldığında katılabilirsin.");
  }

  const room = studyRooms[roomKey];
  const exam = Boolean(room.groups);
  const name = cleanText(body.name, 32, exam ? "Takma adın" : "Görünen adın");
  const focus = exam && typeof body.focus === "string" && !body.focus.trim()
    ? ""
    : cleanText(body.focus, 160, "Odak hedefin");
  const details = { name, focus };
  if (exam) {
    if (!subjectLabel(room, body.subject)) throw new RequestError(400, "Bu oda için bir ders seç.");
    checkContactDetails(name);
    checkContactDetails(focus);
    details.subject = body.subject;
  }

  const existing = round.participants.find(({ id }) => id === participant.id);
  if (existing) {
    if (existing.removed) throw new RequestError(403, "Odaya katılımın bu oturum için sonlandırıldı.");
    if (round.targetMinutes && !existing.attendance) existing.attendance = { ms: 0 };
    Object.assign(existing, details);
  } else {
    if (round.participants.length >= PARTICIPANT_LIMIT) {
      throw new RequestError(409, "Bu oturumun katılımcı sınırına ulaşıldı.");
    }
    round.participants.push({
      id: participant.id, ...details,
      ...(round.targetMinutes ? { attendance: { ms: 0 } } : {}),
    });
  }
  return name;
}

export function moderateEntry(state, body) {
  if (typeof body.hidden !== "boolean") throw new RequestError(400, "Geçersiz katılım işlemi.");
  const session = state.round.id === body.roundId
    ? state.round
    : state.history.find(({ id }) => id === body.roundId);
  const entry = session?.participants.find((item, index) => (item.id ?? legacyId(index)) === body.entryId);
  if (!entry) throw new RequestError(404, "Katılım kaydı bulunamadı.");
  entry.hidden = body.hidden;
}

function setController(round, controller) {
  if (typeof controller === "string" && /^[a-f\d-]{36}$/i.test(controller)) {
    round.controller = controller;
  } else {
    delete round.controller;
  }
  delete round.pausedInBackground;
}

function validateMinutes(minutes, targetMinutes = 0) {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) {
    throw new RequestError(400, "Odak süresi 1 ile 120 dakika arasında olmalı.");
  }
  if (minutes < targetMinutes) throw new RequestError(400, "Odak süresi hedef süreden kısa olamaz.");
  return minutes;
}

export function changeRound(state, body, now) {
  const { round } = state;
  checkCurrentRound(round, body.roundId);
  const status = statusOf(round, now);
  switch (body.action) {
    case "target":
      if (status !== "waiting") break;
      if (!Number.isInteger(body.minutes) || body.minutes < 0 || body.minutes > round.durationMinutes) {
        throw new RequestError(400, "Hedef süre 0 ile " + round.durationMinutes + " dakika arasında olmalı.");
      }
      round.targetMinutes = body.minutes;
      for (const entry of round.participants) entry.attendance = { ms: 0 };
      return;
    case "duration":
      if (status !== "waiting") break;
      round.durationMinutes = validateMinutes(body.minutes, round.targetMinutes);
      return;
    case "start": {
      if (status !== "waiting") break;
      const minutes = validateMinutes(body.minutes === undefined ? round.durationMinutes : body.minutes, round.targetMinutes);
      round.durationMinutes = minutes;
      round.startedAt = now;
      round.activeAt = now;
      round.endsAt = now + minutes * 60_000;
      setController(round, body.controller);
      return;
    }
    case "pause":
    case "background": {
      const background = body.action === "background";
      if (background && (!round.controller || body.controller !== round.controller || status !== "running")) {
        throw new RequestError(409, "Sayaç başka bir işlemle güncellendi.");
      }
      if (status !== "running") break;
      round.pausedMs = round.endsAt - now;
      round.pausedAt = now;
      round.endsAt = null;
      setController(round);
      if (background) round.pausedInBackground = true;
      return;
    }
    case "resume":
      if (status !== "paused") break;
      round.endsAt = now + round.pausedMs;
      round.activeAt = now;
      round.pausedMs = null;
      delete round.pausedAt;
      setController(round, body.controller);
      return;
    case "finish":
      if (status !== "running" && status !== "paused") break;
      round.finishedElapsedMs = activeElapsed(round, now);
      round.finishedAt = now;
      round.endsAt = null;
      round.pausedMs = null;
      setController(round);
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
