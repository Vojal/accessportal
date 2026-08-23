# CLAUDE.md

Street Smart — a content studio and auto-publisher for a faceless, common-sense
finance brand. Read `PROJECT_BRIEF.md` first; it is the living spec and it wins
if this file contradicts it.

## Shape of the thing

One local Node app. No build step, no framework, no deployment. ESM
throughout (`"type": "module"`).

```
server.js            local HTTP server: serves the studio, exposes /api/*
src/brand.js         the brand voice + platform rules — the only place they live
src/anthropic.js     draft generation via the Anthropic SDK
src/linkedin.js      LinkedIn OAuth, token refresh, Posts API
src/config.js        .env load + the .env writer
src/errors.js        UserError / NotConnectedError -> 4xx
bin/auth.js          one-time LinkedIn OAuth CLI
bin/publish.js       publish-one-post CLI
public/              the studio UI (plain HTML/CSS/JS, no bundler)
```

## Rules that matter

- **Secrets never reach the browser.** The Anthropic key and the LinkedIn token
  live in `.env`, read server-side only. The front end calls `/api/*`; it never
  calls Anthropic or LinkedIn directly. Don't add a "paste your API key" field.
- **`.env` is never committed.** It is gitignored and written `0600`. Don't
  print token values in logs, commits, or replies.
- **The server is loopback-only.** It binds `127.0.0.1` and rejects non-loopback
  `Host` headers. Don't add CORS headers or a `0.0.0.0` bind.
- **Voice changes go in `src/brand.js`.** Not inline in a prompt string
  somewhere else.
- **Nothing auto-posts.** Publishing requires a click or an explicit CLI call.
  Don't add a scheduler unless asked — approval is deliberately the manual step.

## Claude API usage

- Model is `claude-opus-5` (`MODEL` in `src/anthropic.js`). Don't downgrade it
  for cost without being asked.
- Drafts come back through structured outputs: `client.beta.messages.parse` with
  `betaZodOutputFormat(DraftSetSchema)`. `parse` lives on the **beta** namespace
  in the installed SDK; `client.messages.parse` does not exist.
- Adaptive thinking (`thinking: { type: "adaptive" }`) with `output_config.effort`.
  `budget_tokens` is removed on this model and returns a 400.
- Always check `stop_reason === "refusal"` and `parsed_output` before using a
  response.
- Errors are mapped to HTTP statuses in `describeError()` — use the SDK's typed
  error classes, not message string matching.

## LinkedIn gotchas

- `commentary` is "little text": `\ | { } @ [ ] ( ) < > # * _ ~` must be
  backslash-escaped. `escapeCommentary()` does it; don't bypass it.
- The post author URN comes from `/v2/userinfo` (`urn:li:person:{sub}`), which
  needs the OpenID Connect product on the app, not just Share on LinkedIn.
- `LinkedIn-Version` is a `YYYYMM` string that LinkedIn retires after about a
  year. A 426 or "invalid version" means bump `LINKEDIN_API_VERSION` in `.env`.
- A successful post returns 201 with an **empty body**; the URN is in the
  `x-restli-id` response header.
- Personal profile only. Company Pages need `w_organization_social`, which is
  gated.

## Testing

There is no test runner. Verify changes by exercising the real paths:

- `node --check <file>` for syntax.
- `npm start`, then `curl` the `/api/*` endpoints for status codes.
- `npm run publish:linkedin -- --text "..." --dry-run` prints the exact request
  body without publishing. Use this, not a live post, to check escaping.
- For UI changes, drive the page with Playwright and stub `/api/generate` and
  `/api/publish/linkedin` via `page.route` — never publish to the real feed from
  a test.

## Phase 2 is not built

Facebook and Instagram publishing do not exist yet. Instagram will not accept a
text-only post, so the carousel slides have to be rendered as graphics first —
that is why the studio stores slides as `{headline, body}` objects rather than
flattened text. Don't wire up an IG publish path that pretends text-only works.
