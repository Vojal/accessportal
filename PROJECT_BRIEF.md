# Street Smart — Content Studio & Auto-Publish

> Living document. Update it as decisions get made; `CLAUDE.md` is derived from it.
> Last updated: 2026-08-23.

## Goal
A personal-brand content system for a **faceless, street-smart / common-sense finance brand**,
posting to LinkedIn, Facebook, and Instagram. Flow: draft → approve → auto-publish, with
approval as the only manual step.

## Brand voice
Street-smart, common-sense finance logic. Practical, plainspoken, no hype, no jargon, no
"guru" cliches — real-world lessons over generic advice. Faceless brand: copy has to work
with no photo or video of a person attached to it.

The voice is defined once, in code, in `src/brand.js` (`BRAND_SYSTEM_PROMPT` and
`PLATFORM_RULES`). Change the voice there, not in prompts scattered around the app.

## What's built

A single local Node app — no deployment, no hosting, loopback only.

- `npm start` → `http://127.0.0.1:8787`, the **content studio**: enter a content angle,
  generate platform-tailored drafts (LinkedIn post; Instagram caption + carousel slides +
  hashtags; Facebook post), edit them, approve per platform into a "Ready to Post" queue
  held in browser `localStorage`.
- `npm run auth:linkedin` → one-time LinkedIn OAuth; tokens land in a gitignored `.env`.
- `npm run publish:linkedin` → publish an approved post from the terminal.
- The studio's **Publish to LinkedIn** button does the same thing from the queue.

Recommended cadence: 3×/week (Mon/Wed/Fri) to start, scale to 5×/week later.

### Decision: the studio is served locally instead of being a standalone file

The original plan was a standalone `content-studio.html` with no backend. That has the
same problem the brief already identifies for LinkedIn tokens — client-side JS has no
secure storage — except it applies to the **Anthropic API key** too. Since Phase 1 needs a
local Node process anyway, both secrets live in one gitignored `.env` and the browser holds
neither. The page is still a plain HTML/CSS/JS file with no build step; it is just served
by the same process that already has to exist.

Consequence: you open the studio with `npm start`, not by double-clicking a file.

## Phase 1 — LinkedIn ✅ built

- LinkedIn developer app: https://www.linkedin.com/developers/apps
- Products to add — both self-serve, live same day, no partner approval queue:
  - **Share on LinkedIn** → `w_member_social` (posts to your own profile only; company
    Pages need `w_organization_social`, which is gated behind a separate product)
  - **Sign In with LinkedIn using OpenID Connect** → `openid`, `profile`, which is how the
    app reads the member URN it has to set as the post author
- OAuth redirect is caught by a short-lived local server (`bin/auth.js`), default
  `http://localhost:8788/callback` — must match the app's Auth tab exactly
- Access token ~60 days; refresh token ~365 days. `src/linkedin.js` refreshes automatically
  when a token is within 5 minutes of expiry, and re-persists to `.env`
- Publishing goes through the Posts API: `POST /rest/posts` with `LinkedIn-Version` (a
  `YYYYMM` string, retired after ~a year — bump `LINKEDIN_API_VERSION` on a 426) and
  `X-Restli-Protocol-Version: 2.0.0`
- `commentary` is LinkedIn "little text": `\ | { } @ [ ] ( ) < > # * _ ~` must be
  backslash-escaped or the post is rejected or renders mangled. Handled in
  `escapeCommentary()`

## Phase 2 — Facebook + Instagram (not built)

- Meta's API only posts to a **Facebook Page**, never a personal profile — need a
  dedicated Page
- Instagram needs a **Business or Creator account linked to that Page**
- One Meta Developer App, Instagram Graph API product added, `instagram_content_publish`
  permission
- If this app only ever publishes to Page/IG accounts you control, it should be able to
  stay in **Development Mode** (any account with a role on the app) and skip full App
  Review — confirm this is still accurate when we get here, Meta's policies shift
- Hard constraint: **Instagram will not accept a text-only post.** Every post needs an
  image or video. The carousel slides the studio generates as text will need to become
  rendered slide graphics (SVG/canvas) before Instagram will take them — that is real
  extra build work, not just wiring. The studio already stores slides as structured
  `{headline, body}` objects specifically so a renderer can consume them later.

## Guardrails

- Real access tokens and the Anthropic API key live only in a local `.env` on this machine
  — never in the browser, never committed to git, never pasted into chat with Claude
- `.env` is gitignored and written `0600`
- The studio server binds to `127.0.0.1` and rejects requests whose `Host` header is not
  loopback, so a page on another site cannot reach the API through the browser
- Nothing publishes without an explicit click or an explicit CLI invocation. There is no
  scheduler, on purpose — approval stays the manual step
