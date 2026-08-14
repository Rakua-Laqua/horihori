import { describe, expect, it } from "vitest";
import { getRootPlacementIndices, prepareProblem, sliceExclusive } from "./engine";
import { artBoard, collectSolutions, diamond, orichalcum } from "../test/helpers";

describe("Worker分割", () => {
  const board = artBoard(["###", "###"]);
  const ores = [diamond, orichalcum];

  it("1パーティションと複数パーティションの解ID集合が一致する", async () => {
    const single = await collectSolutions(board, ores, null, 0, 1);
    const parts = await Promise.all([0, 1, 2].map((index) => collectSolutions(board, ores, null, index, 3)));
    const union = parts.flat().map((solution) => solution.id);
    expect(new Set(union)).toEqual(new Set(single.map((solution) => solution.id)));
    expect(union).toHaveLength(single.length);
  });

  it("各パーティションは排他的で欠落しない", async () => {
    const single = new Set((await collectSolutions(board, ores, null, 0, 1)).map((solution) => solution.id));
    const parts = await Promise.all([0, 1, 2, 3].map((index) => collectSolutions(board, ores, null, index, 4)));
    const seen = new Set<string>();
    for (const part of parts) {
      for (const solution of part) {
        expect(seen.has(solution.id)).toBe(false);
        seen.add(solution.id);
      }
    }
    expect(seen).toEqual(single);
  });

  it("上位分岐のスライスが排他的かつ全体を覆う", () => {
    const roots = getRootPlacementIndices(prepareProblem({ board, ores, limits: null }));
    const slices = [0, 1, 2].map((index) => sliceExclusive(roots, index, 3));
    const merged = slices.flat();
    expect(merged).toEqual(roots);
    expect(new Set(merged).size).toBe(roots.length);
    expect(sliceExclusive(roots, 0, 1)).toEqual(roots);
  });

  it("必須鉱石付きでもパーティションは排他的で欠落しない", async () => {
    const single = await collectSolutions(board, ores, null, 0, 1, { requiredOreId: "diamond" });
    const parts = await Promise.all(
      [0, 1, 2, 3].map((index) => collectSolutions(board, ores, null, index, 4, { requiredOreId: "diamond" })),
    );
    const seen = new Set<string>();
    for (const part of parts) {
      for (const solution of part) {
        expect(seen.has(solution.id)).toBe(false);
        seen.add(solution.id);
        expect(solution.usage.diamond).toBeGreaterThan(0);
      }
    }
    expect(seen).toEqual(new Set(single.map((solution) => solution.id)));
    expect(single.length).toBeGreaterThan(0);
  });
});
