import { config, saveEnv, requireLinkedInApp } from "./config.js";
import { UserError, NotConnectedError } from "./errors.js";

const AUTH_URL = "https://www.linkedin.com/oauth/v2/authorization";
const TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";
const USERINFO_URL = "https://api.linkedin.com/v2/userinfo";
const POSTS_URL = "https://api.linkedin.com/rest/posts";

/**
 * "Share on LinkedIn" gives w_member_social (post as yourself).
 * "Sign In with LinkedIn using OpenID Connect" gives openid/profile, which is
 * how we learn the member URN we have to set as the post author.
 * Both products are self-serve — neither goes through a partner queue.
 * Posting to a company Page needs w_organization_social, which is gated.
 */
export const SCOPES = ["openid", "profile", "w_member_social"];

export const MAX_COMMENTARY_LENGTH = 3000;

export function buildAuthUrl({ state }) {
  requireLinkedInApp();
  const params = new URLSearchParams({
    response_type: "code",
    client_id: config.linkedin.clientId,
    redirect_uri: config.linkedin.redirectUri,
    state,
    scope: SCOPES.join(" "),
  });
  return `${AUTH_URL}?${params}`;
}

async function postForm(body) {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`LinkedIn token endpoint returned non-JSON (${response.status}): ${text.slice(0, 300)}`);
  }
  if (!response.ok) {
    throw new Error(
      `LinkedIn token exchange failed (${response.status}): ` +
        `${payload.error ?? "unknown"} — ${payload.error_description ?? text.slice(0, 300)}`,
    );
  }
  return payload;
}

function isoFromSeconds(seconds) {
  if (!Number.isFinite(seconds)) return "";
  return new Date(Date.now() + seconds * 1000).toISOString();
}

/** Exchange an authorization code for tokens and persist them to .env. */
export async function exchangeCode(code) {
  requireLinkedInApp();
  const token = await postForm({
    grant_type: "authorization_code",
    code,
    redirect_uri: config.linkedin.redirectUri,
    client_id: config.linkedin.clientId,
    client_secret: config.linkedin.clientSecret,
  });

  const memberUrn = await fetchMemberUrn(token.access_token);
  persistToken(token, memberUrn);
  return { ...token, memberUrn };
}

/**
 * Swap the refresh token for a fresh access token. LinkedIn access tokens are
 * ~60 days; the refresh token is ~365 days, and programmatic refresh has to be
 * enabled on the app. If it isn't, this fails and you re-run `npm run
 * auth:linkedin` — which is the whole recovery path.
 */
export async function refreshAccessToken() {
  requireLinkedInApp();
  if (!config.linkedin.refreshToken) {
    throw new NotConnectedError(
      "No LinkedIn refresh token stored. Run `npm run auth:linkedin`.",
    );
  }
  const token = await postForm({
    grant_type: "refresh_token",
    refresh_token: config.linkedin.refreshToken,
    client_id: config.linkedin.clientId,
    client_secret: config.linkedin.clientSecret,
  });
  persistToken(token, config.linkedin.memberUrn);
  return token;
}

function persistToken(token, memberUrn) {
  saveEnv({
    LINKEDIN_ACCESS_TOKEN: token.access_token,
    // A refresh grant may not return a new refresh token — keep the old one.
    LINKEDIN_REFRESH_TOKEN:
      token.refresh_token || config.linkedin.refreshToken || "",
    LINKEDIN_TOKEN_EXPIRES_AT: isoFromSeconds(token.expires_in),
    LINKEDIN_REFRESH_EXPIRES_AT: token.refresh_token_expires_in
      ? isoFromSeconds(token.refresh_token_expires_in)
      : config.linkedin.refreshExpiresAt || "",
    LINKEDIN_MEMBER_URN: memberUrn || "",
  });
}

