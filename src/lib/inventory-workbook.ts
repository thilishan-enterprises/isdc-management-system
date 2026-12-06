import { parseImportFile } from "@/lib/import/parse-file";

const maxFileSize = 5 * 1024 * 1024;
const maxExpandedSize = 40 * 1024 * 1024;
const maxPreviewPayloadBytes = 5 * 1024 * 1024;

export function checkInventoryPreviewSize(input: unknown) {
  // A compressed workbook can still exceed the server action's 6 MB request limit after parsing.
  if (new TextEncoder().encode(JSON.stringify(input)).byteLength > maxPreviewPayloadBytes) {
    throw new Error("The worksheet is too large to preview after extraction. Remove unused cell content or split it into smaller workbooks, keeping all rows for each product together.");
  }
}

function invalid(): never { throw new Error("The workbook is malformed or exceeds safe extraction limits."); }

async function inspectZip(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  let end = buffer.byteLength - 22;
  const earliest = Math.max(0, end - 65_535);
  while (end >= earliest && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== buffer.byteLength)) end--;
  if (end < earliest || u16(end + 4) || u16(end + 6) || u16(end + 8) !== u16(end + 10)) invalid();
  let central = u32(end + 16);
  const start = central;
  const count = u16(end + 10);
  if (!count || count > 256 || central + u32(end + 12) !== end) invalid();
  let total = 0;
  const names = new Set<string>();
  for (let index = 0; index < count; index++) {
    if (central + 46 > end || u32(central) !== 0x02014b50) invalid();
    const flags = u16(central + 8), method = u16(central + 10);
    const compressed = u32(central + 20), expected = u32(central + 24);
    const nameSize = u16(central + 28);
    const next = central + 46 + nameSize + u16(central + 30) + u16(central + 32);
    const local = u32(central + 42);
    if (!nameSize || next > end || flags & 1 || ![0, 8].includes(method) ||
      local + 30 > start || u32(local) !== 0x04034b50 || u16(local + 8) !== method || u16(local + 26) !== nameSize) invalid();
    const name = new TextDecoder().decode(new Uint8Array(buffer, central + 46, nameSize));
    if (names.has(name) || /(?:^|[\\/])\.\.(?:[\\/]|$)|vbaproject|externallinks/i.test(name)) invalid();
    names.add(name);
    const localName = new TextDecoder().decode(new Uint8Array(buffer, local + 30, nameSize));
    const data = local + 30 + nameSize + u16(local + 28);
    if (name !== localName || data + compressed > start || expected > maxExpandedSize - total) invalid();
    if (method === 0) {
      if (compressed !== expected) invalid();
    } else {
      const stream = new Blob([buffer.slice(data, data + compressed)]).stream()
        .pipeThrough(new DecompressionStream("deflate-raw")).getReader();
      let actual = 0;
      try {
        for (;;) {
          const result = await stream.read();
          if (result.done) break;
          actual += result.value.byteLength;
          if (actual > expected) invalid();
        }
        if (actual !== expected) invalid();
      } finally { await stream.cancel().catch(() => {}); }
    }
    total += expected;
    central = next;
  }
  if (central !== end) invalid();
}

export async function parseInventoryWorkbook(file: File) {
  if (!file.name.toLowerCase().endsWith(".xlsx") || file.size < 22 || file.size > maxFileSize)
    throw new Error("Choose an .xlsx workbook of at most 5 MB.");
  try { await inspectZip(await file.arrayBuffer()); }
  catch { return invalid(); }
  return parseImportFile(file, { strictWorksheetBounds: true });
}

