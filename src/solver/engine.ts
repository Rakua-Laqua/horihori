import { normalizeRequiredCategories } from "../constants";
import { TARGET } from "../model/board";
import type { Board, Ore } from "../model/types";
import { canSumTo } from "./feasibility";
import { generateVariants } from "./geometry";

export interface SolveInput {
  board: Board;
  ores: Ore[];
  limits: Record<string, number> | null;
}

export interface PreparedPlacement {
  oreIndex: number;
  mirrored: boolean;
  mask: Uint32Array;
  cells: Uint16Array;
  boardCells: Array<[number, number]>;
  canonicalId: string;
}

export interface PreparedProblem {
  width: number;
  height: number;
  targetCount: number;
  targetX: Int16Array;
  targetY: Int16Array;
  neighbors: number[][];
  placements: PreparedPlacement[];
  cellPlacements: number[][];
  oreIds: string[];
  oreSizes: Uint16Array;
  oreCategories: string[];
  initialRemaining: Int32Array;
  wordCount: number;
  allShapesConnected: boolean;
}

export interface SolveOptions {
  batchSize: number;
  onBatch: (solutions: string[], found: bigint, nodes: bigint) => void | Promise<void>;
  shouldStop?: () => boolean;
  onProgress?: (found: bigint, nodes: bigint) => void;
  yieldEvery?: number;
  yieldIntervalMs?: number;
  yieldFn?: () => void | Promise<void>;
  requiredCategories?: string[];
  shouldRetain?: () => boolean;
}

export interface SolveStats {
  status: "completed" | "cancelled";
  found: bigint;
  nodes: bigint;
}

function intersects(occupied: Uint32Array, mask: Uint32Array, wordCount: number): boolean {
  for (let w = 0; w < wordCount; w++) {
    if ((occupied[w] & mask[w]) !== 0) return true;
  }
  return false;
}

function xorMask(occupied: Uint32Array, mask: Uint32Array, wordCount: number): void {
  for (let w = 0; w < wordCount; w++) {
    occupied[w] ^= mask[w];
  }
}

function isOccupied(occupied: Uint32Array, index: number): boolean {
  return (occupied[index >>> 5] & (1 << (index & 31))) !== 0;
}

function canPlace(
  placement: PreparedPlacement,
  occupied: Uint32Array,
  remaining: Int32Array,
  wordCount: number,
): boolean {
  if (remaining[placement.oreIndex] === 0) return false;
  return !intersects(occupied, placement.mask, wordCount);
}

function isFourConnected(cells: Array<[number, number]>): boolean {
  if (cells.length <= 1) return true;
  const set = new Set(cells.map(([x, y]) => `${x},${y}`));
  const visited = new Set<string>();
  const stack: Array<[number, number]> = [cells[0]];
  visited.add(`${cells[0][0]},${cells[0][1]}`);
  while (stack.length > 0) {
    const [x, y] = stack.pop()!;
    const dirs: Array<[number, number]> = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const [dx, dy] of dirs) {
      const key = `${x + dx},${y + dy}`;
      if (!set.has(key) || visited.has(key)) continue;
      visited.add(key);
      stack.push([x + dx, y + dy]);
    }
  }
  return visited.size === cells.length;
}

function isCallableYield(value: object): value is { yield: () => unknown } {
  return typeof Reflect.get(value, "yield") === "function";
}

function yieldViaScheduler(): Promise<void> | undefined {
  if (!("scheduler" in globalThis)) return undefined;
  const scheduler = Reflect.get(globalThis, "scheduler");
  if (typeof scheduler !== "object" || scheduler === null || !isCallableYield(scheduler)) {
    return undefined;
  }
  return Promise.resolve(scheduler.yield()).then(() => undefined);
}

