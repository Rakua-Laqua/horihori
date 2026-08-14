import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SETTINGS_KEY } from "../constants";
import { loadSettings, saveSettings } from "./SettingsStorage";
import { emptyFilter } from "./SolutionStore";

describe("SettingsStorage", () => {
  const memory = new Map<string, string>();
  const stub = {
    getItem(key: string): string | null {
      return memory.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      memory.set(key, String(value));
    },
    removeItem(key: string): void {
      memory.delete(key);
    },
  };
  const previousDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

  beforeEach(() => {
    memory.clear();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      writable: true,
      value: stub,
    });
  });

  afterEach(() => {
    memory.clear();
    if (previousDescriptor) {
      Object.defineProperty(globalThis, "localStorage", previousDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
  });

  it("旧requiredOreIdは属性へ変換せず[]へ移行する", () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        selectedOreIds: ["pearl"],
        unlimited: true,
        limits: {},
        workerCount: 1,
        requiredOreId: "pearl",
      }),
    );
    const loaded = loadSettings();
    expect(loaded?.requiredCategories).toEqual([]);
    expect(loaded && "requiredOreId" in loaded).toBe(false);
    expect(loaded?.filter).toEqual(emptyFilter());
  });

  it("旧filter形状はcategoryPriorities空として読む", () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        selectedOreIds: [],
        unlimited: true,
        limits: {},
        workerCount: 1,
        filter: {
          includeOreIds: ["pearl"],
          excludeOreIds: ["iron"],
          category: "採掘",
          pieceCount: 3,
          oreCountId: "pearl",
          oreCountValue: 1,
        },
        requiredCategories: ["採掘"],
        retentionCap: 5000,
        retentionMode: "stop",
      }),
    );
    const loaded = loadSettings();
    expect(loaded?.filter).toEqual({ categoryPriorities: [] });
    expect(loaded && "retentionCap" in loaded).toBe(false);
    expect(loaded && "retentionMode" in loaded).toBe(false);
  });

  it("requiredCategoriesとcategoryPrioritiesは無効値除外・重複除去・クリック順保持で保存する", () => {
    saveSettings({
      board: { width: 1, height: 1, cells: [1] },
      selectedOreIds: [],
      unlimited: true,
      limits: {},
      workerCount: 1,
      filter: { categoryPriorities: ["会心", "採掘", "採掘", "invalid"] },
      requiredCategories: ["会心", "採掘", "採掘", "nope"],
    });
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Record<string, unknown>;
    expect(parsed.requiredCategories).toEqual(["会心", "採掘"]);
    expect(parsed.filter).toEqual({ categoryPriorities: ["会心", "採掘"] });
    expect("requiredOreId" in parsed).toBe(false);
    expect("retentionCap" in parsed).toBe(false);
    expect("retentionMode" in parsed).toBe(false);
    expect(loadSettings()?.requiredCategories).toEqual(["会心", "採掘"]);
    expect(loadSettings()?.filter.categoryPriorities).toEqual(["会心", "採掘"]);
  });
});
