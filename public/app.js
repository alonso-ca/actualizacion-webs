const siteList = document.querySelector("#site-list");
const detailPanel = document.querySelector("#detail-panel");
const emptyState = document.querySelector("#empty-state");
const notice = document.querySelector("#notice");
const addForm = document.querySelector("#add-form");
const checkAllButton = document.querySelector("#check-all");
const urlInput = document.querySelector("#url-input");

let sites = [];
let selectedId = null;
let loadingIds = new Set();
let expandedEntries = new Set();

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { ...(options.body ? { "content-type": "application/json" } : {}), ...options.headers },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

function showNotice(message, kind = "error") {
  notice.textContent = message;
  notice.className = `notice${kind === "success" ? " success" : ""}`;
  notice.hidden = false;
}

function clearNotice() {
  notice.hidden = true;
  notice.textContent = "";
}

function relativeTime(value) {
  if (!value) return "Not checked yet";
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function domainOf(value) {
  try { return new URL(value).hostname; } catch { return value; }
}

function stateFor(site) {
  if (site.lastError) return { label: "Check failed", kind: "error" };
  if (site.latestChanged) return { label: "Changed", kind: "changed" };
  return { label: site.checkCount ? "Up to date" : "Waiting", kind: "" };
}

function renderList() {
  siteList.replaceChildren();
  emptyState.hidden = sites.length > 0;
  checkAllButton.disabled = sites.length === 0 || loadingIds.size > 0;
  document.querySelector("#stat-sites").textContent = String(sites.length);
  document.querySelector("#stat-checks").textContent = String(sites.reduce((sum, site) => sum + site.checkCount, 0));
  document.querySelector("#page-count").textContent = String(sites.length);
  for (const site of sites) {
    const state = stateFor(site);
    const card = document.createElement("div");
    card.className = `site-card${site.id === selectedId ? " selected" : ""}`;
    card.setAttribute("role", "button");
    card.tabIndex = 0;
    card.setAttribute("aria-pressed", String(site.id === selectedId));
    const favicon = document.createElement("span");
    favicon.className = "favicon";
    favicon.textContent = domainOf(site.url).slice(0, 1).toUpperCase();
    const info = document.createElement("span");
    info.className = "site-info";
    const domain = document.createElement("span");
    domain.className = "site-domain";
    domain.textContent = domainOf(site.url);
    const meta = document.createElement("span");
    meta.className = "site-meta";
    meta.textContent = `${site.checkCount} ${site.checkCount === 1 ? "check" : "checks"} · ${relativeTime(site.lastCheckedAt)}`;
    info.append(domain, meta);
    const status = document.createElement("span");
    status.className = `site-state ${state.kind}`;
    const dot = document.createElement("i");
    status.append(dot, document.createTextNode(state.label));
    const actions = document.createElement("span");
    actions.className = "site-actions";
    actions.append(status);
    const remove = document.createElement("span");
    remove.className = "remove-site";
    remove.setAttribute("role", "button");
    remove.setAttribute("tabindex", "0");
    remove.setAttribute("aria-label", `Remove ${domainOf(site.url)}`);
    remove.textContent = "×";
    remove.addEventListener("click", async (event) => {
      event.stopPropagation();
      await removeSite(site);
    });
    remove.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        remove.click();
      }
    });
    actions.append(remove);
    card.append(favicon, info, actions);
    card.addEventListener("click", () => {
      selectedId = site.id;
      render();
    });
    card.addEventListener("keydown", (event) => {
      if (event.target === card && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        selectedId = site.id;
        render();
      }
    });
    siteList.append(card);
  }
}

function renderDiff(lines, kind) {
  const block = document.createElement("div");
  block.className = "diff-block";
  const visible = lines.slice(0, 4);
  for (const line of visible) {
    const item = document.createElement("div");
    item.className = `diff-line ${kind}`;
    const mark = document.createElement("span");
    mark.className = "diff-mark";
    mark.textContent = kind === "added" ? "+" : "−";
    item.append(mark, document.createTextNode(line));
    block.append(item);
  }
  if (lines.length > visible.length) {
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "history-toggle";
    toggle.textContent = `${expandedEntries.has(`${kind}-${lines.join("|")}`) ? "Show fewer" : `Show ${lines.length - visible.length} more`}`;
    toggle.addEventListener("click", () => {
      const key = `${kind}-${lines.join("|")}`;
      if (expandedEntries.has(key)) expandedEntries.delete(key);
      else expandedEntries.add(key);
      render();
    });
    if (expandedEntries.has(`${kind}-${lines.join("|")}`)) {
      block.replaceChildren();
      for (const line of lines) {
        const item = document.createElement("div");
        item.className = `diff-line ${kind}`;
        const mark = document.createElement("span");
        mark.className = "diff-mark";
        mark.textContent = kind === "added" ? "+" : "−";
        item.append(mark, document.createTextNode(line));
        block.append(item);
      }
    }
    block.append(toggle);
  }
  return block;
}

