# ExileData documentation

ExileData exports Path of Exile 1 and 2 game data to JSON files, one set per patch. They are free to [download](./downloads.md), without a key.

> ExileData is in preview. File layouts can change between patches. The [changelog](./changelog.md) lists every change ExileData makes.

## Quick start

### 1. Download a file

Get every item class of the newest Path of Exile 2 patch:

```sh
$ curl -L "https://data.exiledata.dev/poe2/latest/item_classes.json"
```

```json
{
  "LifeFlask": { "category": "[Flask]", "category_id": "Flask", "name": "Life Flasks" },
  "ManaFlask": { "category": "[Flask]", "category_id": "Flask", "name": "Mana Flasks" },
  …
}
```

`latest` redirects to the newest patch, so tell your client to follow redirects. [Downloads](./downloads.md) lists every file.

### 2. Keep your copy

Save the file with your tool or on your own server. A file at a patch address never changes, so there is no reason to download it twice.

### 3. Watch for a new patch

```sh
$ curl "https://data.exiledata.dev/v1/patches"
```

When `published` differs from the patch you have, download again. [Endpoints](./endpoints.md) also tells you which files changed.

## What is available

| Data                             | Where                        |
| -------------------------------- | ---------------------------- |
| Every exported game file         | [Downloads](./downloads.md)  |
| Path of Building trees           | [Downloads](./downloads.md)  |
| Changes between patches          | [What changed](./changes.md) |
| Current patch and changed files  | [Endpoints](./endpoints.md)  |
| How the files link to each other | [File map](./file-map.md)    |
