import { changeRound, presentRoom, RequestError, saveEntry } from "../server/room.js";
import { requireSameOrigin, securityFor } from "../server/security.js";
import { productionStore, readRoom, recordLoginFailure, updateRoom } from "../server/store.js";

const MAX_BODY = 4096;

async function readJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] ?? "")) {
    throw new RequestError(415, "İstek JSON biçiminde olmalı.");
  }
  if (Number(request.headers["content-length"]) > MAX_BODY) {
    throw new RequestError(413, "İstek çok uzun.");
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY) throw new RequestError(413, "İstek çok uzun.");
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {
    // Malformed JSON is handled below.
  }
  throw new RequestError(400, "İstek okunamadı.");
}

function reply(response, status, payload) {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Vary", "Cookie");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.end(JSON.stringify(payload));
}

export function roomHandler(openStore) {
  return async function handler(request, response) {
    try {
      if (request.method !== "GET" && request.method !== "POST") {
        response.setHeader("Allow", "GET, POST");
        throw new RequestError(405, "Bu HTTP yöntemi desteklenmiyor.");
      }

      const auth = securityFor(request);
      let participant = auth.read("participant");
      let admin = Boolean(auth.read("admin"));
      let state;
      const url = new URL(request.url, "http://localhost");
      const showHistory = url.searchParams.get("history") === "1";
      const cookies = [];

      if (request.method === "GET") {
        state = await readRoom(openStore());
        if (!participant) {
          const session = auth.issue("participant");
          participant = session.claims;
          cookies.push(session.cookie);
        }
      } else {
        requireSameOrigin(request);
        const body = await readJson(request);
        switch (body.intent) {
          case "participant.save": {
            if (!participant) throw new RequestError(401, "Katılmak için önce odayı yeniden aç.");
            const updated = await updateRoom(openStore(), (value, now) => saveEntry(value, body, participant, now));
            state = updated.value;
            const session = auth.issue("participant", { id: participant.id, name: updated.result });
            participant = session.claims;
            cookies.push(session.cookie);
            break;
          }
          case "admin.login": {
            if (!auth.acceptsPassword(body.password)) {
              await recordLoginFailure(openStore(), auth.loginBucket());
              throw new RequestError(401, "Yönetici parolası hatalı.");
            }
            state = await readRoom(openStore());
            admin = true;
            cookies.push(auth.issue("admin").cookie);
            break;
          }
          case "admin.logout":
            cookies.push(auth.cookie("admin", "", 0));
            response.setHeader("Set-Cookie", cookies);
            return reply(response, 200, { admin: false });
          case "admin.timer":
            if (!admin) throw new RequestError(401, "Bu işlem için yönetici girişi gerekli.");
            state = (await updateRoom(openStore(), (value, now) => changeRound(value, body, now))).value;
            break;
          default:
            throw new RequestError(400, "Geçersiz oda işlemi.");
        }
      }

      if (cookies.length) response.setHeader("Set-Cookie", cookies);
      return reply(response, 200, presentRoom(state, participant, admin, showHistory, Date.now()));
    } catch (error) {
      if (error instanceof RequestError) return reply(response, error.status, { error: error.message });
      console.error("Pomodoro room request failed:", error?.name);
      return reply(response, 503, { error: "Odaya şu anda ulaşılamıyor. Lütfen yeniden dene." });
    }
  };
}

export default roomHandler(productionStore);
