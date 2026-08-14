import { serializeBoard } from "../model/board";
import type { BackendHandlers, SearchBackend, SearchJob, WorkerInMessage, WorkerOutMessage } from "./messages";

export class WorkerPool implements SearchBackend {
  start(args: { job: SearchJob; workerCount: number; handlers: BackendHandlers }): {
    cancel: () => void;
    terminate: () => void;
    countOnly: () => void;
  } {
    const count = Math.max(1, args.workerCount);
    const workers: Worker[] = [];
    const finished = new Set<number>();

    const finish = (
      workerId: number,
      found: bigint,
      nodes: bigint,
      status: "completed" | "cancelled",
    ): void => {
      if (finished.has(workerId)) return;
      finished.add(workerId);
      args.handlers.onWorkerDone({ found, nodes, workerId, status });
    };

    for (let i = 0; i < count; i++) {
      const worker = new Worker(new URL("./solver.worker.ts", import.meta.url), { type: "module" });
      const workerId = i;
      worker.onmessage = (event: MessageEvent<WorkerOutMessage>) => {
        const message = event.data;
        if (message.type === "batch") {
          args.handlers.onProgress({
            found: BigInt(message.found),
            nodes: BigInt(message.nodes),
            workerId,
          });
          void args.handlers.onBatch(message.solutionIds).then(
            () => {
              worker.postMessage({ type: "ack" } satisfies WorkerInMessage);
            },
            () => {
              worker.postMessage({ type: "cancel" } satisfies WorkerInMessage);
            },
          );
          return;
        }
        if (message.type === "progress") {
          args.handlers.onProgress({
            found: BigInt(message.found),
            nodes: BigInt(message.nodes),
            workerId,
          });
          return;
        }
        if (message.type === "done") {
          finish(workerId, BigInt(message.found), BigInt(message.nodes), "completed");
          return;
        }
        if (message.type === "cancelled") {
          finish(workerId, BigInt(message.found), BigInt(message.nodes), "cancelled");
          return;
        }
        if (message.type === "error") {
          args.handlers.onWorkerError(message.message, workerId);
          finish(workerId, 0n, 0n, "cancelled");
        }
      };
      worker.onerror = (event) => {
        args.handlers.onWorkerError(event.message || "Workerが異常終了しました", workerId);
        finish(workerId, 0n, 0n, "cancelled");
      };
      worker.postMessage({
        type: "start",
        payload: {
          board: serializeBoard(args.job.board),
          ores: args.job.ores,
          limits: args.job.limits,
          partitionIndex: i,
          partitionCount: count,
          batchSize: args.job.batchSize,
          requiredCategories: [...(args.job.requiredCategories ?? [])],
        },
      } satisfies WorkerInMessage);
      workers.push(worker);
    }

    return {
      cancel: () => {
        for (const worker of workers) {
          worker.postMessage({ type: "cancel" } satisfies WorkerInMessage);
        }
      },
      countOnly: () => {
        for (const worker of workers) {
          worker.postMessage({ type: "count-only" } satisfies WorkerInMessage);
        }
      },
      terminate: () => {
        for (const worker of workers) worker.terminate();
      },
    };
  }
}