function renderDetail(site) {
  detailPanel.replaceChildren();
  if (!site) {
    const empty = document.createElement("div");
    empty.className = "detail-empty";
    const icon = document.createElement("span");
    icon.className = "detail-empty-icon";
    icon.textContent = "↗";
    const title = document.createElement("b");
    title.textContent = "Your change history lives here";
    const caption = document.createElement("span");
    caption.textContent = "Select a page to see its latest checks and what changed.";
    empty.append(icon, title, caption);
    detailPanel.append(empty);
    return;
  }
  const head = document.createElement("div");
  head.className = "detail-head";
  const top = document.createElement("div");
  top.className = "detail-head-top";
  const title = document.createElement("div");
  title.className = "detail-title";
  const link = document.createElement("a");
  link.href = site.url;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.textContent = domainOf(site.url);
  title.append(link);
  const checkButton = document.createElement("button");
  checkButton.type = "button";
  checkButton.className = "button button-primary detail-check";
  checkButton.disabled = loadingIds.has(site.id);
  checkButton.textContent = loadingIds.has(site.id) ? "Checking…" : "↻  Check now";
  checkButton.addEventListener("click", () => checkSite(site.id));
  top.append(title, checkButton);
  const subtitle = document.createElement("div");
  subtitle.className = "detail-subtitle";
  subtitle.textContent = `Last checked ${relativeTime(site.lastCheckedAt)}${site.lastError ? ` · ${site.lastError}` : ""}`;
  head.append(top, subtitle);
  detailPanel.append(head);

  const list = document.createElement("div");
  list.className = "history-list";
  if (site.history.length === 0) {
    const entry = document.createElement("div");
    entry.className = `history-entry${site.lastError ? " error" : ""}`;
    const row = document.createElement("div");
    row.className = "history-row";
    const label = document.createElement("span");
    label.className = "history-label";
    label.textContent = site.lastError ? "Check failed" : "Waiting for first check";
    const time = document.createElement("time");
    time.className = "history-time";
    time.textContent = site.lastCheckedAt ? relativeTime(site.lastCheckedAt) : "—";
    row.append(label, time);
    entry.append(row);
    if (site.lastError) {
      const note = document.createElement("div");
      note.className = "history-note";
      note.textContent = site.lastError;
      entry.append(note);
    }
    list.append(entry);
  }
  for (const history of [...site.history].reverse()) {
    const entry = document.createElement("div");
    entry.className = `history-entry${history.changed ? " changed" : ""}`;
    const row = document.createElement("div");
    row.className = "history-row";
    const label = document.createElement("span");
    label.className = "history-label";
    label.textContent = history.changed ? "Page changed" : site.history[0].id === history.id ? "Baseline captured" : "No changes";
    const time = document.createElement("time");
    time.className = "history-time";
    time.dateTime = history.checkedAt;
    time.textContent = new Date(history.checkedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    row.append(label, time);
    entry.append(row);
    if (history.changed) {
      const note = document.createElement("div");
      note.className = "history-note";
      note.textContent = `${history.diff.added.length} added · ${history.diff.removed.length} removed`;
      entry.append(note);
      if (history.diff.added.length) entry.append(renderDiff(history.diff.added, "added"));
      if (history.diff.removed.length) entry.append(renderDiff(history.diff.removed, "removed"));
    }
    list.append(entry);
  }
  detailPanel.append(list);
}

function render() {
  renderList();
  renderDetail(sites.find((site) => site.id === selectedId));
}

async function loadSites() {
  sites = await api("/api/sites");
  if (!sites.some((site) => site.id === selectedId)) selectedId = sites[0]?.id ?? null;
  if (sites.length && !selectedId) selectedId = sites[0].id;
  render();
}

async function checkSite(id) {
  if (loadingIds.has(id)) return;
  loadingIds.add(id);
  clearNotice();
  render();
  try {
    await api(`/api/sites/${encodeURIComponent(id)}/check`, { method: "POST" });
    await loadSites();
    showNotice("Check complete. Your history is up to date.", "success");
  } catch (error) {
    await loadSites();
    showNotice(error.message);
  } finally {
    loadingIds.delete(id);
    render();
  }
}

async function removeSite(site) {
  if (!window.confirm(`Remove ${domainOf(site.url)} and its saved history?`)) return;
  try {
    await api(`/api/sites/${encodeURIComponent(site.id)}`, { method: "DELETE" });
    sites = sites.filter((item) => item.id !== site.id);
    if (selectedId === site.id) selectedId = sites[0]?.id ?? null;
    render();
    clearNotice();
  } catch (error) {
    showNotice(error.message);
  }
}

addForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearNotice();
  const submit = addForm.querySelector("button");
  submit.disabled = true;
  submit.innerHTML = "<span>…</span> Checking page";
  try {
    const site = await api("/api/sites", { method: "POST", body: JSON.stringify({ url: urlInput.value }) });
    sites.unshift(site);
    selectedId = site.id;
    urlInput.value = "";
    render();
    if (site.lastError) {
      showNotice(`Added to your watchlist, but the first check failed: ${site.lastError}`);
    } else {
      showNotice("Your website is on the watchlist. Baseline captured.", "success");
    }
  } catch (error) {
    showNotice(error.message);
  } finally {
    submit.disabled = false;
    submit.innerHTML = "<span>＋</span> Add website";
  }
});

checkAllButton.addEventListener("click", async () => {
  const pending = sites.filter((site) => !loadingIds.has(site.id));
  await Promise.all(pending.map((site) => checkSite(site.id)));
});

loadSites().catch((error) => showNotice(error.message));
