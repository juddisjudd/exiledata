import { unzipSync } from "fflate";
import {
  compareGameVersions,
  createObjectStorage,
  datasetStorageConfigFromEnv,
  type ObjectStorage
} from "@exiledata/storage";
import type { Game } from "@exiledata/schema";
import { diffFile } from "./diff.js";
import { contentType, DOWNLOADS_PREFIX, readJson } from "./downloads.js";
import { GAMES, parseGame } from "./games.js";
import type { DownloadIndex, IndexEntry, Manifest } from "./release.js";

/** Outside `downloads/{game}/`, so pruning a patch never removes its change history. */
export const CHANGES_PREFIX = `${DOWNLOADS_PREFIX}/changes`;
/** Both repeat `base_items.json`, and normalized records carry the patch number. */
const REPEATED = ["normalized/", "base_items/"];
/** Files that hold several collections, so their records are one level down. */
const NESTED =
  /^(passive_skill_trees\/.*|character_constants|cluster_jewels|enchantments|level_scaling|mods_by_base|timeless_jewels)\.json$/;
/** Raise it when the comparison itself changes: patches still kept are then compared again. */
const COMPARISON = 2;
const CACHE_CONTROL = "public, max-age=60";
const CONCURRENCY = 8;

interface Counts {
  added: number;
  removed: number;
  changed: number;
}

export interface ChangedFile extends Counts {
  path: string;
  status: "added" | "removed" | "changed";
  description?: string;
  /** The records, relative to this patch's folder under `changes/`. */
  details: string;
  bytes: number;
}

export interface PatchChanges extends Counts {
  game: Game;
  from: string;
  to: string;
  generatedAt: string;
  /** When each of the two patches was built, so a rebuilt patch is compared again. */
  builds: [string, string];
  /** The version of the comparison; absent in the first one. */
  comparison?: number;
  /** True when the exporter or its schema differed, null when a patch did not record them. */
  toolsChanged: boolean | null;
  files: ChangedFile[];
}

export type ChangesEntry = Omit<PatchChanges, "game" | "files"> & { files: number };

export interface ChangesIndex {
  updatedAt: string;
  games: Partial<Record<Game, ChangesEntry[]>>;
}

/** One searchable record: the file's position in `files`, the kind of change, key and label. */
export type SearchRecord = [file: number, kind: "+" | "-" | "~", key: string, label?: string];

interface Patch {
  manifest: Manifest;
  files: Map<string, string>;
}

async function loadPatch(
  store: ObjectStorage,
  game: Game,
  version: string
): Promise<Patch | undefined> {
  const folder = `${DOWNLOADS_PREFIX}/${game}/${version}`;
  const manifest = await readJson<Manifest>(store, `${folder}/manifest.json`);
  const zip = manifest && (await store.get(`${folder}/${manifest.archive.path}`));
  if (!zip) return undefined;
  const files = new Map<string, string>();
  for (const [name, data] of Object.entries(unzipSync(zip))) {
    const file = name.slice(name.indexOf("/") + 1).replace(/\.min\.json$/, ".json");
    if (REPEATED.some((prefix) => file.startsWith(prefix))) continue;
    files.set(file, Buffer.from(data).toString("utf8"));
  }
  return { manifest, files };
}

function toolsChanged(from: Manifest, to: Manifest): boolean | null {
  const [a, b] = [from.tools, to.tools];
  if (!a?.ggpkExplorer || !b?.ggpkExplorer || !a.datSchema || !b.datSchema) return null;
  return a.ggpkExplorer !== b.ggpkExplorer || a.datSchema !== b.datSchema;
}

function comparePatches(
  from: Patch,
  to: Patch,
  now: Date
): { changes: PatchChanges; objects: Map<string, string> } {
  const descriptions = new Map(
    [...from.manifest.files, ...to.manifest.files].map((f) => [f.path, f.description])
  );
  const files: ChangedFile[] = [];
  const objects = new Map<string, string>();
  const search: SearchRecord[] = [];
  const total: Counts = { added: 0, removed: 0, changed: 0 };

  for (const path of [...new Set([...from.files.keys(), ...to.files.keys()])].sort()) {
    const [before, after] = [from.files.get(path), to.files.get(path)];
    if (before === after) continue;
    const parse = (json: string | undefined): unknown => (json ? JSON.parse(json) : undefined);
    const diff = diffFile(parse(before), parse(after), NESTED.test(path));
    const counts: Counts = {
      added: diff.added.length,
      removed: diff.removed.length,
      changed: diff.changed.length
    };
    const status = before === undefined ? "added" : after === undefined ? "removed" : "changed";
    if (status === "changed" && !counts.added && !counts.removed && !counts.changed) continue;

    for (const [kind, records] of [
      ["+", diff.added],
      ["-", diff.removed],
      ["~", diff.changed]
    ] as const) {
      for (const { key, label } of records) {
        search.push(label ? [files.length, kind, key, label] : [files.length, kind, key]);
      }
    }
    for (const kind of ["added", "removed", "changed"] as const) total[kind] += counts[kind];
    const body = JSON.stringify(diff);
    const details = `files/${path}`;
    const description = descriptions.get(path);
    objects.set(details, body);
    files.push({
      path,
      status,
      ...counts,
      ...(description ? { description } : {}),
      details,
      bytes: Buffer.byteLength(body)
    });
  }

  const changes: PatchChanges = {
    game: to.manifest.game,
    from: from.manifest.gameVersion,
    to: to.manifest.gameVersion,
    generatedAt: now.toISOString(),
    builds: [from.manifest.generatedAt, to.manifest.generatedAt],
    comparison: COMPARISON,
    toolsChanged: toolsChanged(from.manifest, to.manifest),
    ...total,
    files
  };
  objects.set("records.json", JSON.stringify(search));
  objects.set("changes.json", JSON.stringify(changes, null, 2) + "\n");
  return { changes, objects };
}

