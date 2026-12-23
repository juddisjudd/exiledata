import { describe, it, expect, beforeEach } from "vitest";
import { handle, resetIndexCache, type Env } from "../apps/data/src/worker.js";

interface Stored {
  body: string;
  contentType: string;
  cacheControl?: string;
  etag: string;
}

/** Enough of R2Bucket.get for the worker: bodies, metadata, If-None-Match and byte ranges. */
class FakeBucket {
  readonly objects = new Map<string, Stored>();
  readonly reads: string[] = [];

  set(key: string, body: unknown, contentType = "application/json", cacheControl?: string) {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    this.objects.set(key, { body: text, contentType, cacheControl, etag: `e${this.objects.size}` });
  }

  async get(key: string, options?: { onlyIf?: Headers; range?: Headers }) {
    this.reads.push(key);
    const stored = this.objects.get(key);
    if (!stored) return null;
    const bytes = new TextEncoder().encode(stored.body);
    const meta = {
      size: bytes.byteLength,
      httpEtag: `"${stored.etag}"`,
      writeHttpMetadata(headers: Headers) {
        headers.set("content-type", stored.contentType);
        if (stored.cacheControl) headers.set("cache-control", stored.cacheControl);
      }
    };
    if (options?.onlyIf?.get("if-none-match") === `"${stored.etag}"`) return meta;

    const match = /^bytes=(\d+)-(\d+)$/.exec(options?.range?.get("range") ?? "");
    const range = match
      ? { offset: Number(match[1]), length: Number(match[2]) - Number(match[1]) + 1 }
      : undefined;
    const slice = range ? bytes.slice(range.offset, range.offset + range.length) : bytes;
    return {
      ...meta,
      range,
      body: new Blob([slice]).stream(),
      json: async () => JSON.parse(stored.body)
    };
  }
}

const IMMUTABLE = "public, max-age=31536000, immutable";