function yieldViaMessageChannel(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      channel.port2.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

function yieldMacrotask(): Promise<void> {
  const scheduled = yieldViaScheduler();
  if (scheduled) return scheduled;
  if (typeof MessageChannel === "function") return yieldViaMessageChannel();
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

export function prepareProblem(input: SolveInput): PreparedProblem {
  const { board, ores } = input;
  const targetIndexByBoard = new Int16Array(board.width * board.height).fill(-1);
  const targetX: number[] = [];
  const targetY: number[] = [];
  for (let y = 0; y < board.height; y++) {
    for (let x = 0; x < board.width; x++) {
      if (board.cells[y * board.width + x] === TARGET) {
        targetIndexByBoard[y * board.width + x] = targetX.length;
        targetX.push(x);
        targetY.push(y);
      }
    }
  }
  const targetCount = targetX.length;
  const wordCount = Math.max(1, (targetCount + 31) >> 5);
  const neighbors: number[][] = Array.from({ length: targetCount }, () => []);
  for (let i = 0; i < targetCount; i++) {
    const x = targetX[i];
    const y = targetY[i];
    const dirs: Array<[number, number]> = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const [dx, dy] of dirs) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= board.width || ny >= board.height) continue;
      const ni = targetIndexByBoard[ny * board.width + nx];
      if (ni >= 0) neighbors[i].push(ni);
    }
  }

  const placements: PreparedPlacement[] = [];
  const cellPlacements: number[][] = Array.from({ length: targetCount }, () => []);
  const initialRemaining = new Int32Array(ores.length);
  let allShapesConnected = true;
  for (let oreIndex = 0; oreIndex < ores.length; oreIndex++) {
    const ore = ores[oreIndex];
    if (allShapesConnected && !isFourConnected(ore.cells)) allShapesConnected = false;
    initialRemaining[oreIndex] = input.limits === null ? -1 : (input.limits[ore.id] ?? 0);
    for (const variant of generateVariants(ore)) {
      let maxX = 0;
      let maxY = 0;
      for (const [cx, cy] of variant.cells) {
        if (cx > maxX) maxX = cx;
        if (cy > maxY) maxY = cy;
      }
      for (let originY = 0; originY <= board.height - 1 - maxY; originY++) {
        for (let originX = 0; originX <= board.width - 1 - maxX; originX++) {
          const covered: number[] = [];
          const boardCells: Array<[number, number]> = [];
          let valid = true;
          for (const [dx, dy] of variant.cells) {
            const x = originX + dx;
            const y = originY + dy;
            const ti = targetIndexByBoard[y * board.width + x];
            if (ti < 0) {
              valid = false;
              break;
            }
            covered.push(ti);
            boardCells.push([x, y]);
          }
          if (!valid) continue;
          const mask = new Uint32Array(wordCount);
          for (const index of covered) {
            mask[index >>> 5] |= 1 << (index & 31);
          }
          const cellPart = boardCells
            .slice()
            .sort((a, b) => a[1] - b[1] || a[0] - b[0])
            .map(([x, y]) => `${x},${y}`)
            .join("|");
          const placementIndex = placements.length;
          placements.push({
            oreIndex,
            mirrored: variant.mirrored,
            mask,
            cells: Uint16Array.from(covered),
            boardCells,
            canonicalId: `${ore.id}:${cellPart}`,
          });
          for (const index of covered) {
            cellPlacements[index].push(placementIndex);
          }
        }
      }
    }
  }

  return {
    width: board.width,
    height: board.height,
    targetCount,
    targetX: Int16Array.from(targetX),
    targetY: Int16Array.from(targetY),
    neighbors,
    placements,
    cellPlacements,
    oreIds: ores.map((ore) => ore.id),
    oreSizes: Uint16Array.from(ores.map((ore) => ore.cells.length)),
    oreCategories: ores.map((ore) => ore.category),
    initialRemaining,
    wordCount,
    allShapesConnected,
  };
}

function remainingItems(problem: PreparedProblem, remaining: Int32Array): Array<{ size: number; count: number }> {
  const items: Array<{ size: number; count: number }> = [];
  for (let i = 0; i < remaining.length; i++) {
    items.push({ size: problem.oreSizes[i], count: remaining[i] });
  }
  return items;
}

function areaImpossible(problem: PreparedProblem, remaining: Int32Array, emptyCount: number): boolean {
  if (emptyCount === 0) return false;
  return !canSumTo(emptyCount, remainingItems(problem, remaining));
}

