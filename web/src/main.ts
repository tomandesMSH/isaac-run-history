// App shell: loads runs from the browser database, imports exports, routes between pages.

import "./style.css";
import { clear, copyButton, h } from "./dom";
import { parseExport, type Lifetime, type Run } from "./model/schema";
import { parseRoute } from "./router";
import { useExtractedIcons } from "./data/items";
import { setupBackgrounds } from "./background";
import { setupMusic, type MusicManifest } from "./music";
import shotBosses from "../../docs/screenshots/web-bosses.jpg";
import shotLifetime from "../../docs/screenshots/web-lifetime.jpg";
import shotRun from "../../docs/screenshots/web-run.jpg";
import shotStatistics from "../../docs/screenshots/web-statistics.jpg";
import musicManifest from "./data/music-manifest.json";
import { clearRuns, deleteRun, loadLifetimes, loadRuns, saveLifetime, saveRuns } from "./storage/db";
import { allowFolder, connectedFolder, folderReady, folderSupported, forgetFolder, pickFolder, readFolder } from "./storage/folder";
import { defaultStatsOptions, renderStats } from "./views/stats";
import { renderRuns } from "./views/runs";
import { renderRun } from "./views/run";
import { renderCharacter } from "./views/character";
import { renderLifetime } from "./views/lifetime";

const state = {
  runs: [] as Run[],
  lifetimes: [] as Lifetime[],
  lifetimeSlot: undefined as string | undefined,
  statsOptions: { ...defaultStatsOptions },
  dbError: null as string | null,
};

const main = document.getElementById("main")!;
const toastBox = document.getElementById("toasts")!;
const runCount = document.getElementById("run-count")!;

function toast(text: string, kind: "ok" | "error" = "ok"): void {
  const el = h("div", { class: `toast toast-${kind}`, role: kind === "error" ? "alert" : "status" }, text);
  toastBox.appendChild(el);
  setTimeout(() => el.remove(), kind === "error" ? 9000 : 5000);
}

// ------------------------------------------------------------------------------------------------
// Import
// ------------------------------------------------------------------------------------------------

/** quiet: a background read of the connected folder, only new runs are worth a message. */
async function importText(text: string, source: string, quiet = false): Promise<void> {
  try {
    const parsed = parseExport(text);
    if (parsed.runs.length === 0 && !parsed.lifetime) {
      if (!quiet) toast(`${source}: no finished runs in it yet.`, "error");
      return;
    }
    const { added, updated } = await saveRuns(parsed.runs);
    state.runs = await loadRuns();
    let life = "";
    if (parsed.lifetime) {
      life = (await saveLifetime(parsed.lifetime)) ? ", lifetime stats updated" : ", lifetime stats older than the ones here";
      state.lifetimes = await loadLifetimes();
      // a background read shouldn't switch away from the slot being looked at
      if (!quiet || !state.lifetimeSlot) state.lifetimeSlot = parsed.lifetime.slot;
    }
    const slot = parsed.saveSlot ? ` (save slot ${parsed.saveSlot})` : "";
    if (!quiet || added) toast(`${source}${slot}: ${added} new run${added === 1 ? "" : "s"}${updated ? `, ${updated} already here` : ""}${life}.`);
    // a background read keeps the reader where they were on the page
    const y = window.scrollY;
    render();
    if (quiet) window.scrollTo(0, y);
  } catch (e) {
    toast(`${source}: ${(e as Error).message}`, "error");
  }
}

// ------------------------------------------------------------------------------------------------
// Connected history folder: read again on every visit and whenever the tab comes back into view
// ------------------------------------------------------------------------------------------------

const folderButton = document.getElementById("btn-folder") as HTMLButtonElement;
const forgetButton = document.getElementById("btn-forget-folder") as HTMLButtonElement;

async function syncFolder(quiet: boolean, force = false): Promise<void> {
  const files = await readFolder(force);
  if (!files.length && !quiet) toast("No save1.dat / save2.dat / save3.dat in that folder. Pick data/isaac-run-history in the game folder.", "error");
  for (const f of files) await importText(f.text, f.name, quiet);
}

async function updateFolderButton(): Promise<void> {
  const h = await connectedFolder();
  folderButton.hidden = !folderSupported;
  forgetButton.hidden = !h;
  folderButton.textContent = h ? "Sync folder" : "Connect folder";
  folderButton.title = h ? `Read ${h.name} again` : "Pick the mod's history folder once; the page reads it on every visit";
}

async function connectOrSync(): Promise<void> {
  try {
    if (await connectedFolder()) {
      if (!(await allowFolder())) return;
      await syncFolder(false, true);
    } else {
      if (!(await pickFolder())) return;
      await updateFolderButton();
      await syncFolder(false, true);
    }
  } catch (e) {
    toast(`Folder: ${(e as Error).message}`, "error");
  }
}

