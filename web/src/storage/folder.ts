// The connected history folder, one per game (<Isaac>/data/isaac-run-history, or the Flash mod's
// Documents/Isaac Run History): picked once with the File System
// Access API (Chromium only), remembered in IndexedDB and re-read on every visit, so new runs show
// up without importing a file by hand. Reading again needs the browser's permission; it's kept for
// the session, and after a restart the browser asks once more on the first click.

import type { Game } from "../model/schema";
import { loadHandle, saveHandle } from "./db";

type Permission = "granted" | "denied" | "prompt";

// Not in TypeScript's DOM types yet.
interface PermissionHandle {
  queryPermission(o: { mode: "read" }): Promise<Permission>;
  requestPermission(o: { mode: "read" }): Promise<Permission>;
}
type Picker = (o?: { id?: string; mode?: "read"; startIn?: string }) => Promise<FileSystemDirectoryHandle>;

export interface FolderFile { name: string; text: string }

export const folderSupported = typeof (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker === "function";

const FILES = /^(save\d\.dat|flash-runs\.json)$/i;
const FLASH_FILE = "flash-runs.json";

const handles: Partial<Record<Game, FileSystemDirectoryHandle>> = {};
const seen = new Map<string, number>(); // game/file name -> lastModified already read

function forgetSeen(game: Game): void {
  for (const k of [...seen.keys()]) if (k.startsWith(`${game}/`)) seen.delete(k);
}

export async function connectedFolder(game: Game): Promise<FileSystemDirectoryHandle | undefined> {
  if (!folderSupported) return undefined;
  return (handles[game] ??= await loadHandle(game).catch(() => undefined));
}

/** Whether the folder can be read now without asking (permission already granted). */
export async function folderReady(game: Game): Promise<boolean> {
  const h = await connectedFolder(game);
  return !!h && (await (h as unknown as PermissionHandle).queryPermission({ mode: "read" })) === "granted";
}

/** Ask for the folder (must run from a click). What is in it says which game it belongs to.
 *  Returns undefined when the user cancels. */
export async function pickFolder(): Promise<Game | undefined> {
  const picker = (window as unknown as { showDirectoryPicker: Picker }).showDirectoryPicker;
  let handle: FileSystemDirectoryHandle;
  try {
    handle = await picker({ id: "isaac-run-history", mode: "read", startIn: "documents" });
  } catch (e) {
    if ((e as Error).name === "AbortError") return undefined;
    throw e;
  }
  const game: Game = await handle.getFileHandle(FLASH_FILE).then(() => "flash" as const, () => "repentance" as const);
  handles[game] = handle;
  forgetSeen(game);
  await saveHandle(game, handle);
  return game;
}

export async function forgetFolder(game: Game): Promise<void> {
  delete handles[game];
  forgetSeen(game);
  await saveHandle(game, undefined);
}

/** Ask for read permission again (must run from a click). */
export async function allowFolder(game: Game): Promise<boolean> {
  const h = await connectedFolder(game);
  return !!h && (await (h as unknown as PermissionHandle).requestPermission({ mode: "read" })) === "granted";
}

/** The history files changed since the last read (all of them with force). */
export async function readFolder(game: Game, force = false): Promise<FolderFile[]> {
  const h = await connectedFolder(game);
  if (!h) return [];
  const out: FolderFile[] = [];
  for await (const entry of (h as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
    if (entry.kind !== "file" || !FILES.test(entry.name)) continue;
    const file = await (entry as FileSystemFileHandle).getFile();
    const key = `${game}/${file.name}`;
    if (!force && seen.get(key) === file.lastModified) continue;
    seen.set(key, file.lastModified);
    out.push({ name: file.name, text: await file.text() });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
