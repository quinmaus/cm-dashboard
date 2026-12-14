"use strict";

const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

const origin = "https://login.charlesmaus.com";
const seafile = "https://files.charlesmaus.com";
const directory = process.env.CM_FILES_STATE;
const signingKey = process.env.CM_FILES_SIGNING_KEY;
const encryptionKey = Buffer.from(process.env.CM_FILES_ENCRYPTION_KEY || "", "hex");
const uploadLimit = 100 * 1024 * 1024;
const port = Number(process.env.CM_FILES_PORT || 8791);
const repoId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const operations = ["directory", "download", "mkdir", "rename", "move"];

if (!directory || !/^[a-f0-9]{64}$/i.test(signingKey || "") || encryptionKey.length !== 32) {
  throw new Error("Set the gateway state directory and two independent 32-byte hexadecimal keys.");
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function authenticate(header) {
  const match = /^Bearer ([\w-]{1,1024})\.([\w-]{43})$/.exec(header || "");
  if (!match) throw new RequestError(401, "Sign in again.");
  const [, payload, signature] = match;
  const expected = crypto.createHmac("sha256", signingKey).update(payload).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) throw new RequestError(401, "Sign in again.");
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (!/^[a-f0-9]{64}$/.test(claims.sub) || claims.aud !== "cm-files" ||
      !Number.isSafeInteger(claims.exp) || claims.exp <= Date.now() || claims.exp > Date.now() + 180000) {
    throw new RequestError(401, "Refresh your CM Apps connection.");
  }
  return claims.sub;
}

function seal(value, subject) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
  cipher.setAAD(Buffer.from(subject));
  const bytes = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]);
}

function unseal(bytes, subject) {
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(subject));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8"));
}

async function binding(subject) {
  try {
    return unseal(await fs.readFile(path.join(directory, subject)), subject);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function writeBinding(subject, data) {
  const pending = path.join(directory, "." + crypto.randomUUID());
  await fs.writeFile(pending, seal(data, subject), { mode: 0o600, flag: "wx" });
  try {
    await fs.rename(pending, path.join(directory, subject));
  } finally {
    await fs.rm(pending, { force: true });
  }
}

async function json(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 8192) throw new RequestError(413, "Request is too large.");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new RequestError(400, "Invalid request."); }
}

async function sea(token, route, parameters = {}, method = "GET", body) {
  const url = new URL(route, seafile);
  url.search = new URLSearchParams(parameters);
  const headers = { Authorization: "Bearer " + token, Accept: "application/json" };
  if (typeof body === "string") headers["Content-Type"] = "application/json";
  const response = await fetch(url, { method, headers, body, redirect: "error", signal: AbortSignal.timeout(12000) });
  if ([401, 403].includes(response.status)) throw new RequestError(response.status, "Seafile denied this action. Check the connected account and library permissions.");
  if (response.status === 404) throw new RequestError(404, "This file or folder is unavailable.");
  if (!response.ok) throw new RequestError(502, "Charles Cloud could not complete this request.");
  if (method === "POST" && !response.headers.get("content-type")?.includes("application/json")) return {};
  return response.json();
}

function filePath(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.length > 2048 ||
      value.split("/").some(part => part === ".." || part === ".") || /[\\\u0000-\u001f]/.test(value)) {
    throw new RequestError(400, "Choose a valid file or folder.");
  }
  return value;
}

function filename(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 255 ||
      value === "." || value === ".." || /[/\\\u0000-\u001f]/.test(value)) {
    throw new RequestError(400, "Enter a valid name.");
  }
  return value;
}

function transferLink(value) {
  const url = new URL(value);
  if (url.origin !== seafile || url.username || url.password || !url.pathname.startsWith("/seafhttp/")) {
    throw new RequestError(502, "Charles Cloud returned an unexpected transfer address.");
  }
  return { url: url.href };
}

