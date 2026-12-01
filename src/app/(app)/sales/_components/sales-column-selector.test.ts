import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SALES_OPTIONAL_COLUMNS } from "../_lib/sales-directory";
import {
  SALES_COLUMN_GROUPS,
  SALES_COLUMN_OPTIONS,
} from "./sales-column-selector";

test("the columns menu exposes every optional column exactly once", () => {
  assert.deepEqual(
    SALES_COLUMN_OPTIONS.map((option) => option.key),
    [...SALES_OPTIONAL_COLUMNS],
  );
  assert.equal(
    new Set(SALES_COLUMN_OPTIONS.map((option) => option.key)).size,
    SALES_COLUMN_OPTIONS.length,
  );
  assert.equal(
    SALES_COLUMN_OPTIONS.map((option) => String(option.key)).includes("bill"),
    false,
  );
});

test("Base UI group label and checkbox items stay inside a menu group", () => {
  const source = readFileSync(
    new URL("./sales-column-selector.tsx", import.meta.url),
    "utf8",
  );
  const groupStart = source.indexOf("<DropdownMenuGroup ");
  const label = source.indexOf("<DropdownMenuLabel ");
  const checkbox = source.indexOf("<DropdownMenuCheckboxItem");
  const groupEnd = source.indexOf("</DropdownMenuGroup>");

  assert.ok(groupStart >= 0, "the Base UI menu group must be rendered");
  assert.ok(
    label > groupStart && label < groupEnd,
    "the group label must be inside the menu group",
  );
  assert.ok(
    checkbox > label && checkbox < groupEnd,
    "checkbox items must be inside the menu group",
  );
  assert.match(source, /closeOnClick=\{false\}/);
  assert.match(source, /Apply Columns/);
  assert.match(source, /disabled=\{!hasChanges\}/);
  assert.match(source, /setDraftColumns\(\[\]\)/);
});

test("the selector keeps grouped options ordered and its footer outside the scroll region", () => {
  assert.deepEqual(
    SALES_COLUMN_GROUPS.map((group) => group.label),
    [
      "Customer Details",
      "Sale & Product Details",
      "Financial Details",
      "Installments",
      "Collections & Payments",
      "Status & Record Details",
    ],
  );

  const source = readFileSync(
    new URL("./sales-column-selector.tsx", import.meta.url),
    "utf8",
  );
  const listStart = source.indexOf("<DropdownMenuList");
  const listEnd = source.indexOf("</DropdownMenuList>");
  const footer = source.indexOf("Apply Columns");
  assert.ok(listStart >= 0 && listEnd > listStart);
  assert.ok(
    footer > listStart && footer < listEnd,
    "the Apply footer must remain in the keyboard-accessible menu list",
  );
  assert.match(source, /overflow-y-auto/);
  assert.match(source, /flex shrink-0 items-center/);
  assert.match(source, /var\(--available-height\)/);
});
