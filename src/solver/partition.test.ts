import { describe, expect, it } from "vitest";
import { getRootPlacementIndices, prepareProblem, sliceExclusive, sliceStrided } from "./engine";
import { artBoard, collectSolutions, diamond, orichalcum, testOre } from "../test/helpers";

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

  it("strided分割は排他的で欠落なく1パーティションと一致する", () => {
    const roots = getRootPlacementIndices(prepareProblem({ board, ores, limits: null }));
    const slices = [0, 1, 2].map((index) => sliceStrided(roots, index, 3));
    const merged = slices.flat();
    expect(new Set(merged).size).toBe(roots.length);
    expect([...merged].sort((a, b) => a - b)).toEqual([...roots].sort((a, b) => a - b));
    expect(slices[0]).toEqual(roots.filter((_, index) => index % 3 === 0));
    expect(slices[1]).toEqual(roots.filter((_, index) => index % 3 === 1));
    expect(slices[2]).toEqual(roots.filter((_, index) => index % 3 === 2));
    expect(sliceStrided(roots, 0, 1)).toEqual(roots);
    expect(sliceStrided(roots, 1, 1)).toEqual([]);
    expect(sliceStrided(roots, 0, 0)).toEqual([]);
  });

  it("必須属性付きでもパーティションは排他的で欠落しない", async () => {
    const single = await collectSolutions(board, ores, null, 0, 1, { requiredCategories: ["強化"] });
    const parts = await Promise.all(
      [0, 1, 2, 3].map((index) => collectSolutions(board, ores, null, index, 4, { requiredCategories: ["強化"] })),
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

  it("必須属性AND付きでもパーティションは排他的で欠落しない", async () => {
    const mixedBoard = artBoard(["###", "###"]);
    const mixedOres = [
      testOre("barA", [
        [0, 0],
        [1, 0],
        [2, 0],
      ], { category: "採掘" }),
      testOre("barB", [
        [0, 0],
        [1, 0],
        [2, 0],
      ], { category: "会心" }),
    ];
    const extra = { requiredCategories: ["採掘", "会心"] };
    const single = await collectSolutions(mixedBoard, mixedOres, null, 0, 1, extra);
    const parts = await Promise.all(
      [0, 1, 2, 3].map((index) => collectSolutions(mixedBoard, mixedOres, null, index, 4, extra)),
    );
    const seen = new Set<string>();
    for (const part of parts) {
      for (const solution of part) {
        expect(seen.has(solution.id)).toBe(false);
        seen.add(solution.id);
        expect(solution.categories.includes("採掘")).toBe(true);
        expect(solution.categories.includes("会心")).toBe(true);
      }
    }
    expect(seen).toEqual(new Set(single.map((solution) => solution.id)));
    expect(single).toHaveLength(2);
  });
});
