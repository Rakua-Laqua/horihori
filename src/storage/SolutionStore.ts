import { normalizeCategoryPriorities, normalizeRequiredCategories, SCHEMA_VERSION, SOLUTION_DB_NAME, SOLUTION_DB_VERSION } from "../constants";
import type { CompactPlacement, Ore, RunRecord, SolutionFilter, StoredSolution } from "../model/types";
import { decodeSolutionId } from "../solver/geometry";

export interface CreateRunInput {
  masterVersion: string;
  conditionHash: string;
  workerCount: number;
  requiredCategories?: string[];
}

export interface PageResult {
  items: StoredSolution[];
  totalMatched: bigint;
}

interface StoredSolutionRecord {
  key: string;
  runId: string;
  seq: string;
  solutionId: string;
  placements?: CompactPlacement[];
  usage?: Record<string, number>;
  pieceCount?: number;
  categories?: string[];
}

interface RankingCache {
  runId: string;
  savedCount: string;
  priorityKey: string;
  oreSignature: string;
  keys: string[];
}

export interface SolutionStore {
  recoverInterrupted(): Promise<RunRecord[]>;
  createRun(input: CreateRunInput): Promise<RunRecord>;
  getRun(runId: string): Promise<RunRecord | null>;
  getLatestRun(): Promise<RunRecord | null>;
  updateRun(
    runId: string,
    patch: Partial<Pick<RunRecord, "status" | "foundCount" | "savedCount" | "nodeCount" | "endedAt" | "errorMessage" | "interruptReason">>,
  ): Promise<RunRecord>;
  saveBatch(runId: string, solutionIds: string[]): Promise<bigint>;
  getPage(runId: string, offset: number, limit: number, filter: SolutionFilter, ores?: Ore[]): Promise<PageResult>;
  deleteAll(): Promise<void>;
  close(): void;
}

export function seqKey(value: bigint): string {
  const digits = value < 0n ? "0" : value.toString();
  return "1".repeat(digits.length) + "0" + digits;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.addEventListener("complete", () => resolve());
    tx.addEventListener("error", () => reject(tx.error ?? new Error("IndexedDB transaction failed")));
    tx.addEventListener("abort", () => reject(tx.error ?? new Error("IndexedDB transaction aborted")));
  });
}

export function emptyFilter(): SolutionFilter {
  return { categoryPriorities: [] };
}

export function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String(error.name) : "";
  return name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED";
}

export function normalizeRunRecord(raw: RunRecord): RunRecord {
  const rest = {
    ...(raw as RunRecord & {
      requiredOreId?: unknown;
      retentionCap?: unknown;
      retentionMode?: unknown;
    }),
  };
  delete rest.requiredOreId;
  delete rest.retentionCap;
  delete rest.retentionMode;
  return {
    ...rest,
    requiredCategories: normalizeRequiredCategories(rest.requiredCategories),
  };
}

function isLegacyHydrated(record: StoredSolutionRecord): record is StoredSolutionRecord & {
  placements: CompactPlacement[];
  usage: Record<string, number>;
  pieceCount: number;
  categories: string[];
} {
  return (
    Array.isArray(record.placements) &&
    record.usage != null &&
    typeof record.pieceCount === "number" &&
    Array.isArray(record.categories)
  );
}

function categoryByOreId(ores: Ore[]): Map<string, string> {
  return new Map(ores.map((ore) => [ore.id, ore.category]));
}

function oreCategorySignature(ores: Ore[]): string {
  return ores
    .map((ore) => `${ore.id}:${ore.category}`)
    .sort()
    .join("|");
}

export function countCategoryPieces(
  placements: CompactPlacement[],
  ores: Ore[],
): Record<string, number> {
  const lookup = categoryByOreId(ores);
  const counts: Record<string, number> = {};
  for (const placement of placements) {
    const category = lookup.get(placement.oreId);
    if (!category) continue;
    counts[category] = (counts[category] ?? 0) + 1;
  }
  return counts;
}

