import { DEFAULT_BATCH_SIZE, normalizeRequiredCategories } from "../constants";
import type { SearchStatus } from "../model/types";
import { isQuotaError, type SolutionStore } from "../storage/SolutionStore";
import type { SearchBackend, SearchJob, SessionSnapshot } from "./messages";

export interface SessionListener {
  (snapshot: SessionSnapshot): void;
}

export class SearchSession {
  private runId: string | null = null;
  private status: SearchStatus | "idle" = "idle";
  private foundCount = 0n;
  private savedCount = 0n;
  private nodeCount = 0n;
  private workerFound = new Map<number, bigint>();
  private workerNodes = new Map<number, bigint>();
  private workerCount = 0;
  private startedAt: number | null = null;
  private errorMessage: string | null = null;
  private interruptReason: string | null = null;
  private requiredCategories: string[] = [];
  private pendingSaves = 0;
  private activeWorkers = 0;
  private finishCalled = false;
  private terminal: SearchStatus | null = null;
  private handle: { cancel: () => void; terminate: () => void } | null = null;
  private saveChain: Promise<void> = Promise.resolve();
  private listeners = new Set<SessionListener>();

  constructor(
    private readonly store: SolutionStore,
    private readonly backend: SearchBackend,
  ) {}

  subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  snapshot(): SessionSnapshot {
    return {
      runId: this.runId,
      status: this.status,
      foundCount: this.foundCount,
      savedCount: this.savedCount,
      nodeCount: this.nodeCount,
      workerCount: this.workerCount,
      startedAt: this.startedAt,
      elapsedMs: this.startedAt ? Date.now() - this.startedAt : 0,
      errorMessage: this.errorMessage,
      interruptReason: this.interruptReason,
      requiredCategories: this.requiredCategories.slice(),
    };
  }

  async restoreFromStore(): Promise<SessionSnapshot> {
    try {
      const recovered = await this.store.recoverInterrupted();
      const latest = await this.store.getLatestRun();
      if (!latest) {
        this.runId = null;
        this.status = "idle";
        this.resetCounts();
        this.workerCount = 0;
        this.startedAt = null;
        this.emit();
        return this.snapshot();
      }
      this.runId = latest.id;
      this.status = latest.status;
      this.foundCount = BigInt(latest.foundCount);
      this.savedCount = BigInt(latest.savedCount);
      this.nodeCount = BigInt(latest.nodeCount);
      this.workerCount = latest.workerCount;
      this.startedAt = latest.startedAt;
      this.errorMessage = latest.errorMessage;
      this.interruptReason = latest.interruptReason;
      this.requiredCategories = normalizeRequiredCategories(latest.requiredCategories).slice();
      if (recovered.some((run) => run.id === latest.id)) {
        this.status = "failed";
        this.interruptReason = "interrupted";
        this.errorMessage = "前回の探索は未完了";
      }
      this.emit();
      return this.snapshot();
    } catch (error) {
      const message = error instanceof Error ? error.message : "探索結果の読み込みに失敗しました。";
      this.resetCounts();
      this.runId = null;
      this.status = "failed";
      this.interruptReason = "idb";
      this.errorMessage = message;
      this.workerCount = 0;
      this.startedAt = null;
      this.emit();
      return this.snapshot();
    }
  }

