import { useList } from "./resources";

// History views (a user's, department's, inventory type's or label's requests)
// ask the request list endpoints, which see every request. The dashboard only
// carries a bounded recent sample, so reading history from it silently drops
// older and closed requests. Returns the latest page plus the true total;
// pass `filters: null` to stay idle until something is selected.
export const RELATED_REQUEST_LIMIT = 25;

interface RelatedRequestRows {
  "inventory-requests": InventoryRequestDTO;
  "program-requests": ProgramRequestDTO;
}

export function useRelatedRequests<R extends keyof RelatedRequestRows>(
  resource: R,
  filters: Record<string, string> | null,
): { items: RelatedRequestRows[R][]; total: number; loading: boolean } {
  const { result, query } = useList<RelatedRequestRows[R]>({
    resource,
    pagination: { currentPage: 1, pageSize: RELATED_REQUEST_LIMIT },
    filters: Object.entries(filters || {}).map(([field, value]) => ({
      field,
      operator: "eq" as const,
      value,
    })),
    queryOptions: { enabled: filters !== null },
  });
  if (filters === null) return { items: [], total: 0, loading: false };
  return {
    items: result.data,
    total: result.total ?? result.data.length,
    loading: query.isLoading,
  };
}
