import assert from "node:assert/strict";
import test from "node:test";
import { addSalesSelection, removeSalesSelection } from "./sales-selection";
import { isInteractiveDataTableTarget } from "@/components/common/data-table-interaction";

test("sales selection persists IDs across page changes without duplicates", () => {
  let selected = addSalesSelection([], ["page-1-a", "page-1-b"]);
  selected = addSalesSelection(selected, ["page-2-a", "page-1-a"]);
  assert.deepEqual(selected, ["page-1-a", "page-1-b", "page-2-a"]);
  selected = removeSalesSelection(selected, ["page-1-b"]);
  assert.deepEqual(selected, ["page-1-a", "page-2-a"]);
});

test("checkbox interactions are classified separately from row activation", () => {
  const previousElement = globalThis.Element;
  class TestElement {
    constructor(private readonly interactive: boolean) {}
    closest() {
      return this.interactive ? this : null;
    }
  }
  Object.defineProperty(globalThis, "Element", { value: TestElement, configurable: true });
  try {
    assert.equal(
      isInteractiveDataTableTarget(new TestElement(true) as unknown as EventTarget),
      true,
    );
    assert.equal(
      isInteractiveDataTableTarget(new TestElement(false) as unknown as EventTarget),
      false,
    );
  } finally {
    Object.defineProperty(globalThis, "Element", {
      value: previousElement,
      configurable: true,
    });
  }
});