/** Compares each published patch with the one before it, where that is missing or out of date. */
export async function recordChanges(options: {
  games: Game[];
  store: ObjectStorage;
  log?: (line: string) => void;
  now?: Date;
}): Promise<PatchChanges[]> {
  const { store } = options;
  const log = options.log ?? console.log;
  const now = options.now ?? new Date();
  const indexKey = `${CHANGES_PREFIX}/index.json`;
  const published = await readJson<DownloadIndex>(store, `${DOWNLOADS_PREFIX}/index.json`);
  const index = (await readJson<ChangesIndex>(store, indexKey)) ?? { updatedAt: "", games: {} };
  const recorded: PatchChanges[] = [];
  const put = (key: string, body: string) =>
    store.put(key, body, { contentType: contentType(key), cacheControl: CACHE_CONTROL });

  for (const game of options.games) {
    const versions = [...(published?.games[game]?.versions ?? [])].sort((a, b) =>
      compareGameVersions(game, a.gameVersion, b.gameVersion)
    );
    const patches = new Map<string, Promise<Patch | undefined>>();
    const load = ({ gameVersion }: IndexEntry) => {
      const loading = patches.get(gameVersion) ?? loadPatch(store, game, gameVersion);
      patches.set(gameVersion, loading);
      return loading;
    };

    for (const [i, to] of versions.entries()) {
      const from = versions[i - 1];
      if (!from) continue;
      const existing = index.games[game]?.find((e) => e.to === to.gameVersion);
      if (
        existing?.from === from.gameVersion &&
        existing.builds[0] === from.generatedAt &&
        existing.builds[1] === to.generatedAt &&
        existing.comparison === COMPARISON
      ) {
        continue;
      }
      const pair = `${from.gameVersion} to ${to.gameVersion}`;
      const [before, after] = [await load(from), await load(to)];
      if (!before || !after) {
        log(`${game}: cannot compare ${pair}; the files of one are gone`);
        continue;
      }
      // A rebuild with other tools would bury the game's own changes under the tools' ones.
      if (existing && !existing.toolsChanged && toolsChanged(before.manifest, after.manifest)) {
        log(`${game}: keeping the changes from ${pair}; a rebuild used other export tools`);
        continue;
      }

      const { changes, objects } = comparePatches(before, after, now);
      const folder = `${CHANGES_PREFIX}/${game}/${to.gameVersion}`;
      const stale = (await store.list(folder)).filter(
        (key) => !objects.has(key.slice(folder.length + 1))
      );
      const queue = [...objects];
      await Promise.all(
        Array.from({ length: CONCURRENCY }, async () => {
          for (let next = queue.shift(); next; next = queue.shift()) {
            await put(`${folder}/${next[0]}`, next[1]);
          }
        })
      );

      const { game: _game, files, ...summary } = changes;
      index.games[game] = [
        ...(index.games[game] ?? []).filter((e) => e.to !== to.gameVersion),
        { ...summary, files: files.length }
      ].sort((a, b) => compareGameVersions(game, b.to, a.to));
      index.updatedAt = now.toISOString();
      await put(indexKey, JSON.stringify(index, null, 2) + "\n");
      for (const key of stale) await store.delete(key);

      recorded.push(changes);
      log(
        `${game}: ${pair}: ${files.length} files changed, ${changes.added} records added, ` +
          `${changes.removed} removed, ${changes.changed} changed`
      );
    }
  }
  return recorded;
}

export async function recordDownloadChanges(options: {
  game?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<void> {
  const recorded = await recordChanges({
    games: options.game ? [parseGame(options.game)] : GAMES,
    store: createObjectStorage(datasetStorageConfigFromEnv(options.env ?? process.env))
  });
  if (recorded.length === 0) console.log("No patches left to compare.");
}
