import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkSite, createSite } from "./monitor.js";
import { resolvePublicAddress, UnsafeTargetError } from "./safety.js";
import { readSites, writeSites } from "./store.js";

const PORT = Number(process.env.PORT || 3000);
const HOST = "127.0.0.1";
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const MAX_BODY_BYTES = 16 * 1024;
let sites = readSites();

function json(response, status, value) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(JSON.stringify(value));
}

function safeSite(site) {
  const { history, ...summary } = site;
  const latest = history.at(-1);
  return {
    ...summary,
    checkCount: history.length,
    latestChanged: latest?.changed ?? false,
    latestCheckedAt: latest?.checkedAt ?? null,
  };
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("Request body is too large."), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Request body must be valid JSON."), { status: 400 });
  }
}

function checkHost(request) {
  if (request.headers.host !== `${HOST}:${PORT}`) {
    throw Object.assign(new Error("Use the local monitor address to access this service."), { status: 403 });
  }
}

function checkOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return;
  const expected = `http://${request.headers.host}`;
  if (origin !== expected || !/^127\.0\.0\.1:\d+$/.test(request.headers.host ?? "")) {
    throw Object.assign(new Error("Requests from other websites are not allowed."), { status: 403 });
  }
}

async function serveStatic(pathname, response) {
  const files = {
    "/": ["index.html", "text/html; charset=utf-8"],
    "/app.js": ["app.js", "text/javascript; charset=utf-8"],
    "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  };
  const file = files[pathname];
  if (!file) return false;
  const [name, contentType] = file;
  const body = await fs.readFile(path.join(PUBLIC_DIR, name));
  response.writeHead(200, {
    "content-type": contentType,
    "cache-control": "no-cache",
    "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  response.end(body);
  return true;
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${HOST}:${PORT}`);
    if (request.method === "GET" && await serveStatic(url.pathname, response)) return;
    if (!url.pathname.startsWith("/api/")) {
      json(response, 404, { error: "Not found." });
      return;
    }
    checkHost(request);
    if (request.method !== "GET") checkOrigin(request);
    const match = url.pathname.match(/^\/api\/sites(?:\/([^/]+)(?:\/(check|history))?)?$/);
    if (!match) {
      json(response, 404, { error: "Not found." });
      return;
    }
    const [, id, action] = match;
    if (request.method === "GET" && !id) {
      json(response, 200, sites.map(safeSite).sort((a, b) => (b.createdAt.localeCompare(a.createdAt))));
      return;
    }
    if (request.method === "POST" && !id) {
      const body = await readJson(request);
      const site = createSite(body.url);
      try {
        await resolvePublicAddress(new URL(site.url));
      } catch (error) {
        if (error instanceof UnsafeTargetError) throw error;
        // Keep pages with temporary DNS failures on the watchlist; checks still validate before connecting.
      }
      sites.unshift(site);
      writeSites(sites);
      try {
        await checkSite(site);
      } catch (error) {
        site.lastError = error.message;
        site.lastCheckedAt = new Date().toISOString();
      }
      writeSites(sites);
      json(response, 201, safeSite(site));
      return;
    }
    const siteIndex = sites.findIndex((site) => site.id === id);
    if (siteIndex < 0) {
      json(response, 404, { error: "Monitored page not found." });
      return;
    }
    const site = sites[siteIndex];
    if (request.method === "GET" && action === "history") {
      json(response, 200, site.history);
      return;
    }
    if (request.method === "POST" && action === "check") {
      try {
        await checkSite(site);
        writeSites(sites);
        json(response, 200, safeSite(site));
      } catch (error) {
        site.lastError = error.message;
        site.lastCheckedAt = new Date().toISOString();
        writeSites(sites);
        json(response, 502, { error: error.message, site: safeSite(site) });
      }
      return;
    }
    if (request.method === "DELETE" && !action) {
      sites.splice(siteIndex, 1);
      writeSites(sites);
      json(response, 200, { deleted: true });
      return;
    }
    json(response, 405, { error: "Method not allowed." });
  } catch (error) {
    json(response, error.status ?? (error.message.startsWith("Could not ") ? 500 : 400), { error: error.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Actualización webs is running at http://${HOST}:${PORT}`);
});
