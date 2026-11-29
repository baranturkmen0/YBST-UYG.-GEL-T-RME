import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { RequestError } from "./room.js";

const SESSION_AGES = { admin: 8 * 3600, participant: 30 * 86_400 };
const UUID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

function digest(value) {
  return createHash("sha256").update(value).digest();
}

function hmac(key, message) {
  return createHmac("sha256", key).update(message).digest();
}

function verifyToken(token, key, role) {
  if (!token || token.length > 1024 || !/^[\w-]+\.[\w-]{43}$/.test(token)) return null;
  const [encoded, signature] = token.split(".");
  const signatureBytes = Buffer.from(signature, "base64url");
  if (!timingSafeEqual(hmac(key, encoded), signatureBytes)) return null;

  try {
    const claims = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (claims.role !== role || !UUID.test(claims.id) ||
        !Number.isSafeInteger(claims.exp) || claims.exp <= Date.now()) return null;
    return claims;
  } catch {
    return null;
  }
}

export function securityFor(request) {
  const { VERCEL, SESSION_SECRET, ADMIN_PASSWORD } = process.env;
  if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
    throw new RequestError(503, "Oda henüz yapılandırılmadı.");
  }
  const adminKey = ADMIN_PASSWORD?.length >= 16 && ADMIN_PASSWORD.length <= 128
    ? hmac(SESSION_SECRET, "admin\0" + ADMIN_PASSWORD)
    : null;
  const keys = { admin: adminKey, participant: hmac(SESSION_SECRET, "participant") };
  const cookiePrefix = VERCEL ? "__Host-pomo_" : "pomo_";
  const cookies = new Map(
    (request.headers.cookie ?? "").split(";").map((cookie) => {
      const divider = cookie.indexOf("=");
      return [cookie.slice(0, divider).trim(), cookie.slice(divider + 1)];
    }),
  );

  return {
    read(role) {
      return keys[role] ? verifyToken(cookies.get(cookiePrefix + role), keys[role], role) : null;
    },
    issue(role, details = {}) {
      const age = SESSION_AGES[role];
      const claims = { ...details, role, id: details.id ?? randomUUID(), exp: Date.now() + age * 1000 };
      const encoded = Buffer.from(JSON.stringify(claims)).toString("base64url");
      const value = encoded + "." + hmac(keys[role], encoded).toString("base64url");
      return { claims, cookie: this.cookie(role, value, age) };
    },
    cookie(role, value, age) {
      const attributes = "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + age;
      return cookiePrefix + role + "=" + value + attributes + (VERCEL ? "; Secure" : "");
    },
    acceptsPassword(password) {
      if (!adminKey) throw new RequestError(503, "Yönetici girişi henüz yapılandırılmadı.");
      return typeof password === "string" && timingSafeEqual(digest(password), digest(ADMIN_PASSWORD));
    },
    loginBucket() {
      const address = VERCEL ? request.headers["x-vercel-forwarded-for"] : request.socket.remoteAddress;
      return hmac(SESSION_SECRET, "login\0" + (address ?? "unknown")).toString("hex");
    },
  };
}

export function requireSameOrigin(request) {
  try {
    const origin = new URL(request.headers.origin);
    const allowedProtocol = process.env.VERCEL ? origin.protocol === "https:" : ["http:", "https:"].includes(origin.protocol);
    if (allowedProtocol && origin.host === request.headers.host) return;
  } catch {
    // Requests without a valid browser origin are rejected.
  }
  throw new RequestError(403, "Bu istek başka bir kaynaktan gönderilemez.");
}