function countCategoryPiecesFromId(solutionId: string, lookup: Map<string, string>): Record<string, number> {
  const counts: Record<string, number> = {};
  if (!solutionId.endsWith(";")) return counts;
  const parts = solutionId.slice(0, -1).split(";");
  for (const part of parts) {
    if (!part) return {};
    const colon = part.indexOf(":");
    if (colon <= 0) return {};
    const category = lookup.get(part.slice(0, colon));
    if (category) counts[category] = (counts[category] ?? 0) + 1;
  }
  return counts;
}

function countCategoryPiecesFromRecord(
  record: StoredSolutionRecord,
  lookup: Map<string, string>,
): Record<string, number> {
  if (Array.isArray(record.placements)) {
    const counts: Record<string, number> = {};
    for (const placement of record.placements) {
      const category = lookup.get(placement.oreId);
      if (category) counts[category] = (counts[category] ?? 0) + 1;
    }
    return counts;
  }
  try {
    return countCategoryPiecesFromId(record.solutionId, lookup);
  } catch {
    return {};
  }
}

function hydrateSolution(record: StoredSolutionRecord, ores: Ore[]): StoredSolution {
  if (isLegacyHydrated(record)) {
    return {
      key: record.key,
      runId: record.runId,
      seq: record.seq,
      solutionId: record.solutionId,
      placements: record.placements,
      usage: record.usage,
      pieceCount: record.pieceCount,
      categories: record.categories,
      categoryCounts: countCategoryPieces(record.placements, ores),
    };
  }
  try {
    const decoded = decodeSolutionId(record.solutionId, ores);
    return {
      key: record.key,
      runId: record.runId,
      seq: record.seq,
      solutionId: record.solutionId,
      placements: decoded.placements,
      usage: decoded.usage,
      pieceCount: decoded.pieceCount,
      categories: decoded.categories,
      categoryCounts: countCategoryPieces(decoded.placements, ores),
    };
  } catch {
    return {
      key: record.key,
      runId: record.runId,
      seq: record.seq,
      solutionId: record.solutionId,
      placements: record.placements ?? [],
      usage: record.usage ?? {},
      pieceCount: record.pieceCount ?? 0,
      categories: record.categories ?? [],
      categoryCounts: {},
    };
  }
}

function compareRank(aScores: number[], aSeq: string, bScores: number[], bSeq: string): number {
  for (let i = 0; i < aScores.length; i++) {
    if (aScores[i] !== bScores[i]) return bScores[i] - aScores[i];
  }
  if (aSeq < bSeq) return -1;
  if (aSeq > bSeq) return 1;
  return 0;
}

