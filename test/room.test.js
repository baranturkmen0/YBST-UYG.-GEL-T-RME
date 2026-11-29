import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { setImmediate as nextTurn } from "node:timers/promises";
import { after, before, test } from "node:test";
import { roomHandler } from "../api/room.js";
import { changeRound, emptyRoom, presentRoom, saveEntry } from "../server/room.js";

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
    async request(body, { fetchOrigin = origin, history = false, cookieOverride } = {}) {
      const headers = { Cookie: cookieOverride ?? Array.from(cookies.values()).join("; ") };
      if (body) Object.assign(headers, { Origin: fetchOrigin, "Content-Type": "application/json" });
      const url = origin + "/api/room" + (history ? "?history=1" : "");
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