describe("data.exiledata.dev worker", () => {
  let bucket: FakeBucket;
  let env: Env;
  const get = (path: string, headers: Record<string, string> = {}, method = "GET") =>
    handle(new Request(`https://data.exiledata.dev${path}`, { method, headers }), env);

  beforeEach(() => {
    resetIndexCache();
    bucket = new FakeBucket();
    env = { DATA: bucket as unknown as R2Bucket };
    bucket.set(
      "downloads/index.json",
      { games: { poe2: { latest: "4.5.5.3" } } },
      "application/json",
      "public, max-age=60"
    );
    bucket.set(
      "downloads/poe2/4.5.5.3/mods.min.json",
      { Strength1: {} },
      "application/json",
      IMMUTABLE
    );
    bucket.set(
      "downloads/poe2/4.5.5.3/base_items/Active Skill Gem.json",
      [1, 2],
      "application/json",
      IMMUTABLE
    );
    bucket.set("poe2/4.5.5.3/dataset.json", { secret: true });
  });

  it("serves a versioned file with CORS, its patch and an immutable cache", async () => {
    const res = await get("/poe2/4.5.5.3/mods.min.json");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ Strength1: {} });
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toBe(IMMUTABLE);
    expect(res.headers.get("x-exiledata-patch")).toBe("4.5.5.3");
    expect(res.headers.get("etag")).toBeTruthy();
  });

  it("serves files whose names contain spaces", async () => {
    const res = await get("/poe2/4.5.5.3/base_items/Active%20Skill%20Gem.json");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([1, 2]);
  });

  it("sends a file as an attachment when asked to download it", async () => {
    const plain = await get("/poe2/4.5.5.3/mods.min.json");
    expect(plain.headers.get("content-disposition")).toBeNull();

    const res = await get("/poe2/4.5.5.3/base_items/Active%20Skill%20Gem.json?download");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="Active Skill Gem.json"; filename*=UTF-8''Active%20Skill%20Gem.json`
    );
    expect(await res.json()).toEqual([1, 2]);
  });

  it("redirects latest to the newest patch, keeping the file path", async () => {
    const res = await get("/poe2/latest/base_items/Active%20Skill%20Gem.json");

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/poe2/4.5.5.3/base_items/Active%20Skill%20Gem.json");
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");

    const download = await get("/poe2/latest/mods.min.json?download");
    expect(download.headers.get("location")).toBe("/poe2/4.5.5.3/mods.min.json?download");
  });

  it("404s latest for a game with nothing published", async () => {
    expect((await get("/poe1/latest/mods.min.json")).status).toBe(404);
  });

  it("serves the change history, and nothing outside it", async () => {
    bucket.set("downloads/changes/index.json", { games: {} });
    bucket.set("downloads/changes/poe2/4.5.5.3/files/mods.json", { added: [] });

    expect((await get("/changes/index.json")).status).toBe(200);
    expect(await (await get("/changes/poe2/4.5.5.3/files/mods.json")).json()).toEqual({
      added: []
    });
    expect((await get("/changes")).status).toBe(404);
    expect((await get("/changes/..%2f..%2fpoe2/4.5.5.3/dataset.json")).status).toBe(404);
  });

  it("reports each game's live and published patch", async () => {
    bucket.set("downloads/index.json", {
      games: {
        poe2: {
          latest: "1.0.1",
          versions: [
            { gameVersion: "1.0.1", generatedAt: "2026-12-18T01:41:41.724Z" },
            { gameVersion: "1.0.0", generatedAt: "2026-12-17T01:00:00.000Z" }
          ]
        }
      }
    });
    bucket.set("downloads/current.json", {
      checkedAt: "2026-12-23T21:00:00.000Z",
      games: { poe1: "3.30.0", poe2: "1.0.1" }
    });
    const res = await get("/v1/patches");

    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(await res.json()).toEqual({
      checkedAt: "2026-12-23T21:00:00.000Z",
      games: {
        poe1: { live: "3.30.0", published: null, publishedAt: null, upToDate: false },
        poe2: {
          live: "1.0.1",
          published: "1.0.1",
          publishedAt: "2026-12-18T01:41:41.724Z",
          upToDate: true
        }
      }
    });
  });

  it("does not guess whether a game is up to date before its patch server was checked", async () => {
    expect(await (await get("/v1/patches")).json()).toMatchObject({
      checkedAt: null,
      games: { poe2: { live: null, published: "4.5.5.3", publishedAt: null, upToDate: null } }
    });
  });

  it("lists the files a patch changed, with addresses that still work", async () => {
    const totals = { added: 0, removed: 0, changed: 1 };
    const file = (path: string, status = "changed") => ({
      path,
      status,
      ...totals,
      details: `files/${path}`,
      bytes: 10
    });
    const recorded = (to: string) => ({
      game: "poe2",
      from: "1.0.0",
      to,
      generatedAt: "2026-12-18T02:00:00.000Z",
      builds: ["a", "b"],
      toolsChanged: null,
      ...totals,
      files: [file("base_items/Life Flask.json"), file("old.json", "removed")]
    });
    bucket.set("downloads/changes/index.json", {
      games: { poe2: [{ to: "1.0.2" }, { to: "1.0.1" }] }
    });
    for (const v of ["1.0.2", "1.0.1"]) {
      bucket.set(`downloads/changes/poe2/${v}/changes.json`, recorded(v));
    }
    bucket.set("downloads/index.json", {
      games: { poe2: { latest: "1.0.2", versions: [{ gameVersion: "1.0.2", generatedAt: "" }] } }
    });

    const newest = (await (await get("/v1/changes/poe2")).json()) as {
      files: Array<Record<string, unknown>>;
    };
    expect(newest).toMatchObject({ from: "1.0.0", to: "1.0.2", ...totals });
    expect(newest).not.toHaveProperty("builds");
    expect(newest.files.map((f) => [f.download, f.details])).toEqual([
      [
        "https://data.exiledata.dev/poe2/1.0.2/base_items/Life%20Flask.json",
        "https://data.exiledata.dev/changes/poe2/1.0.2/files/base_items/Life%20Flask.json"
      ],
      [null, "https://data.exiledata.dev/changes/poe2/1.0.2/files/old.json"]
    ]);

    const pruned = await (await get("/v1/changes/poe2?patch=1.0.1")).json();
    expect(pruned).toMatchObject({ to: "1.0.1", files: [{ download: null }, { download: null }] });
  });

  it("answers unknown endpoints, games and patches with a 404 that says which", async () => {
    const error = async (path: string) => {
      const res = await get(path);
      expect(res.status, path).toBe(404);
      return ((await res.json()) as { error: string }).error;
    };
    expect(await error("/v1")).toBe("not_found");
    expect(await error("/v1/poe2/bases")).toBe("not_found");
    expect(await error("/v1/changes/poe3")).toBe("unknown_game");
    expect(await error("/v1/changes/poe2")).toBe("unknown_patch");
    expect(await error("/v1/changes/poe2?patch=../../../poe2/4.5.5.3")).toBe("unknown_patch");
    expect(bucket.reads.every((key) => key.startsWith("downloads/"))).toBe(true);
  });

  it("serves the index", async () => {
    const res = await get("/index.json");

    expect(res.status).toBe(200);
    expect((await res.json()).games.poe2.latest).toBe("4.5.5.3");
  });

  it("serves the publishing status, and 404s while there is none", async () => {
    expect((await get("/status.json")).status).toBe(404);

    bucket.set(
      "downloads/status.json",
      { games: { poe2: { state: "waiting", patch: "4.5.6.0" } } },
      "application/json",
      "public, max-age=60"
    );
    const res = await get("/status.json");

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect((await res.json()).games.poe2.state).toBe("waiting");
  });

  it("serves the current patch", async () => {
    expect((await get("/current.json")).status).toBe(404);

    bucket.set(
      "downloads/current.json",
      { checkedAt: "2026-10-23T12:00:00.000Z", games: { poe1: "3.29.3.3", poe2: "0.5.5.4" } },
      "application/json",
      "public, max-age=60"
    );
    const res = await get("/current.json");

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect((await res.json()).games.poe2).toBe("0.5.5.4");
  });

  it("answers If-None-Match with 304 and a byte range with 206", async () => {
    const first = await get("/poe2/4.5.5.3/mods.min.json");
    const etag = first.headers.get("etag")!;

    const cached = await get("/poe2/4.5.5.3/mods.min.json", { "if-none-match": etag });
    expect(cached.status).toBe(304);
    expect(cached.body).toBeNull();

    const partial = await get("/poe2/4.5.5.3/mods.min.json", { range: "bytes=0-3" });
    expect(partial.status).toBe(206);
    expect(await partial.text()).toBe('{"St');
    expect(partial.headers.get("content-range")).toMatch(/^bytes 0-3\/\d+$/);
  });

  it("never reaches objects outside downloads/", async () => {
    for (const path of [
      "/poe2/4.5.5.3/../../poe2/4.5.5.3/dataset.json",
      "/poe2/4.5.5.3/%2e%2e/%2e%2e/poe2/4.5.5.3/dataset.json",
      "/poe2/4.5.5.3/..%2f..%2fpoe2/4.5.5.3/dataset.json",
      "/poe3/4.5.5.3/mods.min.json",
      "/poe2/not a patch/mods.min.json"
    ]) {
      expect((await get(path)).status, path).toBe(404);
    }
    expect(bucket.reads.every((key) => key.startsWith("downloads/"))).toBe(true);
  });

  it("sends the root and folder addresses to the Downloads page", async () => {
    expect((await get("/")).headers.get("location")).toBe("https://docs.exiledata.dev/downloads");
    expect((await get("/poe2/")).headers.get("location")).toBe(
      "https://docs.exiledata.dev/downloads?game=poe2"
    );
    expect((await get("/poe2/4.5.5.3/")).headers.get("location")).toBe(
      "https://docs.exiledata.dev/downloads?game=poe2&version=4.5.5.3"
    );
  });

  it("answers HEAD without a body, preflight with CORS, and refuses writes", async () => {
    const head = await get("/poe2/4.5.5.3/mods.min.json", {}, "HEAD");
    expect(head.status).toBe(200);
    expect(head.body).toBeNull();

    const preflight = await get("/poe2/4.5.5.3/mods.min.json", {}, "OPTIONS");
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-headers")).toContain("range");

    expect((await get("/poe2/4.5.5.3/mods.min.json", {}, "PUT")).status).toBe(405);
  });
});