async function act(subject, input) {
  if (input.action === "preview" || input.action === "connect") {
    if (!/^[A-Za-z0-9_-]{20,256}$/.test(input.token || "")) throw new RequestError(400, "Enter a Seafile account API token.");
    const data = await sea(input.token, "/api2/account/info/");
    if (typeof data.email !== "string" || !data.email) throw new RequestError(502, "Seafile did not report an account identity.");
    if (input.action === "connect") {
      if (input.account !== data.email) throw new RequestError(400, "Verify the account again before connecting.");
      await writeBinding(subject, { account: data.email, token: input.token });
    }
    return { account: data.email };
  }
  if (input.action === "disconnect") {
    await fs.rm(path.join(directory, subject), { force: true });
    return { account: null };
  }
  const account = await binding(subject);
  if (input.action === "status") return { account: account?.account || null };
  if (!account) throw new RequestError(409, "Connect your Seafile account first.");
  if (input.action === "libraries") {
    const libraries = await sea(account.token, "/api2/repos/");
    return { libraries: libraries.map(({ id, name, permission, encrypted }) => ({ id, name, permission, encrypted })) };
  }
  if (!operations.includes(input.action) || !repoId.test(input.repo || "")) {
    throw new RequestError(400, "Choose a library and a file action.");
  }
  const file = filePath(input.path);
  const base = "/api2/repos/" + input.repo + "/";
  if (input.action === "directory") {
    const items = await sea(account.token, base + "dir/", { p: file });
    return { items: items.map(({ name, type, size, permission }) => ({ name, type, size, permission })) };
  }
  if (input.action === "download") return transferLink(await sea(account.token, base + "file/", { p: file }));
  if (input.action === "mkdir") {
    return sea(account.token, base + "dir/", { p: file.replace(/\/$/, "") + "/" + filename(input.name) },
      "POST", new URLSearchParams({ operation: "mkdir" }));
  }
  if (!["file", "dir"].includes(input.type)) throw new RequestError(400, "Choose a file or folder.");
  if (input.action === "move") {
    const dst = input.destinationRepo;
    const dest = filePath(input.destination);
    const src = path.posix.dirname(file);
    const name = filename(path.posix.basename(file));
    if (typeof dst !== "string" || !repoId.test(dst) || file.includes("//") || file.endsWith("/") ||
        dest.includes("//") || (dest.length > 1 && dest.endsWith("/"))) {
      throw new RequestError(400, "Choose a valid destination folder.");
    }
    if (dst === input.repo && src === dest) throw new RequestError(400, "Choose a different folder.");
    if (dst === input.repo && (dest === file || dest.startsWith(file + "/"))) {
      throw new RequestError(400, "A folder cannot be moved into itself.");
    }
    const libraries = await sea(account.token, "/api2/repos/");
    for (const id of [input.repo, dst]) {
      if (!libraries.some(l => l.id === id && l.permission === "rw" && !l.encrypted)) {
        throw new RequestError(403, "Both libraries must allow edits and be unencrypted.");
      }
    }
    const [source, destination] = await Promise.all([
      sea(account.token, base + "dir/", { p: src }),
      sea(account.token, "/api2/repos/" + dst + "/dir/", { p: dest })
    ]);
    const item = source.find(entry => entry.name === name && entry.type === input.type);
    if (!item || item.permission === "r") throw new RequestError(403, "Item unavailable or read-only. Refresh the folder.");
    if (destination.some(entry => entry.name === name)) {
      throw new RequestError(409, "An item with that name already exists there. Rename it or choose another folder.");
    }
    const result = await sea(account.token, "/api/v2.1/repos/sync-batch-move-item/", {}, "POST", JSON.stringify({
      src_repo_id: input.repo, src_parent_dir: src, src_dirents: [name],
      dst_repo_id: dst, dst_parent_dir: dest
    }));
    if (result?.success !== true) throw new RequestError(502, "Could not confirm the move. Refresh before trying again.");
    return { moved: true };
  }
  return sea(account.token, base + input.type + "/", { p: file }, "POST",
    new URLSearchParams({ operation: "rename", newname: filename(input.name) }));
}

async function upload(subject, req, url) {
  const account = await binding(subject);
  if (!account) throw new RequestError(409, "Connect your Seafile account first.");
  const repo = url.searchParams.get("repo");
  const folder = filePath(url.searchParams.get("path"));
  const type = req.headers["content-type"] || "";
  const size = Number(req.headers["content-length"]);
  if (!repoId.test(repo || "") || !/^multipart\/form-data; boundary=[^\r\n]+$/.test(type)) {
    throw new RequestError(400, "Choose a file and a library.");
  }
  if (!Number.isSafeInteger(size) || size <= 0 || size > uploadLimit) {
    throw new RequestError(413, "The upload must be smaller than 100 MB.");
  }
  const result = await sea(account.token, "/api2/repos/" + repo + "/upload-link/", { p: folder });
  const target = new URL(transferLink(result).url);
  target.searchParams.set("ret-json", "1");
  const reply = await fetch(target, {
    method: "POST", body: req, duplex: "half", redirect: "error",
    headers: { "Content-Type": type, "Content-Length": String(size) },
    signal: AbortSignal.timeout(180000)
  });
  if (!reply.ok) throw new RequestError(502, "Charles Cloud declined the upload.");
  return { uploaded: true };
}

const server = http.createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Vary", "Origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const send = (status, value) => { res.writeHead(status); res.end(JSON.stringify(value)); };
  if (req.url === "/health" && req.method === "GET") return send(200, { ok: true });
  const url = new URL(req.url, "http://localhost");
  if (!["/api", "/upload"].includes(url.pathname) || req.headers.origin !== origin) return send(404, { error: "Unavailable." });
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  if (req.method !== "POST") return send(405, { error: "Invalid method." });
  try {
    const subject = authenticate(req.headers.authorization);
    if (url.pathname === "/upload") return send(200, await upload(subject, req, url));
    const input = await json(req);
    if (!input || typeof input.action !== "string") throw new RequestError(400, "Invalid request.");
    send(200, await act(subject, input));
  } catch (error) {
    send(error.status || 502, { error: error.status ? error.message : "Files could not reach Charles Cloud. Try again." });
  }
});
if (require.main === module) {
  fs.mkdir(directory, { recursive: true, mode: 0o700 }).then(() => server.listen(port, "127.0.0.1"));
}
module.exports = { act, authenticate, upload };
