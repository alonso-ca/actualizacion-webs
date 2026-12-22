import http from "node:http";
import https from "node:https";
import { createHash, randomUUID } from "node:crypto";
import { resolvePublicAddress, validateHttpUrl } from "./safety.js";

const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 15_000;

const entityMap = {
  amp: "&",
  apos: "'",
  gt: ">",
  nbsp: " ",
  quot: '"',
  lt: "<",
};

function decodeEntities(value) {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);?/g, (_, code) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&([a-z]+);/gi, (match, name) => entityMap[name.toLowerCase()] ?? match);
}

export function extractReadableText(body, contentType = "") {
  let text = body;
  if (/html|xhtml/i.test(contentType) || /<\/?[a-z][\s>]/i.test(body)) {
    text = body
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<(br|hr)\b[^>]*>/gi, "\n")
      .replace(/<\/(p|div|section|article|li|h[1-6]|tr|blockquote|main|header|footer)\s*>/gi, "\n")
      .replace(/<[^>]*>/g, " ");
  }
  return decodeEntities(text)
    .replace(/\r/g, "")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function createDiff(previous, current) {
  const before = previous.split("\n").filter(Boolean);
  const after = current.split("\n").filter(Boolean);
  if (before.length * after.length > 40_000) {
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    let oldEnd = before.length - 1;
    let newEnd = after.length - 1;
    while (oldEnd >= start && newEnd >= start && before[oldEnd] === after[newEnd]) {
      oldEnd--;
      newEnd--;
    }
    return { added: after.slice(start, newEnd + 1), removed: before.slice(start, oldEnd + 1) };
  }

  const rows = Array.from({ length: before.length + 1 }, () => new Uint32Array(after.length + 1));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      rows[i][j] = before[i] === after[j]
        ? rows[i + 1][j + 1] + 1
        : Math.max(rows[i + 1][j], rows[i][j + 1]);
    }
  }
  const added = [];
  const removed = [];
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      i++;
      j++;
    } else if (rows[i + 1][j] >= rows[i][j + 1]) {
      removed.push(before[i++]);
    } else {
      added.push(after[j++]);
    }
  }
  removed.push(...before.slice(i));
  added.push(...after.slice(j));
  return { added, removed };
}

function requestPage(url, address) {
  const transport = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.request(url, {
      method: "GET",
      agent: false,
      headers: {
        "accept": "text/html,text/plain,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5",
        "accept-encoding": "identity",
        "user-agent": "ActualizacionWebs/1.0 (+website change monitor)",
      },
      lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
      timeout: REQUEST_TIMEOUT_MS,
    }, (response) => {
      const chunks = [];
      let size = 0;
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) {
          response.destroy(new Error("The page is larger than the 1 MiB check limit."));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => resolve({
        statusCode: response.statusCode ?? 0,
        headers: response.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      }));
      response.on("error", reject);
    });
    request.on("timeout", () => request.destroy(new Error("The website took too long to respond.")));
    request.on("error", reject);
    request.end();
  });
}

export async function fetchPage(input) {
  let url = validateHttpUrl(input);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const address = await resolvePublicAddress(url);
    const response = await requestPage(url, address);
    if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
      const location = response.headers.location;
      if (!location) throw new Error("The website returned a redirect without a destination.");
      if (redirects === MAX_REDIRECTS) throw new Error("The website redirected too many times.");
      url = validateHttpUrl(new URL(location, url).toString());
      continue;
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`The website returned HTTP ${response.statusCode}.`);
    }
    const text = extractReadableText(response.body, response.headers["content-type"] ?? "");
    if (!text) throw new Error("The page did not contain readable text.");
    return {
      url: url.toString(),
      text,
      hash: createHash("sha256").update(text).digest("hex"),
      statusCode: response.statusCode,
    };
  }
  throw new Error("The website redirected too many times.");
}

export function createSite(input, now = new Date().toISOString()) {
  const url = validateHttpUrl(input);
  return {
    id: randomUUID(),
    url: url.toString(),
    createdAt: now,
    lastCheckedAt: null,
    lastError: null,
    history: [],
  };
}

export async function checkSite(site, now = new Date().toISOString()) {
  const page = await fetchPage(site.url);
  const previous = site.history.at(-1);
  const changed = Boolean(previous && previous.hash !== page.hash);
  const entry = {
    id: randomUUID(),
    checkedAt: now,
    url: page.url,
    hash: page.hash,
    content: page.text,
    changed,
    diff: previous && changed ? createDiff(previous.content, page.text) : { added: [], removed: [] },
  };
  site.url = page.url;
  site.history.push(entry);
  site.lastCheckedAt = now;
  site.lastError = null;
  return entry;
}
