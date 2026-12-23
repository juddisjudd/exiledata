# ExileData

Path of Exile 1 and 2 game data for tool developers. Each game patch is exported to JSON files and
published as free downloads.

- Landing page: https://exiledata.dev
- Docs: https://docs.exiledata.dev
- Downloads: https://data.exiledata.dev

ExileData is an independent community project. It is not affiliated with or endorsed by Grinding
Gear Games, and it is not an official source of Path of Exile data.

## Status

Early, but live:

- Every exported game file of each patch, normalized base items and Path of Building's passive tree
  data can be downloaded without a key. The docs have a
  [file browser](https://docs.exiledata.dev/downloads) for them.
- [What changed](https://docs.exiledata.dev/changes) compares each patch with the one before it.
- [`/v1/patches` and `/v1/changes/{game}`](https://docs.exiledata.dev/endpoints) tell tools the
  current patches and the files that changed.
- A scheduled workflow exports and publishes each new patch. See
  [Keeping up with patches](#keeping-up-with-patches).

## How it fits together

```mermaid
flowchart LR
    subgraph Upstream
        Extract[GGPK extracts]
    end
    subgraph Ingestion
        Source --> Parser --> Normalizer --> Validator --> Dataset
    end
    Extract --> Source
    Dataset --> Storage[(Dataset storage: R2)]
    Storage --> Downloads[apps/data]
    Downloads --> Docs[apps/docs]
```

```
apps/
  web/       landing page (static files, no build step)
  docs/      documentation site, with the file browser and the patch comparison
  data/      download server and endpoints at data.exiledata.dev (a Cloudflare Worker over R2)
packages/
  schema/    the record format every dataset follows; its README explains the field groups
  storage/   dataset storage drivers (local filesystem, R2), used by the CLI
  cli/       operations CLI: ingest, publish, compare, update
ingestion/
  common/    pipeline interfaces, the stage runner and the GGPK extract stage
  poe1/      binds the extract stage for PoE 1
  poe2/      binds the extract stage for PoE 2
tests/       all tests
```

Both games' extracts share one format, so the extract stage lives in `ingestion/common` and each
game package binds it. Game-specific handling goes in the game package when the formats diverge.

## Datasets

Generated datasets are never committed. Git holds code, schema and tests.

A dataset holds a patch's normalized records. It is private: publishing copies the records into the
downloads. There is one per game patch, stored as `{game}/{gameVersion}/dataset.json`, for example
`poe2/0.5.5.4/dataset.json`. The patch comes from the extract's `version.txt`. Each dataset
records its `game`, `gameVersion`, `generatedAt`, `schemaVersion` and sources (`DatasetMetadata`
in `packages/schema`).

Re-ingesting a patch replaces its dataset (`exiledata ingest --overwrite`), and `generatedAt`
tells the builds apart. "Latest" is the highest patch, compared numerically, with one exception: PoE
2's old 4.x patches sort before its 0.x ones (`compareGameVersions` in `packages/storage`).

Storage has two drivers, chosen by `DATASET_STORAGE_DRIVER` in `.env`: the local filesystem for
development, and [Cloudflare R2](https://developers.cloudflare.com/r2/) for production.

### Downloads

Published patches live in the same bucket under their own prefix:

```
downloads/index.json
downloads/{game}/{gameVersion}/manifest.json
downloads/{game}/{gameVersion}/{game}-{gameVersion}.zip
downloads/{game}/{gameVersion}/{game}-{gameVersion}-pob-tree-{tree}.zip
downloads/{game}/{gameVersion}/...   every exported file, normalized/ and pob_tree/
```

`exiledata downloads publish` writes them and `apps/data` serves them. The download server reads
nothing outside `downloads/`, so the datasets stay private.

## Deployment

| Workload                | Target                             | How                                     |
| ----------------------- | ---------------------------------- | --------------------------------------- |
| `apps/web`, `apps/docs` | Cloudflare Workers (static assets) | `.github/workflows/deploy.yml`          |
| `apps/data`             | Cloudflare Worker with R2 binding  | `.github/workflows/deploy.yml`          |
| Datasets and downloads  | Cloudflare R2                      | `exiledata ingest`, `downloads publish` |

The deploy workflow runs on pushes to `main` that change `apps/web/`, `apps/docs/` or
`apps/data/`. It builds the docs first (`pnpm --filter @exiledata/docs build` writes `dist/site`).

To deploy by hand, run `pnpm deploy` in the app's directory. It runs `wrangler deploy` and needs
`wrangler login`, or `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the environment.

The workflows need these repository secrets:

- `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, for deploys.
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET_NAME`, for the patch
  update and `current.json`.

## Development

Needs Node 22.13 or later and [pnpm](https://pnpm.io/).

```sh
pnpm install
cp .env.example .env
pnpm build             # the CLI runs against built packages
```

| Task                        | Command                             |
| --------------------------- | ----------------------------------- |
| Run the tests               | `pnpm test`                         |
| Lint and typecheck          | `pnpm lint` and `pnpm typecheck`    |
| Run the landing page (4000) | `pnpm --filter @exiledata/web dev`  |
| Run the docs (4100)         | `pnpm --filter @exiledata/docs dev` |

### Ingest and publish a patch

```sh
pnpm exiledata ingest --game poe2 --extract-dir work/poe2/0.5.5.4-stripped
pnpm exiledata downloads publish --game poe2 --extract-dir work/poe2/0.5.5.4-stripped
pnpm exiledata datasets list
pnpm exiledata downloads list
```

Both write to the storage that `DATASET_STORAGE_DRIVER` selects. To publish to production from
your machine, set it for one command: `DATASET_STORAGE_DRIVER=r2 pnpm exiledata ingest ...`.

Publish downloads after ingesting the same patch: the normalized records come from its dataset.
PoB tree data is published when the extract has a `pob_tree/` folder, as `update` writes it.

### Keeping up with patches

```sh
pnpm exiledata patch                          # each game's current patch
pnpm exiledata patch --publish                # also publish current.json to data.exiledata.dev
pnpm exiledata update --check                 # which games are behind the published downloads
pnpm exiledata update                         # export, ingest and publish every game that is behind
pnpm exiledata update poe2 --force --dry-run  # rebuild one game without writing to storage
pnpm exiledata downloads changes              # record what changed, where that is missing
pnpm exiledata downloads prune                # list the patches older than the two newest
```

`update` asks GGG's patch servers for each game's current patch and compares it with the latest
patch in `downloads/index.json`. For each game that is behind, it exports that patch from the
patch CDN with [ggpk-explorer](https://github.com/juddisjudd/ggpk-explorer), so no game install
is needed. `export-data` writes the game files and `export-tree` writes PoB's tree data into
`pob_tree/`. Then it ingests the extract and publishes the downloads. The extracts and
ggpk-explorer's log go to `work/{game}/`.

A dataset already in storage is kept. `--force` ingests and publishes again, replacing both.
`update` needs `ggpk-explorer` on `PATH`, or `GGPK_EXPLORER` set to it. On a machine without the
ggpk-explorer GUI's cached schema, set `DAT_SCHEMA` to a downloaded
[schema.min.json](https://github.com/poe-tool-dev/dat-schema/releases/latest/download/schema.min.json).

When a patch moves a table the schema reads, the export refuses that table instead of reading the
wrong bytes. `update` then re-fits those tables against the previous patch with ggpk-explorer's
`refit`, and publishes only if every column was placed. GGG's CDN drops a patch once the next one
ships, so after each publish `update` saves the patch's tables under `refit/{game}/{patch}/` in
the same bucket. That prefix is private too.

After each publish, `update` keeps each game's two newest published patches and removes every older
one: its entry in `downloads/index.json`, its downloads, its dataset and its saved tables. The
index is written first, so it never lists a patch whose files are gone. `downloads prune` does the
same by hand, and removes nothing until you add `--yes`.

Before it removes anything, `update` compares each published patch with the one before it and
writes the result to `downloads/changes/{game}/{patch}/`, which is never pruned. If that fails, no
patch is removed. `downloads changes` does the same by hand, only where a comparison is missing.
The docs show it on [What changed](https://docs.exiledata.dev/changes).

A patch that still cannot be published goes into `downloads/status.json`, and the Downloads page
shows it as a notice. The next run tries again. Usually it succeeds once dat-schema catches up.

`.github/workflows/update.yml` runs `update` against R2 every hour. `.github/workflows/current.yml`
checks the patch servers every five minutes and starts `update.yml` as soon as a game's patch
changes. To publish a patch before dat-schema releases its fix, start `update.yml` with the URL of
a `schema.min.json` built from that fix: `gh workflow run update.yml -f schema=<url>`.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

[MIT](./LICENSE) for the code in this repository. It does not cover Path of Exile game data,
assets or trademarks, which belong to Grinding Gear Games.
