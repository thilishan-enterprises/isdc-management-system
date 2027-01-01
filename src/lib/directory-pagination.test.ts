import assert from "node:assert/strict";
import test from "node:test";
import { directoryLinks, directoryPageSize, directoryReadPage, directoryWindow } from "./directory-pagination";

test("directory pagination supports standard sizes and clamps to exact filtered bounds", () => {
  for (const size of [10, 25, 50, 100]) assert.equal(directoryPageSize(String(size)), size);
  assert.equal(directoryPageSize("20"), 25);
  for (const total of [0, 1, 5, 25, 98]) {
    assert.deepEqual(directoryWindow({ page: "100", size: "100" }, total),
      { page: 1, pageSize: 100, totalRows: total, skip: 0, take: 100 });
  }
  assert.deepEqual(directoryWindow({ page: "999", size: "100" }, 123),
    { page: 2, pageSize: 100, totalRows: 123, skip: 100, take: 100 });
  assert.equal(directoryWindow({ page: "-1" }, 123).page, 1);
});

test("pagination and resizing keep search, sort and filters", () => {
  const links = directoryLinks("/products", { q: "stock on hand", order: "newest", brand: "example", size: "50", page: "2" });
  for (const [href, page, size] of [[links.pageHref(3), "3", "50"], [links.pageSizeHref(100), "1", "100"]]) {
    const url = new URL(href, "http://localhost");
    assert.equal(url.searchParams.get("q"), "stock on hand");
    assert.equal(url.searchParams.get("order"), "newest");
    assert.equal(url.searchParams.get("brand"), "example");
    assert.equal(url.searchParams.get("page"), page);
    assert.equal(url.searchParams.get("size"), size);
  }
});

test("directory count and page reads start together and retain exact page clamping", async () => {
  let countStarted = false;
  let readStarted = false;
  let correctedRead: [number, number] | undefined;
  const result = await directoryReadPage(
    { page: "8", size: "10" },
    Promise.resolve().then(() => {
      countStarted = true;
      return 15;
    }),
    async (skip, take) => {
      readStarted = true;
      if (skip === 70) return ["stale-page"];
      correctedRead = [skip, take];
      return ["last-page"];
    },
  );
  assert.equal(countStarted, true);
  assert.equal(readStarted, true);
  assert.deepEqual(correctedRead, [10, 10]);
  assert.deepEqual(result.window, { page: 2, pageSize: 10, totalRows: 15, skip: 10, take: 10 });
  assert.deepEqual(result.rows, ["last-page"]);
});