folderButton.addEventListener("click", () => void connectOrSync());
forgetButton.addEventListener("click", () => {
  void forgetFolder().then(updateFolderButton).then(() => toast("Folder disconnected. Runs already here stay."));
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void folderReady().then((ok) => (ok ? syncFolder(true) : undefined)).catch(() => undefined);
});

async function importFiles(files: FileList | File[]): Promise<void> {
  for (const f of Array.from(files)) await importText(await f.text(), f.name);
}

const fileInput = h("input", {
  type: "file", accept: ".dat,.json,application/json,text/plain", multiple: true, hidden: true,
  onChange: () => { if (fileInput.files) void importFiles(fileInput.files).then(() => (fileInput.value = "")); },
});
document.body.appendChild(fileInput);

const pasteArea = h("textarea", { rows: 8, placeholder: '{"format":"isaac-run-history", ...}', "aria-label": "Exported JSON" });
const pasteDialog = h("dialog", { class: "dialog" },
  h("form", { method: "dialog" },
    h("h2", null, "Paste an export"),
    h("p", { class: "muted" }, "Type ", h("code", null, "rh export"), " in the game's console, then paste here."),
    pasteArea,
    h("div", { class: "dialog-actions" },
      h("button", { class: "btn", value: "cancel" }, "Cancel"),
      h("button", {
        class: "btn btn-primary", value: "import",
        onClick: () => { const t = pasteArea.value; pasteArea.value = ""; if (t.trim()) void importText(t, "Pasted export"); },
      }, "Import"))));
document.body.appendChild(pasteDialog);

function openFilePicker(): void { fileInput.click(); }
function openPaste(): void { pasteDialog.showModal(); pasteArea.focus(); }

// Drag & drop anywhere on the page.
const dropOverlay = document.getElementById("drop-overlay")!;
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  dragDepth++;
  dropOverlay.hidden = false;
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.hidden = true;
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.hidden = true;
  if (e.dataTransfer?.files.length) void importFiles(e.dataTransfer.files);
});

// ------------------------------------------------------------------------------------------------
// Data menu
// ------------------------------------------------------------------------------------------------

