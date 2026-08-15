import { TARGET } from "../model/board";
import type { Board, CompactSolution, Ore } from "../model/types";
import { prepareProblem, solvePartition } from "../solver/engine";
import { decodeSolutionId } from "../solver/geometry";

export function testOre(id: string, cells: Array<[number, number]>, extra: Partial<Ore> = {}): Ore {
  return {
    id,
    name: id,
    canonicalName: id,
    aliases: [],
    category: extra.category ?? "ラッキー",
    cells,
    allowMirror: extra.allowMirror ?? true,
    source: "test",
    verifiedAt: "2026-08-14",
    gameVersion: "1.1.0",
    ...extra,
  };
}

export function artBoard(rows: string[]): Board {
  const height = rows.length;
  const width = rows[0]?.length ?? 0;
  const cells = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rows[y][x] === "#") cells[y * width + x] = TARGET;
    }
  }
  return { width, height, cells };
}

export const pearl = testOre("pearl", [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
]);
export const iron = testOre("iron", [
  [0, 0],
  [1, 0],
  [1, 1],
  [2, 1],
], { category: "破壊" });
export const amber = testOre("amber", [
  [0, 0],
  [0, 1],
  [0, 2],
], { category: "道具" });
export const orichalcum = testOre("orichalcum", [
  [0, 0],
  [1, 0],
  [2, 0],
]);
export const diamond = testOre("diamond", [
  [0, 0],
  [1, 0],
  [2, 0],
  [0, 1],
  [1, 1],
  [2, 1],
], { category: "強化" });
export const sapphire = testOre("sapphire", [
  [0, 0],
  [1, 1],
  [2, 1],
], { category: "スピード" });

export async function collectSolutions(
  board: Board,
  ores: Ore[],
  limits: Record<string, number> | null = null,
  partitionIndex = 0,
  partitionCount = 1,
  extra?: { requiredCategories?: string[]; shouldRetain?: () => boolean },
): Promise<CompactSolution[]> {
  const solutions: CompactSolution[] = [];
  await solvePartition(prepareProblem({ board, ores, limits }), partitionIndex, partitionCount, {
    batchSize: 20,
    requiredCategories: extra?.requiredCategories,
    shouldRetain: extra?.shouldRetain,
    onBatch: (batch) => {
      for (const id of batch) {
        solutions.push(decodeSolutionId(id, ores));
      }
    },
  });
  return solutions;
}
