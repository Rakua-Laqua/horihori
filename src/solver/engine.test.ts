import { describe, expect, it } from "vitest";
import { createBoard } from "../model/board";
import { hashConditions } from "../model/hash";
import { precheck } from "./feasibility";
import { amber, artBoard, collectSolutions, diamond, iron, orichalcum, pearl, sapphire, testOre } from "../test/helpers";
import { prepareProblem, solvePartition } from "./engine";

describe("全埋め探索", () => {
  it("単一鉱石で完全充填すると1解になる", async () => {
    const solutions = await collectSolutions(artBoard(["##", "##"]), [pearl]);
    expect(solutions).toHaveLength(1);
    expect(solutions[0].usage.pearl).toBe(1);
  });

  it("左右反転しないと入らない盤面で反転配置を得る", async () => {
    const solutions = await collectSolutions(artBoard([".##", "##."]), [iron]);
    expect(solutions).toHaveLength(1);
    expect(solutions[0].placements[0].mirrored).toBe(true);
  });

  it("回転すれば入るが左右反転では入らない盤面は0解", async () => {
    const solutions = await collectSolutions(artBoard(["###"]), [amber]);
    expect(solutions).toHaveLength(0);
  });

  it("左右対称鉱石で通常と反転の重複解を出さない", async () => {
    const solutions = await collectSolutions(artBoard(["##", "##"]), [pearl]);
    const ids = new Set(solutions.map((solution) => solution.id));
    expect(ids.size).toBe(1);
    expect(solutions).toHaveLength(1);
  });

  it("同種鉱石2個の個体交換を別解にしない", async () => {
    const solutions = await collectSolutions(artBoard(["######"]), [orichalcum]);
    expect(solutions).toHaveLength(1);
    expect(solutions[0].usage.orichalcum).toBe(2);
  });

  it("所持数を超える解を生成しない", async () => {
    const limited = await collectSolutions(artBoard(["######"]), [orichalcum], { orichalcum: 1 });
    const enough = await collectSolutions(artBoard(["######"]), [orichalcum], { orichalcum: 2 });
    expect(limited).toHaveLength(0);
    expect(enough).toHaveLength(1);
  });

  it("異種鉱石は同形でも別解にする", async () => {
    const a = testOre("barA", [
      [0, 0],
      [1, 0],
      [2, 0],
    ], { category: "採掘" });
    const b = testOre("barB", [
      [0, 0],
      [1, 0],
      [2, 0],
    ], { category: "会心" });
    const solutions = await collectSolutions(artBoard(["###"]), [a, b]);
    expect(solutions).toHaveLength(2);
    expect(new Set(solutions.map((solution) => solution.id)).size).toBe(2);
  });

  it("複数解盤面の既知件数と一致する", async () => {
    const solutions = await collectSolutions(artBoard(["###", "###"]), [diamond, orichalcum]);
    const ids = new Set(solutions.map((solution) => solution.id));
    expect(solutions).toHaveLength(2);
    expect(ids.size).toBe(2);
  });

  it("解なし盤面は0件で終了する", async () => {
    const solutions = await collectSolutions(artBoard(["#"]), [orichalcum]);
    expect(solutions).toHaveLength(0);
  });

  it("対象0・鉱石0・面積不可能を事前検出する", () => {
    const emptyBoard = precheck(createBoard(7, 7), [pearl], null);
    const noOres = precheck(artBoard(["##", "##"]), [], null);
    const area = precheck(artBoard(["#"]), [orichalcum], null);
    expect(emptyBoard.ok).toBe(false);
    expect(noOres.ok).toBe(false);
    expect(area.ok).toBe(false);
    if (!emptyBoard.ok) expect(emptyBoard.message).toBe("設計図のマスを選択してください。");
    if (!noOres.ok) expect(noOres.message).toBe("使用する鉱石を1種類以上選択してください。");
    if (!area.ok) expect(area.message).toBe("現在の鉱石条件では全マスを埋められません。");
  });

  it("必須鉱石の未選択と所持数0を事前検出する", () => {
    const missing = precheck(artBoard(["##", "##"]), [pearl], null, "iron");
    const zero = precheck(artBoard(["##", "##"]), [pearl], { pearl: 0 }, "pearl");
    const ok = precheck(artBoard(["##", "##"]), [pearl], null, "pearl");
    expect(missing.ok).toBe(false);
    expect(zero.ok).toBe(false);
    expect(ok.ok).toBe(true);
    if (!missing.ok) expect(missing.message).toBe("必須鉱石が使用鉱石に含まれていません。");
    if (!zero.ok) expect(zero.message).toBe("必須鉱石の所持数が0のため探索できません。");
  });

  it("切断形状が複数の空き成分を同時に覆う解を落とさない", async () => {
    const solutions = await collectSolutions(artBoard(["#..", ".##"]), [sapphire]);
    expect(solutions).toHaveLength(1);
  });

  it("一定ノードごとにyieldしキャンセルできる", async () => {
    let stop = false;
    const stats = await solvePartition(
      prepareProblem({ board: artBoard(["##", "##"]), ores: [pearl], limits: null }),
      0,
      1,
      {
        batchSize: 10,
        onBatch: () => undefined,
        yieldEvery: 1,
        yieldFn: () => {
          stop = true;
        },
        shouldStop: () => stop,
      },
    );
    expect(stats.status).toBe("cancelled");
  });

  it("必須鉱石を条件ハッシュに含める", () => {
    const base = {
      width: 1,
      height: 1,
      cells: [1],
      selectedOreIds: ["pearl"],
      unlimited: true,
      limits: {},
      masterVersion: "1.0.0",
    };
    expect(hashConditions({ ...base, requiredOreId: "pearl" })).not.toBe(
      hashConditions({ ...base, requiredOreId: null }),
    );
  });

  it("必須鉱石を含む完成解だけを一致解として返す", async () => {
    const board = artBoard(["###", "###"]);
    const ores = [diamond, orichalcum];
    const all = await collectSolutions(board, ores);
    const diamondOnly = await collectSolutions(board, ores, null, 0, 1, { requiredOreId: "diamond" });
    const oriOnly = await collectSolutions(board, ores, null, 0, 1, { requiredOreId: "orichalcum" });
    expect(all).toHaveLength(2);
    expect(diamondOnly).toHaveLength(1);
    expect(diamondOnly[0].usage.diamond).toBeGreaterThan(0);
    expect(oriOnly).toHaveLength(1);
    expect(oriOnly[0].usage.orichalcum).toBeGreaterThan(0);
  });

  it("shouldRetainがfalseなら解を構築せず一致数だけ増やす", async () => {
    let retain = true;
    const built: string[] = [];
    const stats = await solvePartition(
      prepareProblem({ board: artBoard(["###", "###"]), ores: [diamond, orichalcum], limits: null }),
      0,
      1,
      {
        batchSize: 1,
        shouldRetain: () => retain,
        onBatch: (batch) => {
          built.push(...batch.map((item) => item.id));
          retain = false;
        },
      },
    );
    expect(built).toHaveLength(1);
    expect(stats.found).toBe(2n);
  });
});
