export function normalizeCollectionArea(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

export function collectionAreaIdentity(value: string) {
  return normalizeCollectionArea(value).toLocaleLowerCase("en");
}

export function uniqueCollectionAreas(values: readonly string[]) {
  const display = new Map<string, string>();
  for (const raw of values) {
    const value = normalizeCollectionArea(raw);
    const key = collectionAreaIdentity(value);
    if (key && !display.has(key)) display.set(key, value);
  }
  return Array.from(display.values()).sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));
}
