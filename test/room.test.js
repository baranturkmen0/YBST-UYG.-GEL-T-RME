import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { setImmediate as nextTurn } from "node:timers/promises";
import { after, before, test } from "node:test";
import { roomHandler } from "../api/room.js";
import { changeRound, emptyRoom, moderateEntry, presentRoom, saveEntry } from "../server/room.js";

const adminPassword = randomBytes(24).toString("base64url");
process.env.ADMIN_PASSWORD = adminPassword;
process.env.SESSION_SECRET = randomBytes(32).toString("base64url");

const files = new Map();
const store = {
  async read(path, empty) {
    return structuredClone(files.get(path) ?? { value: empty(), etag: null });
  },
  async write(path, value, etag) {
    await nextTurn();
    if ((files.get(path)?.etag ?? null) !== etag) return false;
    files.set(path, { value: structuredClone(value), etag: (etag ?? 0) + 1 });
    return true;
  },
};
const server = createServer(roomHandler(() => store));
let origin;

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + server.address().port;
});
after(() => new Promise((resolve) => server.close(resolve)));

function client() {
  const cookies = new Map();
  return {
    async request(body, { fetchOrigin = origin, history = false, cookieOverride, room, manage, chat } = {}) {
      const headers = { Cookie: cookieOverride ?? Array.from(cookies.values()).join("; ") };
      if (body) Object.assign(headers, { Origin: fetchOrigin, "Content-Type": "application/json" });
      const url = new URL("/api/room", origin);
      if (history) url.searchParams.set("history", "1");
      if (room) url.searchParams.set("room", room);
      if (manage) url.searchParams.set("manage", manage);
      if (chat) url.searchParams.set("chat", "1");
      const response = await fetch(url, { headers, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
      for (const cookie of response.headers.getSetCookie()) {
        const value = cookie.split(";")[0];
        const key = value.split("=")[0];
        if (cookie.includes("Max-Age=0")) cookies.delete(key);
        else cookies.set(key, value);
      }
      return { response, data: await response.json() };
    },
    cookie(name) {
      return cookies.get(name);
    },
  };
}

test("two browsers join concurrently and only see one another's focus after the shared timer ends", async () => {
  const deniz = client();
  const ece = client();
  const admin = client();
  const [first, second] = await Promise.all([deniz.request(), ece.request(), admin.request()]);
  assert.equal(first.data.round.id, second.data.round.id);
  assert.match(first.response.headers.get("set-cookie"), /HttpOnly; SameSite=Lax; Max-Age=2592000/);
  const roundId = first.data.round.id;
  const signIn = await admin.request({ intent: "admin.login", password: adminPassword });
  assert.equal(signIn.data.admin, true);
  assert.equal(signIn.response.headers.get("cache-control"), "no-store");
  assert.match(signIn.response.headers.get("set-cookie"), /HttpOnly; SameSite=Lax; Max-Age=28800/);

  const start = { intent: "admin.timer", action: "start", roundId, minutes: 25 };
  assert.equal((await deniz.request(start)).response.status, 401);
  const [firstJoin, secondJoin] = await Promise.all([
    deniz.request({ intent: "participant.save", roundId, name: "Deniz", focus: "Tasarım" }),
    ece.request({ intent: "participant.save", roundId, name: "Ece", focus: "Algoritma" }),
  ]);
  assert.equal(firstJoin.response.status, 200);
  assert.equal(secondJoin.response.status, 200);
  const waiting = (await deniz.request(null, { history: true })).data;
  assert.equal(waiting.round.participants.length, 2);
  assert.equal(waiting.ownEntry.focus, "Tasarım");
  assert.ok(waiting.round.participants.every((person) => !("focus" in person) && !("id" in person)));
  assert.deepEqual(waiting.history, []);

  const updated = await deniz.request({ intent: "participant.save", roundId, name: "Deniz", focus: "Arayüz tasarımı" });
  assert.equal(updated.data.round.participants.length, 2);
  assert.equal(updated.data.ownEntry.focus, "Arayüz tasarımı");

  const running = (await admin.request(start)).data;
  assert.equal(running.round.status, "running");
  assert.equal((await ece.request()).data.round.endsAt, running.round.endsAt);

  const timer = (action) => admin.request({ intent: "admin.timer", action, roundId });
  const paused = (await timer("pause")).data;
  assert.equal(paused.round.status, "paused");
  assert.equal((await deniz.request()).data.round.pausedMs, paused.round.pausedMs);
  assert.equal((await timer("resume")).data.round.status, "running");

  const finished = (await timer("finish")).data;
  assert.equal(finished.round.status, "finished");
  const result = (await ece.request()).data;
  assert.deepEqual(new Set(result.round.participants.map(({ focus }) => focus)), new Set(["Arayüz tasarımı", "Algoritma"]));
  assert.equal((await ece.request({ intent: "participant.save", roundId, name: "Ece", focus: "Yeni hedef" })).response.status, 409);

  const next = (await timer("new")).data;
  assert.notEqual(next.round.id, roundId);
  const history = (await deniz.request(null, { history: true })).data;
  assert.equal(history.history[0].participants.length, 2);
  assert.deepEqual(history.profile, { name: "Deniz" });
  assert.equal(history.ownEntry, null);
  assert.equal((await timer("start")).response.status, 409);
});

test("expired deadlines publish results without another write", () => {
  const state = emptyRoom();
  const roundId = state.round.id;
  const participant = { id: "demo" };
  saveEntry(state, { roundId, name: "Özge", focus: "Okuma" }, participant, 100);
  changeRound(state, { action: "start", minutes: 1, roundId }, 100);
  assert.equal(presentRoom(state, null, false, true, 60_099).round.status, "running");
  const expired = presentRoom(state, null, false, true, 60_100);
  assert.equal(expired.round.status, "finished");
  assert.equal(expired.round.participants[0].focus, "Okuma");
  assert.equal(expired.history[0].endedAt, 60_100);
});

test("the API rejects cross-origin actions, forged cookies, and repeated wrong passwords", async () => {
  const actor = client();
  const body = { intent: "admin.login", password: adminPassword };
  const signIn = await actor.request(body);
  const roundId = signIn.data.round.id;
  const { response: crossOrigin } = await actor.request(
    { intent: "admin.timer", action: "start", roundId, minutes: 25 },
    { fetchOrigin: "https://other.example" },
  );
  assert.equal(crossOrigin.status, 403);
  const realCookie = actor.cookie("pomo_admin");
  const [claims, signature] = realCookie.split(".");
  const replacement = signature[0] === "A" ? "B" : "A";
  const forged = await actor.request(
    { intent: "admin.timer", action: "start", roundId, minutes: 25 },
    { cookieOverride: claims + "." + replacement + signature.slice(1) },
  );
  assert.equal(forged.response.status, 401);
  const visitor = client();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    assert.equal((await visitor.request({ intent: "admin.login", password: "wrong" })).response.status, 401);
  }
  assert.equal((await visitor.request({ intent: "admin.login", password: "wrong" })).response.status, 429);
  assert.equal((await actor.request({ intent: "admin.logout" })).data.admin, false);
  assert.equal((await actor.request()).data.admin, false);
});

test("exam rooms have independent subjects, identities, timers and archives", async () => {
  const student = client();
  const visitor = client();
  const admin = client();
  const yks = { room: "yks", manage: "current" };
  const lgs = { room: "lgs" };

  assert.equal((await student.request(null, { room: "unknown" })).response.status, 404);
  const first = (await student.request(null, yks)).data;
  const lgsRound = (await student.request(null, lgs)).data.round;
  assert.notEqual(first.round.id, lgsRound.id);
  assert.equal(first.moderation, undefined);
  const entry = {
    intent: "participant.save", roundId: first.round.id,
    name: "Gezgin", focus: "20 problem çözmek", subject: "tyt-matematik",
  };
  assert.equal((await student.request({ ...entry, subject: "lgs-matematik" }, yks)).response.status, 400);
  assert.equal((await student.request({ ...entry, name: "mail@example.com" }, yks)).response.status, 400);
  assert.equal((await student.request({ ...entry, focus: "0555 123 45 67" }, yks)).response.status, 400);
  assert.equal((await student.request(entry, yks)).response.status, 200);
  assert.equal((await student.request(null, lgs)).data.profile, null);
  assert.deepEqual((await visitor.request(null, lgs)).data.round.participants, []);
  const waiting = (await visitor.request(null, yks)).data;
  assert.deepEqual(waiting.round.participants, [{ name: "Gezgin", isYou: false }]);
  assert.equal(waiting.moderation, undefined);

  const manager = (await admin.request({ intent: "admin.login", password: adminPassword }, yks)).data;
  const moderation = {
    intent: "admin.entry", roundId: manager.moderation.roundId,
    entryId: manager.moderation.entries[0].id, hidden: true,
  };
  assert.equal((await student.request(moderation, yks)).response.status, 401);
  assert.equal((await admin.request(moderation, yks)).response.status, 200);
  assert.deepEqual((await visitor.request(null, yks)).data.round.participants, []);
  const hiddenEdit = (await student.request({ ...entry, focus: "Yanlışları gözden geçirmek" }, yks)).data;
  assert.equal(hiddenEdit.ownEntry.hidden, true);

  const command = (action) => admin.request({ intent: "admin.timer", action, roundId: first.round.id, minutes: 1 }, yks);
  assert.equal((await command("start")).data.round.status, "running");
  assert.equal((await visitor.request(null, lgs)).data.round.status, "waiting");
  assert.equal((await admin.request({ ...moderation, hidden: false }, yks)).response.status, 200);
  assert.equal((await command("finish")).data.round.status, "finished");
  assert.equal((await visitor.request(null, yks)).data.round.participants[0].subject, "TYT · Temel Matematik");
  assert.equal((await command("new")).data.round.status, "waiting");
  assert.equal((await admin.request(moderation, yks)).response.status, 200);
  const archive = (await visitor.request(null, { ...yks, history: true })).data.history;
  assert.equal(archive.length, 1);
  assert.deepEqual(archive[0].participants, []);
  assert.deepEqual((await visitor.request(null, { ...lgs, history: true })).data.history, []);
});

test("original archived entries can be hidden and restored without rewriting identities", () => {
  const state = emptyRoom();
  state.history = [{
    id: "ilk-tur", startedAt: 10, endedAt: 100, durationMinutes: 25,
    participants: [{ name: "Deniz", focus: "Bir tasarım" }, { name: "Ece", focus: "Kod okumak" }],
  }];
  const read = (admin) => presentRoom(state, null, admin, true, 101, { manage: "ilk-tur" });
  const entryId = read(true).moderation.entries[1].id;
  const command = { roundId: "ilk-tur", entryId, hidden: true };
  moderateEntry(state, command);
  assert.deepEqual(read(false).history[0].participants, [{ name: "Deniz", focus: "Bir tasarım" }]);
  moderateEntry(state, { ...command, hidden: false });
  assert.equal(read(false).history[0].participants.length, 2);
  assert.equal(read(true).moderation.entries[1].id, entryId);
});

test("an admin can save a custom duration for the shared waiting timer", async () => {
  const admin = client();
  const visitor = client();
  const options = { room: "lgs" };
  const room = (await visitor.request(null, options)).data.round;
  const change = {
    intent: "admin.timer", action: "duration", roundId: room.id, minutes: 37,
  };
  assert.equal((await visitor.request(change, options)).response.status, 401);
  await admin.request({ intent: "admin.login", password: adminPassword }, options);
  for (const invalid of [0, 37.5, 121, "37"]) {
    assert.equal((await admin.request({ ...change, minutes: invalid }, options)).response.status, 400);
  }

  const saved = (await admin.request(change, options)).data.round;
  assert.equal(saved.status, "waiting");
  assert.equal(saved.endsAt, null);
  assert.equal(saved.durationMinutes, 37);
  assert.equal((await visitor.request(null, options)).data.round.durationMinutes, 37);

  const started = (await admin.request({ intent: "admin.timer", action: "start", roundId: room.id }, options)).data.round;
  assert.equal(started.status, "running");
  assert.equal(started.endsAt - started.startedAt, 37 * 60_000);
  assert.equal((await admin.request({ ...change, minutes: 19 }, options)).response.status, 409);
});

test("room chat separates messages, keeps nicknames and deduplicates a retry", async () => {
  const student = client();
  const visitor = client();
  const manager = client();
  const yks = { room: "yks", chat: true };
  const lgs = { room: "lgs", chat: true };
  const action = {
    intent: "chat.send", messageId: randomUUID(), name: "Gezgin",
    text: "Bugün 20 soru çözüyorum.",
  };
  assert.equal((await student.request(action, yks)).response.status, 401);
  assert.equal((await student.request(null, yks)).data.chat.needsName, true);
  assert.equal((await student.request({ ...action, text: "https://example.com" }, yks)).response.status, 400);
  const sent = (await student.request(action, yks)).data.chat;
  assert.equal(sent.needsName, false);
  assert.equal(sent.messages[0].name, "Gezgin");
  assert.equal(sent.messages[0].own, true);
  assert.equal((await student.request(action, yks)).data.chat.messages.length, 1);
  assert.equal((await student.request({ ...action, messageId: randomUUID() }, yks)).response.status, 429);

  const read = (await visitor.request(null, yks)).data.chat;
  assert.equal(read.messages[0].text, action.text);
  assert.equal(read.messages[0].own, false);
  assert.equal(read.messages[0].authorId, undefined);
  assert.deepEqual((await visitor.request(null, lgs)).data.chat.messages, []);
  assert.equal((await student.request(null, lgs)).data.chat.needsName, true);
  assert.equal((await visitor.request(null, { room: "yks" })).data.chat, undefined);

  const hide = { intent: "admin.chat", messageId: action.messageId, hidden: true };
  assert.equal((await visitor.request(hide, yks)).response.status, 401);
  const panel = { ...yks, manage: "current" };
  await manager.request({ intent: "admin.login", password: adminPassword }, panel);
  assert.equal((await manager.request(hide, panel)).data.chat.messages[0].hidden, true);
  assert.deepEqual((await visitor.request(null, yks)).data.chat.messages, []);
  assert.equal((await manager.request({ ...hide, hidden: false }, panel)).data.chat.messages[0].hidden, undefined);
});

test("only a current shared clock controller can pause it on leaving the foreground", () => {
  const state = emptyRoom();
  const roundId = state.round.id;
  const original = randomUUID();
  const next = randomUUID();

  changeRound(state, { action: "start", minutes: 1, roundId, controller: original }, 1000);
  const onLeave = (controller) => ({ action: "background", roundId, controller });
  assert.throws(() => changeRound(state, onLeave(next), 11_000), { status: 409 });
  changeRound(state, onLeave(original), 11_000);
  const paused = presentRoom(state, null, false, false, 21_000).round;
  assert.equal(paused.pausedMs, 50_000);
  assert.equal(paused.pausedInBackground, true);
  assert.equal(paused.controller, undefined);
  changeRound(state, { action: "resume", roundId, controller: next }, 21_000);
  assert.throws(() => changeRound(state, onLeave(original), 22_000), { status: 409 });
  const running = presentRoom(state, null, false, false, 22_000).round;
  assert.equal(running.status, "running");
  assert.equal(running.endsAt, 71_000);
  assert.equal(running.pausedInBackground, undefined);
});
