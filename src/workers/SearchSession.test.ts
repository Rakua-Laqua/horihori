import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { artBoard, orichalcum, pearl } from "../test/helpers";
import type { CompactSolution } from "../model/types";
import { createSolutionStore, isQuotaError, type SolutionStore } from "../storage/SolutionStore";
import type { SearchBackend, SearchJob, SessionSnapshot } from "./messages";
import { SearchSession } from "./SearchSession";

function dummy(index: number, oreId = "pearl"): CompactSolution {
  return {
    id: `id-${index}`,
    placements: [{ oreId, mirrored: false, cells: [[0, 0]] }],
    usage: { [oreId]: 1 },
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

function waitFor(session: SearchSession, predicate: (snapshot: SessionSnapshot) => boolean): Promise<SessionSnapshot> {
  return new Promise((resolve) => {
    const unsub = session.subscribe((snapshot) => {
      if (predicate(snapshot)) {
        unsub();
        resolve(snapshot);
      }
    });
  });
}

function job(): SearchJob {
  return {
    board: artBoard(["##", "##"]),
    ores: [pearl, orichalcum],
    limits: null,
    batchSize: 2,
    masterVersion: "1.0.0",
    conditionHash: "test",
  };
}

class ScriptedBackend implements SearchBackend {
  constructor(private readonly batches: CompactSolution[][]) {}

  start(args: Parameters<SearchBackend["start"]>[0]): { cancel: () => void; terminate: () => void } {
    let cancelled = false;
    queueMicrotask(() => {
      void (async () => {
        for (const batch of this.batches) {
          if (cancelled) break;
          try {
            await args.handlers.onBatch(batch);
          } catch {
            break;
          }
        }
        args.handlers.onWorkerDone({
          nodes: 4n,
          workerId: 0,
          status: cancelled ? "cancelled" : "completed",
        });
      })();
    });
    return {
      cancel: () => {
        cancelled = true;
      },
      terminate: () => undefined,
    };
  }
}

describe("SearchSession", () => {
  const opened: Array<{ store: SolutionStore; name: string }> = [];

  function openStore(): SolutionStore {
    const name = `horihori-session-${crypto.randomUUID()}`;
    const store = createSolutionStore(indexedDB, name);
    opened.push({ store, name });
    return store;
  }

  beforeEach(() => {
    opened.length = 0;
  });

  afterEach(async () => {
    for (const item of opened) item.store.close();
    for (const item of opened) await deleteDb(item.name);
  });

  it("保存容量不足では探索未完了になり全配置扱いにしない", async () => {
    const inner = openStore();
    let calls = 0;
    const store: SolutionStore = {
      ...inner,
      async saveBatch(runId, solutions) {
        calls += 1;
        if (calls >= 2) {
          const error = new Error("The quota has been exceeded.");
          error.name = "QuotaExceededError";
          throw error;
        }
        return inner.saveBatch(runId, solutions);
      },
    };
    const session = new SearchSession(
      store,
      new ScriptedBackend([[dummy(0), dummy(1)], [dummy(2), dummy(3), dummy(4)]]),
    );
    const finished = waitFor(session, (snapshot) => snapshot.status === "failed");
    await session.start(job(), 1);
    const snapshot = await finished;
    expect(snapshot.status).toBe("failed");
    expect(snapshot.status).not.toBe("completed");
    expect(snapshot.interruptReason).toBe("quota");
    expect(snapshot.errorMessage).toContain("保存容量が不足");
    expect(snapshot.savedCount).toBe(2n);
    expect(snapshot.foundCount >= snapshot.savedCount).toBe(true);
    expect(isQuotaError(Object.assign(new Error("q"), { name: "QuotaExceededError" }))).toBe(true);
  });

  it("起動時にrunningの前回探索を未完了と表示する", async () => {
    const store = openStore();
    await store.createRun({ masterVersion: "1.0.0", conditionHash: "x", workerCount: 2 });
    const session = new SearchSession(store, new ScriptedBackend([]));
    const snapshot = await session.restoreFromStore();
    expect(snapshot.status).toBe("failed");
    expect(snapshot.interruptReason).toBe("interrupted");
    expect(snapshot.errorMessage).toBe("前回の探索は未完了");
  });

  it("createRun失敗時はrunning/completedにせず未完了にする", async () => {
    const inner = openStore();
    const store: SolutionStore = {
      ...inner,
      createRun: async () => {
        throw new Error("create failed");
      },
    };
    const session = new SearchSession(store, new ScriptedBackend([]));
    const finished = waitFor(session, (snapshot) => snapshot.status === "failed");
    await expect(session.start(job(), 1)).rejects.toThrow("create failed");
    const snapshot = await finished;
    expect(snapshot.status).toBe("failed");
    expect(snapshot.status).not.toBe("running");
    expect(snapshot.status).not.toBe("completed");
    expect(snapshot.interruptReason).toBe("idb");
    expect(snapshot.errorMessage).toBe("create failed");
  });

  it("完了レコードの永続化失敗では全配置扱いにしない", async () => {
    const inner = openStore();
    const store: SolutionStore = {
      ...inner,
      async updateRun(runId, patch) {
        if (patch.status === "completed") {
          throw new Error("final persist failed");
        }
        return inner.updateRun(runId, patch);
      },
    };
    const session = new SearchSession(store, new ScriptedBackend([[dummy(0)]]));
    const finished = waitFor(session, (snapshot) => snapshot.status === "failed");
    await session.start(job(), 1);
    const snapshot = await finished;
    expect(snapshot.status).toBe("failed");
    expect(snapshot.status).not.toBe("completed");
    expect(snapshot.interruptReason).toBe("idb");
    expect(snapshot.errorMessage).toBe("final persist failed");
  });

  it("backend.startの同期失敗はworker理由で未完了にする", async () => {
    const store = openStore();
    const backend: SearchBackend = {
      start() {
        throw new Error("worker boot failed");
      },
    };
    const session = new SearchSession(store, backend);
    await expect(session.start(job(), 2)).rejects.toThrow("worker boot failed");
    const snapshot = session.snapshot();
    expect(snapshot.status).toBe("failed");
    expect(snapshot.status).not.toBe("running");
    expect(snapshot.status).not.toBe("completed");
    expect(snapshot.interruptReason).toBe("worker");
    expect(snapshot.errorMessage).toBe("worker boot failed");
    expect(snapshot.workerCount).toBe(2);
    const run = await store.getLatestRun();
    expect(run?.status).toBe("failed");
    expect(run?.interruptReason).toBe("worker");
    expect(run?.errorMessage).toBe("worker boot failed");
  });

  it("起動時のIndexedDB読込失敗を未処理rejectionにせず未完了にする", async () => {
    const inner = openStore();
    const store: SolutionStore = {
      ...inner,
      recoverInterrupted: async () => {
        throw new Error("idb read failed");
      },
    };
    const session = new SearchSession(store, new ScriptedBackend([]));
    const snapshot = await session.restoreFromStore();
    expect(snapshot.status).toBe("failed");
    expect(snapshot.interruptReason).toBe("idb");
    expect(snapshot.errorMessage).toBe("idb read failed");
    expect(snapshot.runId).toBe(null);
    expect(snapshot.workerCount).toBe(0);
    expect(snapshot.startedAt).toBe(null);
    expect(snapshot.foundCount).toBe(0n);
  });
});
