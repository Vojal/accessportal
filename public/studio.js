/**
 * Content Studio front end. It holds no credentials: every call to Claude or
 * LinkedIn goes through the local server, which reads .env server-side.
 * The only thing stored in the browser is the approved-post queue.
 */

const QUEUE_KEY = "streetsmart.queue.v1";
const LIMITS = { linkedin: 3000, instagram: 2200, facebook: 63206 };

/**
 * LinkedIn counts the *escaped* commentary against its limit, and escaping adds
 * a backslash per reserved character. Mirrors escapeCommentary() in
 * src/linkedin.js so the counter here matches what the server will accept.
 */
const LINKEDIN_RESERVED = /[\\|{}@[\]()<>#*_~]/g;

function billedLength(platform, text) {
  if (platform !== "linkedin") return text.length;
  return text.length + (text.match(LINKEDIN_RESERVED)?.length ?? 0);
}

const $ = (sel) => document.querySelector(sel);
const el = (tag, props = {}, children = []) => {
  const { dataset, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  // `dataset` is read-only, so it can't go through Object.assign.
  if (dataset) Object.assign(node.dataset, dataset);
  for (const child of [].concat(children)) {
    node.append(child instanceof Node ? child : document.createTextNode(child));
  }
  return node;
};

let serverStatus = null;

/** Grow autosizing textareas to fit their content — no scrollbars mid-draft. */
function autosize(node) {
  if (!node?.dataset || !("autosize" in node.dataset)) return;
  node.style.height = "auto";
  node.style.height = `${node.scrollHeight + 2}px`;
}

function autosizeAll() {
  document.querySelectorAll("textarea[data-autosize]").forEach(autosize);
}

/* ---------------------------------------------------------------- storage */

function loadQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveQueue(queue) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    toast("Could not save the queue — browser storage is unavailable.", true);
  }
}

/* ------------------------------------------------------------------- misc */

let toastTimer;
function toast(message, isError = false) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.toggle("err", isError);
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, isError ? 8000 : 3500);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status})`);
  return payload;
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied.");
  } catch {
    toast("Clipboard blocked — select the text and copy manually.", true);
  }
}

/* ----------------------------------------------------------------- status */

async function refreshStatus() {
  const pills = $("#status-pills");
  pills.replaceChildren();
  try {
    serverStatus = await api("/api/status");
  } catch {
    pills.append(el("span", { className: "pill warn", textContent: "server unreachable" }));
    renderQueue();
    return;
  }

  const { anthropicConfigured, linkedin, model, cadence, limits } = serverStatus;
  if (limits?.linkedinCharacters) LIMITS.linkedin = limits.linkedinCharacters;

  pills.append(
    anthropicConfigured
      ? el("span", { className: "pill ok", textContent: `drafting: ${model}` })
      : el("span", { className: "pill warn", textContent: "no ANTHROPIC_API_KEY in .env" }),
  );

  let linkedinLabel = "LinkedIn: not connected";
  let linkedinClass = "pill warn";
  if (linkedin.connected && !linkedin.expired) {
    linkedinLabel = "LinkedIn: connected";
    linkedinClass = "pill ok";
  } else if (linkedin.connected && linkedin.expired) {
    linkedinLabel = linkedin.canRefresh
      ? "LinkedIn: token expired (auto-refresh on publish)"
      : "LinkedIn: token expired — re-run auth";
  }
  pills.append(el("span", { className: linkedinClass, textContent: linkedinLabel }));

  if (cadence?.note) $("#cadence").textContent = cadence.note;
  renderQueue();
}

/* ----------------------------------------------------------------- drafts */

function slideEditor(index, slide = { headline: "", body: "" }) {
  const wrapper = el("div", { className: "slide" });
  wrapper.append(
    el("div", { className: "n", textContent: `Slide ${index + 1}` }),
    el("input", { type: "text", value: slide.headline, placeholder: "Headline", dataset: { field: "headline" } }),
    el("textarea", { rows: 2, value: slide.body, placeholder: "Body", dataset: { field: "body", autosize: "" } }),
    el("div", { className: "row", style: "margin-top:0.35rem" }, [
      el("button", { className: "ghost danger", textContent: "remove", onclick: () => { wrapper.remove(); renumberSlides(); } }),
    ]),
  );
  return wrapper;
}

function renumberSlides() {
  [...$("#ig-slides").children].forEach((node, i) => {
    node.querySelector(".n").textContent = `Slide ${i + 1}`;
  });
}

function readSlides() {
  return [...$("#ig-slides").children]
    .map((node) => ({
      headline: node.querySelector('[data-field="headline"]').value.trim(),
      body: node.querySelector('[data-field="body"]').value.trim(),
    }))
    .filter((slide) => slide.headline || slide.body);
}

function setSlides(slides) {
  const container = $("#ig-slides");
  container.replaceChildren();
  slides.forEach((slide, i) => container.append(slideEditor(i, slide)));
  autosizeAll();
}

function fillDrafts(drafts) {
  $("#li-body").value = drafts.linkedin?.body ?? "";
  $("#ig-caption").value = drafts.instagram?.caption ?? "";
  setSlides(drafts.instagram?.slides ?? []);
  $("#ig-hashtags").value = (drafts.instagram?.hashtags ?? [])
    .map((tag) => tag.replace(/^#/, ""))
    .join(" ");
  $("#fb-body").value = drafts.facebook?.body ?? "";
  autosizeAll();
  updateCounts();
}

function hashtagLine() {
  return $("#ig-hashtags").value
    .split(/[\s,]+/)
    .map((tag) => tag.replace(/^#/, "").trim())
    .filter(Boolean)
    .map((tag) => `#${tag}`)
    .join(" ");
}

