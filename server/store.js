import { setTimeout as delay } from "node:timers/promises";
import {
  BlobPreconditionFailedError,
  get,
  put,
} from "@vercel/blob";
import { emptyRoom, RequestError } from "./room.js";

function privateBlobStore(token) {
  const options = { access: "private", token };

  return {
    async read(path, empty) {
      const result = await get(path, { ...options, useCache: false });
      if (!result) return { value: empty(), etag: null };
      if (result.statusCode !== 200 || !result.stream) throw new Error("BlobReadFailed");
      const value = await new Response(result.stream).json();
      return { value, etag: result.blob.etag };
    },
    async write(path, value, etag) {
      try {
        await put(path, JSON.stringify(value), {
          ...options,
          contentType: "application/json",
          addRandomSuffix: false,
          allowOverwrite: etag !== null,
          ...(etag !== null ? { ifMatch: etag } : {}),
        });
        return true;
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError) return false;
        if (etag === null && (await this.read(path, () => null)).etag !== null) return false;
        throw error;
      }
    },
  };
}

export function productionStore() {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new RequestError(503, "Oda depolaması henüz yapılandırılmadı.");
  return privateBlobStore(token);
}

async function update(store, path, empty, change) {
  for (let attempt = 0; attempt < 7; attempt += 1) {
    const { value, etag } = await store.read(path, empty);
    const result = change(value, Date.now());
    if (await store.write(path, value, etag)) return { value, result };
    await delay(18 * (attempt + 1) + Math.random() * 35);
  }
  throw new RequestError(409, "Oda şu anda yoğun. Lütfen yeniden dene.");
}

const LOGIN_PATH = "ybst-pomodoro/login.json";
const ATTEMPT_WINDOW = 10 * 60_000;
const ATTEMPT_LIMIT = 6;

function roomPath(roomKey) {
  return roomKey === "ybst" ? "ybst-pomodoro/room.json" : "ybst-pomodoro/" + roomKey + "-room.json";
}

export async function readRoom(store, roomKey) {
  return (await store.read(roomPath(roomKey), () => emptyRoom(roomKey))).value;
}

export function updateRoom(store, roomKey, change) {
  return update(store, roomPath(roomKey), () => emptyRoom(roomKey), change);
}

export async function recordLoginFailure(store, bucket) {
  await update(store, LOGIN_PATH, () => ({ buckets: [] }), (value, now) => {
    value.buckets = value.buckets.filter(({ until }) => until > now);
    const existing = value.buckets.find(({ key }) => key === bucket);
    if (existing) {
      if (existing.attempts >= ATTEMPT_LIMIT) {
        throw new RequestError(429, "Çok fazla giriş denemesi. Birkaç dakika sonra tekrar dene.");
      }
      existing.attempts += 1;
    } else {
      value.buckets = value.buckets.slice(-511);
      value.buckets.push({ key: bucket, attempts: 1, until: now + ATTEMPT_WINDOW });
    }
  });
}
