export const SCHEMA_VERSION = 4;
export const DEFAULT_BOARD_SIZE = 7;
export const DEFAULT_BATCH_SIZE = 2000;
export const PAGE_SIZE = 20;
export const SOLUTION_DB_NAME = "horihori-solver";
export const SOLUTION_DB_VERSION = 1;
export const SETTINGS_KEY = "horihori.settings";
export const BOARD_SNAPSHOT_KEY = "horihori.boardSnapshot";

export const CATEGORIES = [
  "採掘",
  "会心",
  "収集",
  "探検",
  "爆発",
  "破壊",
  "スピード",
  "ラッキー",
  "道具",
  "強化",
] as const;

export type Category = (typeof CATEGORIES)[number];

const CATEGORY_SET = new Set<string>(CATEGORIES);

export function normalizeRequiredCategories(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const present = new Set<string>();
  for (const item of value) {
    if (typeof item === "string") present.add(item);
  }
  return CATEGORIES.filter((category) => present.has(category));
}

export function normalizeCategoryPriorities(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !CATEGORY_SET.has(item) || seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}

export function toggleCategoryPriority(current: string[], category: string): string[] {
  if (current.includes(category)) return current.filter((item) => item !== category);
  return normalizeCategoryPriorities([...current, category]);
}
