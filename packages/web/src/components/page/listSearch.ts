import * as z from "zod";

const ListSortDirection = z.enum(["asc", "desc"]);
type SortDirection = z.infer<typeof ListSortDirection>;

export interface ListSort<Key extends string> {
  key: Key;
  direction: SortDirection;
}

export const scopeFilterSearch = z
  .preprocess(
    (value) => (typeof value === "string" ? [value] : value),
    z.array(z.string()).transform((value) => [...new Set(value)]),
  )
  .optional()
  .catch(undefined);

export function listSearchSchema<Key extends string>(
  sortKeys: readonly [Key, ...Key[]],
) {
  return z.object({
    q: z.string().optional().catch(undefined),
    sort: z.enum(sortKeys).optional().catch(undefined),
    dir: ListSortDirection.optional().catch(undefined),
    page: z.coerce.number().int().positive().optional().catch(undefined),
  });
}

export function readListSort<Key extends string>(search: {
  sort?: Key | undefined;
  dir?: SortDirection | undefined;
}): ListSort<Key> | undefined {
  return search.sort === undefined
    ? undefined
    : { key: search.sort, direction: search.dir ?? "asc" };
}

export function writeListSort<Key extends string>(
  sort: ListSort<Key> | undefined,
): { sort: Key | undefined; dir: SortDirection | undefined } {
  return sort === undefined
    ? { sort: undefined, dir: undefined }
    : { sort: sort.key, dir: sort.direction };
}

export function nextListSort<Key extends string>(
  current: ListSort<Key> | undefined,
  key: Key,
): ListSort<Key> {
  if (current?.key !== key) return { key, direction: "asc" };
  return { key, direction: current.direction === "asc" ? "desc" : "asc" };
}

export function pageCount(total: number, pageSize: number) {
  return Math.max(1, Math.ceil(total / pageSize));
}

export function clampPage(
  page: number | undefined,
  total: number,
  pageSize: number,
) {
  return Math.min(Math.max(page ?? 1, 1), pageCount(total, pageSize));
}
