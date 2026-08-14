import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_RETENTION_CAP, PAGE_SIZE } from "../constants";
import { emptyFilter } from "../storage/SolutionStore";
import { pearl } from "../test/helpers";
import type { SessionSnapshot } from "../workers/messages";
import { computePager, SolutionViewer } from "./SolutionViewer";
import { SolverStatus, statusLabel } from "./SolverStatus";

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

const idleSnapshot: SessionSnapshot = {
  runId: null,
  status: "idle",
  foundCount: 0n,
  savedCount: 0n,
  nodeCount: 0n,
  workerCount: 0,
  startedAt: null,
  elapsedMs: 0,
  errorMessage: null,
  interruptReason: null,
  requiredCategories: [],
  retentionCap: DEFAULT_RETENTION_CAP,
  retentionMode: "stop",
};

function renderStatus(snapshot: SessionSnapshot): string {
  return renderToStaticMarkup(
    createElement(SolverStatus, {
      snapshot,
      searching: false,
      precheckMessage: null,
      onStop: () => undefined,
    }),
  );
}

describe("保持IDと探索状況の文言", () => {
  it("idleSnapshotはrequiredCategories配列を持ちrequiredOreIdを持たない", () => {
    expect(idleSnapshot.requiredCategories).toEqual([]);
    expect(Array.isArray(idleSnapshot.requiredCategories)).toBe(true);
    expect("requiredOreId" in idleSnapshot).toBe(false);
  });
  it("後段フィルターは保持したID群だけが対象と明記する", () => {
    const html = renderToStaticMarkup(
      createElement(SolutionViewer, {
        ores: [pearl],
        boardWidth: 2,
        boardHeight: 2,
        items: [],
        page: 0,
        totalMatched: 0n,
        filter: emptyFilter(),
        onPageChange: () => undefined,
        onFilterChange: () => undefined,
      }),
    );
    expect(html).toContain("後段の絞り込みは保持した解IDだけが対象です");
    expect(html).toContain("探索時の必須属性条件とは別です");
    expect(html.includes("必須鉱石")).toBe(false);
  });

  it("stop上限は総数未確定と表示し全配置扱いにしない", () => {
    const html = renderStatus({
      ...idleSnapshot,
      status: "cancelled",
      interruptReason: "retention-cap",
      foundCount: 8n,
      savedCount: 5n,
    });
    expect(statusLabel({ ...idleSnapshot, status: "cancelled" })).toBe("停止");
    expect(html).toContain("総数は未確定");
    expect(html).toContain("保持済み解IDは 5 件");
    expect(html.includes("全探索完了")).toBe(false);
    expect(html.includes("全配置")).toBe(false);
  });

  it("count完走は全一致数と保持数を表示する", () => {
    const html = renderStatus({
      ...idleSnapshot,
      status: "completed",
      foundCount: 12n,
      savedCount: 2n,
      retentionMode: "count",
    });
    expect(html).toContain("全探索完了");
    expect(html).toContain("条件一致 12 件");
    expect(html).toContain("保持済み解ID 2 件");
    expect(html.includes("全配置")).toBe(false);
  });

  it("found=savedの完走は条件に合う全配置、0件完走は0件と表示する", () => {
    const all = renderStatus({ ...idleSnapshot, status: "completed", foundCount: 4n, savedCount: 4n });
    const none = renderStatus({ ...idleSnapshot, status: "completed", foundCount: 0n, savedCount: 0n });
    expect(all).toContain("全探索完了");
    expect(all).toContain("条件に合う全配置");
    expect(all).toContain("全 4 件");
    expect(none).toContain("条件を満たす全埋め配置はありません。");
    expect(none.includes("全配置")).toBe(false);
  });

  it("既存のuser cancel/quota/worker/idb/interrupted文言を維持する", () => {
    const cancelled = renderStatus({
      ...idleSnapshot,
      status: "cancelled",
      foundCount: 2n,
      savedCount: 2n,
    });
    const quota = renderStatus({
      ...idleSnapshot,
      status: "failed",
      interruptReason: "quota",
      errorMessage: "保存容量が不足したため探索を停止しました。",
      savedCount: 3n,
      foundCount: 3n,
    });
    const interrupted = renderStatus({
      ...idleSnapshot,
      status: "failed",
      interruptReason: "interrupted",
      errorMessage: "前回の探索は未完了",
    });
    const worker = renderStatus({
      ...idleSnapshot,
      status: "failed",
      interruptReason: "worker",
      errorMessage: "worker boot failed",
    });
    const idb = renderStatus({
      ...idleSnapshot,
      status: "failed",
      interruptReason: "idb",
      errorMessage: "idb read failed",
    });
    expect(cancelled).toContain("探索未完了。現在までに 2 件発見");
    expect(cancelled).toContain("2 件保存。");
    expect(quota).toContain("保存容量が不足したため探索を停止しました。");
    expect(quota).toContain("現在までに 3 件を保存しました。");
    expect(interrupted).toContain("前回の探索は未完了");
    expect(worker).toContain("worker boot failed");
    expect(idb).toContain("idb read failed");
  });
});
