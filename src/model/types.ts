export type CellValue = 0 | 1;

export interface Board {
  width: number;
  height: number;
  cells: Uint8Array;
}

export interface Ore {
  id: string;
  name: string;
  canonicalName: string;
  aliases: string[];
  category: string;
  cells: Array<[number, number]>;
  allowMirror: boolean;
  source: string;
  verifiedAt: string;
  gameVersion: string;
}

export interface OreMaster {
  masterVersion: string;
  gameVersion: string;
  ores: Ore[];
}

export interface CompactPlacement {
  oreId: string;
  mirrored: boolean;
  cells: Array<[number, number]>;
}

export interface CompactSolution {
  id: string;
  placements: CompactPlacement[];
  usage: Record<string, number>;
  pieceCount: number;
  categories: string[];
}

export type SearchStatus = "running" | "completed" | "cancelled" | "failed";

export type RetentionMode = "stop" | "count";

export interface SolutionFilter {
  includeOreIds: string[];
  excludeOreIds: string[];
  category: string;
  pieceCount: number | null;
  oreCountId: string;
  oreCountValue: number | null;
}

export interface RunRecord {
  id: string;
  schemaVersion: number;
  masterVersion: string;
  conditionHash: string;
  status: SearchStatus;
  foundCount: string;
  savedCount: string;
  nodeCount: string;
  workerCount: number;
  startedAt: number;
  endedAt: number | null;
  errorMessage: string | null;
  interruptReason: string | null;
  requiredCategories: string[];
  retentionCap: number;
  retentionMode: RetentionMode;
}

export interface StoredSolution {
  key: string;
  runId: string;
  seq: string;
  solutionId: string;
  placements: CompactPlacement[];
  usage: Record<string, number>;
  pieceCount: number;
  categories: string[];
}