/** What you would actually paste (or publish) for each platform. */
function composed(platform) {
  if (platform === "linkedin") return $("#li-body").value.trim();
  if (platform === "facebook") return $("#fb-body").value.trim();
  const tags = hashtagLine();
  return [$("#ig-caption").value.trim(), tags].filter(Boolean).join("\n\n");
}

function updateCounts() {
  for (const platform of ["linkedin", "instagram", "facebook"]) {
    const node = document.querySelector(`[data-count="${platform}"]`);
    const length = billedLength(platform, composed(platform));
    const limit = LIMITS[platform];
    node.textContent = `${length.toLocaleString()} / ${limit.toLocaleString()}`;
    node.classList.toggle("over", length > limit);
  }
}

async function generate() {
  const angle = $("#angle").value.trim();
  if (!angle) {
    toast("Give it an angle first.", true);
    return;
  }
  const button = $("#generate");
  button.disabled = true;
  button.textContent = "Writing…";
  $("#usage").textContent = "";
  try {
    const { drafts, usage } = await api("/api/generate", {
      method: "POST",
      body: JSON.stringify({ angle, notes: $("#notes").value }),
    });
    fillDrafts(drafts);
    $("#usage").textContent = `${usage.input_tokens.toLocaleString()} in / ${usage.output_tokens.toLocaleString()} out`;
    toast("Drafts ready. Edit, then approve per platform.");
  } catch (error) {
    toast(error.message, true);
  } finally {
    button.disabled = false;
    button.textContent = "Generate drafts";
  }
}

/* ------------------------------------------------------------------ queue */

function approve(platform) {
  const text = composed(platform);
  if (!text) {
    toast("Nothing to approve on that card.", true);
    return;
  }
  const length = billedLength(platform, text);
  if (length > LIMITS[platform]) {
    toast(`Too long for ${platform} by ${length - LIMITS[platform]} characters.`, true);
    return;
  }

  const queue = loadQueue();
  queue.unshift({
    id: crypto.randomUUID(),
    platform,
    angle: $("#angle").value.trim(),
    text,
    slides: platform === "instagram" ? readSlides() : undefined,
    approvedAt: new Date().toISOString(),
    status: "ready",
  });
  saveQueue(queue);
  renderQueue();
  toast(`Approved — ${platform} post is in the queue.`);
}

function updateItem(id, patch) {
  const queue = loadQueue();
  const index = queue.findIndex((item) => item.id === id);
  if (index === -1) return;
  queue[index] = { ...queue[index], ...patch };
  saveQueue(queue);
  renderQueue();
}

