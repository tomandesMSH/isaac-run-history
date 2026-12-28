// App shell: loads runs from the browser database, imports exports, routes between pages.

import "./style.css";
import { clear, copyButton, h } from "./dom";
import { gameOf, parseExport, type Game, type Lifetime, type Run } from "./model/schema";
import { parseRoute } from "./router";
import { useExtractedIcons } from "./data/items";
import { setupBackgrounds, type BackgroundInfo, type SpriteInfo } from "./background";
import { setupMusic, type MusicManifest } from "./music";
import shotBosses from "../../docs/screenshots/web-bosses.jpg";
import shotLifetime from "../../docs/screenshots/web-lifetime.jpg";
import shotRun from "../../docs/screenshots/web-run.jpg";
import shotStatistics from "../../docs/screenshots/web-statistics.jpg";
import musicManifest from "./data/music-manifest.json";
import { clearRuns, deleteRun, loadLifetimes, loadRuns, saveLifetime, saveRuns } from "./storage/db";
import { allowFolder, connectedFolder, folderReady, folderSupported, forgetFolder, pickFolder, readFolder } from "./storage/folder";
import { runsOf } from "./stats/stats";
import { defaultStatsOptions, renderStats } from "./views/stats";
import { renderRuns } from "./views/runs";
import { renderRun } from "./views/run";
import { renderCharacter } from "./views/character";
import { renderLifetime } from "./views/lifetime";

const state = {
  /** the game the page shows; runs of the other one are only counted in the switch */
  game: "repentance" as Game,
  /** every run in this browser, of both games: pages get gameRuns() */
  runs: [] as Run[],
  lifetimes: [] as Lifetime[],
  lifetimeSlot: undefined as string | undefined,
  statsOptions: { ...defaultStatsOptions },
  dbError: null as string | null,
};

const main = document.getElementById("main")!;
const toastBox = document.getElementById("toasts")!;
const runCount = document.getElementById("run-count")!;

const GAME_KEY = "isaac-run-history.game";
const GAME_NAMES: Record<Game, string> = { flash: "Flash", repentance: "Rebirth" };

/** The runs of the game being shown. */
function gameRuns(): Run[] {
  return runsOf(state.runs, state.game);
}

/** Whether there is anything of this game to show (lifetime stats are Rebirth's only). */
function hasData(game: Game): boolean {
  return state.runs.some((r) => gameOf(r) === game) || game === "repentance" && state.lifetimes.length > 0;
}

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
    // the page follows what is imported; a background read shouldn't switch away from what is being looked at
    if (!quiet) await setGame(parsed.game);
    state.runs = await loadRuns();
    let life = "";
    if (parsed.lifetime) {
      life = (await saveLifetime(parsed.lifetime)) ? ", lifetime stats updated" : ", lifetime stats older than the ones here";
      state.lifetimes = await loadLifetimes();
      // a background read shouldn't switch away from the slot being looked at
      if (!quiet || !state.lifetimeSlot) state.lifetimeSlot = parsed.lifetime.slot;
    }
    const slot = parsed.saveSlot ? ` (save slot ${parsed.saveSlot})` : "";
    if (!quiet || added) toast(`${source}${slot}: ${added} new ${GAME_NAMES[parsed.game]} run${added === 1 ? "" : "s"}${updated ? `, ${updated} already here` : ""}${life}.`);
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

async function syncFolder(game: Game, quiet: boolean, force = false): Promise<void> {
  const files = await readFolder(game, force);
  if (!files.length && !quiet) toast("No save1.dat / save2.dat / save3.dat or flash-runs.json in that folder. Pick data/isaac-run-history in Rebirth's folder, or Documents/Isaac Run History for the Flash version.", "error");
  for (const f of files) await importText(f.text, f.name, quiet);
}

async function updateFolderButton(): Promise<void> {
  const h = await connectedFolder(state.game);
  folderButton.hidden = !folderSupported;
  forgetButton.hidden = !h;
  folderButton.textContent = h ? "Sync folder" : "Connect folder";
  folderButton.title = h ? `Read ${h.name} again` : "Pick the mod's history folder once; the page reads it on every visit";
}

