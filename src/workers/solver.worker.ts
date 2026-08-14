import { DEFAULT_BATCH_SIZE } from "../constants";
import { prepareProblem, solvePartition } from "../solver/engine";
import type { WorkerInMessage, WorkerOutMessage, WorkerStartPayload } from "./messages";

const workerScope = self as unknown as {
  postMessage: (message: WorkerOutMessage) => void;
  addEventListener: (type: "message", listener: (event: MessageEvent<WorkerInMessage>) => void) => void;
};

let cancelled = false;
let retaining = true;
let ackWaiter: (() => void) | null = null;

function post(message: WorkerOutMessage): void {
  workerScope.postMessage(message);
}

function waitAck(): Promise<void> {
  return new Promise((resolve) => {
    ackWaiter = resolve;
  });
}

function resolveAck(): void {
  if (!ackWaiter) return;
  const resolve = ackWaiter;
  ackWaiter = null;
  resolve();
}

async function run(payload: WorkerStartPayload): Promise<void> {
  cancelled = false;
  retaining = true;
  try {
    const problem = prepareProblem({
      board: {
        width: payload.board.width,
        height: payload.board.height,
        cells: Uint8Array.from(payload.board.cells),
      },
      ores: payload.ores,
      limits: payload.limits,
    });
    const stats = await solvePartition(problem, payload.partitionIndex, payload.partitionCount, {
      batchSize: payload.batchSize || DEFAULT_BATCH_SIZE,
      requiredCategories: payload.requiredCategories,
      shouldStop: () => cancelled,
      shouldRetain: () => retaining,
      onProgress: (found, nodes) => {
        post({ type: "progress", found: found.toString(), nodes: nodes.toString() });
      },
      onBatch: async (solutions, found, nodes) => {
        if (!retaining) return;
        post({
          type: "batch",
          solutionIds: solutions.map((solution) => solution.id),
          found: found.toString(),
          nodes: nodes.toString(),
        });
        await waitAck();
      },
    });
    if (stats.status === "cancelled" || cancelled) {
      post({ type: "cancelled", found: stats.found.toString(), nodes: stats.nodes.toString() });
    } else {
      post({ type: "done", found: stats.found.toString(), nodes: stats.nodes.toString() });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "探索Workerで不明なエラーが発生しました";
    post({ type: "error", message });
  }
}

workerScope.addEventListener("message", (event) => {
  const message = event.data;
  if (message.type === "ack") {
    resolveAck();
    return;
  }
  if (message.type === "count-only") {
    retaining = false;
    resolveAck();
    return;
  }
  if (message.type === "cancel") {
    cancelled = true;
    resolveAck();
    return;
  }
  if (message.type === "start") {
    void run(message.payload);
  }
});