async function publishToLinkedIn(item, button) {
  button.disabled = true;
  button.textContent = "Publishing…";
  try {
    const result = await api("/api/publish/linkedin", {
      method: "POST",
      body: JSON.stringify({ text: item.text, visibility: "PUBLIC" }),
    });
    updateItem(item.id, {
      status: "posted",
      postedAt: new Date().toISOString(),
      url: result.url,
      postUrn: result.postUrn,
    });
    toast("Published to LinkedIn.");
    refreshStatus();
  } catch (error) {
    toast(error.message, true);
    button.disabled = false;
    button.textContent = "Publish to LinkedIn";
  }
}

function queueItemNode(item) {
  const node = el("div", { className: `queue-item${item.status === "posted" ? " posted" : ""}` });

  const meta = el("div", { className: "meta" }, [
    el("span", { className: `badge ${item.platform}`, textContent: item.platform }),
    el("span", { textContent: new Date(item.approvedAt).toLocaleString() }),
  ]);
  if (item.angle) meta.append(el("span", { textContent: `· ${item.angle.slice(0, 90)}` }));
  if (item.status === "posted") {
    meta.append(
      item.url
        ? el("a", { href: item.url, target: "_blank", rel: "noopener", textContent: "published ↗" })
        : el("span", { textContent: "published" }),
    );
  }
  node.append(meta, el("pre", { textContent: item.text }));

  const actions = el("div", { className: "row" });

  if (item.platform === "linkedin" && item.status !== "posted") {
    const connected = serverStatus?.linkedin?.connected;
    const publishButton = el("button", {
      className: "primary",
      textContent: "Publish to LinkedIn",
      disabled: !connected,
      title: connected ? "" : "Run `npm run auth:linkedin` first",
    });
    publishButton.onclick = () => publishToLinkedIn(item, publishButton);
    actions.append(publishButton);
  }

  actions.append(
    el("button", { className: "ghost", textContent: "Copy", onclick: () => copy(item.text) }),
  );

  if (item.slides?.length) {
    actions.append(
      el("button", {
        className: "ghost",
        textContent: `Copy ${item.slides.length} slides`,
        onclick: () =>
          copy(item.slides.map((s, i) => `Slide ${i + 1}\n${s.headline}\n${s.body}`).join("\n\n")),
      }),
    );
  }

  actions.append(
    el("button", {
      className: "ghost danger",
      textContent: "Remove",
      onclick: () => {
        saveQueue(loadQueue().filter((entry) => entry.id !== item.id));
        renderQueue();
      },
    }),
  );

  node.append(actions);
  return node;
}

function renderQueue() {
  const queue = loadQueue();
  const container = $("#queue");
  container.replaceChildren();

  const pending = queue.filter((item) => item.status !== "posted").length;
  $("#queue-count").textContent = queue.length
    ? `— ${pending} waiting, ${queue.length - pending} published`
    : "";

  if (!queue.length) {
    container.append(
      el("div", { className: "empty", textContent: "Nothing approved yet. Generate drafts above, edit them, then approve per platform." }),
    );
    return;
  }
  for (const item of queue) container.append(queueItemNode(item));
}

/* ------------------------------------------------------------------- wire */

document.addEventListener("input", (event) => {
  autosize(event.target);
  updateCounts();
});

$("#generate").onclick = generate;
$("#ig-add-slide").onclick = () => {
  const node = slideEditor($("#ig-slides").children.length);
  $("#ig-slides").append(node);
  autosize(node.querySelector("textarea"));
};
$("#clear-drafts").onclick = () => {
  fillDrafts({ linkedin: {}, instagram: { slides: [], hashtags: [] }, facebook: {} });
  $("#usage").textContent = "";
};
$("#clear-posted").onclick = () => {
  saveQueue(loadQueue().filter((item) => item.status !== "posted"));
  renderQueue();
  toast("Cleared published posts.");
};

document.addEventListener("click", (event) => {
  const approveTarget = event.target.closest("[data-approve]");
  if (approveTarget) approve(approveTarget.dataset.approve);
  const copyTarget = event.target.closest("[data-copy]");
  if (copyTarget) copy(composed(copyTarget.dataset.copy));
});

refreshStatus();
autosizeAll();
updateCounts();
