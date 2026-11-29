import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { roomHandler } from "../api/room.js";

const directory = resolve(process.env.POMODORO_DATA_DIR || ".data");
const publicDirectory = resolve("public");
const configuration = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
await mkdir(directory, { recursive: true });
process.env.SESSION_SECRET ||= randomBytes(32).toString("hex");

async function read(path, empty) {
  try {
    const file = await readFile(join(directory, path));
    const etag = createHash("sha256").update(file).digest("hex");
    return { value: JSON.parse(file), etag };
  } catch (error) {
    if (error.code === "ENOENT") return { value: empty(), etag: null };
    throw error;
  }
}

const pending = new Map();
const store = {
  read,
  async write(path, value, etag) {
    const previous = pending.get(path) || Promise.resolve();
    const writing = previous.catch(() => {}).then(async () => {
      if ((await read(path, () => null)).etag !== etag) return false;
      const file = join(directory, path);
      const temporary = file + "." + randomUUID() + ".tmp";
      await mkdir(dirname(file), { recursive: true });
      try {
        await writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
        await rename(temporary, file);
      } finally {
        await rm(temporary, { force: true });
      }
      return true;
    });
    pending.set(path, writing);
    try {
      return await writing;
    } finally {
      if (pending.get(path) === writing) pending.delete(path);
    }
  },
};

const api = roomHandler(() => store);
const pages = new Set(["/", ...configuration.rewrites.map(({ source }) => source)]);
const types = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".woff2", "font/woff2"],
  [".png", "image/png"],
]);
const port = Number(process.env.PORT || "3100");

createServer(async (request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  for (const { key, value } of configuration.headers[0].headers) response.setHeader(key, value);
  if (pathname === "/api/room") return api(request, response);

  const file = pages.has(pathname.replace(/\/$/, "") || "/") ? "/index.html" : pathname;
  const type = types.get(file.slice(file.lastIndexOf(".")));
  const isAsset = /^\/assets\/[a-z0-9.-]+$/.test(file);
  if (type && (isAsset || file === "/index.html") && ["GET", "HEAD"].includes(request.method)) {
    try {
      const bytes = await readFile(join(publicDirectory, file));
      response.setHeader("Content-Type", type);
      return response.end(request.method === "HEAD" ? undefined : bytes);
    } catch (error) {
      if (error.code !== "ENOENT") {
        response.statusCode = 500;
        return response.end("Dosya yüklenemedi");
      }
    }
  }
  response.statusCode = 404;
  response.end("Sayfa bulunamadı");
}).listen(port, "0.0.0.0", () => {
  console.log("Mini Pomodoro · http://localhost:" + port);
});