async function connectOrSync(): Promise<void> {
  try {
    const game = state.game;
    if (await connectedFolder(game)) {
      if (!(await allowFolder(game))) return;
      await syncFolder(game, false, true);
    } else {
      const picked = await pickFolder();
      if (!picked) return;
      await syncFolder(picked, false, true);
      await updateFolderButton();
    }
  } catch (e) {
    toast(`Folder: ${(e as Error).message}`, "error");
  }
}

folderButton.addEventListener("click", () => void connectOrSync());
forgetButton.addEventListener("click", () => {
  void forgetFolder(state.game).then(updateFolderButton).then(() => toast("Folder disconnected. Runs already here stay."));
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") syncFolders();
});

/** Read the connected folders of both games again, where the browser still allows it. */
function syncFolders(): void {
  for (const game of ["repentance", "flash"] as const) {
    void folderReady(game).then((ok) => (ok ? syncFolder(game, true) : undefined)).catch(() => undefined);
  }
}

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
    h("p", { class: "muted" }, "Rebirth: type ", h("code", null, "rh export"), " in the game's console, then paste here. Flash: paste what is in ",
      h("code", null, "flash-runs.json"), ". The page sees which game it is."),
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
  const data = JSON.stringify({ format: "isaac-run-history", version: 1, game: state.game, runs: gameRuns() }, null, 1);
  const a = h("a", { href: URL.createObjectURL(new Blob([data], { type: "application/json" })), download: state.game === "flash" ? "isaac-run-history-flash.json" : "isaac-run-history.json" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function clearAll(): Promise<void> {
  const runs = gameRuns();
  const name = GAME_NAMES[state.game];
  if (!confirm(`Remove all ${runs.length} ${name} runs from this browser? The files on your computer aren't touched.`)) return;
  await clearRuns(runs, state.game === "repentance");
  state.runs = await loadRuns();
  state.lifetimes = await loadLifetimes();
  toast(`All ${name} runs removed from this browser.`);
  location.hash = "#/stats";
  render();
}

// The mod's history folder on a default Steam install; pasted into the file picker it opens there.
const HISTORY_FOLDERS: Record<Game, string> = {
  repentance: "C:\\Program Files (x86)\\Steam\\steamapps\\common\\The Binding of Isaac Rebirth\\data\\isaac-run-history",
  flash: "%USERPROFILE%\\Documents\\Isaac Run History",
};
const HISTORY_FILES: Record<Game, string> = {
  repentance: "save1.dat (or save2 / save3), or click to choose it",
  flash: "flash-runs.json, or click to choose it",
};

// Import menu in the top bar: a small version of the first page (drop zone, the folder's path,
// paste), so updating the runs later is one click and a drag.
const importMenu = document.getElementById("import-menu") as HTMLDetailsElement;
const importButton = document.getElementById("btn-import")!;
const closeImport = () => { importMenu.open = false; };
function fillImportPanel(): void {
  document.getElementById("import-panel")!.replaceChildren(...[
  h("button", { class: "dropzone", type: "button", onClick: () => { closeImport(); openFilePicker(); } },
    h("strong", null, "Drop your history file here"),
    h("span", null, HISTORY_FILES[state.game])),
  h("code", { class: "import-path" }, HISTORY_FOLDERS[state.game]),
  h("div", { class: "import-actions" },
    copyButton(HISTORY_FOLDERS[state.game], "Copy path"),
    h("button", { class: "btn btn-small", type: "button", title: "Paste an export as text",
      onClick: () => { closeImport(); openPaste(); } }, "Paste export"),
    folderSupported
      ? h("button", { class: "btn btn-small", type: "button", onClick: () => { closeImport(); void connectOrSync(); } }, "Connect folder")
      : null)]);
}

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
const FLASH_INSTALLER_URL = "https://github.com/tomandesMSH/FlashTBoI-Mods/releases/latest";
const FLASH_MOD_URL = "https://github.com/tomandesMSH/FlashTBoI-RunHistory";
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

/** Flash or Rebirth, on the start page: two big buttons with a sprite of each game. */
function gameChoice(): HTMLElement {
  const option = (game: Game, title: string, text: string, img: string) => h("button", {
    class: "game-option", type: "button", "aria-pressed": String(state.game === game),
    onClick: () => void setGame(game).then(render),
  },
  document.body.classList.contains("has-gfx") ? h("img", { src: img, alt: "", height: 96, class: game === "flash" ? "smooth" : undefined }) : null,
  h("strong", null, title), h("span", null, text));
  return h("div", { class: "game-choice", role: "group", "aria-label": "Your game" },
    option("flash", "Flash", "the original from 2011, with Wrath of the Lamb", "gfx/flash/bosses/1.png"),
    option("repentance", "Rebirth", "Repentance and Repentance+", "gfx/bosses/1.png"));
}

function getTheMod(): HTMLElement {
  if (state.game === "flash") {
    return h("li", null,
      h("h2", null, "1. Get the mod"),
      h("p", null, "Tick Run History in the TBoI Flash Mods installer. It adds the mod to your own copy of the game:"),
      h("div", { class: "step-actions" },
        extLink(FLASH_INSTALLER_URL, "Installer", "btn btn-primary"),
        extLink(FLASH_MOD_URL, "GitHub", "btn")));
  }
  return h("li", null,
    h("h2", null, "1. Get the mod"),
    h("p", null, "Install ", extLink(REPENTOGON_URL, "REPENTOGON"), " (the mod needs it), then the mod itself:"),
    h("div", { class: "step-actions" },
      extLink(WORKSHOP_URL, "Steam Workshop", "btn btn-primary"),
      extLink(RELEASES_URL, "GitHub", "btn")));
}

// The start page: what this is and how to get the mod, for someone who has never seen it, with the
// import right there for someone who has.
function emptyState(): HTMLElement {
  const flash = state.game === "flash";
  const folder = HISTORY_FOLDERS[state.game];
  return h("div", { class: "page" },
    h("section", { class: "empty" },
      h("h1", null, "Count your sins."),
      h("p", { class: "lead" }, "Isaac Run History is a free mod for The Binding of Isaac, both the Flash original and Repentance+. ",
        "It records every run you play, and this page turns them into statistics: win rate per character, ",
        "the items that win you runs, what keeps killing you and where."),
      gameChoice(),
      h("ol", { class: "steps" },
        getTheMod(),
        h("li", null,
          h("h2", null, "2. Play"),
          h("p", null, "Wins, deaths and restarts are saved to a file on your computer by themselves.")),
        h("li", { class: "step-wide" },
          h("h2", null, "3. Bring your history here"),
          h("p", null, flash ? "The mod keeps it in this folder:" : "The mod keeps it in this folder (on a default Steam install):"),
          h("div", { class: "path-row" },
            h("code", null, folder),
            copyButton(folder, "Copy path")),
          h("button", { class: "dropzone", type: "button", onClick: openFilePicker },
            h("strong", null, "Drop your history file here"),
            h("span", null, HISTORY_FILES[state.game])),
          folderSupported ? h("p", null, "Or ",
            h("button", { class: "link", type: "button", onClick: () => void connectOrSync() }, "connect the folder"),
            " (paste the path above into the folder picker) and new runs show up on every visit.") : null,
          flash
            ? h("p", null, "You can also open the file, copy the text and ",
              h("button", { class: "link", type: "button", onClick: openPaste }, "paste it here"), ".")
            : h("p", null, "No file at hand? Type ", h("code", null, "rh export"), " in the game's console and ",
              h("button", { class: "link", type: "button", onClick: openPaste }, "paste it here"), "."),
          h("p", { class: "muted small" }, "The page sees by itself which game the runs are from, and keeps the two apart."))),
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
  fillImportPanel();
  updateGameSwitch();
  importButton.textContent = hasData(state.game) ? "Update runs" : "Import file";
  try {
    renderPage();
  } catch (e) {
    showError(e);
  }
}

function renderPage(): void {
  renderSeq++;
  const game = state.game;
  const runs = gameRuns();
  runCount.textContent = runs.length ? `${runs.length} run${runs.length === 1 ? "" : "s"}` : "";
  document.body.classList.toggle("no-data", !hasData(game));
  let route = parseRoute(location.hash);
  if (route.name === "run") {
    // a link to a run of the other game
    const id = route.id;
    const run = state.runs.find((r) => r.id === id);
    if (run && gameOf(run) !== game) {
      void setGame(gameOf(run)).then(render);
      return;
    }
  }
  // pages made from Rebirth's save, which the Flash mod doesn't export
  if (game === "flash" && ["lifetime", "achievements", "items", "challenges", "bestiary"].includes(route.name)) route = { name: "stats" };
  setActiveNav(route.name === "run" ? "runs" : route.name === "bestiary" || route.name === "items" || route.name === "achievements" || route.name === "challenges" ? "lifetime" : route.name === "character" || route.name === "bosses" ? "stats" : route.name);

  if (!hasData(game)) {
    clear(main, emptyState());
    return;
  }
  switch (route.name) {
    case "stats":
      clear(main, renderStats(runs, state.statsOptions, (o) => { state.statsOptions = o; render(); }, game));
      break;
    case "runs":
      clear(main, renderRuns(runs, route.filters, game));
      break;
    case "lifetime":
      clear(main, renderLifetime(state.lifetimes, state.lifetimeSlot, (slot) => { state.lifetimeSlot = slot; render(); }));
      break;
    case "character":
      clear(main, renderCharacter(route.key, runs, game === "flash" ? [] : state.lifetimes, state.lifetimeSlot, state.statsOptions.countQuits));
      window.scrollTo(0, 0);
      break;
    case "achievements":
      lazyPage(async () => (await import("./views/achievements")).renderAchievements(state.lifetimes, state.lifetimeSlot));
      break;
    case "items":
      lazyPage(async () => (await import("./views/items")).renderItems(state.lifetimes, state.lifetimeSlot, runs, state.statsOptions.countQuits));
      break;
    case "compare":
      lazyPage(async () => (await import("./views/compare")).renderCompare(runs, game === "flash" ? [] : state.lifetimes, state.lifetimeSlot, state.statsOptions.countQuits, render, game));
      break;
    case "challenges":
      lazyPage(async () => (await import("./views/challenges")).renderChallenges(state.lifetimes, state.lifetimeSlot, runs));
      break;
    case "bosses":
      lazyPage(async () => (await import("./views/bosses")).renderBosses(runs, state.statsOptions.countQuits, game, manifests.flash?.bosses));
      break;
    case "bestiary":
      lazyPage(async () => (await import("./views/bestiary")).renderBestiary(state.lifetimes, state.lifetimeSlot));
      break;
    case "run": {
      const { id } = route;
      clear(main, renderRun(runs.find((r) => r.id === id), async (run) => {
        await deleteRun(run.id);
        state.runs = state.runs.filter((r) => r.id !== run.id);
        location.hash = "#/runs";
      }));
      window.scrollTo(0, 0);
      break;
    }
  }
}

window.addEventListener("hashchange", render);

// Game graphics (room, paper, fonts, icons) when tools/extract_assets.py has been run; without
// them the page keeps its own CSS look. The Flash version's items, bosses and rooms are in gfx/flash
// (tools/extract_flash_assets.py), the paper and the buttons are the same for both.
interface GfxManifest {
  items?: number[];
  trinkets?: number[];
  icons?: string[];
  backgrounds?: BackgroundInfo[];
  defaultBackground?: string;
  sprites?: Record<string, SpriteInfo>;
  bosses?: Record<string, { portrait?: [number, number]; nameImg?: [number, number] }>;
}

const manifests: Partial<Record<Game, GfxManifest | null>> = {};

async function loadManifest(game: Game): Promise<GfxManifest | null> {
  const known = manifests[game];
  if (known !== undefined) return known;
  try {
    const res = await fetch(game === "flash" ? "gfx/flash/manifest.json" : "gfx/manifest.json", { cache: "no-cache" });
    return (manifests[game] = res.ok ? await res.json() as GfxManifest : null);
  } catch {
    return null;
  }
}

/** Use the sprites and rooms of the game being shown. */
async function useGameGraphics(): Promise<void> {
  const game = state.game;
  const manifest = await loadManifest(game);
  if (game !== state.game) return; // switched again meanwhile
  const flash = game === "flash";
  document.body.classList.toggle("game-flash", flash && !!manifest);
  useExtractedIcons(manifest ?? {}, flash ? "gfx/flash" : "gfx");
  if (manifest) {
    setupBackgrounds(manifest.backgrounds ?? [], manifest.defaultBackground ?? "mausoleum", manifest.sprites ?? {},
      flash ? { base: "gfx/flash", ext: "webp", storageKey: "isaac-run-history.background-flash" } : undefined);
  }
}

async function loadGameGraphics(): Promise<void> {
  if (!(await loadManifest("repentance"))) return;
  const link = h("link", { rel: "stylesheet", href: "gfx-theme.css" });
  await new Promise<void>((resolve) => {
    link.addEventListener("load", () => resolve());
    link.addEventListener("error", () => resolve());
    document.head.appendChild(link);
  });
  await document.fonts.load('20px "TeamMeat"').catch(() => undefined);
  document.body.classList.add("has-gfx");
}

// ------------------------------------------------------------------------------------------------
// Flash or Rebirth
// ------------------------------------------------------------------------------------------------

/** Show the other game: its runs, sprites, rooms and folder. The caller renders the page. */
async function setGame(game: Game): Promise<void> {
  if (game === state.game) return;
  state.game = game;
  state.statsOptions = { ...state.statsOptions, difficulty: "all" };
  try { localStorage.setItem(GAME_KEY, game); } catch { /* not kept */ }
  await Promise.all([useGameGraphics(), updateFolderButton()]);
}

const gameButtons = new Map<Game, HTMLButtonElement>();
for (const game of ["flash", "repentance"] as const) {
  const btn = h("button", {
    class: "game-tab", type: "button",
    onClick: () => {
      if (game === state.game) return;
      void setGame(game).then(() => {
        // a run or a filter of the other game means nothing here
        const { name } = parseRoute(location.hash);
        const next = name === "run" || name === "runs" ? "#/runs" : name === "compare" || name === "bosses" ? `#/${name}` : "#/stats";
        if (location.hash !== next) location.hash = next; // renders
        else render();
      });
    },
  }, GAME_NAMES[game]);
  gameButtons.set(game, btn);
  document.getElementById("game-switch")!.appendChild(btn);
}

function updateGameSwitch(): void {
  for (const [game, btn] of gameButtons) {
    btn.setAttribute("aria-pressed", String(game === state.game));
    const n = runsOf(state.runs, game).length;
    btn.title = `${game === "flash" ? "The Flash original" : "Rebirth, Repentance and later"}: ${n} run${n === 1 ? "" : "s"}`;
  }
}

/** The game shown last time, or the one there are runs of. */
function startingGame(): Game {
  let saved: string | null = null;
  try { saved = localStorage.getItem(GAME_KEY); } catch { /* not kept */ }
  if (saved === "flash" || saved === "repentance") return saved;
  return hasData("flash") && !hasData("repentance") ? "flash" : "repentance";
}

// The floors' music, from its own repo (tools/music_manifest.py writes the manifest).
async function loadMusic(): Promise<void> {
  setupMusic(musicManifest as MusicManifest);
}

Promise.all([
  loadRuns().then((runs) => { state.runs = runs; }).catch((e: Error) => { state.dbError = e.message; }),
  loadLifetimes().then((l) => { state.lifetimes = l; }).catch(() => undefined),
  loadMusic().then(loadGameGraphics),
]).then(() => {
  state.game = startingGame();
  return useGameGraphics();
}).finally(() => {
  render();
  void updateFolderButton();
  syncFolders();
});
