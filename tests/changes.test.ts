import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { strToU8, zipSync } from "fflate";
import {
  recordChanges,
  type ChangesIndex,
  type PatchChanges
} from "../packages/cli/src/changes.js";
import { diffFile, type FileDiff } from "../packages/cli/src/diff.js";
import { prunePatches } from "../packages/cli/src/downloads.js";
import type { DownloadIndex, ExportTools } from "../packages/cli/src/release.js";
import { LocalDatasetStorage } from "../packages/storage/src/local.js";
import { LocalObjectStorage } from "../packages/storage/src/objects.js";

describe("diffFile", () => {
  it("lists added, removed and changed records with the fields that differ", () => {
    const before = {
      A: { name: "Alpha", stats: [{ id: "x", max: 1 }], tier: 1 },
      B: { name: "Beta" },
      same: { a: 1, b: 2 }
    };
    const after = {
      A: { name: "Alpha", stats: [{ id: "x", max: 2 }], level: 5 },
      C: { name: "Gamma" },
      same: { b: 2, a: 1 }
    };

    expect(JSON.parse(JSON.stringify(diffFile(before, after)))).toEqual({
      added: [{ key: "C", label: "Gamma", value: { name: "Gamma" } }],
      removed: [{ key: "B", label: "Beta", value: { name: "Beta" } }],
      changed: [
        {
          key: "A",
          label: "Alpha",
          fields: [
            { path: "stats[0].max", from: 1, to: 2 },
            { path: "tier", from: 1 },
            { path: "level", to: 5 }
          ]
        }
      ]
    });
  });

  it("matches list records by id, whatever their order, and pairs repeated ids", () => {
    const before = [
      { ids: ["a", "b"], text: "1" },
      { ids: ["a", "b"], text: "2" },
      { ids: ["c"], text: "3" }
    ];
    const after = [
      { ids: ["c"], text: "3" },
      { ids: ["a", "b"], text: "2" },
      { ids: ["a", "b"], text: "9" }
    ];

    expect(diffFile(before, after)).toEqual({
      added: [],
      removed: [],
      changed: [{ key: "a, b", fields: [{ path: "text", from: "1", to: "9" }] }]
    });
  });

  it("compares lists without ids by content", () => {
    const diff = diffFile(["a", "b", "b"], ["b", "a", "c"]);

    expect(diff.added.map((r) => r.key)).toEqual(["c"]);
    expect(diff.removed.map((r) => r.key)).toEqual(["b"]);
    expect(diff.changed).toEqual([]);
  });

  it("ignores labels that are only numbered by position", () => {
    const diff = diffFile(
      { A: { generated_name: "Stat_1", files: ["x"] }, B: { generated_name: "Stat_2" } },
      { A: { generated_name: "Stat_2", files: ["y"] }, B: { generated_name: "Stat_3" } }
    );

    expect(diff).toEqual({
      added: [],
      removed: [],
      changed: [{ key: "A", fields: [{ path: "files", from: ["x"], to: ["y"] }] }]
    });
  });

  it("goes one level down in files that hold several collections", () => {
    const diff = diffFile(
      { passives: { 1: { name: "Life" }, 2: { name: "Mana" } }, roots: [1], size: 1 },
      { passives: { 1: { name: "Armour" }, 2: { name: "Mana" } }, roots: [1, 7], size: 2 },
      true
    );

    expect(diff.changed.map((r) => r.key)).toEqual(["passives/1", "size"]);
    expect(diff.added.map((r) => r.key)).toEqual(["roots/7"]);
  });
});

