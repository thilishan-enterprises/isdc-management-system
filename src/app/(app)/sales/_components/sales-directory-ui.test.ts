import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function source(relative: string) {
  return readFileSync(new URL(relative, import.meta.url), "utf8");
}

test("sales toolbar exposes real export and a clearly disabled import", () => {
  const page = source("../page.tsx");
  assert.match(page, /\/sales\/exports/);
  assert.match(page, /Sales import requires an approved validation and stock workflow/);
  assert.match(page, /<Button[^>]*disabled/);
  assert.doesNotMatch(page, />New Sale</);
  assert.match(page, /sm:w-\[145px\]/);
});

test("sales statistics and columns use compact accessible icon controls", () => {
  const statistics = source("./sales-statistics.tsx");
  const columns = source("./sales-column-selector.tsx");
  assert.match(statistics, /togglePosition="bottom-right"/);
  assert.match(statistics, /<Eye/);
  assert.match(columns, /aria-label="Columns"/);
  assert.match(columns, /<TooltipContent>Columns<\/TooltipContent>/);
});

test("sales table enables persistent selection, view and server export", () => {
  const table = source("./sales-directory-table.tsx");
  assert.match(table, /selectionScope="sales"/);
  assert.match(table, /exportSelectedHref="\/sales\/exports\/selected"/);
  assert.match(table, /label: "View"/);
  assert.match(table, /singleOnly: true/);
});

test("selected sales export enforces active authentication", () => {
  const route = source("../exports/selected/route.ts");
  assert.match(route, /await getActiveSession\(\)/);
  assert.match(route, /status: 401/);
  assert.match(route, /parseSelectedSaleIds/);
});
