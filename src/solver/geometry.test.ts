import { describe, expect, it } from "vitest";
import { decodeSolutionId, generateVariants, makeSolutionId, mirrorX, normalizeCells, parseSolutionId } from "./geometry";
import { amber, artBoard, collectSolutions, iron, pearl } from "../test/helpers";

describe("左右反転と回転禁止", () => {
  it("左右反転しないと入らない形状の鏡像を生成する", () => {
    const variants = generateVariants(iron);
    expect(variants).toHaveLength(2);
    expect(variants.some((variant) => variant.mirrored)).toBe(true);
    expect(variants.find((variant) => variant.mirrored)?.cells).toEqual(
      mirrorX(iron.cells),
    );
  });

  it("左右対称鉱石は反転形状を重複追加しない", () => {
    expect(generateVariants(pearl)).toHaveLength(1);
    expect(generateVariants(amber)).toHaveLength(1);
    expect(generateVariants(pearl)[0].mirrored).toBe(false);
  });

  it("回転形状を生成しない", () => {
    const variants = generateVariants(amber);
    const keys = variants.map((variant) => variant.cells.map((cell) => cell.join(",")).join("|"));
    expect(keys).toEqual(["0,0|0,1|0,2"]);
    const rotated = normalizeCells([
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
    expect(keys).not.toContain(rotated.map((cell) => cell.join(",")).join("|"));
  });
});

describe("解IDの往復", () => {
  it("現行形式を厳密に解釈しmirroredを復元する", async () => {
    const solutions = await collectSolutions(artBoard([".##", "##."]), [iron]);
    expect(solutions).toHaveLength(1);
    const id = solutions[0].id;
    expect(id.endsWith(";")).toBe(true);
    expect(id.includes("mirror")).toBe(false);
    expect(id).toBe(makeSolutionId(solutions[0].placements));
    const parsed = parseSolutionId(id);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].oreId).toBe("iron");
    const decoded = decodeSolutionId(id, [iron]);
    expect(decoded.placements[0].mirrored).toBe(true);
    expect(decoded.placements[0].cells).toEqual(solutions[0].placements[0].cells);
    expect(decoded.usage.iron).toBe(1);
    expect(makeSolutionId(decoded.placements)).toBe(id);
  });

  it("左右対称形は非反転として復元する", async () => {
    const solutions = await collectSolutions(artBoard(["##", "##"]), [pearl]);
    const decoded = decodeSolutionId(solutions[0].id, [pearl]);
    expect(decoded.placements[0].mirrored).toBe(false);
    expect(solutions[0].id.includes("mirror")).toBe(false);
  });
});
