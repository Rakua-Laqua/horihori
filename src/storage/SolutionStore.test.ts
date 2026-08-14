import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SCHEMA_VERSION, SETTINGS_KEY, SOLUTION_DB_VERSION } from "../constants";
import type { CompactSolution } from "../model/types";
import { makeSolutionId } from "../solver/geometry";
import { iron, pearl } from "../test/helpers";
import {
  createSolutionStore,
  emptyFilter,
  seqKey,
  type SolutionStore,
} from "./SolutionStore";
import { loadSettings, saveSettings } from "./SettingsStorage";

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

  it("含む鉱石フィルターでページングできる", async () => {
    const run = await store.createRun({ masterVersion: "1.0.0", conditionHash: "f", workerCount: 1 });
    const pearlId = makeSolutionId(dummySolution(0).placements);
    const ironPlacements = dummySolution(1).placements.map((placement) => ({ ...placement, oreId: "iron" }));
    const ironId = makeSolutionId(ironPlacements);
    await store.saveBatch(run.id, [pearlId, ironId]);
    const page = await store.getPage(run.id, 0, 10, { ...emptyFilter(), includeOreIds: ["iron"] }, [pearl, iron]);
    expect(page.totalMatched).toBe(1n);
    expect(page.items[0].solutionId).toBe(ironId);
    expect(page.items[0].usage.iron).toBe(1);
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

  it("新規レコードはIDのみ保存し鉱石マスターから復元する", async () => {
    const run = await store.createRun({
      masterVersion: "1.0.0",
      conditionHash: "id-only",
      workerCount: 1,
      requiredCategories: ["ラッキー"],
      retentionCap: 12,
      retentionMode: "count",
    });
    expect(run.schemaVersion).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(3);
    expect(SOLUTION_DB_VERSION).toBe(1);
    expect(run.requiredCategories).toEqual(["ラッキー"]);
    expect("requiredOreId" in run).toBe(false);
    expect(run.retentionCap).toBe(12);
    expect(run.retentionMode).toBe("count");
    const id = makeSolutionId(dummySolution(0).placements);
    await store.saveBatch(run.id, [id]);
    const raw = await readAllSolutions(dbName);
    expect(Object.keys(raw[0]).sort()).toEqual(["key", "runId", "seq", "solutionId"]);
    const page = await store.getPage(run.id, 0, 1, emptyFilter(), [pearl]);
    expect(page.items[0].usage.pearl).toBe(1);
    expect(page.items[0].placements[0].oreId).toBe("pearl");
    expect(page.items[0].pieceCount).toBe(1);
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
    const page = await store.getPage(run.id, 0, 1, emptyFilter(), []);
    expect(page.items[0].solutionId).toBe("legacy-full");
    expect(page.items[0].placements).toEqual(legacy.placements);
    expect(page.items[0].usage.pearl).toBe(1);
  });

  it("旧RunRecordは安全な既定へ正規化する", async () => {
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
    });
    const latest = await store.getLatestRun();
    expect(latest?.id).toBe("old-run");
    expect(latest?.requiredCategories).toEqual([]);
    expect("requiredOreId" in (latest ?? {})).toBe(false);
    expect(latest?.retentionCap).toBe(5000);
    expect(latest?.retentionMode).toBe("stop");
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

  it("保持上限の不正値を整数clampする", async () => {
    const nan = await store.createRun({ masterVersion: "1.0.0", conditionHash: "n", workerCount: 1, retentionCap: Number("x") });
    const frac = await store.createRun({ masterVersion: "1.0.0", conditionHash: "f", workerCount: 1, retentionCap: 1.8 });
    const zero = await store.createRun({ masterVersion: "1.0.0", conditionHash: "z", workerCount: 1, retentionCap: 0 });
    const over = await store.createRun({ masterVersion: "1.0.0", conditionHash: "o", workerCount: 1, retentionCap: 99999 });
    expect(nan.retentionCap).toBe(5000);
    expect(frac.retentionCap).toBe(1);
    expect(zero.retentionCap).toBe(1);
    expect(over.retentionCap).toBe(50000);
  });
});

describe("settings互換", () => {
  const memory = new Map<string, string>();
  const stub = {
    getItem(key: string): string | null {
      return memory.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      memory.set(key, String(value));
    },
    removeItem(key: string): void {
      memory.delete(key);
    },
  };
  const previousDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

  beforeEach(() => {
    memory.clear();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      writable: true,
      value: stub,
    });
  });

  afterEach(() => {
    memory.clear();
    if (previousDescriptor) {
      Object.defineProperty(globalThis, "localStorage", previousDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
  });

  it("旧requiredOreIdは属性へ変換せず[]へ移行する", () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        selectedOreIds: ["pearl"],
        unlimited: true,
        limits: {},
        workerCount: 1,
        requiredOreId: "pearl",
      }),
    );
    const loaded = loadSettings();
    expect(loaded?.requiredCategories).toEqual([]);
    expect(loaded && "requiredOreId" in loaded).toBe(false);
  });

  it("requiredCategoriesは正規化して保存しrequiredOreIdを書かない", () => {
    saveSettings({
      board: { width: 1, height: 1, cells: [1] },
      selectedOreIds: [],
      unlimited: true,
      limits: {},
      workerCount: 1,
      filter: emptyFilter(),
      requiredCategories: ["会心", "採掘", "採掘"],
      retentionCap: 5000,
      retentionMode: "stop",
    });
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Record<string, unknown>;
    expect(parsed.requiredCategories).toEqual(["採掘", "会心"]);
    expect("requiredOreId" in parsed).toBe(false);
    expect(loadSettings()?.requiredCategories).toEqual(["採掘", "会心"]);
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
