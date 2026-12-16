import assert from "node:assert/strict";
import test from "node:test";
import { initialCalendarMonth } from "./date-picker-month";

test("an explicit display month takes precedence without changing selected date", () => {
  const saleDate = new Date(2026, 0, 5);
  const firstInstallment = new Date(2024, 8, 20);
  assert.equal(initialCalendarMonth(firstInstallment, saleDate, true), firstInstallment);
  const changedFirstInstallment = new Date(2025, 2, 9);
  assert.equal(initialCalendarMonth(changedFirstInstallment, saleDate, true), changedFirstInstallment);
  assert.deepEqual([saleDate.getFullYear(), saleDate.getMonth(), saleDate.getDate()], [2026, 0, 5]);
});

test("empty display month keeps the existing selected-date and default behavior", () => {
  const selected = new Date(2026, 0, 5);
  assert.equal(initialCalendarMonth(undefined, selected, true), selected);
  assert.equal(initialCalendarMonth(undefined, selected, false), undefined);
});
