export function collectionReturnTo(value: string | string[] | undefined, fallback = "/collections") {
  return typeof value === "string" && value.length <= 2000 && /^\/collections(?:\?[^#]*)?$/.test(value) ? value : fallback;
}
