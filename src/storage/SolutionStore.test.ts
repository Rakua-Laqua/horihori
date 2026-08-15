import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SCHEMA_VERSION, SOLUTION_DB_VERSION } from "../constants";
import type { CompactPlacement, CompactSolution } from "../model/types";
import { makeSolutionId } from "../solver/geometry";
import { iron, pearl } from "../test/helpers";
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

function place(oreId: string, x: number, y: number): CompactPlacement {
  return { oreId, mirrored: false, cells: [[x, y]] };
}

function idOf(placements: CompactPlacement[]): string {
  return makeSolutionId(placements);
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
      await store.saveBatch(run.id, batch.map((item) => item.id));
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

  it("属性優先順位で全体を辞書式降順に並べてからページングする", async () => {
    const run = await store.createRun({ masterVersion: "1.0.0", conditionHash: "rank", workerCount: 1 });
    const seq0 = idOf([place("pearl", 0, 0), place("iron", 1, 0), place("iron", 2, 0), place("iron", 3, 0)]);
    const seq1 = idOf([place("pearl", 0, 0), place("pearl", 1, 0), place("iron", 2, 0), place("iron", 3, 0)]);
    const seq2 = idOf([place("pearl", 0, 0), place("pearl", 1, 0), place("pearl", 2, 0), place("iron", 3, 0)]);
    const seq3 = idOf([place("pearl", 0, 1), place("pearl", 1, 1), place("iron", 2, 1), place("iron", 3, 1)]);
    await store.saveBatch(run.id, [seq0, seq1, seq2, seq3]);
    const ores = [pearl, iron];
    const luckyFirst = { categoryPriorities: ["ラッキー", "破壊"] };
    const page0 = await store.getPage(run.id, 0, 1, luckyFirst, ores);
    const page1 = await store.getPage(run.id, 1, 1, luckyFirst, ores);
    const pageRest = await store.getPage(run.id, 2, 2, luckyFirst, ores);
    expect(page0.totalMatched).toBe(4n);
    expect(page1.totalMatched).toBe(4n);
    expect(page0.items[0].solutionId).toBe(seq2);
    expect(page1.items[0].solutionId).toBe(seq1);
    expect(pageRest.items.map((item) => item.solutionId)).toEqual([seq3, seq0]);
    expect(page0.items[0].categoryCounts).toEqual({ ラッキー: 3, 破壊: 1 });
    expect(page1.items[0].categoryCounts).toEqual({ ラッキー: 2, 破壊: 2 });

    const destroyFirst = { categoryPriorities: ["破壊", "ラッキー"] };
    const reversed = await store.getPage(run.id, 0, 4, destroyFirst, ores);
    expect(reversed.items.map((item) => item.solutionId)).toEqual([seq0, seq1, seq3, seq2]);
    expect(reversed.totalMatched).toBe(4n);

    const natural = await store.getPage(run.id, 0, 4, emptyFilter(), ores);
    expect(natural.items.map((item) => item.solutionId)).toEqual([seq0, seq1, seq2, seq3]);
    expect(natural.totalMatched).toBe(4n);
  });

  it("ランキングキャッシュはsaveBatchとdeleteAllで無効化する", async () => {
    const run = await store.createRun({ masterVersion: "1.0.0", conditionHash: "cache", workerCount: 1 });
    const low = idOf([place("pearl", 0, 0)]);
    const mid = idOf([place("pearl", 0, 0), place("pearl", 1, 0)]);
    await store.saveBatch(run.id, [low, mid]);
    const ores = [pearl, iron];
    const filter = { categoryPriorities: ["ラッキー"] };
    const before = await store.getPage(run.id, 0, 1, filter, ores);
    expect(before.items[0].solutionId).toBe(mid);
    const high = idOf([place("pearl", 0, 0), place("pearl", 1, 0), place("pearl", 2, 0)]);
    await store.saveBatch(run.id, [high]);
    const afterSave = await store.getPage(run.id, 0, 1, filter, ores);
    expect(afterSave.totalMatched).toBe(3n);
    expect(afterSave.items[0].solutionId).toBe(high);
    await store.deleteAll();
    const afterDelete = await store.getPage(run.id, 0, 10, filter, ores);
    expect(afterDelete.items).toEqual([]);
    expect(afterDelete.totalMatched).toBe(0n);
  });

  it("close後も同じDBから順位付きページを読める", async () => {
    const run = await store.createRun({ masterVersion: "1.0.0", conditionHash: "close", workerCount: 1 });
    const low = idOf([place("pearl", 0, 0)]);
    const high = idOf([place("pearl", 0, 0), place("pearl", 1, 0)]);
    await store.saveBatch(run.id, [low, high]);
    const filter = { categoryPriorities: ["ラッキー"] };
    expect((await store.getPage(run.id, 0, 1, filter, [pearl])).items[0].solutionId).toBe(high);
    store.close();
    const again = await store.getPage(run.id, 0, 2, filter, [pearl]);
    expect(again.totalMatched).toBe(2n);
    expect(again.items.map((item) => item.solutionId)).toEqual([high, low]);
  });

  it("新規レコードはIDのみ保存し鉱石マスターから復元する", async () => {
    const run = await store.createRun({
      masterVersion: "1.0.0",
      conditionHash: "id-only",
      workerCount: 1,
      requiredCategories: ["ラッキー"],
    });
    expect(run.schemaVersion).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(4);
    expect(SOLUTION_DB_VERSION).toBe(1);
    expect(run.requiredCategories).toEqual(["ラッキー"]);
    expect("requiredOreId" in run).toBe(false);
    expect("retentionCap" in run).toBe(false);
    expect("retentionMode" in run).toBe(false);
    const id = makeSolutionId(dummySolution(0).placements);
    await store.saveBatch(run.id, [id]);
    const raw = await readAllSolutions(dbName);
    expect(Object.keys(raw[0]).sort()).toEqual(["key", "runId", "seq", "solutionIds"]);
    expect(raw[0].solutionIds).toEqual([id]);
    const page = await store.getPage(run.id, 0, 1, emptyFilter(), [pearl]);
    expect(page.items[0].usage.pearl).toBe(1);
    expect(page.items[0].placements[0].oreId).toBe("pearl");
    expect(page.items[0].pieceCount).toBe(1);
    expect(page.items[0].categoryCounts).toEqual({ ラッキー: 1 });
  });

  it("旧フルレコードをレコード単位で読める", async () => {
    const run = await store.createRun({ masterVersion: "1.0.0", conditionHash: "legacy", workerCount: 1 });
    const legacy = dummySolution(0);
    await putSolution(dbName, {
      key: `${run.id}:${seqKey(0n)}`,
      runId: run.id,
      seq: seqKey(0n),
      solutionId: "legacy-full",
      placements: legacy.placements,
      usage: legacy.usage,
      pieceCount: legacy.pieceCount,
      categories: legacy.categories,
    });
    await store.updateRun(run.id, { savedCount: "1" });
    const page = await store.getPage(run.id, 0, 1, emptyFilter(), [pearl]);
    expect(page.items[0].solutionId).toBe("legacy-full");
    expect(page.items[0].placements).toEqual(legacy.placements);
    expect(page.items[0].usage.pearl).toBe(1);
    expect(page.items[0].categoryCounts).toEqual({ ラッキー: 1 });
  });

  it("壊れたIDは空値へfallbackする", async () => {
    const run = await store.createRun({ masterVersion: "1.0.0", conditionHash: "bad", workerCount: 1 });
    await store.saveBatch(run.id, ["not-a-valid-id"]);
    const page = await store.getPage(run.id, 0, 1, { categoryPriorities: ["ラッキー"] }, [pearl]);
    expect(page.items[0].placements).toEqual([]);
    expect(page.items[0].categoryCounts).toEqual({});
    expect(page.totalMatched).toBe(1n);
  });

  it("旧RunRecordは余分な旧フィールドを除いて復元できる", async () => {
    await store.createRun({ masterVersion: "1.0.0", conditionHash: "seed", workerCount: 1 });
    await store.deleteAll();
    await putRun(dbName, {
      id: "old-run",
      schemaVersion: 1,
      masterVersion: "1.0.0",
      conditionHash: "old",
      status: "completed",
      foundCount: "3",
      savedCount: "3",
      nodeCount: "9",
      workerCount: 1,
      startedAt: Date.now(),
      endedAt: Date.now(),
      errorMessage: null,
      interruptReason: null,
      retentionCap: 12,
      retentionMode: "count",
    });
    const latest = await store.getLatestRun();
    expect(latest?.id).toBe("old-run");
    expect(latest?.schemaVersion).toBe(1);
    expect(latest?.requiredCategories).toEqual([]);
    expect("requiredOreId" in (latest ?? {})).toBe(false);
    expect("retentionCap" in (latest ?? {})).toBe(false);
    expect("retentionMode" in (latest ?? {})).toBe(false);
  });

  it("旧requiredOreIdや不正なrequiredCategoriesは属性へ変換せず[]にする", async () => {
    await store.createRun({ masterVersion: "1.0.0", conditionHash: "seed", workerCount: 1 });
    await store.deleteAll();
    await putRun(dbName, {
      id: "schema2-ore",
      schemaVersion: 2,
      masterVersion: "1.0.0",
      conditionHash: "old-ore",
      status: "completed",
      foundCount: "1",
      savedCount: "1",
      nodeCount: "1",
      workerCount: 1,
      startedAt: Date.now(),
      endedAt: Date.now(),
      errorMessage: null,
      interruptReason: null,
      requiredOreId: "pearl",
    });
    const fromOre = await store.getRun("schema2-ore");
    expect(fromOre?.requiredCategories).toEqual([]);
    expect("requiredOreId" in (fromOre ?? {})).toBe(false);

    await putRun(dbName, {
      id: "bad-cats",
      schemaVersion: 2,
      masterVersion: "1.0.0",
      conditionHash: "bad",
      status: "completed",
      foundCount: "0",
      savedCount: "0",
      nodeCount: "0",
      workerCount: 1,
      startedAt: Date.now(),
      endedAt: Date.now(),
      errorMessage: null,
      interruptReason: null,
      requiredCategories: ["nope", 1, "採掘", "採掘"],
    });
    const fromBad = await store.getRun("bad-cats");
    expect(fromBad?.requiredCategories).toEqual(["採掘"]);

    const created = await store.createRun({
      masterVersion: "1.0.0",
      conditionHash: "new",
      workerCount: 1,
      requiredCategories: ["会心", "採掘", "採掘", "invalid"],
    });
    expect(created.requiredCategories).toEqual(["採掘", "会心"]);
    expect("requiredOreId" in created).toBe(false);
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

  it("非空バッチは1物理レコードへチャンク保存しsavedCountは解ID数", async () => {
    const run = await store.createRun({ masterVersion: "1.0.0", conditionHash: "chunk", workerCount: 1 });
    const ids = [0, 1, 2, 3, 4].map((index) => dummySolution(index).id);
    await store.saveBatch(run.id, ids);
    const raw = await readAllSolutions(dbName);
    expect(raw).toHaveLength(1);
    expect(raw[0].solutionIds).toEqual(ids);
    expect(raw[0].seq).toBe(seqKey(0n));
    expect((await store.getRun(run.id))?.savedCount).toBe("5");
    const page = await store.getPage(run.id, 0, 5, emptyFilter(), [pearl]);
    expect(page.totalMatched).toBe(5n);
    expect(page.items.map((item) => item.solutionId)).toEqual(ids);
    expect(page.items.map((item) => item.seq)).toEqual([0n, 1n, 2n, 3n, 4n].map((value) => seqKey(value)));
    expect(page.items[2].key).toBe(`${run.id}:${seqKey(2n)}`);
  });

  it("複数チャンク境界をまたいで自然順ページングする", async () => {
    const run = await store.createRun({ masterVersion: "1.0.0", conditionHash: "pages", workerCount: 1 });
    const first = [0, 1, 2].map((index) => dummySolution(index).id);
    const second = [3, 4, 5].map((index) => dummySolution(index).id);
    await store.saveBatch(run.id, first);
    await store.saveBatch(run.id, second);
    expect(await readAllSolutions(dbName)).toHaveLength(2);
    const page = await store.getPage(run.id, 2, 3, emptyFilter());
    expect(page.totalMatched).toBe(6n);
    expect(page.items.map((item) => item.solutionId)).toEqual(["sol-2", "sol-3", "sol-4"]);
    expect(page.items.map((item) => item.seq)).toEqual([seqKey(2n), seqKey(3n), seqKey(4n)]);
  });

  it("従来のID-only単体レコードと旧フルレコードを混在して読める", async () => {
    const run = await store.createRun({ masterVersion: "1.0.0", conditionHash: "mix", workerCount: 1 });
    const legacyId = makeSolutionId([place("pearl", 0, 0)]);
    const legacyFull = dummySolution(1);
    await putSolution(dbName, {
      key: `${run.id}:${seqKey(0n)}`,
      runId: run.id,
      seq: seqKey(0n),
      solutionId: legacyId,
    });
    await putSolution(dbName, {
      key: `${run.id}:${seqKey(1n)}`,
      runId: run.id,
      seq: seqKey(1n),
      solutionId: "legacy-full",
      placements: legacyFull.placements,
      usage: legacyFull.usage,
      pieceCount: legacyFull.pieceCount,
      categories: legacyFull.categories,
    });
    await store.updateRun(run.id, { savedCount: "2" });
    const extra = dummySolution(2).id;
    await store.saveBatch(run.id, [extra]);
    const page = await store.getPage(run.id, 0, 3, emptyFilter(), [pearl]);
    expect(page.totalMatched).toBe(3n);
    expect(page.items[0].solutionId).toBe(legacyId);
    expect(page.items[0].usage.pearl).toBe(1);
    expect(page.items[1].solutionId).toBe("legacy-full");
    expect(page.items[1].placements).toEqual(legacyFull.placements);
    expect(page.items[2].solutionId).toBe(extra);
    expect(page.items[2].seq).toBe(seqKey(2n));
  });

  it("チャンク内offsetを区別して属性ランキングする", async () => {
    const run = await store.createRun({ masterVersion: "1.0.0", conditionHash: "rank-chunk", workerCount: 1 });
    const seq0 = idOf([place("pearl", 0, 0), place("iron", 1, 0), place("iron", 2, 0), place("iron", 3, 0)]);
    const seq1 = idOf([place("pearl", 0, 0), place("pearl", 1, 0), place("iron", 2, 0), place("iron", 3, 0)]);
    const seq2 = idOf([place("pearl", 0, 0), place("pearl", 1, 0), place("pearl", 2, 0), place("iron", 3, 0)]);
    await store.saveBatch(run.id, [seq0, seq1, seq2]);
    expect(await readAllSolutions(dbName)).toHaveLength(1);
    const ores = [pearl, iron];
    const filter = { categoryPriorities: ["ラッキー"] };
    const page0 = await store.getPage(run.id, 0, 1, filter, ores);
    const page1 = await store.getPage(run.id, 1, 1, filter, ores);
    expect(page0.items[0].solutionId).toBe(seq2);
    expect(page1.items[0].solutionId).toBe(seq1);
    expect(page0.items[0].seq).toBe(seqKey(2n));
    expect(page1.items[0].seq).toBe(seqKey(1n));
    expect(page0.items[0].key).not.toBe(page1.items[0].key);
  });
});

function readAllSolutions(name: string): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onerror = () => reject(request.error ?? new Error("open failed"));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("solutions", "readonly");
      const getAll = tx.objectStore("solutions").getAll();
      getAll.onsuccess = () => {
        const values = getAll.result as Array<Record<string, unknown>>;
        db.close();
        resolve(values);
      };
      getAll.onerror = () => reject(getAll.error ?? new Error("getAll failed"));
    };
  });
}

function putSolution(name: string, record: object): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onerror = () => reject(request.error ?? new Error("open failed"));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("solutions", "readwrite");
      tx.objectStore("solutions").put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error ?? new Error("put failed"));
    };
  });
}

function putRun(name: string, record: object): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onerror = () => reject(request.error ?? new Error("open failed"));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("runs", "readwrite");
      tx.objectStore("runs").put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error ?? new Error("put failed"));
    };
  });
}
