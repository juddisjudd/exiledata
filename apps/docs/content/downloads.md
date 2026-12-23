# Downloads

<!-- downloads-browser -->

## Addresses

Each file has a permanent address:

```
https://data.exiledata.dev/{game}/{patch}/{file}
```

For example, [`https://data.exiledata.dev/poe2/0.5.5.4/mods.min.json`](https://data.exiledata.dev/poe2/0.5.5.4/mods.min.json). A file at a patch address never changes, so you can cache it for good.

Download any patch you want to keep. Only the two newest patches of each game are kept. When a new patch is published, the oldest one is removed and its addresses return 404. [What changed](./changes.md) keeps the differences between patches for good.

To follow the newest patch, write `latest` in place of the patch. `latest` redirects to the patch address. Every file response carries an `x-exiledata-patch` header that names the patch you got.

| What                     | Address                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------ |
| Every published patch    | [`https://data.exiledata.dev/index.json`](https://data.exiledata.dev/index.json)     |
| One file, as a download  | `https://data.exiledata.dev/{game}/{patch}/{file}?download`                          |
| One patch's file list    | `https://data.exiledata.dev/{game}/{patch}/manifest.json`                            |
| One patch's JSON, zipped | `https://data.exiledata.dev/{game}/{patch}/{game}-{patch}.zip`                       |
| One PoB tree, zipped     | `https://data.exiledata.dev/{game}/{patch}/{game}-{patch}-pob-tree-{tree}.zip`       |
| Patches not out yet      | [`https://data.exiledata.dev/status.json`](https://data.exiledata.dev/status.json)   |
| Each game's live patch   | [`https://data.exiledata.dev/current.json`](https://data.exiledata.dev/current.json) |

The files allow cross-origin requests, so a browser tool can fetch them directly.

`current.json` is the patch each game's own patch server reports, checked every few minutes. That patch is live, but ExileData may not have published it yet. `index.json`'s `latest` is the newest published patch. It trails `current.json` while a new patch exports, usually for under 30 minutes.

## When a new patch is late

A new patch is usually published within 30 minutes of reaching the patch server. A patch that fails is tried again every hour.

Some patches change how the game lays out its data tables. The export then waits for the community schema, [dat-schema](https://github.com/poe-tool-dev/dat-schema), to catch up. Until then, `latest` keeps pointing at the newest published patch.

A notice at the top of this page says which patch is waiting and why. `status.json` holds the same notice for tools: the game, the patch, the newest published patch, and the tables that changed.

## What each patch contains

- **Game files.** The JSON exported from the game client, one file per kind of data. See [Data sources](./sources.md). Their fields follow the game files and can change between patches. The [File map](./file-map.md) shows which fields join the files.
- **`normalized/`.** ExileData records in the [record format](./schema.md). Today that is `base_items.json`, the same records `GET /v1/{game}/bases` serves.
- **`pob_tree/`.** Path of Building's passive tree data, laid out like PoB's `src/TreeData`. Each tree has its own folder, named as in PoB, such as `0_5`, `3_29` or `3_29_ruthless`. Each holds `tree.lua` and the tree images.
- **`manifest.json`.** Every file with its size and SHA-256 checksum, and each JSON file's record count. Use it to check a download or skip files you already have.
- **The zips.** Every minified JSON file of the patch in one archive, and each PoB tree in an archive of its own. A tree archive holds one folder, such as `0_5/`, so it unpacks straight into `src/TreeData`.

Each JSON file comes twice: `name.json` is indented for reading, and `name.min.json` is the same data minified. Files in `pob_tree/` come once, in the form PoB reads. Item, skill and buff icons from the game files are not published yet.

## Files or the API

Download files when you want a whole patch, for example to bundle it with your tool or load it into your own database. Use the [API](/api) when you want a few records at a time, filtered and paged for you. The API needs a key and has a rate limit. The files need neither.
