# Street Smart — Content Studio & Auto-Publish

A local content system for a faceless, common-sense finance brand.
Draft → approve → publish, with approval as the only manual step.

Everything runs on your machine. Nothing is deployed, nothing is hosted, and the
server only listens on `127.0.0.1`.

See [`PROJECT_BRIEF.md`](PROJECT_BRIEF.md) for the plan and the decisions behind it.

---

## Setup

```bash
npm install
cp .env.example .env
```

Then fill in `.env`:

**1. Anthropic key** — from https://console.anthropic.com/settings/keys

```
ANTHROPIC_API_KEY=sk-ant-...
```

**2. LinkedIn app** — https://www.linkedin.com/developers/apps → Create app

On the **Products** tab, add both (each is self-serve and live the same day —
neither goes through a partner approval queue):

| Product | Gives you | Why it's needed |
|---|---|---|
| Share on LinkedIn | `w_member_social` | posting to your own feed |
| Sign In with LinkedIn using OpenID Connect | `openid`, `profile` | reading your member URN, which the post needs as its author |

On the **Auth** tab, add `http://localhost:8788/callback` as an authorized
redirect URL — it has to match `LINKEDIN_REDIRECT_URI` exactly. Copy the client
ID and secret into `.env`.

**3. Connect the account** — once:

```bash
npm run auth:linkedin
```

It prints a URL, you approve it in the browser, and the tokens are written back
into `.env`. The access token lasts ~60 days and refreshes itself; the refresh
token lasts ~365 days, after which you re-run this command.

---

## Using it

```bash
npm start
```

Open http://127.0.0.1:8787.

1. Write the **content angle** — one idea, stated plainly. Optionally add extra
   direction ("lead with the rent math", "under 1,000 characters").
2. **Generate drafts.** You get a LinkedIn post, an Instagram caption with
   carousel slides and hashtags, and a Facebook post — each written for its
   platform, not the same paragraph reflowed three times.
3. Edit anything. Character counts are live and turn red past each platform's
   limit.
4. **Approve** per platform. Approved posts drop into the *Ready to post* queue,
   saved in your browser.
5. **Publish to LinkedIn** from the queue. Instagram and Facebook are copy-out
   for now (see Phase 2 below).

### From the terminal instead

```bash
npm run publish:linkedin -- --file post.txt
npm run publish:linkedin -- --text "..." --visibility CONNECTIONS
npm run publish:linkedin -- --file post.txt --dry-run   # prints the request, posts nothing
npm run publish:linkedin -- --status                    # what's stored in .env
```

---

## What's not built yet

Facebook and Instagram auto-publish. Meta's API only posts to a Facebook **Page**
(never a personal profile), Instagram needs a Business/Creator account linked to
that Page, and — the real blocker — **Instagram will not accept a text-only
post.** The carousel slides the studio writes have to be rendered into actual
graphics before Instagram will take them. That's a build, not a wiring job.

The studio already stores slides as structured `{headline, body}` objects so a
renderer can pick them up later.

---

## Security notes

- `.env` holds your Anthropic key and a live LinkedIn token. It's gitignored and
  written `0600`. Don't commit it, don't paste it anywhere.
- The browser never sees either secret — the page talks to the local server, and
  the local server talks to Anthropic and LinkedIn.
- The server binds to loopback and rejects requests whose `Host` isn't
  localhost, so a page on another site can't reach the API through your browser.
- Nothing posts on a timer. Every publish is a click or a command.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `LinkedIn: not connected` in the header | run `npm run auth:linkedin` |
| Publish fails with 426 / "invalid version" | bump `LINKEDIN_API_VERSION` in `.env` to a recent `YYYYMM` |
| `Could not read your LinkedIn profile` during auth | the app is missing the *Sign In with LinkedIn using OpenID Connect* product |
| Auth flow says the redirect doesn't match | `LINKEDIN_REDIRECT_URI` and the app's Auth tab must be byte-identical |
| `ANTHROPIC_API_KEY was rejected` | key is wrong or revoked |
