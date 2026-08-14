import type { RetentionMode, SearchStatus } from "../model/types";
import type { Board, Ore } from "../model/types";

export type WorkerInMessage =
  | {
      type: "start";
      payload: WorkerStartPayload;
    }
  | { type: "cancel" }
  | { type: "ack" }
  | { type: "count-only" };

export interface WorkerStartPayload {
  board: { width: number; height: number; cells: number[] };
  ores: Ore[];
  limits: Record<string, number> | null;
  partitionIndex: number;
  partitionCount: number;
  batchSize: number;
  requiredCategories: string[];
}

export type WorkerOutMessage =
  | { type: "batch"; solutionIds: string[]; found: string; nodes: string }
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
  requiredCategories?: string[];
  retentionCap?: number;
  retentionMode?: RetentionMode;
}

export interface BackendHandlers {
  onBatch: (solutionIds: string[]) => Promise<void>;
  onProgress: (payload: { found: bigint; nodes: bigint; workerId: number }) => void;
  onWorkerDone: (payload: {
    found: bigint;
    nodes: bigint;
    workerId: number;
    status: "completed" | "cancelled";
  }) => void;
  onWorkerError: (message: string, workerId: number) => void;
}

export interface SearchBackend {
  start(args: { job: SearchJob; workerCount: number; handlers: BackendHandlers }): {
    cancel: () => void;
    terminate: () => void;
    countOnly: () => void;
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
  requiredCategories: string[];
  retentionCap: number;
  retentionMode: RetentionMode;
}