function downloadAll(): void {
  const data = JSON.stringify({ format: "isaac-run-history", version: 1, runs: state.runs }, null, 1);
  const a = h("a", { href: URL.createObjectURL(new Blob([data], { type: "application/json" })), download: "isaac-run-history.json" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function clearAll(): Promise<void> {
  if (!confirm(`Remove all ${state.runs.length} runs from this browser? The files in the game aren't touched.`)) return;
  await clearRuns();
  state.runs = [];
  state.lifetimes = [];
  toast("All runs removed from this browser.");
  location.hash = "#/stats";
  render();
}

// The mod's history folder on a default Steam install; pasted into the file picker it opens there.
const HISTORY_FOLDER = "C:\\Program Files (x86)\\Steam\\steamapps\\common\\The Binding of Isaac Rebirth\\data\\isaac-run-history";

// Import menu in the top bar: a small version of the first page (drop zone, the folder's path,
// paste), so updating the runs later is one click and a drag.
const importMenu = document.getElementById("import-menu") as HTMLDetailsElement;
const importButton = document.getElementById("btn-import")!;
const closeImport = () => { importMenu.open = false; };
document.getElementById("import-panel")!.append(
  h("button", { class: "dropzone", type: "button", onClick: () => { closeImport(); openFilePicker(); } },
    h("strong", null, "Drop your history file here"),
    h("span", null, "save1.dat (or save2 / save3), or click to choose it")),
  h("code", { class: "import-path" }, HISTORY_FOLDER),
  h("div", { class: "import-actions" },
    copyButton(HISTORY_FOLDER, "Copy path"),
    h("button", { class: "btn btn-small", type: "button", title: "Paste the text the rh export console command copied",
      onClick: () => { closeImport(); openPaste(); } }, "Paste rh export"),
    folderSupported
      ? h("button", { class: "btn btn-small", type: "button", onClick: () => { closeImport(); void connectOrSync(); } }, "Connect folder")
      : null));

// open menus close on a click elsewhere, a dropped file or Escape
document.addEventListener("click", (e) => {
  for (const m of document.querySelectorAll<HTMLDetailsElement>("details.menu[open]")) {
    if (!m.contains(e.target as Node)) m.open = false;
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") for (const m of document.querySelectorAll<HTMLDetailsElement>("details.menu[open]")) m.open = false;
});
window.addEventListener("drop", closeImport);
document.getElementById("btn-download")!.addEventListener("click", downloadAll);
document.getElementById("btn-clear")!.addEventListener("click", () => void clearAll());

// ------------------------------------------------------------------------------------------------
// Pages
// ------------------------------------------------------------------------------------------------

const WORKSHOP_URL = "https://steamcommunity.com/sharedfiles/filedetails/?id=3841181539";
const RELEASES_URL = "https://github.com/tomandesMSH/isaac-run-history/releases/latest";
const REPENTOGON_URL = "https://repentogon.com";

const PREVIEWS: [src: string, title: string, text: string][] = [
  [shotStatistics, "Statistics", "Win rate, personal records, best items and what kills you."],
  [shotRun, "Every run", "Items floor by floor, bosses, final stats and the seed."],
  [shotBosses, "Bosses", "How often you beat each one, and how often it beat you."],
  [shotLifetime, "Lifetime", "Completion marks, bestiary and totals from your whole save, from before the mod too."],
];

function extLink(href: string, text: string, cls?: string): HTMLElement {
  return h("a", { href, class: cls, target: "_blank", rel: "noopener" }, text);
}

// The start page: what this is and how to get the mod, for someone who has never seen it, with the
// import right there for someone who has.
function emptyState(): HTMLElement {
  return h("div", { class: "page" },
    h("section", { class: "empty" },
      h("h1", null, "Count your sins."),
      h("p", { class: "lead" }, "Isaac Run History is a free mod for The Binding of Isaac: Repentance+. ",
        "It records every run you play, and this page turns them into statistics: win rate per character, ",
        "the items that win you runs, what keeps killing you and where."),
      h("ol", { class: "steps" },
        h("li", null,
          h("h2", null, "1. Get the mod"),
          h("p", null, "Install ", extLink(REPENTOGON_URL, "REPENTOGON"), " (the mod needs it), then the mod itself:"),
          h("div", { class: "step-actions" },
            extLink(WORKSHOP_URL, "Steam Workshop", "btn btn-primary"),
            extLink(RELEASES_URL, "GitHub", "btn"))),
        h("li", null,
          h("h2", null, "2. Play"),
          h("p", null, "Wins, deaths and restarts are saved to a file on your computer by themselves.")),
        h("li", { class: "step-wide" },
          h("h2", null, "3. Bring your history here"),
          h("p", null, "The mod keeps it in this folder (on a default Steam install):"),
          h("div", { class: "path-row" },
            h("code", null, HISTORY_FOLDER),
            copyButton(HISTORY_FOLDER, "Copy path")),
          h("button", { class: "dropzone", type: "button", onClick: openFilePicker },
            h("strong", null, "Drop your history file here"),
            h("span", null, "save1.dat (or save2 / save3), or click to choose it")),
          folderSupported ? h("p", null, "Or ",
            h("button", { class: "link", type: "button", onClick: () => void connectOrSync() }, "connect the folder"),
            " (paste the path above into the folder picker) and new runs show up on every visit.") : null,
          h("p", null, "No file at hand? Type ", h("code", null, "rh export"), " in the game's console and ",
            h("button", { class: "link", type: "button", onClick: openPaste }, "paste it here"), "."))),
      h("p", { class: "muted small" }, "Everything stays in this browser; nothing is uploaded anywhere."),
      state.dbError ? h("p", { class: "toast toast-error" }, state.dbError) : null),
    h("section", { class: "empty" },
      h("h2", { class: "previews-title" }, "What you get"),
      h("div", { class: "previews" }, PREVIEWS.map(([src, title, text]) =>
        h("figure", null,
          h("a", { href: src, target: "_blank", title: "Open the full picture" },
            h("img", { src, alt: `Screenshot of the ${title} page`, width: 1600, height: 900, loading: "lazy" })),
          h("figcaption", null, h("strong", null, title), " ", text))))));
}

function setActiveNav(name: string): void {
  for (const a of document.querySelectorAll<HTMLAnchorElement>(".nav a")) {
    a.classList.toggle("active", a.dataset.route === name);
    if (a.dataset.route === name) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}

// Pages with big lists from the game (achievements, bestiary...) load when first opened; the page
// shown meanwhile says so, and a later navigation wins over a slow load.
let renderSeq = 0;
function lazyPage(load: () => Promise<HTMLElement>): void {
  const seq = ++renderSeq;
  clear(main, h("div", { class: "page" }, h("p", { class: "muted" }, "Loading…")));
  window.scrollTo(0, 0);
  load().then((el) => { if (seq === renderSeq) clear(main, el); })
    .catch((e: Error) => { if (seq === renderSeq) showError(e); });
}

function showError(e: unknown): void {
  console.error(e);
  clear(main, h("div", { class: "page" },
    h("h1", null, "Something broke"),
    h("p", { class: "page-note" }, "This page hit an error. Reloading usually helps; your runs are safe in the browser."),
    h("pre", { class: "error-text" }, String((e as Error)?.message ?? e)),
    h("p", null, h("a", { href: "#/stats" }, "← Statistics"))));
}

function render(): void {
  importButton.textContent = state.runs.length || state.lifetimes.length ? "Update runs" : "Import file";
  try {
    renderPage();
  } catch (e) {
    showError(e);
  }
}

function renderPage(): void {
  renderSeq++;
  runCount.textContent = state.runs.length ? `${state.runs.length} run${state.runs.length === 1 ? "" : "s"}` : "";
  const hasData = state.runs.length > 0 || state.lifetimes.length > 0;
  document.body.classList.toggle("no-data", !hasData);
  const route = parseRoute(location.hash);
  setActiveNav(route.name === "run" ? "runs" : route.name === "bestiary" || route.name === "items" || route.name === "achievements" || route.name === "challenges" ? "lifetime" : route.name === "character" || route.name === "bosses" ? "stats" : route.name);

  if (!hasData) {
    clear(main, emptyState());
    return;
  }
  switch (route.name) {
    case "stats":
      clear(main, renderStats(state.runs, state.statsOptions, (o) => { state.statsOptions = o; render(); }));
      break;
    case "runs":
      clear(main, renderRuns(state.runs, route.filters));
      break;
    case "lifetime":
      clear(main, renderLifetime(state.lifetimes, state.lifetimeSlot, (slot) => { state.lifetimeSlot = slot; render(); }));
      break;
    case "character":
      clear(main, renderCharacter(route.key, state.runs, state.lifetimes, state.lifetimeSlot, state.statsOptions.countQuits));
      window.scrollTo(0, 0);
      break;
    case "achievements":
      lazyPage(async () => (await import("./views/achievements")).renderAchievements(state.lifetimes, state.lifetimeSlot));
      break;
    case "items":
      lazyPage(async () => (await import("./views/items")).renderItems(state.lifetimes, state.lifetimeSlot, state.runs, state.statsOptions.countQuits));
      break;
    case "compare":
      lazyPage(async () => (await import("./views/compare")).renderCompare(state.runs, state.lifetimes, state.lifetimeSlot, state.statsOptions.countQuits, render));
      break;
    case "challenges":
      lazyPage(async () => (await import("./views/challenges")).renderChallenges(state.lifetimes, state.lifetimeSlot, state.runs));
      break;
    case "bosses":
      lazyPage(async () => (await import("./views/bosses")).renderBosses(state.runs, state.statsOptions.countQuits));
      break;
    case "bestiary":
      lazyPage(async () => (await import("./views/bestiary")).renderBestiary(state.lifetimes, state.lifetimeSlot));
      break;
    case "run":
      clear(main, renderRun(state.runs.find((r) => r.id === route.id), async (run) => {
        await deleteRun(run.id);
        state.runs = state.runs.filter((r) => r.id !== run.id);
        location.hash = "#/runs";
      }));
      window.scrollTo(0, 0);
      break;
  }
}

window.addEventListener("hashchange", render);

// Game graphics (room, paper, fonts, icons) when tools/extract_assets.py has been run; without
// them the page keeps its own CSS look.
async function loadGameGraphics(): Promise<void> {
  try {
    const res = await fetch("gfx/manifest.json", { cache: "no-cache" });
    if (!res.ok) return;
    const manifest = await res.json();
    useExtractedIcons(manifest);
    setupBackgrounds(manifest.backgrounds ?? [], manifest.defaultBackground ?? "mausoleum", manifest.sprites ?? {});
    const link = h("link", { rel: "stylesheet", href: "gfx-theme.css" });
    await new Promise<void>((resolve) => {
      link.addEventListener("load", () => resolve());
      link.addEventListener("error", () => resolve());
      document.head.appendChild(link);
    });
    await document.fonts.load('20px "TeamMeat"').catch(() => undefined);
    document.body.classList.add("has-gfx");
  } catch {
    // no graphics: the CSS look stays
  }
}

// The floors' music, from its own repo (tools/music_manifest.py writes the manifest).
async function loadMusic(): Promise<void> {
  setupMusic(musicManifest as MusicManifest);
}

Promise.all([
  loadRuns().then((runs) => { state.runs = runs; }).catch((e: Error) => { state.dbError = e.message; }),
  loadLifetimes().then((l) => { state.lifetimes = l; }).catch(() => undefined),
  loadMusic().then(loadGameGraphics),
]).finally(() => {
  render();
  void updateFolderButton();
  void folderReady().then((ok) => (ok ? syncFolder(true) : undefined)).catch(() => undefined);
});
