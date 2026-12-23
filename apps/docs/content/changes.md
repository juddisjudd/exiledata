# What changed

<!-- changes-browser -->

## How patches are compared

Each patch is compared with the patch published before it. Records are matched by id, so a record that only moved within a file is not a change. Records without an id, such as crafting bench options, show an edit as one record removed and one added.

These parts are left out:

- `generated_name` in `stats_by_file.json`. It is numbered by position, so one new stat renumbers the rest.
- `normalized/` and `base_items/`, because `base_items.json` holds the same data.
- `pob_tree/`. The same trees are compared in `passive_skill_trees/`.

If ExileData skipped a patch, its changes appear in the next published one. An update to the export tools can also change the files. A notice marks the patches where that is known to have happened.

## Files

Change files are kept for good, also after the patch itself is removed from [Downloads](./downloads.md). A tool can get the same list from [`/v1/changes/{game}`](./endpoints.md#changed-files), without looking up the patch first.

| What                      | Address                                                          |
| ------------------------- | ---------------------------------------------------------------- |
| Every compared patch      | `https://data.exiledata.dev/changes/index.json`                  |
| One patch's changed files | `https://data.exiledata.dev/changes/{game}/{patch}/changes.json` |
| One file's records        | `https://data.exiledata.dev/changes/{game}/{patch}/files/{file}` |
| Keys and names to search  | `https://data.exiledata.dev/changes/{game}/{patch}/records.json` |

`{patch}` is the newer of the two patches. `changes.json` names both as `from` and `to`, and gives each changed file's address in `details`.

A file's records come in three lists:

- `added` and `removed` hold each record's `key` and its whole `value`.
- `changed` holds each record's `key` and its `fields`. A field has a `path`, the old value in `from` and the new one in `to`. `from` is missing when the field is new, and `to` is missing when it is gone.

Records can also have a `label`, the name shown on this page. A `key` can repeat within a file.