export async function fetchMemberUrn(accessToken) {
  const response = await fetch(USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Could not read your LinkedIn profile (${response.status}). ` +
        `Check the app has the "Sign In with LinkedIn using OpenID Connect" product. ${body.slice(0, 300)}`,
    );
  }
  const profile = await response.json();
  if (!profile.sub) throw new Error("LinkedIn /userinfo returned no `sub`.");
  return `urn:li:person:${profile.sub}`;
}

const EXPIRY_SKEW_MS = 5 * 60 * 1000;

export function tokenStatus() {
  const { accessToken, expiresAt, refreshToken, memberUrn } = config.linkedin;
  const expiresMs = expiresAt ? Date.parse(expiresAt) : NaN;
  return {
    connected: Boolean(accessToken && memberUrn),
    memberUrn,
    expiresAt: expiresAt || null,
    expired: Number.isFinite(expiresMs)
      ? expiresMs - EXPIRY_SKEW_MS <= Date.now()
      : false,
    canRefresh: Boolean(refreshToken),
  };
}

/** Return a usable access token, refreshing first if it is at/near expiry. */
async function getAccessToken() {
  const status = tokenStatus();
  if (!status.connected) {
    throw new NotConnectedError(
      "LinkedIn is not connected. Run `npm run auth:linkedin` once.",
    );
  }
  if (status.expired) {
    if (!status.canRefresh) {
      throw new NotConnectedError(
        "LinkedIn access token expired and no refresh token is stored. Run `npm run auth:linkedin`.",
      );
    }
    await refreshAccessToken();
  }
  return config.linkedin.accessToken;
}

/**
 * LinkedIn's Posts API treats `commentary` as "little text": these characters
 * are reserved for its own markup and must be backslash-escaped, or the post
 * is rejected or renders mangled. Backslash goes first so we don't escape our
 * own escapes.
 */
const RESERVED = ["\\", "|", "{", "}", "@", "[", "]", "(", ")", "<", ">", "#", "*", "_", "~"];

export function escapeCommentary(text) {
  let out = text;
  for (const char of RESERVED) {
    out = out.split(char).join(`\\${char}`);
  }
  return out;
}

/**
 * Publish a text-only post to the authenticated member's own feed.
 * Returns { postUrn, url }.
 */
export async function publishPost({ text, visibility = "PUBLIC", dryRun = false }) {
  const commentary = (text ?? "").trim();
  if (!commentary) throw new UserError("Refusing to publish an empty post.");
  if (!["PUBLIC", "CONNECTIONS"].includes(visibility)) {
    throw new UserError(`Unsupported visibility: ${visibility}`);
  }

  // The limit applies to the escaped commentary, and escaping adds backslashes
  // — so a post that looks short enough can still be rejected. Measure what we
  // are actually going to send.
  const escaped = escapeCommentary(commentary);
  if (escaped.length > MAX_COMMENTARY_LENGTH) {
    const added = escaped.length - commentary.length;
    throw new UserError(
      `Post is ${escaped.length} characters once LinkedIn's reserved characters are escaped ` +
        `(${commentary.length} written + ${added} escapes); the limit is ${MAX_COMMENTARY_LENGTH}.`,
    );
  }

  const accessToken = dryRun ? null : await getAccessToken();
  const author = config.linkedin.memberUrn;

  const body = {
    author,
    commentary: escaped,
    visibility,
    distribution: {
      feedDistribution: "MAIN_FEED",
      targetEntities: [],
      thirdPartyDistributionChannels: [],
    },
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
  };

  if (dryRun) return { dryRun: true, request: body };

  const response = await fetch(POSTS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      "LinkedIn-Version": config.linkedin.apiVersion,
      "X-Restli-Protocol-Version": "2.0.0",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(
      `LinkedIn rejected the post (${response.status}): ${detail.slice(0, 500)}`,
    );
  }

  // 201 Created with an empty body; the post URN comes back in a header.
  const postUrn = response.headers.get("x-restli-id") || "";
  return {
    postUrn,
    url: postUrn
      ? `https://www.linkedin.com/feed/update/${postUrn}/`
      : "https://www.linkedin.com/feed/",
  };
}
