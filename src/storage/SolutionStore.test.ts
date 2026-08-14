import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CompactSolution } from "../model/types";
import {
  createSolutionStore,
  emptyFilter,
  seqKey,
  type SolutionStore,
} from "./SolutionStore";

function dummySolution(index: number): CompactSolution {
  return {
    id: `sol-${index}`,
    placements: [{ oreId: "pearl", mirrored: false, cells: [[0, 0], [1, 0], [0, 1], [1, 1]] }],
    usage: { pearl: 1 },
    pieceCount: 1,
    categories: ["ラッキー"],
  };
}

function deleteDb(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error("delete failed"));
  });
}

describe("SolutionStore", () => {
  let store: SolutionStore;
  let dbName: string;

  beforeEach(() => {
    dbName = `horihori-store-${crypto.randomUUID()}`;
    store = createSolutionStore(indexedDB, dbName);
  });

  afterEach(async () => {
    store.close();
    await deleteDb(dbName);
  });

  it("大量解をIndexedDBへ逐次保存し指定ページだけ読む", async () => {
    const run = await store.createRun({ masterVersion: "1.0.0", conditionHash: "abc", workerCount: 1 });
    const all: string[] = [];
    for (let start = 0; start < 250; start += 40) {
      const size = Math.min(40, 250 - start);
      const batch = Array.from({ length: size }, (_, offset) => dummySolution(start + offset));
      all.push(...batch.map((item) => item.id));
      await store.saveBatch(run.id, batch);
    }
    const page = await store.getPage(run.id, 40, 10, emptyFilter());
    expect(page.items).toHaveLength(10);
    expect(page.items.map((item) => item.solutionId)).toEqual(all.slice(40, 50));
    expect(page.totalMatched).toBe(250n);
    const updated = await store.getRun(run.id);
    expect(updated?.savedCount).toBe("250");
    expect(page.items.length).toBeLessThan(all.length);
  });

  it("runningのまま残った探索を未完了へ復旧する", async () => {
    await store.createRun({ masterVersion: "1.0.0", conditionHash: "run", workerCount: 2 });
    const latest = await store.getLatestRun();
    expect(latest?.status).toBe("running");
    const recovered = await store.recoverInterrupted();
    expect(recovered).toHaveLength(1);
    expect(recovered[0].status).toBe("failed");
    expect(recovered[0].interruptReason).toBe("interrupted");
    expect(recovered[0].errorMessage).toBe("前回の探索は未完了");
    const after = await store.getLatestRun();
    expect(after?.status).not.toBe("running");
    expect(after?.status).not.toBe("completed");
  });

  it("含む鉱石フィルターでページングできる", async () => {
    const run = await store.createRun({ masterVersion: "1.0.0", conditionHash: "f", workerCount: 1 });
    await store.saveBatch(run.id, [
      { ...dummySolution(0), usage: { pearl: 1 }, categories: ["ラッキー"] },
      { ...dummySolution(1), id: "iron-1", usage: { iron: 1 }, categories: ["破壊"], placements: dummySolution(1).placements.map((p) => ({ ...p, oreId: "iron" })) },
    ]);
    const page = await store.getPage(run.id, 0, 10, { ...emptyFilter(), includeOreIds: ["iron"] });
    expect(page.totalMatched).toBe(1n);
    expect(page.items[0].solutionId).toBe("iron-1");
  });

  it("seqKeyは桁数境界でも数値順の辞書順になる", () => {
    expect(seqKey(0n) < seqKey(1n)).toBe(true);
    expect(seqKey(9n) < seqKey(10n)).toBe(true);
    expect(seqKey(10n ** 23n - 1n) < seqKey(10n ** 23n)).toBe(true);
    expect(seqKey(10n ** 24n - 1n) < seqKey(10n ** 24n)).toBe(true);
    const values = [0n, 9n, 10n, 99n, 100n, 10n ** 24n - 1n, 10n ** 24n];
    const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const byKey = [...values].sort((a, b) => (seqKey(a) < seqKey(b) ? -1 : seqKey(a) > seqKey(b) ? 1 : 0));
    expect(byKey).toEqual(sorted);
  });
});
