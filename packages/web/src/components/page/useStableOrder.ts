import { useCallback, useMemo, useState } from "react";

function sameOrder(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

export function useStableOrder<Row>({
  rows,
  getId,
  sort,
  orderKey,
}: {
  rows: readonly Row[];
  getId: (row: Row) => string;
  sort: (rows: readonly Row[]) => readonly Row[];
  orderKey: string;
}) {
  const fresh = useMemo(() => sort(rows).map(getId), [rows, sort, getId]);
  const [snapshot, setSnapshot] = useState<{
    key: string;
    ids: readonly string[];
  }>({ key: orderKey, ids: fresh });

  let ids = snapshot.key === orderKey ? snapshot.ids : fresh;
  const present = new Set(fresh);
  const kept = ids.filter((id) => present.has(id));
  if (kept.length !== ids.length) ids = kept;
  const known = new Set(ids);
  const arrived = fresh.filter((id) => !known.has(id));
  if (arrived.length > 0) ids = [...ids, ...arrived];
  if (snapshot.key !== orderKey || ids !== snapshot.ids) {
    setSnapshot({ key: orderKey, ids });
  }

  const ordered = useMemo(() => {
    const byId = new Map(rows.map((row) => [getId(row), row]));
    return ids.flatMap((id) => {
      const row = byId.get(id);
      return row === undefined ? [] : [row];
    });
  }, [rows, ids, getId]);

  const stale = !sameOrder(ordered.map(getId), fresh);
  const resort = useCallback(() => {
    setSnapshot({ key: orderKey, ids: fresh });
  }, [orderKey, fresh]);

  return { rows: ordered, stale, resort };
}
