import { SCHEMA_VERSION, SOLUTION_DB_NAME, SOLUTION_DB_VERSION } from "../constants";
import type { CompactSolution, RunRecord, SolutionFilter, StoredSolution } from "../model/types";

export interface CreateRunInput {
  masterVersion: string;
  conditionHash: string;
  workerCount: number;
}

export interface PageResult {
  items: StoredSolution[];
  totalMatched: bigint;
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
  saveBatch(runId: string, solutions: CompactSolution[]): Promise<bigint>;
  getPage(runId: string, offset: number, limit: number, filter: SolutionFilter): Promise<PageResult>;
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

export function matchesFilter(
  solution: Pick<StoredSolution, "usage" | "pieceCount" | "categories">,
  filter: SolutionFilter,
): boolean {
  for (const oreId of filter.includeOreIds) {
    if ((solution.usage[oreId] ?? 0) <= 0) return false;
  }
  for (const oreId of filter.excludeOreIds) {
    if ((solution.usage[oreId] ?? 0) > 0) return false;
  }
  if (filter.category && !solution.categories.includes(filter.category)) return false;
  if (filter.pieceCount !== null && solution.pieceCount !== filter.pieceCount) return false;
  if (filter.oreCountId && filter.oreCountValue !== null) {
    if ((solution.usage[filter.oreCountId] ?? 0) !== filter.oreCountValue) return false;
  }
  return true;
}

export function emptyFilter(): SolutionFilter {
  return {
    includeOreIds: [],
    excludeOreIds: [],
    category: "",
    pieceCount: null,
    oreCountId: "",
    oreCountValue: null,
  };
}

export function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String(error.name) : "";
  return name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED";
}

export function createSolutionStore(
  indexedDBImpl: IDBFactory = indexedDB,
  dbName: string = SOLUTION_DB_NAME,
): SolutionStore {
  let dbPromise: Promise<IDBDatabase> | null = null;
  let opened: IDBDatabase | null = null;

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

  const store: SolutionStore = {
    async recoverInterrupted() {
      const db = await open();
      const tx = db.transaction("runs", "readwrite");
      const done = transactionDone(tx);
      const runs = (await requestToPromise(tx.objectStore("runs").getAll())) as RunRecord[];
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
      return run ?? null;
    },

    async getLatestRun() {
      const db = await open();
      const tx = db.transaction("runs", "readonly");
      const done = transactionDone(tx);
      const runs = (await requestToPromise(tx.objectStore("runs").getAll())) as RunRecord[];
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
      const next = { ...current, ...patch };
      tx.objectStore("runs").put(next);
      await done;
      return next;
    },

    async saveBatch(runId, solutions) {
      if (solutions.length === 0) {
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
      let seq = BigInt(run.savedCount);
      for (const solution of solutions) {
        const record: StoredSolution = {
          key: `${runId}:${seqKey(seq)}`,
          runId,
          seq: seqKey(seq),
          solutionId: solution.id,
          placements: solution.placements,
          usage: solution.usage,
          pieceCount: solution.pieceCount,
          categories: solution.categories,
        };
        solutionStore.put(record);
        seq += 1n;
      }
      run.savedCount = seq.toString();
      runStore.put(run);
      await done;
      return seq;
    },

    async getPage(runId, offset, limit, filter) {
      const db = await open();
      const tx = db.transaction("solutions", "readonly");
      const done = transactionDone(tx);
      const index = tx.objectStore("solutions").index("byRunSeq");
      const range = IDBKeyRange.bound([runId, seqKey(0n)], [runId, "\uffff"]);
      const items: StoredSolution[] = [];
      let matched = 0n;
      let skipped = 0;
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
          const value = cursor.value as StoredSolution;
          if (matchesFilter(value, filter)) {
            if (skipped < offset) {
              skipped += 1;
            } else if (items.length < limit) {
              items.push(value);
            }
            matched += 1n;
          }
          cursor.continue();
        };
      });
      await done;
      return { items, totalMatched: matched };
    },

    async deleteAll() {
      const db = await open();
      const tx = db.transaction(["runs", "solutions"], "readwrite");
      const done = transactionDone(tx);
      tx.objectStore("runs").clear();
      tx.objectStore("solutions").clear();
      await done;
    },

    close() {
      opened?.close();
      opened = null;
      dbPromise = null;
    },
  };

  return store;
}
