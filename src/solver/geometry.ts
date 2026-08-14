import type { CompactPlacement, CompactSolution, Ore } from "../model/types";

export interface ShapeVariant {
  mirrored: boolean;
  cells: Array<[number, number]>;
}

export function normalizeCells(cells: Array<[number, number]>): Array<[number, number]> {
  if (cells.length === 0) return [];
  let minX = cells[0][0];
  let minY = cells[0][1];
  for (const [x, y] of cells) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
  }
  return cells
    .map(([x, y]) => [x - minX, y - minY] as [number, number])
    .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

export function cellsKey(cells: Array<[number, number]>): string {
  return cells.map(([x, y]) => `${x},${y}`).join("|");
}

export function mirrorX(cells: Array<[number, number]>): Array<[number, number]> {
  const normalized = normalizeCells(cells);
  let maxX = 0;
  for (const [x] of normalized) {
    if (x > maxX) maxX = x;
  }
  return normalizeCells(normalized.map(([x, y]) => [maxX - x, y]));
}

export function generateVariants(ore: Ore): ShapeVariant[] {
  const original = normalizeCells(ore.cells);
  const variants: ShapeVariant[] = [{ mirrored: false, cells: original }];
  if (!ore.allowMirror) return variants;
  const mirrored = mirrorX(original);
  if (cellsKey(mirrored) !== cellsKey(original)) {
    variants.push({ mirrored: true, cells: mirrored });
  }
  return variants;
}

export function makeSolutionId(placements: CompactPlacement[]): string {
  const parts = placements.map((placement) => {
    const cells = placement.cells
      .slice()
      .sort((a, b) => a[1] - b[1] || a[0] - b[0])
      .map(([x, y]) => `${x},${y}`)
      .join("|");
    return `${placement.oreId}:${cells}`;
  });
  parts.sort();
  return parts.map((part) => `${part};`).join("");
}

export interface ParsedPlacement {
  oreId: string;
  cells: Array<[number, number]>;
}

export function parseSolutionId(id: string): ParsedPlacement[] {
  if (!id.endsWith(";")) {
    throw new Error("invalid solution id");
  }
  const parts = id.slice(0, -1).split(";");
  if (parts.length === 0 || parts.some((part) => part.length === 0)) {
    throw new Error("invalid solution id");
  }
  return parts.map((part) => {
    const colon = part.indexOf(":");
    if (colon <= 0) throw new Error("invalid solution id");
    const oreId = part.slice(0, colon);
    const cellsPart = part.slice(colon + 1);
    if (!cellsPart) throw new Error("invalid solution id");
    const cells = cellsPart.split("|").map((pair) => {
      const segs = pair.split(",");
      if (segs.length !== 2) throw new Error("invalid solution id");
      const x = Number(segs[0]);
      const y = Number(segs[1]);
      if (!Number.isInteger(x) || !Number.isInteger(y)) throw new Error("invalid solution id");
      return [x, y] as [number, number];
    });
    return { oreId, cells };
  });
}

function inferMirrored(ore: Ore, absoluteCells: Array<[number, number]>): boolean {
  const key = cellsKey(normalizeCells(absoluteCells));
  for (const variant of generateVariants(ore)) {
    if (cellsKey(variant.cells) === key) return variant.mirrored;
  }
  return false;
}

export function decodeSolutionId(id: string, ores: Ore[]): CompactSolution {
  const parsed = parseSolutionId(id);
  const oreById = new Map(ores.map((ore) => [ore.id, ore]));
  const placements: CompactPlacement[] = [];
  const usage: Record<string, number> = {};
  const categorySet = new Set<string>();
  for (const part of parsed) {
    const ore = oreById.get(part.oreId);
    placements.push({
      oreId: part.oreId,
      mirrored: ore ? inferMirrored(ore, part.cells) : false,
      cells: part.cells.map(([x, y]) => [x, y] as [number, number]),
    });
    usage[part.oreId] = (usage[part.oreId] ?? 0) + 1;
    if (ore) categorySet.add(ore.category);
  }
  return {
    id,
    placements,
    usage,
    pieceCount: placements.length,
    categories: [...categorySet],
  };
}
