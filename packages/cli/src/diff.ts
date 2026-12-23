import { isDeepStrictEqual } from "node:util";

export interface FieldChange {
  /** Such as `stats[0].max`; empty when the record itself is a plain value. */
  path: string;
  /** Absent when the field is new. */
  from?: unknown;
  /** Absent when the field is gone. */
  to?: unknown;
}

export interface DiffRecord {
  key: string;
  label?: string;
}

export interface FileDiff {
  added: Array<DiffRecord & { value: unknown }>;
  removed: Array<DiffRecord & { value: unknown }>;
  changed: Array<DiffRecord & { fields: FieldChange[] }>;
}

interface Entry extends DiffRecord {
  value: unknown;
}

/** Fields that identify a record in the files that are lists, most specific first. */
const KEY_FIELDS = ["id", "ids", "metadata_id"];

/** Labels the exporter numbers by position, so one new record renumbers the rest. */
const IGNORED_FIELDS = new Set(["generated_name"]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

function labelOf(value: unknown): string | undefined {
  if (!isObject(value)) return undefined;
  const english = Array.isArray(value.English) ? value.English[0] : undefined;
  const label = value.name ?? value.display_name ?? (isObject(english) ? english.string : "");
  return typeof label === "string" && label ? label : undefined;
}

function entry(key: string, value: unknown): Entry {
  const label = labelOf(value);
  return { key, value, ...(label && label !== key ? { label } : {}) };
}

function keyField(...lists: unknown[][]): string | undefined {
  const records = lists.flat();
  return KEY_FIELDS.find((field) => records.every((r) => isObject(r) && r[field] != null));
}

function listEntries(list: unknown[], field: string | undefined): Entry[] {
  return list.map((value) => {
    if (!field) return entry(labelOf(value) ?? text(value), value);
    const id = (value as Record<string, unknown>)[field];
    return entry(Array.isArray(id) ? id.map(text).join(", ") : text(id), value);
  });
}

/** Both versions' records. A key can repeat, as stat translation ids do. */
function entriesOf(before: unknown, after: unknown, nested: boolean): [Entry[], Entry[]] {
  if (nested) {
    const [old, now] = [before, after].map((v) => (isObject(v) ? v : {})) as [
      Record<string, unknown>,
      Record<string, unknown>
    ];
    const result: [Entry[], Entry[]] = [[], []];
    for (const group of new Set([...Object.keys(old), ...Object.keys(now)])) {
      const inner = entriesOf(old[group], now[group], false);
      inner.forEach((entries, side) => {
        for (const e of entries) {
          result[side as 0 | 1].push({ ...e, key: e.key ? `${group}/${e.key}` : group });
        }
      });
    }
    return result;
  }
  const lists = [before, after].filter(Array.isArray) as unknown[][];
  const field = keyField(...lists);
  const read = (value: unknown): Entry[] => {
    if (value === undefined) return [];
    if (Array.isArray(value)) return listEntries(value, field);
    if (isObject(value)) return Object.entries(value).map(([key, v]) => entry(key, v));
    return [entry("", value)];
  };
  return [read(before), read(after)];
}

function fieldChanges(from: unknown, to: unknown, path = ""): FieldChange[] {
  if (isDeepStrictEqual(from, to)) return [];
  if (isObject(from) && isObject(to)) {
    return [...new Set([...Object.keys(from), ...Object.keys(to)])]
      .filter((key) => !IGNORED_FIELDS.has(key))
      .flatMap((key) => fieldChanges(from[key], to[key], path ? `${path}.${key}` : key));
  }
  if (
    Array.isArray(from) &&
    Array.isArray(to) &&
    from.length === to.length &&
    from.every(isObject) &&
    to.every(isObject)
  ) {
    return from.flatMap((value, i) => fieldChanges(value, to[i], `${path}[${i}]`));
  }
  return [{ path, from, to }];
}

function groupByKey(entries: Entry[]): Map<string, Entry[]> {
  const groups = new Map<string, Entry[]>();
  for (const e of entries) {
    const group = groups.get(e.key);
    if (group) group.push(e);
    else groups.set(e.key, [e]);
  }
  return groups;
}

/** `nested` files hold several collections, so their records are one level down. */
export function diffFile(before: unknown, after: unknown, nested = false): FileDiff {
  const diff: FileDiff = { added: [], removed: [], changed: [] };
  const [old, now] = entriesOf(before, after, nested).map(groupByKey) as [
    Map<string, Entry[]>,
    Map<string, Entry[]>
  ];

  for (const key of new Set([...old.keys(), ...now.keys()])) {
    const left = [...(old.get(key) ?? [])];
    const right: Entry[] = [];
    for (const e of now.get(key) ?? []) {
      const same = left.findIndex((o) => isDeepStrictEqual(o.value, e.value));
      if (same >= 0) left.splice(same, 1);
      else right.push(e);
    }
    const paired = Math.min(left.length, right.length);
    for (let i = 0; i < paired; i++) {
      const { value, ...record } = right[i]!;
      const fields = fieldChanges(left[i]!.value, value);
      if (fields.length > 0) diff.changed.push({ ...record, fields });
    }
    diff.removed.push(...left.slice(paired));
    diff.added.push(...right.slice(paired));
  }
  return diff;
}