export function createSolutionStore(
  indexedDBImpl: IDBFactory = indexedDB,
  dbName: string = SOLUTION_DB_NAME,
): SolutionStore {
  let dbPromise: Promise<IDBDatabase> | null = null;
  let opened: IDBDatabase | null = null;
  let rankingCache: RankingCache | null = null;

  const invalidateRanking = (): void => {
    rankingCache = null;
  };

  const open = (): Promise<IDBDatabase> => {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDBImpl.open(dbName, SOLUTION_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("runs")) {
          db.createObjectStore("runs", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("solutions")) {
          const solutions = db.createObjectStore("solutions", { keyPath: "key" });
          solutions.createIndex("byRunSeq", ["runId", "seq"], { unique: true });
          solutions.createIndex("byRunId", "runId", { unique: false });
        }
      };
      request.onsuccess = () => {
        opened = request.result;
        opened.onversionchange = () => {
          opened?.close();
          opened = null;
          dbPromise = null;
        };
        resolve(opened);
      };
      request.onerror = () => {
        dbPromise = null;
        reject(request.error ?? new Error("IndexedDBを開けませんでした"));
      };
    });
    return dbPromise;
  };

  const hydrateByKeys = async (keys: string[], ores: Ore[]): Promise<StoredSolution[]> => {
    if (keys.length === 0) return [];
    const db = await open();
    const tx = db.transaction("solutions", "readonly");
    const done = transactionDone(tx);
    const solutionStore = tx.objectStore("solutions");
    const records = await Promise.all(keys.map((key) => requestToPromise(solutionStore.get(key))));
    await done;
    const items: StoredSolution[] = [];
    for (const record of records) {
      if (record) items.push(hydrateSolution(record as StoredSolutionRecord, ores));
    }
    return items;
  };

  const store: SolutionStore = {
    async recoverInterrupted() {
      const db = await open();
      const tx = db.transaction("runs", "readwrite");
      const done = transactionDone(tx);
      const runs = ((await requestToPromise(tx.objectStore("runs").getAll())) as RunRecord[]).map(normalizeRunRecord);
      const recovered: RunRecord[] = [];
      const now = Date.now();
      for (const run of runs) {
        if (run.status !== "running") continue;
        run.status = "failed";
        run.interruptReason = "interrupted";
        run.errorMessage = "前回の探索は未完了";
        run.endedAt = now;
        tx.objectStore("runs").put(run);
        recovered.push(run);
      }
      await done;
      return recovered;
    },

    async createRun(input) {
      const db = await open();
      const run: RunRecord = {
        id: crypto.randomUUID(),
        schemaVersion: SCHEMA_VERSION,
        masterVersion: input.masterVersion,
        conditionHash: input.conditionHash,
        status: "running",
        foundCount: "0",
        savedCount: "0",
        nodeCount: "0",
        workerCount: input.workerCount,
        startedAt: Date.now(),
        endedAt: null,
        errorMessage: null,
        interruptReason: null,
        requiredCategories: normalizeRequiredCategories(input.requiredCategories),
      };
      const tx = db.transaction("runs", "readwrite");
      const done = transactionDone(tx);
      tx.objectStore("runs").put(run);
      await done;
      return run;
    },

    async getRun(runId) {
      const db = await open();
      const tx = db.transaction("runs", "readonly");
      const done = transactionDone(tx);
      const run = (await requestToPromise(tx.objectStore("runs").get(runId))) as RunRecord | undefined;
      await done;
      return run ? normalizeRunRecord(run) : null;
    },

    async getLatestRun() {
      const db = await open();
      const tx = db.transaction("runs", "readonly");
      const done = transactionDone(tx);
      const runs = ((await requestToPromise(tx.objectStore("runs").getAll())) as RunRecord[]).map(normalizeRunRecord);
      await done;
      if (runs.length === 0) return null;
      return runs.reduce((latest, run) => (run.startedAt > latest.startedAt ? run : latest));
    },

    async updateRun(runId, patch) {
      const db = await open();
      const tx = db.transaction("runs", "readwrite");
      const done = transactionDone(tx);
      const current = (await requestToPromise(tx.objectStore("runs").get(runId))) as RunRecord | undefined;
      if (!current) {
        throw new Error("探索レコードが見つかりません");
      }
      const next = normalizeRunRecord({ ...current, ...patch });
      tx.objectStore("runs").put(next);
      await done;
      return next;
    },

    async saveBatch(runId, solutionIds) {
      invalidateRanking();
      if (solutionIds.length === 0) {
        const run = await store.getRun(runId);
        return BigInt(run?.savedCount ?? "0");
      }
      const db = await open();
      const tx = db.transaction(["runs", "solutions"], "readwrite");
      const done = transactionDone(tx);
      const runStore = tx.objectStore("runs");
      const solutionStore = tx.objectStore("solutions");
      const run = (await requestToPromise(runStore.get(runId))) as RunRecord | undefined;
      if (!run) {
        throw new Error("探索レコードが見つかりません");
      }
      const normalized = normalizeRunRecord(run);
      let seq = BigInt(normalized.savedCount);
      for (const solutionId of solutionIds) {
        const record: StoredSolutionRecord = {
          key: `${runId}:${seqKey(seq)}`,
          runId,
          seq: seqKey(seq),
          solutionId,
        };
        solutionStore.put(record);
        seq += 1n;
      }
      normalized.savedCount = seq.toString();
      runStore.put(normalized);
      await done;
      return seq;
    },

    async getPage(runId, offset, limit, filter, ores = []) {
      const priorities = normalizeCategoryPriorities(filter.categoryPriorities);
      const db = await open();
      if (priorities.length === 0) {
        const tx = db.transaction(["runs", "solutions"], "readonly");
        const done = transactionDone(tx);
        const run = (await requestToPromise(tx.objectStore("runs").get(runId))) as RunRecord | undefined;
        const index = tx.objectStore("solutions").index("byRunSeq");
        const range = IDBKeyRange.bound([runId, seqKey(0n)], [runId, "\uffff"]);
        const items: StoredSolution[] = [];
        let skipped = 0;
        const savedCount = BigInt(run ? normalizeRunRecord(run).savedCount : "0");
        await new Promise<void>((resolve, reject) => {
          const request = index.openCursor(range);
          request.onerror = () => reject(request.error ?? new Error("cursor failed"));
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) {
              resolve();
              return;
            }
            const key = cursor.key as [string, string];
            if (key[0] !== runId) {
              resolve();
              return;
            }
            if (skipped < offset) {
              skipped += 1;
              cursor.continue();
              return;
            }
            if (items.length < limit) {
              items.push(hydrateSolution(cursor.value as StoredSolutionRecord, ores));
              cursor.continue();
              return;
            }
            resolve();
          };
        });
        await done;
        return { items, totalMatched: savedCount };
      }

      const signature = oreCategorySignature(ores);
      const priorityKey = priorities.join("\0");
      const lookup = categoryByOreId(ores);

      const readSavedAndMaybeScan = async (): Promise<{ savedCount: bigint; keys: string[] | null }> => {
        const tx = db.transaction(["runs", "solutions"], "readonly");
        const done = transactionDone(tx);
        const run = (await requestToPromise(tx.objectStore("runs").get(runId))) as RunRecord | undefined;
        const savedCount = BigInt(run ? normalizeRunRecord(run).savedCount : "0");
        if (
          rankingCache &&
          rankingCache.runId === runId &&
          rankingCache.savedCount === savedCount.toString() &&
          rankingCache.priorityKey === priorityKey &&
          rankingCache.oreSignature === signature
        ) {
          await done;
          return { savedCount, keys: rankingCache.keys };
        }
        const index = tx.objectStore("solutions").index("byRunSeq");
        const range = IDBKeyRange.bound([runId, seqKey(0n)], [runId, "\uffff"]);
        const rows: Array<{ key: string; seq: string; scores: number[] }> = [];
        await new Promise<void>((resolve, reject) => {
          const request = index.openCursor(range);
          request.onerror = () => reject(request.error ?? new Error("cursor failed"));
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) {
              resolve();
              return;
            }
            const key = cursor.key as [string, string];
            if (key[0] !== runId) {
              resolve();
              return;
            }
            const value = cursor.value as StoredSolutionRecord;
            const counts = countCategoryPiecesFromRecord(value, lookup);
            rows.push({
              key: value.key,
              seq: value.seq,
              scores: priorities.map((category) => counts[category] ?? 0),
            });
            cursor.continue();
          };
        });
        await done;
        rows.sort((a, b) => compareRank(a.scores, a.seq, b.scores, b.seq));
        rankingCache = {
          runId,
          savedCount: savedCount.toString(),
          priorityKey,
          oreSignature: signature,
          keys: rows.map((row) => row.key),
        };
        return { savedCount, keys: rankingCache.keys };
      };

      const { savedCount, keys } = await readSavedAndMaybeScan();
      const pageKeys = (keys ?? []).slice(offset, offset + limit);
      const items = await hydrateByKeys(pageKeys, ores);
      return { items, totalMatched: savedCount };
    },

    async deleteAll() {
      invalidateRanking();
      const db = await open();
      const tx = db.transaction(["runs", "solutions"], "readwrite");
      const done = transactionDone(tx);
      tx.objectStore("runs").clear();
      tx.objectStore("solutions").clear();
      await done;
    },

    close() {
      invalidateRanking();
      opened?.close();
      opened = null;
      dbPromise = null;
    },
  };

  return store;
}
