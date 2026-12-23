# Endpoints

Two endpoints tell your tool when to download and what. They need no key, and browsers can call them from any site. The data itself is in the [downloads](./downloads.md).

Answers are cached for one minute, so calling more often returns the same answer.

## Current patches

`GET /v1/patches` gives each game's live patch, the newest one ExileData has published, and when it was published.

```sh
$ curl "https://data.exiledata.dev/v1/patches"
```

```json
{
  "checkedAt": "2026-12-23T21:27:26.413Z",
  "games": {
    "poe1": {
      "live": "3.30.0.9.2",
      "published": "3.30.0.9.2",
      "publishedAt": "2026-12-13T00:26:31.289Z",
      "upToDate": true
    },
    "poe2": {
      "live": "1.0.0.5.3",
      "published": "1.0.0.5.3",
      "publishedAt": "2026-12-18T01:41:41.724Z",
      "upToDate": true
    }
  }
}
```

| Field         | Meaning                                                        |
| ------------- | -------------------------------------------------------------- |
| `checkedAt`   | When the games' patch servers were last checked.               |
| `live`        | The patch the game's own patch server reports.                 |
| `published`   | The newest patch you can download. `latest` points at it.      |
| `publishedAt` | When that patch's files were last built. A rebuild changes it. |
| `upToDate`    | `false` while a live patch is not published yet.               |

A value is `null` when it is not known. If `upToDate` stays `false`, see [When a new patch is late](./downloads.md#when-a-new-patch-is-late).

## Changed files

`GET /v1/changes/{game}` lists the files the newest compared patch changed. `{game}` is `poe1` or `poe2`. Add `?patch=` for an older patch.

```sh
$ curl "https://data.exiledata.dev/v1/changes/poe1"
```

```json
{
  "game": "poe1",
  "from": "3.30.0.9",
  "to": "3.30.0.9.2",
  "comparedAt": "2026-12-23T22:20:00.000Z",
  "toolsChanged": null,
  "added": 0,
  "removed": 0,
  "changed": 57,
  "files": [
    {
      "path": "stat_translations/monster_stat_descriptions.json",
      "status": "changed",
      "added": 0,
      "removed": 0,
      "changed": 2,
      "download": "https://data.exiledata.dev/poe1/3.30.0.9.2/stat_translations/monster_stat_descriptions.json",
      "details": "https://data.exiledata.dev/changes/poe1/3.30.0.9.2/files/stat_translations/monster_stat_descriptions.json"
    },
    …
  ]
}
```

| Field                         | Meaning                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `from`, `to`                  | The two patches compared. If yours is older than `from`, download everything.                                |
| `added`, `removed`, `changed` | How many records, in total and per file.                                                                     |
| `toolsChanged`                | `true` when the export tools changed too, so some changes may not come from the game. `null` when not known. |
| `status`                      | Whether the patch `added`, `removed` or `changed` the file.                                                  |
| `download`                    | The new file. `null` when the patch removed it, or when the patch is no longer kept.                         |
| `details`                     | The records that changed, with old and new values. See [What changed](./changes.md#files).                   |

An empty `files` list means the patch changed no data. The comparison leaves out `normalized/`, `base_items/` and `pob_tree/`, so download those again with each patch if you use them.

## Errors

An unknown address, game or patch answers `404`:

```json
{ "error": "unknown_game", "message": "The game is poe1 or poe2." }
```

| `error`         | Meaning                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| `not_found`     | No such endpoint or file.                                                                                 |
| `unknown_game`  | The game is not `poe1` or `poe2`.                                                                         |
| `unknown_patch` | No comparison is recorded for that patch. `https://data.exiledata.dev/changes/index.json` lists them all. |
