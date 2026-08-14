import { BOARD_SNAPSHOT_KEY, SETTINGS_KEY } from "../constants";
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
}

export function loadSettings(): PersistedSettings | null {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PersistedSettings;
  } catch {
    return null;
  }
}

export function saveSettings(settings: PersistedSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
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
