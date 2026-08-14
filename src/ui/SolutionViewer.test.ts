import { describe, expect, it } from "vitest";
import { PAGE_SIZE } from "../constants";
import { computePager } from "./SolutionViewer";

const size = BigInt(PAGE_SIZE);

describe("computePager", () => {
  it("0件は 0 / 0 と表示する", () => {
    const pager = computePager(0, 0n, size);
    expect(pager.label).toBe("0 / 0");
    expect(pager.totalPages).toBe(0n);
    expect(pager.current).toBe(0n);
    expect(pager.canNext).toBe(false);
  });

  it("1件は1始まりで 1 / 1 と表示する", () => {
    const pager = computePager(0, 1n, size);
    expect(pager.label).toBe("1 / 1");
    expect(pager.totalPages).toBe(1n);
    expect(pager.current).toBe(1n);
    expect(pager.canNext).toBe(false);
  });

  it("巨大bigintの総ページ数をNumberへ変換しない", () => {
    const totalPages = BigInt(Number.MAX_SAFE_INTEGER) + 5n;
    const totalMatched = size * totalPages;
    const pager = computePager(0, totalMatched, size);
    expect(pager.totalPages).toBe(totalPages);
    expect(pager.label).toBe(`1 / ${totalPages.toString()}`);
    expect(pager.label.includes("Infinity")).toBe(false);
    expect(Number.isSafeInteger(Number(pager.totalPages))).toBe(false);
  });
});
