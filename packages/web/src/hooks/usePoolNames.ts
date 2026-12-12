import { useQuery } from "@tanstack/react-query";

import { orpc } from "@/lib/orpc";

export function usePoolNames() {
  const pools = useQuery(orpc.modelPools.list.queryOptions());
  const list = pools.data?.pools ?? [];
  const names = new Map(list.map((pool) => [pool.id, pool.name]));
  return {
    query: pools,
    pools: list,
    poolName: (id: string): string | undefined => names.get(id),
  };
}
