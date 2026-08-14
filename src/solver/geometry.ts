import type { CompactPlacement, Ore } from "../model/types";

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
