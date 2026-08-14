import { DEFAULT_BOARD_SIZE } from "../constants";
import type { Board, CellValue } from "./types";

export const EMPTY: CellValue = 0;
export const TARGET: CellValue = 1;

export function createBoard(
  width = DEFAULT_BOARD_SIZE,
  height = DEFAULT_BOARD_SIZE,
  fill: CellValue = EMPTY,
): Board {
  return { width, height, cells: new Uint8Array(width * height).fill(fill) };
}

export function cloneBoard(board: Board): Board {
  return { width: board.width, height: board.height, cells: board.cells.slice() };
}

export function cellAt(board: Board, x: number, y: number): CellValue {
  return board.cells[y * board.width + x] as CellValue;
}

export function toggleCell(board: Board, x: number, y: number): Board {
  const next = cloneBoard(board);
  const i = y * board.width + x;
  next.cells[i] = next.cells[i] === TARGET ? EMPTY : TARGET;
  return next;
}

export function fillAll(board: Board, value: CellValue): Board {
  return { width: board.width, height: board.height, cells: new Uint8Array(board.width * board.height).fill(value) };
}

export function countTargets(board: Board): number {
  let n = 0;
  for (let i = 0; i < board.cells.length; i++) {
    if (board.cells[i] === TARGET) n += 1;
  }
  return n;
}

export function serializeBoard(board: Board): { width: number; height: number; cells: number[] } {
  return { width: board.width, height: board.height, cells: Array.from(board.cells) };
}

export function deserializeBoard(data: { width: number; height: number; cells: number[] }): Board {
  return {
    width: data.width,
    height: data.height,
    cells: Uint8Array.from(data.cells),
  };
}

export function boardsEqual(a: Board, b: Board): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  for (let i = 0; i < a.cells.length; i++) {
    if (a.cells[i] !== b.cells[i]) return false;
  }
  return true;
}
