export const SCHEMA_VERSION = 3;
export const DEFAULT_BOARD_SIZE = 7;
export const DEFAULT_BATCH_SIZE = 2000;
export const PAGE_SIZE = 20;
export const SOLUTION_DB_NAME = "horihori-solver";
export const SOLUTION_DB_VERSION = 1;
export const SETTINGS_KEY = "horihori.settings";
export const BOARD_SNAPSHOT_KEY = "horihori.boardSnapshot";
export const DEFAULT_RETENTION_CAP = 5000;
export const MIN_RETENTION_CAP = 1;
export const MAX_RETENTION_CAP = 50000;

export function clampRetentionCap(value: unknown): number {
  const n = typeof value === "number" ? value : Number(typeof value === "string" ? value.trim() : value);
  if (!Number.isFinite(n)) return DEFAULT_RETENTION_CAP;
  return Math.min(MAX_RETENTION_CAP, Math.max(MIN_RETENTION_CAP, Math.trunc(n)));
}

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

export function normalizeRequiredCategories(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const present = new Set<string>();
  for (const item of value) {
    if (typeof item === "string") present.add(item);
  }
  return CATEGORIES.filter((category) => present.has(category));
}
