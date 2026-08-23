import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { NotConnectedError } from "./errors.js";

export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
export const ENV_PATH = path.join(ROOT, ".env");

dotenv.config({ path: ENV_PATH, quiet: true });

export const config = {
  port: Number(process.env.PORT || 8787),
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || "",
  linkedin: {
    clientId: process.env.LINKEDIN_CLIENT_ID || "",
    clientSecret: process.env.LINKEDIN_CLIENT_SECRET || "",
    redirectUri:
      process.env.LINKEDIN_REDIRECT_URI || "http://localhost:8788/callback",
    apiVersion: process.env.LINKEDIN_API_VERSION || "202606",
    accessToken: process.env.LINKEDIN_ACCESS_TOKEN || "",
    refreshToken: process.env.LINKEDIN_REFRESH_TOKEN || "",
    expiresAt: process.env.LINKEDIN_TOKEN_EXPIRES_AT || "",
    refreshExpiresAt: process.env.LINKEDIN_REFRESH_EXPIRES_AT || "",
    memberUrn: process.env.LINKEDIN_MEMBER_URN || "",
  },
};

/**
 * Upsert keys into .env, preserving comments, ordering, and any keys we don't
 * touch. Written 0600 because this file holds live tokens.
 */
export function saveEnv(updates) {
  const existing = fs.existsSync(ENV_PATH)
    ? fs.readFileSync(ENV_PATH, "utf8")
    : "";
  const lines = existing.length ? existing.split("\n") : [];
  const pending = new Map(Object.entries(updates));

  const rewritten = lines.map((line) => {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (!match || !pending.has(match[1])) return line;
    const key = match[1];
    const value = pending.get(key);
    pending.delete(key);
    return `${key}=${value ?? ""}`;
  });

  for (const [key, value] of pending) rewritten.push(`${key}=${value ?? ""}`);

  let out = rewritten.join("\n");
  if (!out.endsWith("\n")) out += "\n";
  fs.writeFileSync(ENV_PATH, out, { mode: 0o600 });
  fs.chmodSync(ENV_PATH, 0o600);

  // Keep the in-process view consistent so callers don't need a restart.
  for (const [key, value] of Object.entries(updates)) {
    process.env[key] = value ?? "";
  }
  Object.assign(config.linkedin, {
    accessToken: process.env.LINKEDIN_ACCESS_TOKEN || "",
    refreshToken: process.env.LINKEDIN_REFRESH_TOKEN || "",
    expiresAt: process.env.LINKEDIN_TOKEN_EXPIRES_AT || "",
    refreshExpiresAt: process.env.LINKEDIN_REFRESH_EXPIRES_AT || "",
    memberUrn: process.env.LINKEDIN_MEMBER_URN || "",
  });
}

export function requireLinkedInApp() {
  const missing = ["clientId", "clientSecret"].filter(
    (k) => !config.linkedin[k],
  );
  if (missing.length) {
    throw new NotConnectedError(
      "LinkedIn app credentials are missing from .env " +
        "(LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET). " +
        "Copy .env.example to .env and fill them in.",
    );
  }
}
