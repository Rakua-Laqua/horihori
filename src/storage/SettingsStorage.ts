import { BOARD_SNAPSHOT_KEY, normalizeCategoryPriorities, SETTINGS_KEY } from "../constants";
import { deserializeBoard, serializeBoard } from "../model/board";
import type { Board, SolutionFilter } from "../model/types";
import { emptyFilter } from "./SolutionStore";

export interface PersistedSettings {
  board: { width: number; height: number; cells: number[] };
  selectedOreIds: string[];
  unlimited: boolean;
  limits: Record<string, number>;
  workerCount: number;
  filter: SolutionFilter;
  requiredCategories: string[];
}

function readFilter(raw: unknown): SolutionFilter {
  if (!raw || typeof raw !== "object") return emptyFilter();
  const categoryPriorities = (raw as { categoryPriorities?: unknown }).categoryPriorities;
  if (!Array.isArray(categoryPriorities)) return emptyFilter();
  return { categoryPriorities: normalizeCategoryPriorities(categoryPriorities) };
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
      filter: readFilter(parsed.filter),
      requiredCategories: normalizeCategoryPriorities(parsed.requiredCategories),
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
      requiredCategories: normalizeCategoryPriorities(settings.requiredCategories),
      filter: {
        categoryPriorities: normalizeCategoryPriorities(settings.filter?.categoryPriorities),
      },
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
