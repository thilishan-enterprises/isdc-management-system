export const directoryPageSizes = [10, 25, 50, 100];
export const defaultDirectoryPageSize = 25;

export function directoryPageSize(value: unknown) {
  const size = typeof value === "string" ? Number(value) : 0;
  return directoryPageSizes.includes(size) ? size : defaultDirectoryPageSize;
}

export function directoryWindow(params: { page?: unknown; size?: unknown }, totalRows: number) {
  const pageSize = directoryPageSize(params.size);
  const requested = typeof params.page === "string" && /^\d+$/.test(params.page) ? Number(params.page) : 1;
  const page = Math.min(Math.max(1, requested), Math.max(1, Math.ceil(totalRows / pageSize)));
  return { page, pageSize, totalRows, skip: (page - 1) * pageSize, take: pageSize };
}

export async function directoryReadPage<T>(
  params: { page?: unknown; size?: unknown },
  count: Promise<number>,
  read: (skip: number, take: number) => Promise<T[]>,
) {
  const requested = directoryWindow(params, Number.MAX_SAFE_INTEGER);
  const [totalRows, requestedRows] = await Promise.all([
    count,
    read(requested.skip, requested.take),
  ]);
  const window = directoryWindow(params, totalRows);
  const rows = requested.skip === window.skip
    ? requestedRows
    : await read(window.skip, window.take);
  return { window, rows };
}

export function directoryLinks(path: string, params: Record<string, unknown>, pageParam = "page") {
  function href(page: number, size?: number) {
    const query = new URLSearchParams(Object.entries(params).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    query.set(pageParam, String(page));
    if (size !== undefined) query.set("size", String(size));
    return path + "?" + query.toString();
  }
  return { pageHref: (page: number) => href(page), pageSizeHref: (size: number) => href(1, size) };
}
