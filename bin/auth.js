#!/usr/bin/env node
/**
 * One-time LinkedIn OAuth. Starts a short-lived local server on the port from
 * LINKEDIN_REDIRECT_URI, prints the authorize URL, catches the redirect,
 * exchanges the code, and writes the tokens into .env.
 *
 *   npm run auth:linkedin
 */
import http from "node:http";
import crypto from "node:crypto";
import { config, requireLinkedInApp } from "../src/config.js";
import { buildAuthUrl, exchangeCode, SCOPES } from "../src/linkedin.js";

const TIMEOUT_MS = 5 * 60 * 1000;

function page(title, message) {
  return `<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="font:16px/1.6 system-ui,sans-serif;max-width:34rem;margin:15vh auto;padding:0 1.5rem">
<h1 style="font-size:1.25rem">${title}</h1><p>${message}</p>
<p style="color:#666">You can close this tab and go back to the terminal.</p>`;
}

async function main() {
  requireLinkedInApp();

  let redirect;
  try {
    redirect = new URL(config.linkedin.redirectUri);
  } catch {
    throw new Error(
      `LINKEDIN_REDIRECT_URI is not a valid URL: ${config.linkedin.redirectUri}`,
    );
  }
  const port = Number(redirect.port || (redirect.protocol === "https:" ? 443 : 80));
  const state = crypto.randomBytes(16).toString("hex");

  const result = await new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (url.pathname !== redirect.pathname) {
        res.writeHead(404).end("Not found");
        return;
      }

      const finish = (status, html, outcome) => {
        res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
        server.close();
        outcome();
      };

      const error = url.searchParams.get("error");
      if (error) {
        const description =
          url.searchParams.get("error_description") || "no description given";
        finish(400, page("Authorization declined", `${error}: ${description}`), () =>
          reject(new Error(`LinkedIn returned "${error}": ${description}`)),
        );
        return;
      }

      if (url.searchParams.get("state") !== state) {
        finish(400, page("State mismatch", "The callback did not match this session."), () =>
          reject(new Error("OAuth state mismatch — aborting.")),
        );
        return;
      }

      const code = url.searchParams.get("code");
      if (!code) {
        finish(400, page("No code", "LinkedIn redirected without an authorization code."), () =>
          reject(new Error("No authorization code in the callback.")),
        );
        return;
      }

      try {
        const token = await exchangeCode(code);
        finish(200, page("LinkedIn connected", "Tokens have been written to your local .env."), () =>
          resolve(token),
        );
      } catch (err) {
        finish(500, page("Token exchange failed", String(err.message)), () => reject(err));
      }
    });

    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      console.log(`\nListening for the LinkedIn redirect on ${config.linkedin.redirectUri}`);
      console.log(`Scopes: ${SCOPES.join(", ")}`);
      console.log("\nOpen this URL in your browser and approve:\n");
      console.log(buildAuthUrl({ state }));
      console.log("");
    });

    setTimeout(() => {
      server.close();
      reject(new Error("Timed out waiting for the LinkedIn redirect (5 minutes)."));
    }, TIMEOUT_MS).unref();
  });

  console.log("Connected as:", result.memberUrn);
  console.log(`Access token expires in ~${Math.round((result.expires_in ?? 0) / 86400)} days.`);
  if (result.refresh_token) {
    console.log(
      `Refresh token expires in ~${Math.round((result.refresh_token_expires_in ?? 0) / 86400)} days.`,
    );
  } else {
    console.log(
      "No refresh token returned — programmatic refresh may not be enabled on the app.\n" +
        "That is fine; just re-run `npm run auth:linkedin` when the access token expires.",
    );
  }
  console.log("\nTokens saved to .env (gitignored). Now run `npm start`.");
}

main().catch((err) => {
  console.error(`\n${err.message}`);
  process.exit(1);
});
