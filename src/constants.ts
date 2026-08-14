export const SCHEMA_VERSION = 1;
export const DEFAULT_BOARD_SIZE = 7;
export const DEFAULT_BATCH_SIZE = 200;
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
