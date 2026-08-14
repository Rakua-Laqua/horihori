import type { CompactSolution, SearchStatus } from "../model/types";
import type { Board, Ore } from "../model/types";

export type WorkerInMessage =
  | {
      type: "start";
      payload: WorkerStartPayload;
    }
  | { type: "cancel" }
  | { type: "ack" };

export interface WorkerStartPayload {
  board: { width: number; height: number; cells: number[] };
  ores: Ore[];
  limits: Record<string, number> | null;
  partitionIndex: number;
  partitionCount: number;
  batchSize: number;
}

export type WorkerOutMessage =
  | { type: "batch"; solutions: CompactSolution[] }
  | { type: "progress"; found: string; nodes: string }
  | { type: "done"; found: string; nodes: string }
  | { type: "cancelled"; found: string; nodes: string }
  | { type: "error"; message: string };

export interface SearchJob {
  board: Board;
  ores: Ore[];
  limits: Record<string, number> | null;
  batchSize: number;
  masterVersion: string;
  conditionHash: string;
}

export interface BackendHandlers {
  onBatch: (solutions: CompactSolution[]) => Promise<void>;
  onProgress: (payload: { found: bigint; nodes: bigint; workerId: number }) => void;
  onWorkerDone: (payload: { nodes: bigint; workerId: number; status: "completed" | "cancelled" }) => void;
  onWorkerError: (message: string, workerId: number) => void;
}

export interface SearchBackend {
  start(args: { job: SearchJob; workerCount: number; handlers: BackendHandlers }): {
    cancel: () => void;
    terminate: () => void;
  };
}

export interface SessionSnapshot {
  runId: string | null;
  status: SearchStatus | "idle";
  foundCount: bigint;
  savedCount: bigint;
  nodeCount: bigint;
  workerCount: number;
  startedAt: number | null;
  elapsedMs: number;
  errorMessage: string | null;
  interruptReason: string | null;
}
