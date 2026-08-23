#!/usr/bin/env node
/**
 * The local Street Smart studio server.
 *
 *   npm start   ->  http://127.0.0.1:8787
 *
 * It serves the content studio UI and is the only thing that touches secrets:
 * the Anthropic key and the LinkedIn token stay in .env, server-side. The
 * browser never sees either one. Bound to loopback on purpose — this is not
 * meant to be deployed anywhere.
 */
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { config, ROOT } from "./src/config.js";
import { UserError } from "./src/errors.js";
import { generateDrafts, describeError, MODEL } from "./src/anthropic.js";
import { publishPost, tokenStatus, MAX_COMMENTARY_LENGTH } from "./src/linkedin.js";
import { CADENCE } from "./src/brand.js";

const PUBLIC_DIR = path.join(ROOT, "public");
const MAX_BODY_BYTES = 256 * 1024;

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new UserError("Request body too large.", 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new UserError("Request body was not valid JSON."));
      }
    });
    req.on("error", reject);
  });
}

/**
 * Only answer requests addressed to loopback. Listening on 127.0.0.1 stops
 * remote connections; this stops a page on another site from pointing a
 * hostname at 127.0.0.1 and talking to the API through the browser.
 */
function hostIsLocal(req) {
  const host = (req.headers.host || "").split(":")[0];
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
}

async function serveStatic(req, res, pathname) {
  const relative = pathname === "/" ? "content-studio.html" : pathname.slice(1);
  const filePath = path.join(PUBLIC_DIR, relative);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  try {
    const file = await fs.readFile(filePath);
    res.writeHead(200, {
      "Content-Type": CONTENT_TYPES[path.extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(file);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
  }
}

const routes = {
  "GET /api/status": async () => ({
    model: MODEL,
    anthropicConfigured: Boolean(config.anthropicApiKey),
    linkedin: tokenStatus(),
    cadence: CADENCE,
    limits: { linkedinCharacters: MAX_COMMENTARY_LENGTH },
  }),

  "POST /api/generate": async (req) => {
    const { angle, notes } = await readJsonBody(req);
    return generateDrafts({ angle, notes });
  },

  "POST /api/publish/linkedin": async (req) => {
    const { text, visibility, dryRun } = await readJsonBody(req);
    return publishPost({ text, visibility, dryRun: Boolean(dryRun) });
  },
};

const server = http.createServer(async (req, res) => {
  if (!hostIsLocal(req)) {
    sendJson(res, 403, { error: "This server only answers requests on localhost." });
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const route = routes[`${req.method} ${url.pathname}`];

  if (!route) {
    if (req.method === "GET" && !url.pathname.startsWith("/api/")) {
      await serveStatic(req, res, url.pathname);
    } else {
      sendJson(res, 404, { error: "Not found" });
    }
    return;
  }

  try {
    sendJson(res, 200, await route(req));
  } catch (error) {
    const { status, message } = describeError(error);
    console.error(`${req.method} ${url.pathname} -> ${status}: ${message}`);
    sendJson(res, status, { error: message });
  }
});

server.listen(config.port, "127.0.0.1", () => {
  const status = tokenStatus();
  console.log(`\nStreet Smart studio  ->  http://127.0.0.1:${config.port}`);
  console.log(`  drafting:  ${config.anthropicApiKey ? `ready (${MODEL})` : "NOT configured — set ANTHROPIC_API_KEY in .env"}`);
  console.log(`  linkedin:  ${status.connected ? `connected as ${status.memberUrn}` : "not connected — run `npm run auth:linkedin`"}`);
  console.log("");
});