function hasUnfillableRegion(
  problem: PreparedProblem,
  occupied: Uint32Array,
  remaining: Int32Array,
): boolean {
  if (!problem.allShapesConnected) return false;
  const visited = new Uint8Array(problem.targetCount);
  const items = remainingItems(problem, remaining);
  for (let start = 0; start < problem.targetCount; start++) {
    if (visited[start] === 1 || isOccupied(occupied, start)) continue;
    let size = 0;
    const stack = [start];
    visited[start] = 1;
    while (stack.length > 0) {
      const cur = stack.pop()!;
      size += 1;
      const adj = problem.neighbors[cur];
      for (let i = 0; i < adj.length; i++) {
        const n = adj[i];
        if (visited[n] === 1 || isOccupied(occupied, n)) continue;
        visited[n] = 1;
        stack.push(n);
      }
    }
    if (!canSumTo(size, items)) return true;
  }
  return false;
}

function findMrvCell(
  problem: PreparedProblem,
  occupied: Uint32Array,
  remaining: Int32Array,
): number | "solved" | "dead" {
  let empty = 0;
  let bestCount = Number.POSITIVE_INFINITY;
  let bestCell = -1;
  for (let cell = 0; cell < problem.targetCount; cell++) {
    if (isOccupied(occupied, cell)) continue;
    empty += 1;
    const candidates = problem.cellPlacements[cell];
    let count = 0;
    const abortAt = bestCell >= 0 ? bestCount : Number.POSITIVE_INFINITY;
    for (let i = 0; i < candidates.length; i++) {
      if (canPlace(problem.placements[candidates[i]], occupied, remaining, problem.wordCount)) {
        count += 1;
        if (count >= abortAt) break;
      }
    }
    if (count === 0) return "dead";
    if (count < bestCount) {
      bestCount = count;
      bestCell = cell;
    }
  }
  if (empty === 0) return "solved";
  return bestCell;
}

function validPlacementsForCell(
  problem: PreparedProblem,
  cell: number,
  occupied: Uint32Array,
  remaining: Int32Array,
): number[] {
  const list: number[] = [];
  const candidates = problem.cellPlacements[cell];
  for (let i = 0; i < candidates.length; i++) {
    const index = candidates[i];
    if (canPlace(problem.placements[index], occupied, remaining, problem.wordCount)) {
      list.push(index);
    }
  }
  return list;
}

export function getRootPlacementIndices(problem: PreparedProblem): number[] {
  if (problem.targetCount === 0) return [];
  const occupied = new Uint32Array(problem.wordCount);
  const remaining = problem.initialRemaining.slice();
  const cell = findMrvCell(problem, occupied, remaining);
  if (cell === "solved" || cell === "dead") return [];
  return validPlacementsForCell(problem, cell, occupied, remaining);
}

export function sliceExclusive(items: number[], index: number, count: number): number[] {
  if (count <= 0 || index < 0 || index >= count) return [];
  const start = Math.floor((index * items.length) / count);
  const end = Math.floor(((index + 1) * items.length) / count);
  return items.slice(start, end);
}

export function sliceStrided(items: number[], index: number, count: number): number[] {
  if (count <= 0 || index < 0 || index >= count) return [];
  const selected: number[] = [];
  for (let i = index; i < items.length; i += count) {
    selected.push(items[i]);
  }
  return selected;
}

function buildSolutionId(problem: PreparedProblem, stack: number[]): string {
  const parts = stack.map((placementIndex) => problem.placements[placementIndex].canonicalId);
  parts.sort();
  let id = "";
  for (let i = 0; i < parts.length; i++) {
    id += parts[i];
    id += ";";
  }
  return id;
}

