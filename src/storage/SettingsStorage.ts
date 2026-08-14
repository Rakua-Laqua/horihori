import { BOARD_SNAPSHOT_KEY, DEFAULT_RETENTION_CAP, normalizeRequiredCategories, SETTINGS_KEY } from "../constants";
import { deserializeBoard, serializeBoard } from "../model/board";
import type { Board, RetentionMode, SolutionFilter } from "../model/types";
import { emptyFilter } from "./SolutionStore";

export interface PersistedSettings {
  board: { width: number; height: number; cells: number[] };
  selectedOreIds: string[];
  unlimited: boolean;
  limits: Record<string, number>;
  workerCount: number;
  filter: SolutionFilter;
  requiredCategories: string[];
  retentionCap: number;
  retentionMode: RetentionMode;
}

export function loadSettings(): PersistedSettings | null {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedSettings>;
    return {
      board: parsed.board as PersistedSettings["board"],
      selectedOreIds: parsed.selectedOreIds ?? [],
      unlimited: parsed.unlimited ?? true,
      limits: parsed.limits ?? {},
      workerCount: parsed.workerCount ?? 1,
      filter: parsed.filter ?? emptyFilter(),
      requiredCategories: normalizeRequiredCategories(parsed.requiredCategories),
      retentionCap: parsed.retentionCap == null ? DEFAULT_RETENTION_CAP : parsed.retentionCap,
      retentionMode: parsed.retentionMode === "count" ? "count" : "stop",
    };
  } catch {
    return null;
  }
}

export function saveSettings(settings: PersistedSettings): void {
  localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({
      ...settings,
      requiredCategories: normalizeRequiredCategories(settings.requiredCategories),
    }),
  );
}

export function saveBoardSnapshot(board: Board): void {
  localStorage.setItem(BOARD_SNAPSHOT_KEY, JSON.stringify(serializeBoard(board)));
}

export function loadBoardSnapshot(): Board | null {
  try {
    const raw = localStorage.getItem(BOARD_SNAPSHOT_KEY);
    if (!raw) return null;
    return deserializeBoard(JSON.parse(raw) as { width: number; height: number; cells: number[] });
  } catch {
    return null;
  }
}

export function defaultFilter(): SolutionFilter {
  return emptyFilter();
}