  async start(job: SearchJob, workerCount: number): Promise<void> {
    if (this.status === "running") {
      this.cancel();
      await this.waitUntilIdle();
    }
    try {
      await this.store.deleteAll();
      this.resetCounts();
      this.workerCount = Math.max(1, workerCount);
      this.activeWorkers = 0;
      this.terminal = null;
      this.finishCalled = false;
      this.startedAt = Date.now();
      this.requiredCategories = normalizeRequiredCategories(job.requiredCategories).slice();
      const run = await this.store.createRun({
        masterVersion: job.masterVersion,
        conditionHash: job.conditionHash,
        workerCount: this.workerCount,
        requiredCategories: this.requiredCategories.slice(),
      });
      this.runId = run.id;
    } catch (error) {
      const message = error instanceof Error ? error.message : "探索の開始に失敗しました。";
      this.status = "failed";
      this.interruptReason = "idb";
      this.errorMessage = message;
      this.activeWorkers = 0;
      this.handle?.terminate();
      this.handle = null;
      this.emit();
      throw error;
    }

    try {
      this.activeWorkers = this.workerCount;
      this.handle = this.backend.start({
        job: {
          ...job,
          batchSize: job.batchSize || DEFAULT_BATCH_SIZE,
          requiredCategories: this.requiredCategories.slice(),
        },
        workerCount: this.workerCount,
        handlers: {
          onBatch: (solutionIds) => this.enqueueSave(solutionIds),
          onProgress: ({ found, nodes, workerId }) => {
            this.applyFound(workerId, found);
            this.workerNodes.set(workerId, nodes);
            this.nodeCount = this.sumNodes();
            this.emit();
          },
          onWorkerDone: ({ found, nodes, workerId }) => {
            this.applyFound(workerId, found);
            this.workerNodes.set(workerId, nodes);
            this.nodeCount = this.sumNodes();
            this.activeWorkers = Math.max(0, this.activeWorkers - 1);
            void this.maybeFinish();
          },
          onWorkerError: (message) => {
            this.fail("failed", message, "worker");
            this.handle?.cancel();
          },
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "探索Workerの開始に失敗しました。";
      this.status = "failed";
      this.interruptReason = "worker";
      this.errorMessage = message;
      this.activeWorkers = 0;
      this.handle = null;
      if (this.runId) {
        try {
          await this.store.updateRun(this.runId, {
            status: "failed",
            endedAt: Date.now(),
            interruptReason: "worker",
            errorMessage: message,
          });
        } catch {
          // best-effort
        }
      }
      this.emit();
      throw error;
    }

    this.status = "running";
    this.emit();
  }

  cancel(): void {
    if (this.status !== "running") return;
    if (!this.terminal) this.terminal = "cancelled";
    this.handle?.cancel();
    this.emit();
  }

  private fail(status: SearchStatus, message: string, reason: string): void {
    if (this.terminal === "failed") return;
    this.terminal = status;
    this.errorMessage = message;
    this.interruptReason = reason;
  }

  private applyFound(workerId: number, found: bigint): void {
    this.workerFound.set(workerId, found);
    let total = 0n;
    for (const value of this.workerFound.values()) total += value;
    this.foundCount = total < this.savedCount ? this.savedCount : total;
  }

  private enqueueSave(solutionIds: string[]): Promise<void> {
    this.pendingSaves += 1;
    this.emit();
    const task = this.saveChain.then(() => this.saveBatch(solutionIds));
    this.saveChain = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  private async saveBatch(solutionIds: string[]): Promise<void> {
    if (!this.runId || this.terminal === "failed") {
      this.pendingSaves -= 1;
      await this.maybeFinish();
      throw new Error("save skipped");
    }
    try {
      const saved = await this.store.saveBatch(this.runId, solutionIds);
      this.savedCount = saved;
      if (this.foundCount < this.savedCount) this.foundCount = this.savedCount;
      await this.store.updateRun(this.runId, {
        foundCount: this.foundCount.toString(),
        savedCount: this.savedCount.toString(),
        nodeCount: this.nodeCount.toString(),
      });
    } catch (error) {
      if (isQuotaError(error)) {
        this.fail(
          "failed",
          "保存容量が不足したため探索を停止しました。",
          "quota",
        );
      } else {
        const message = error instanceof Error ? error.message : "探索結果の保存に失敗しました。";
        this.fail("failed", message, "idb");
      }
      this.handle?.cancel();
      throw error;
    } finally {
      this.pendingSaves -= 1;
      this.emit();
      await this.maybeFinish();
    }
  }

  private async maybeFinish(): Promise<void> {
    if (this.activeWorkers > 0 || this.pendingSaves > 0 || this.finishCalled) {
      this.emit();
      return;
    }
    if (this.status !== "running") return;
    this.finishCalled = true;
    const nextStatus: SearchStatus = this.terminal ?? "completed";
    try {
      if (this.runId) {
        await this.store.updateRun(this.runId, {
          status: nextStatus,
          foundCount: this.foundCount.toString(),
          savedCount: this.savedCount.toString(),
          nodeCount: this.nodeCount.toString(),
          endedAt: Date.now(),
          errorMessage: this.errorMessage,
          interruptReason: this.interruptReason,
        });
      }
      this.status = nextStatus;
    } catch (error) {
      const message = error instanceof Error ? error.message : "探索状態の保存に失敗しました。";
      this.status = "failed";
      this.interruptReason = "idb";
      this.errorMessage = message;
      if (this.runId) {
        try {
          await this.store.updateRun(this.runId, {
            status: "failed",
            foundCount: this.foundCount.toString(),
            savedCount: this.savedCount.toString(),
            nodeCount: this.nodeCount.toString(),
            endedAt: Date.now(),
            errorMessage: this.errorMessage,
            interruptReason: "idb",
          });
        } catch {
          // best-effort
        }
      }
    } finally {
      this.handle?.terminate();
      this.handle = null;
      this.emit();
    }
  }

  private sumNodes(): bigint {
    let total = 0n;
    for (const value of this.workerNodes.values()) total += value;
    return total;
  }

  private resetCounts(): void {
    this.foundCount = 0n;
    this.savedCount = 0n;
    this.nodeCount = 0n;
    this.workerFound = new Map();
    this.workerNodes = new Map();
    this.pendingSaves = 0;
    this.errorMessage = null;
    this.interruptReason = null;
    this.requiredCategories = [];
  }

  private emit(): void {
    const snap = this.snapshot();
    for (const listener of this.listeners) listener(snap);
  }

  private waitUntilIdle(): Promise<void> {
    if (this.status !== "running") return Promise.resolve();
    return new Promise((resolve) => {
      const unsub = this.subscribe((snap) => {
        if (snap.status !== "running") {
          unsub();
          resolve();
        }
      });
    });
  }
}