describe("recordChanges", () => {
  let root: string;
  let store: LocalObjectStorage;
  let lines: string[];
  const versions: DownloadIndex["games"]["poe2"] = { latest: "", versions: [] };

  const publish = async (
    gameVersion: string,
    files: Record<string, unknown>,
    tools?: ExportTools,
    generatedAt = "2026-12-01T00:00:00.000Z"
  ) => {
    const archive = { path: `poe2-${gameVersion}.zip`, bytes: 1, sha256: "" };
    const folder = `downloads/poe2/${gameVersion}`;
    const zip = zipSync(
      Object.fromEntries(
        Object.entries(files).map(([name, value]) => [
          `poe2-${gameVersion}/${name}.min.json`,
          strToU8(JSON.stringify(value))
        ])
      )
    );
    await store.put(`${folder}/${archive.path}`, zip);
    const manifest = { game: "poe2", gameVersion, generatedAt, archive, tools, files: [] };
    await store.put(`${folder}/manifest.json`, JSON.stringify(manifest));
    versions.versions = [
      ...versions.versions.filter((v) => v.gameVersion !== gameVersion),
      { gameVersion, generatedAt, files: 1, bytes: 1, archive }
    ];
    await store.put(
      "downloads/index.json",
      JSON.stringify({ updatedAt: "", games: { poe2: versions } })
    );
  };
  const json = async <T>(key: string) =>
    JSON.parse(Buffer.from((await store.get(`downloads/changes/${key}`))!).toString()) as T;
  const record = () => recordChanges({ games: ["poe2"], store, log: (line) => lines.push(line) });

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "exiledata-changes-"));
    store = new LocalObjectStorage(root);
    lines = [];
    versions.versions = [];
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("compares each patch with the one before it, in patch order, and only once", async () => {
    await publish("1.0.0.10", { mods: { A: { v: 3 } } });
    await publish("1.0.0.9", { mods: { A: { v: 2 } } });
    await publish("0.5.0", { mods: { A: { v: 1, name: "Old" } } });

    expect((await record()).map((c) => [c.from, c.to])).toEqual([
      ["0.5.0", "1.0.0.9"],
      ["1.0.0.9", "1.0.0.10"]
    ]);
    const index = await json<ChangesIndex>("index.json");
    expect(index.games.poe2!.map((e) => [e.to, e.files, e.changed])).toEqual([
      ["1.0.0.10", 1, 1],
      ["1.0.0.9", 1, 1]
    ]);
    const changes = await json<PatchChanges>("poe2/1.0.0.10/changes.json");
    const diff = await json<FileDiff>(`poe2/1.0.0.10/${changes.files[0]!.details}`);
    expect(diff.changed).toEqual([{ key: "A", fields: [{ path: "v", from: 2, to: 3 }] }]);
    expect(await json("poe2/1.0.0.10/records.json")).toEqual([[0, "~", "A"]]);
    expect(await record()).toEqual([]);
  });

  it("records a patch without data changes, ignoring repeated and stamped files", async () => {
    await publish("1.0.1", { mods: { A: 1 }, "normalized/base_items": [{ id: 1, v: "1.0.1" }] });
    await publish("1.0.2", { mods: { A: 1 }, "normalized/base_items": [{ id: 1, v: "1.0.2" }] });
    await record();

    expect((await json<ChangesIndex>("index.json")).games.poe2).toMatchObject([
      { to: "1.0.2", files: 0, added: 0, removed: 0, changed: 0 }
    ]);
  });

  it("marks files that a patch adds or removes", async () => {
    await publish("1.0.1", { gone: { A: 1 } });
    await publish("1.0.2", { fresh: { B: 1 } });
    const [changes] = await record();

    expect(changes!.files).toMatchObject([
      { path: "fresh.json", status: "added", added: 1 },
      { path: "gone.json", status: "removed", removed: 1 }
    ]);
  });

  it("compares a rebuilt patch again, unless other tools rebuilt it", async () => {
    const tools = { ggpkExplorer: "v1", datSchema: "a" };
    await publish("1.0.1", { mods: { A: 1 } }, tools);
    await publish("1.0.2", { mods: { A: 2 }, tags: ["x"] }, tools);
    expect((await record())[0]!.toolsChanged).toBe(false);

    await publish("1.0.2", { mods: { A: 3 } }, tools, "2026-12-02T00:00:00.000Z");
    expect((await record())[0]!.files.map((f) => f.path)).toEqual(["mods.json"]);
    expect(await store.get("downloads/changes/poe2/1.0.2/files/tags.json")).toBeUndefined();

    const newer = { ...tools, ggpkExplorer: "v2" };
    await publish("1.0.2", { mods: { A: 4 } }, newer, "2026-12-03T00:00:00.000Z");
    expect(await record()).toEqual([]);
    expect(lines.at(-1)).toMatch(/keeping the changes/);
  });

  it("compares kept patches again when the comparison itself changed", async () => {
    await publish("1.0.1", { mods: { A: 1 } });
    await publish("1.0.2", { mods: { A: 2 } });
    await record();
    const index = await json<ChangesIndex>("index.json");
    delete index.games.poe2![0]!.comparison;
    await store.put("downloads/changes/index.json", JSON.stringify(index));

    expect((await record()).map((c) => c.to)).toEqual(["1.0.2"]);
    expect(await record()).toEqual([]);
  });

  it("flags a first comparison across a tool update, and leaves unknown tools as null", async () => {
    await publish("1.0.1", { mods: { A: 1 } });
    await publish("1.0.2", { mods: { A: 2 } }, { ggpkExplorer: "v1", datSchema: "a" });
    await publish("1.0.3", { mods: { A: 3 } }, { ggpkExplorer: "v1", datSchema: "b" });

    expect((await record()).map((c) => c.toolsChanged)).toEqual([null, true]);
  });

  it("keeps the history when the patches themselves are pruned", async () => {
    for (const v of ["1.0.1", "1.0.2", "1.0.3"]) await publish(v, { mods: { A: v } });
    await record();
    const before = (await store.list("downloads/changes")).sort();
    await prunePatches({
      games: ["poe2"],
      store,
      datasets: new LocalDatasetStorage(root),
      keep: 1,
      log: () => {}
    });

    expect(await store.get("downloads/poe2/1.0.1/manifest.json")).toBeUndefined();
    expect((await store.list("downloads/changes")).sort()).toEqual(before);
    expect((await json<ChangesIndex>("index.json")).games.poe2).toHaveLength(2);
    expect(await record()).toEqual([]);
  });
});