export async function solvePartition(
  problem: PreparedProblem,
  partitionIndex: number,
  partitionCount: number,
  options: SolveOptions,
): Promise<SolveStats> {
  let found = 0n;
  let nodes = 0n;
  let cancelled = false;
  const buffer: string[] = [];
  const occupied = new Uint32Array(problem.wordCount);
  const remaining = problem.initialRemaining.slice();
  const stack: number[] = [];
  let emptyCount = problem.targetCount;
  let nodeSinceProgress = 0;
  const requiredCategories = normalizeRequiredCategories(options.requiredCategories);
  const requiredIndex = new Map<string, number>();
  for (let i = 0; i < requiredCategories.length; i++) {
    requiredIndex.set(requiredCategories[i], i);
  }
  const requiredCounts = new Int32Array(requiredCategories.length);
  let requiredSatisfied = 0;

  const retaining = (): boolean => options.shouldRetain?.() ?? true;

  const bumpRequired = (placementIndex: number, delta: 1 | -1): void => {
    const idx = requiredIndex.get(problem.oreCategories[problem.placements[placementIndex].oreIndex]);
    if (idx === undefined) return;
    const before = requiredCounts[idx];
    const after = before + delta;
    requiredCounts[idx] = after;
    if (before === 0 && after > 0) requiredSatisfied += 1;
    if (before > 0 && after === 0) requiredSatisfied -= 1;
  };

  const meetsRequired = (): boolean =>
    requiredCategories.length === 0 || requiredSatisfied === requiredCategories.length;

  const flush = async (force = false): Promise<void> => {
    if (!retaining()) {
      buffer.length = 0;
      return;
    }
    if (buffer.length === 0) return;
    if (!force && buffer.length < options.batchSize) return;
    const batch = buffer.splice(0, buffer.length);
    options.onProgress?.(found, nodes);
    await options.onBatch(batch, found, nodes);
  };

  const accept = async (): Promise<void> => {
    if (!meetsRequired()) return;
    found += 1n;
    if (!retaining()) return;
    buffer.push(buildSolutionId(problem, stack));
    await flush(false);
  };

  const place = (placementIndex: number): void => {
    const placement = problem.placements[placementIndex];
    xorMask(occupied, placement.mask, problem.wordCount);
    if (remaining[placement.oreIndex] > 0) remaining[placement.oreIndex] -= 1;
    emptyCount -= placement.cells.length;
    stack.push(placementIndex);
    bumpRequired(placementIndex, 1);
  };

  const unplace = (placementIndex: number): void => {
    const placement = problem.placements[placementIndex];
    bumpRequired(placementIndex, -1);
    stack.pop();
    emptyCount += placement.cells.length;
    if (problem.initialRemaining[placement.oreIndex] >= 0) remaining[placement.oreIndex] += 1;
    xorMask(occupied, placement.mask, problem.wordCount);
  };

  const yieldEvery = options.yieldEvery ?? 2048;
  const yieldIntervalMs = options.yieldIntervalMs ?? 16;
  const yieldFn = options.yieldFn ?? yieldMacrotask;
  let yieldCountdown = yieldEvery;
  let lastYieldAt = 0;

  const search = async (branchList: number[] | null): Promise<void> => {
    nodes += 1n;
    nodeSinceProgress += 1;
    if (options.shouldStop?.()) {
      cancelled = true;
      return;
    }
    if (nodeSinceProgress >= 256) {
      nodeSinceProgress = 0;
      options.onProgress?.(found, nodes);
    }
    if (yieldEvery > 0) {
      yieldCountdown -= 1;
      if (yieldCountdown <= 0) {
        yieldCountdown = yieldEvery;
        const now = Date.now();
        if (now - lastYieldAt >= yieldIntervalMs) {
          lastYieldAt = now;
          await yieldFn();
          if (options.shouldStop?.()) {
            cancelled = true;
            return;
          }
        }
      }
    }
    if (emptyCount === 0) {
      await accept();
      return;
    }
    if (areaImpossible(problem, remaining, emptyCount)) return;
    if (hasUnfillableRegion(problem, occupied, remaining)) return;
    if (branchList !== null) {
      for (let i = 0; i < branchList.length; i++) {
        if (cancelled) return;
        const placementIndex = branchList[i];
        place(placementIndex);
        await search(null);
        unplace(placementIndex);
      }
      return;
    }
    const mrv = findMrvCell(problem, occupied, remaining);
    if (mrv === "dead") return;
    if (mrv === "solved") {
      await accept();
      return;
    }
    const candidates = problem.cellPlacements[mrv];
    for (let i = 0; i < candidates.length; i++) {
      if (cancelled) return;
      const placementIndex = candidates[i];
      if (!canPlace(problem.placements[placementIndex], occupied, remaining, problem.wordCount)) continue;
      place(placementIndex);
      await search(null);
      unplace(placementIndex);
    }
  };

  if (problem.targetCount === 0) {
    return { status: "completed", found: 0n, nodes: 0n };
  }

  const roots = sliceStrided(getRootPlacementIndices(problem), partitionIndex, partitionCount);
  await search(roots);
  await flush(true);
  options.onProgress?.(found, nodes);
  return { status: cancelled ? "cancelled" : "completed", found, nodes };
}
