import { describe, expect, it } from "vitest";
import { CATEGORIES, normalizeRequiredCategories } from "../constants";
import { createBoard } from "../model/board";
import { hashConditions } from "../model/hash";
import { precheck } from "./feasibility";
import { amber, artBoard, collectSolutions, diamond, iron, orichalcum, pearl, sapphire, testOre } from "../test/helpers";
import { prepareProblem, solvePartition } from "./engine";
import { makeSolutionId } from "./geometry";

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

  it("必須属性の未選択と所持数0を事前検出する", () => {
    const missing = precheck(artBoard(["##", "##"]), [pearl], null, ["破壊"]);
    const zero = precheck(artBoard(["##", "##"]), [pearl], { pearl: 0 }, ["ラッキー"]);
    const ok = precheck(artBoard(["##", "##"]), [pearl], null, ["ラッキー"]);
    const empty = precheck(artBoard(["##", "##"]), [pearl], null, []);
    expect(missing.ok).toBe(false);
    expect(zero.ok).toBe(false);
    expect(ok.ok).toBe(true);
    expect(empty.ok).toBe(true);
    if (!missing.ok) {
      expect(missing.code).toBe("required-category");
      expect(missing.message).toBe("必須属性「破壊」を満たす鉱石が使用鉱石に含まれていません。");
    }
    if (!zero.ok) {
      expect(zero.code).toBe("required-category");
      expect(zero.message).toBe("必須属性「ラッキー」の所持数が0のため探索できません。");
    }
  });

  it("複数の必須属性不足は不足属性名を含めて検出する", () => {
    const missing = precheck(artBoard(["##", "##"]), [pearl], null, ["採掘", "会心"]);
    const zeroBoth = precheck(
      artBoard(["##", "##"]),
      [pearl, iron],
      { pearl: 0, iron: 0 },
      ["ラッキー", "破壊"],
    );
    expect(missing.ok).toBe(false);
    expect(zeroBoth.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.code).toBe("required-category");
      expect(missing.message).toContain("採掘");
      expect(missing.message).toContain("会心");
    }
    if (!zeroBoth.ok) {
      expect(zeroBoth.code).toBe("required-category");
      expect(zeroBoth.message).toContain("ラッキー");
      expect(zeroBoth.message).toContain("破壊");
    }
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
        yieldIntervalMs: 0,
        yieldFn: () => {
          stop = true;
        },
        shouldStop: () => stop,
      },
    );
    expect(stats.status).toBe("cancelled");
  });

  it("既定yieldは保留macrotaskを処理してキャンセルできる", async () => {
    let stop = false;
    let armed = false;
    const stats = await solvePartition(
      prepareProblem({ board: artBoard(["##", "##"]), ores: [pearl], limits: null }),
      0,
      1,
      {
        batchSize: 10,
        onBatch: () => undefined,
        yieldEvery: 1,
        yieldIntervalMs: 0,
        shouldStop: () => {
          if (!armed) {
            armed = true;
            const channel = new MessageChannel();
            channel.port1.onmessage = () => {
              channel.port1.close();
              channel.port2.close();
              stop = true;
            };
            channel.port2.postMessage(null);
          }
          return stop;
        },
      },
    );
    expect(stats.status).toBe("cancelled");
  });

  it("必須属性を条件ハッシュに順序非依存・重複非依存で含める", () => {
    const base = {
      width: 1,
      height: 1,
      cells: [1],
      selectedOreIds: ["pearl"],
      unlimited: true,
      limits: {},
      masterVersion: "1.0.0",
    };
    const mining = hashConditions({ ...base, requiredCategories: ["採掘"] });
    const miningDup = hashConditions({ ...base, requiredCategories: ["採掘", "採掘"] });
    const both = hashConditions({ ...base, requiredCategories: ["採掘", "会心"] });
    const bothRev = hashConditions({ ...base, requiredCategories: ["会心", "採掘"] });
    const crit = hashConditions({ ...base, requiredCategories: ["会心"] });
    const empty = hashConditions({ ...base, requiredCategories: [] });
    const omitted = hashConditions({ ...base });
    expect(mining).toBe(miningDup);
    expect(both).toBe(bothRev);
    expect(mining).not.toBe(both);
    expect(mining).not.toBe(crit);
    expect(both).not.toBe(crit);
    expect(empty).toBe(omitted);
    expect(mining).not.toBe(empty);
    const cats = ["会心", "採掘"];
    hashConditions({ ...base, requiredCategories: cats });
    expect(cats).toEqual(["会心", "採掘"]);
  });

  it("必須属性を含む完成解だけを一致解として返す", async () => {
    const board = artBoard(["###", "###"]);
    const ores = [diamond, orichalcum];
    const all = await collectSolutions(board, ores);
    const diamondOnly = await collectSolutions(board, ores, null, 0, 1, { requiredCategories: ["強化"] });
    const oriOnly = await collectSolutions(board, ores, null, 0, 1, { requiredCategories: ["ラッキー"] });
    expect(all).toHaveLength(2);
    expect(diamondOnly).toHaveLength(1);
    expect(diamondOnly[0].usage.diamond).toBeGreaterThan(0);
    expect(oriOnly).toHaveLength(1);
    expect(oriOnly[0].usage.orichalcum).toBeGreaterThan(0);
  });

  it("複数必須属性はANDでありOR実装を検出できる", async () => {
    const board = artBoard(["###", "###"]);
    const ores = [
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
    const all = await collectSolutions(board, ores);
    const mining = await collectSolutions(board, ores, null, 0, 1, { requiredCategories: ["採掘"] });
    const both = await collectSolutions(board, ores, null, 0, 1, { requiredCategories: ["採掘", "会心"] });
    const bothRev = await collectSolutions(board, ores, null, 0, 1, { requiredCategories: ["会心", "採掘"] });
    const empty = await collectSolutions(board, ores, null, 0, 1, { requiredCategories: [] });
    expect(all).toHaveLength(4);
    expect(empty).toHaveLength(4);
    expect(mining).toHaveLength(3);
    expect(both).toHaveLength(2);
    expect(bothRev).toHaveLength(2);
    for (const solution of both) {
      expect(solution.categories.includes("採掘")).toBe(true);
      expect(solution.categories.includes("会心")).toBe(true);
    }
  });

  it("必須属性ANDでもshouldRetainがfalseなら解を構築せず一致数だけ増やす", async () => {
    const ores = [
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
    const built: string[] = [];
    const stats = await solvePartition(
      prepareProblem({ board: artBoard(["###", "###"]), ores, limits: null }),
      0,
      1,
      {
        batchSize: 1,
        requiredCategories: ["採掘", "会心"],
        shouldRetain: () => false,
        onBatch: (batch) => {
          built.push(...batch);
        },
      },
    );
    expect(built).toHaveLength(0);
    expect(stats.found).toBe(2n);
  });

  it("normalizeRequiredCategoriesは有効属性だけをCATEGORIES順の新配列にする", () => {
    const input: unknown[] = ["会心", "採掘", "採掘", "unknown", 1, null];
    expect(normalizeRequiredCategories(input)).toEqual(["採掘", "会心"]);
    expect(normalizeRequiredCategories(input)).not.toBe(input);
    expect(input).toEqual(["会心", "採掘", "採掘", "unknown", 1, null]);
    expect(normalizeRequiredCategories(undefined)).toEqual([]);
    expect(normalizeRequiredCategories("採掘")).toEqual([]);
    expect(normalizeRequiredCategories(["会心", "採掘"])).toEqual(
      CATEGORIES.filter((category) => category === "採掘" || category === "会心"),
    );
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
          built.push(...batch);
          retain = false;
        },
      },
    );
    expect(built).toHaveLength(1);
    expect(stats.found).toBe(2n);
  });

  it("完成IDはmakeSolutionIdと配置内cell順y,xで一致する", async () => {
    const solutions = await collectSolutions(artBoard(["###", "###"]), [diamond, orichalcum]);
    expect(solutions.length).toBeGreaterThan(0);
    for (const solution of solutions) {
      expect(solution.id).toBe(makeSolutionId(solution.placements));
      for (const placement of solution.placements) {
        for (let i = 1; i < placement.cells.length; i++) {
          const [ax, ay] = placement.cells[i - 1];
          const [bx, by] = placement.cells[i];
          expect(ay < by || (ay === by && ax <= bx)).toBe(true);
        }
      }
    }
  });

  it("yieldIntervalMsが正なら時刻ゲートし0なら毎回yieldする", async () => {
    const input = { board: artBoard(["##", "##"]), ores: [pearl], limits: null };
    let gated = 0;
    const gatedStats = await solvePartition(prepareProblem(input), 0, 1, {
      batchSize: 10,
      onBatch: () => undefined,
      yieldEvery: 1,
      yieldIntervalMs: 60_000,
      yieldFn: () => {
        gated += 1;
      },
    });
    let immediate = 0;
    const immediateStats = await solvePartition(prepareProblem(input), 0, 1, {
      batchSize: 10,
      onBatch: () => undefined,
      yieldEvery: 1,
      yieldIntervalMs: 0,
      yieldFn: () => {
        immediate += 1;
      },
    });
    expect(gatedStats.nodes).toBe(immediateStats.nodes);
    expect(immediate).toBe(Number(immediateStats.nodes));
    expect(gated).toBeGreaterThan(0);
    expect(gated).toBeLessThan(immediate);
  });
});
