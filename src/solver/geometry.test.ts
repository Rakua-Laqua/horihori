import { describe, expect, it } from "vitest";
import { generateVariants, mirrorX, normalizeCells } from "./geometry";
import { amber, iron, pearl } from "../test/helpers";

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
