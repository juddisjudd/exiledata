# Data sources

All data comes from the game client's own files. Nothing is scraped from websites.

## How a patch is built

1. **Extract.** The game files of a patch are exported ahead of time into JSON, one file per kind of data.
2. **Normalize.** ExileData maps each base item into a [record](./schema.md): stable fields at the top level, the rest in `ext`.
3. **Validate.** Every record needs a unique id, a name, the right game, and a source. A patch with any invalid record is not published.
4. **Publish.** The exported files and the records are published as [downloads](./downloads.md).
5. **Compare.** The files are compared with the previous patch, for [What changed](./changes.md).

## Provenance

Every record in `normalized/` says where it came from in its `source` field:

```json
{
  "name": "poe2-ggpk-extract",
  "version": "0.5.5.4",
  "retrievedAt": "2026-10-06T02:30:14.967Z",
  "locator": "base_items.json#Metadata/Items/Amulets/FourAmulet1"
}
```

| Field         | Meaning                                                   |
| ------------- | --------------------------------------------------------- |
| `name`        | Which source: `poe1-ggpk-extract` or `poe2-ggpk-extract`. |
| `version`     | The game patch the files came from.                       |
| `retrievedAt` | When the files were read.                                 |
| `locator`     | The exported file and the entry in it.                    |

`source` is a list so that a record can combine several sources later. Today each record has exactly one.

## Game data ownership

Path of Exile game data, names and assets belong to Grinding Gear Games. ExileData is an independent community project. It is not affiliated with or endorsed by Grinding Gear Games, and it is not an official source of Path of Exile data.
