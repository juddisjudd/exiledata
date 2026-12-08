# Datasets and versions

ExileData publishes one dataset per game patch. Each request reads exactly one, and the response says which.

## One dataset per patch

A dataset holds every record ExileData builds from one patch of one game, such as Path of Exile 2 patch `0.5.5.4`. The patch number is the game client's own version.

List the published datasets with `GET /v1/versions`:

```sh
$ curl -H "x-api-key: $EXILEDATA_KEY" "https://api.exiledata.dev/v1/versions"
```

```json
{
  "datasets": [
    {
      "game": "poe1",
      "gameVersion": "3.29.3.3",
      "generatedAt": "2026-09-18T16:14:25.635Z",
      "schemaVersion": "0.2.0",
      "sources": [ … ]
    },
    {
      "game": "poe2",
      "gameVersion": "0.5.5.4",
      "generatedAt": "2026-10-06T02:30:14.967Z",
      "schemaVersion": "0.2.0",
      "sources": [ … ]
    }
  ]
}
```

## Choosing a patch

Data endpoints take an optional `version` query parameter:

- **Without it**, you get the game's newest published patch. Patches compare as numbers, so `0.5.10.0` is newer than `0.5.9.3`. The old Path of Exile 2 numbers below are the one exception.
- **With it**, you get that exact patch, or `404 unknown_game_version` if it is not published.

Either way, `meta.gameVersion` names the patch that answered. Store it with anything you derive from the data.

## Path of Exile 2 patch numbers

Path of Exile 2 patches used `4.x` numbers until October 2026. Grinding Gear Games then renumbered them: the patch after `4.5.5.4` is `0.5.5.4`. Path of Exile 1 still uses `3.x`.

If you sort `poe2` patch numbers yourself, put every `4.x` patch before every `0.x` and `1.x` patch. ExileData sorts them the same way.

## Pinning

If your tool depends on exact values, pin a patch. Without a pin, the data changes as soon as a new patch ships.

1. Read without `version` once, and note `meta.gameVersion`.
2. Send that value as `?version=` from then on.
3. When you are ready, check the [changelog](./changelog.md) and move to a newer patch.

ExileData keeps only the two newest patches of each game. A pinned patch is removed when the second patch after it is published. Requests for it then return `404 unknown_game_version`.

## Rebuilds

A patch can be rebuilt, for example to fix how a field is read from the game files. A rebuild replaces the patch's dataset and changes its `generatedAt`. Records can change while the patch number stays the same. The changelog lists every rebuild.

## Schema version

`schemaVersion` names the version of the [record format](./schema.md) a dataset follows. Every record also carries it in `version.schemaVersion`. It changes when the shape of records changes, not when game data changes.

During the preview, a schema change can break clients. Each one gets a changelog entry that says what to update.
