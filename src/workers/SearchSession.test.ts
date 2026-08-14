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

  start(args: Parameters<SearchBackend["start"]>[0]): {
    cancel: () => void;
    terminate: () => void;
    countOnly: () => void;
  } {
    let cancelled = false;
    let countOnly = false;
    queueMicrotask(() => {
      void (async () => {
        let found = 0n;
        for (const batch of this.batches) {
          if (cancelled || countOnly) break;
          found += BigInt(batch.length);
          args.handlers.onProgress({ found, nodes: 4n, workerId: 0 });
          try {
            await args.handlers.onBatch(batch.map((item) => item.id));
          } catch {
            break;
          }
        }
        args.handlers.onWorkerDone({
          found,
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
      countOnly: () => {
        countOnly = true;
      },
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

  it("複数Workerの保持件数は大域上限を超えずstopはretention-capで止める", async () => {
    const store = openStore();
    const left = Array.from({ length: 8 }, (_, index) => dummy(index));
    const right = Array.from({ length: 8 }, (_, index) => dummy(index + 20));
    const backend: SearchBackend = {
      start(args) {
        let cancelled = false;
        queueMicrotask(() => {
          void (async () => {
            const run = async (batch: CompactSolution[], workerId: number) => {
              args.handlers.onProgress({ found: BigInt(batch.length), nodes: 3n, workerId });
              try {
                await args.handlers.onBatch(batch.map((item) => item.id));
              } catch {
                // ignore
              }
              args.handlers.onWorkerDone({
                found: BigInt(batch.length),
                nodes: 3n,
                workerId,
                status: cancelled ? "cancelled" : "completed",
              });
            };
            await Promise.all([run(left, 0), run(right, 1)]);
          })();
        });
        return {
          cancel: () => {
            cancelled = true;
          },
          terminate: () => undefined,
          countOnly: () => undefined,
        };
      },
    };
    const session = new SearchSession(store, backend);
    const finished = waitFor(session, (snapshot) => snapshot.status !== "running" && snapshot.status !== "idle");
    await session.start({ ...job(), retentionCap: 5, retentionMode: "stop" }, 2);
    const snapshot = await finished;
    expect(snapshot.status).toBe("cancelled");
    expect(snapshot.interruptReason).toBe("retention-cap");
    expect(snapshot.savedCount).toBe(5n);
    expect(snapshot.foundCount >= snapshot.savedCount).toBe(true);
    const page = await store.getPage(snapshot.runId!, 0, 20, { includeOreIds: [], excludeOreIds: [], category: "", pieceCount: null, oreCountId: "", oreCountValue: null });
    expect(page.totalMatched).toBe(5n);
  });

  it("countモードは上限後も一致数を完走し保持数は超えない", async () => {
    const store = openStore();
    const ids = Array.from({ length: 4 }, (_, index) => dummy(index).id);
    const backend: SearchBackend = {
      start(args) {
        let cancelled = false;
        let countOnly = false;
        let countOnlyCalls = 0;
        queueMicrotask(() => {
          void (async () => {
            args.handlers.onProgress({ found: 4n, nodes: 6n, workerId: 0 });
            try {
              await args.handlers.onBatch(ids);
            } catch {
              // ignore
            }
            if (!cancelled) {
              args.handlers.onProgress({ found: 12n, nodes: 9n, workerId: 0 });
              args.handlers.onWorkerDone({ found: 12n, nodes: 9n, workerId: 0, status: "completed" });
            } else {
              args.handlers.onWorkerDone({ found: 12n, nodes: 9n, workerId: 0, status: "cancelled" });
            }
          })();
        });
        return {
          cancel: () => {
            cancelled = true;
          },
          terminate: () => undefined,
          countOnly: () => {
            countOnly = true;
            countOnlyCalls += 1;
            void countOnly;
          },
        };
      },
    };
    const session = new SearchSession(store, backend);
    const finished = waitFor(session, (snapshot) => snapshot.status === "completed");
    await session.start({ ...job(), retentionCap: 2, retentionMode: "count" }, 1);
    const snapshot = await finished;
    expect(snapshot.status).toBe("completed");
    expect(snapshot.interruptReason).not.toBe("retention-cap");
    expect(snapshot.savedCount).toBe(2n);
    expect(snapshot.foundCount).toBe(12n);
  });

  it("foundCountはWorker絶対値の合計でbatch長を加算しない", async () => {
    const store = openStore();
    const backend: SearchBackend = {
      start(args) {
        queueMicrotask(() => {
          void (async () => {
            args.handlers.onProgress({ found: 10n, nodes: 4n, workerId: 0 });
            args.handlers.onProgress({ found: 7n, nodes: 5n, workerId: 1 });
            await args.handlers.onBatch([dummy(0).id, dummy(1).id]);
            args.handlers.onWorkerDone({ found: 10n, nodes: 4n, workerId: 0, status: "completed" });
            args.handlers.onWorkerDone({ found: 7n, nodes: 5n, workerId: 1, status: "completed" });
          })();
        });
        return {
          cancel: () => undefined,
          terminate: () => undefined,
          countOnly: () => undefined,
        };
      },
    };
    const session = new SearchSession(store, backend);
    const finished = waitFor(session, (snapshot) => snapshot.status === "completed");
    await session.start(job(), 2);
    const snapshot = await finished;
    expect(snapshot.foundCount).toBe(17n);
    expect(snapshot.savedCount).toBe(2n);
    expect(snapshot.nodeCount).toBe(9n);
  });

  it("requiredCategoriesは正規化して参照を共有せずbackend.startへ上書きする", async () => {
    const store = openStore();
    let received: SearchJob | undefined;
    const backend: SearchBackend = {
      start(args) {
        received = args.job;
        queueMicrotask(() => {
          args.handlers.onWorkerDone({ found: 0n, nodes: 1n, workerId: 0, status: "completed" });
        });
        return {
          cancel: () => undefined,
          terminate: () => undefined,
          countOnly: () => undefined,
        };
      },
    };
    const session = new SearchSession(store, backend);
    const finished = waitFor(session, (snapshot) => snapshot.status === "completed");
    const input = ["会心", "採掘", "採掘", "invalid"];
    await session.start({ ...job(), requiredCategories: input }, 1);
    const snapshot = await finished;
    expect(received?.requiredCategories).toEqual(["採掘", "会心"]);
    expect(received?.requiredCategories).not.toBe(input);
    expect(snapshot.requiredCategories).toEqual(["採掘", "会心"]);
    expect(snapshot.requiredCategories).not.toBe(received?.requiredCategories);
    expect("requiredOreId" in snapshot).toBe(false);
    snapshot.requiredCategories.push("破壊");
    expect(session.snapshot().requiredCategories).toEqual(["採掘", "会心"]);
    input.push("爆発");
    expect(session.snapshot().requiredCategories).toEqual(["採掘", "会心"]);
  });

  it("restoreのrequiredCategoriesは参照を共有しない", async () => {
    const store = openStore();
    await store.createRun({
      masterVersion: "1.0.0",
      conditionHash: "x",
      workerCount: 2,
      requiredCategories: ["会心", "採掘"],
    });
    const session = new SearchSession(store, new ScriptedBackend([]));
    const snapshot = await session.restoreFromStore();
    expect(snapshot.requiredCategories).toEqual(["採掘", "会心"]);
    snapshot.requiredCategories.push("破壊");
    expect(session.snapshot().requiredCategories).toEqual(["採掘", "会心"]);
  });
});
