import { normalizeRequiredCategories } from "../constants";
import { countTargets } from "../model/board";
import type { Board, Ore } from "../model/types";

export type PrecheckCode = "empty-board" | "no-ores" | "area" | "required-category";

export type PrecheckResult =
  | { ok: true }
  | { ok: false; code: PrecheckCode; message: string };

export function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

export function canSumTo(target: number, items: Array<{ size: number; count: number }>): boolean {
  if (target === 0) return true;
  if (target < 0) return false;
  const usable = items.filter((item) => item.size > 0 && item.count !== 0);
  if (usable.length === 0) return false;
  let g = usable[0].size;
  for (const item of usable) g = gcd(g, item.size);
  if (target % g !== 0) return false;

  const dp = new Uint8Array(target + 1);
  dp[0] = 1;
  for (const { size, count } of usable) {
    if (count < 0) {
      for (let a = size; a <= target; a++) {
        if (dp[a - size] === 1) dp[a] = 1;
      }
    } else {
      const next = dp.slice();
      for (let a = 0; a <= target; a++) {
        if (dp[a] !== 1) continue;
        for (let k = 1; k <= count && a + k * size <= target; k++) {
          next[a + k * size] = 1;
        }
      }
      dp.set(next);
    }
    if (dp[target] === 1) return true;
  }
  return dp[target] === 1;
}

export function precheck(
  board: Board,
  ores: Ore[],
  limits: Record<string, number> | null,
  requiredCategories?: unknown,
): PrecheckResult {
  if (countTargets(board) === 0) {
    return { ok: false, code: "empty-board", message: "設計図のマスを選択してください。" };
  }
  if (ores.length === 0) {
    return { ok: false, code: "no-ores", message: "使用する鉱石を1種類以上選択してください。" };
  }
  const required = normalizeRequiredCategories(requiredCategories);
  const missingSelected: string[] = [];
  const missingStock: string[] = [];
  for (const category of required) {
    const matched = ores.filter((ore) => ore.category === category);
    if (matched.length === 0) {
      missingSelected.push(category);
      continue;
    }
    if (limits !== null && !matched.some((ore) => (limits[ore.id] ?? 0) > 0)) {
      missingStock.push(category);
    }
  }
  if (missingSelected.length > 0) {
    return {
      ok: false,
      code: "required-category",
      message: `必須属性「${missingSelected.join("」「")}」を満たす鉱石が使用鉱石に含まれていません。`,
    };
  }
  if (missingStock.length > 0) {
    return {
      ok: false,
      code: "required-category",
      message: `必須属性「${missingStock.join("」「")}」の所持数が0のため探索できません。`,
    };
  }
  const items = ores.map((ore) => ({
    size: ore.cells.length,
    count: limits === null ? -1 : (limits[ore.id] ?? 0),
  }));
  if (!canSumTo(countTargets(board), items)) {
    return {
      ok: false,
      code: "area",
      message: "現在の鉱石条件では全マスを埋められません。",
    };
  }
  return { ok: true };
}
