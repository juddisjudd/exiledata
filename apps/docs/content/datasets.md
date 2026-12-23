# Patches and versions

ExileData publishes one set of files per game patch. The patch number is the game client's own version, such as `1.0.0.5.3`.

## Choosing a patch

- **`latest`** in an address redirects to the newest published patch. Your data changes as soon as a new patch ships.
- **A patch number** always gives that exact patch, or `404` once it is removed.

Every file response names its patch in the `x-exiledata-patch` header. Store it with anything you derive from the data.

Patches compare as numbers, so `0.5.10.0` is newer than `0.5.9.3`. The old Path of Exile 2 numbers below are the one exception.

## Which patches are kept

Only the two newest patches of each game are kept. A patch is removed when the second patch after it is published. Download any patch you want to keep.

The [differences between patches](./changes.md) are kept for good.

## Path of Exile 2 patch numbers

Path of Exile 2 patches used `4.x` numbers until October 2026. Grinding Gear Games then renumbered them: the patch after `4.5.5.4` is `0.5.5.4`. Path of Exile 1 still uses `3.x`.

If you sort `poe2` patch numbers yourself, put every `4.x` patch before every `0.x` and `1.x` patch. ExileData sorts them the same way.

## Rebuilds

A patch can be rebuilt, for example to fix how a field is read from the game files. A rebuild replaces the patch's files and changes its `publishedAt` in [`/v1/patches`](./endpoints.md#current-patches), while the patch number stays the same. The changelog lists every rebuild.

## Schema version

`schemaVersion` in `manifest.json` names the version of the [record format](./schema.md) that the files in `normalized/` follow. It changes when the shape of those records changes, not when game data changes.
