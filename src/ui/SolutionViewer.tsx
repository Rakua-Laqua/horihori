import type { CSSProperties } from "react";
import { PAGE_SIZE, CATEGORIES, toggleCategoryPriority, type Category } from "../constants";
import type { Ore, SolutionFilter, StoredSolution } from "../model/types";

interface SolutionViewerProps {
  ores: Ore[];
  boardWidth: number;
  boardHeight: number;
  items: StoredSolution[];
  page: number;
  totalMatched: bigint;
  filter: SolutionFilter;
  disabled?: boolean;
  onPageChange: (page: number) => void;
  onFilterChange: (filter: SolutionFilter) => void;
}

export function computePager(page: number, totalMatched: bigint, pageSize: bigint): {
  totalPages: bigint;
  current: bigint;
  canNext: boolean;
  label: string;
} {
  const totalPages = totalMatched === 0n ? 0n : (totalMatched + pageSize - 1n) / pageSize;
  const current = totalMatched === 0n ? 0n : BigInt(page) + 1n;
  return {
    totalPages,
    current,
    canNext: totalPages > 0n && BigInt(page) + 1n < totalPages,
    label: `${current.toString()} / ${totalPages.toString()}`,
  };
}

const CATEGORY_MOD: Record<Category, string> = {
  採掘: "mining",
  会心: "crit",
  収集: "gather",
  探検: "explore",
  爆発: "blast",
  破壊: "destroy",
  スピード: "speed",
  ラッキー: "lucky",
  道具: "tool",
  強化: "enhance",
};

function knownCategory(value: string | undefined): value is Category {
  return value != null && (CATEGORIES as readonly string[]).includes(value);
}

function categoryMod(category: string | undefined): string {
  return knownCategory(category) ? CATEGORY_MOD[category] : "unknown";
}

function categoryLetter(category: string | undefined): string {
  return knownCategory(category) ? category.charAt(0) : "?";
}

function resultCategoryClass(category: string | undefined): string {
  return `result-cell--${categoryMod(category)}`;
}

function pieceEdgeClass(
  x: number,
  y: number,
  width: number,
  height: number,
  placementAt: readonly number[],
): string {
  const id = placementAt[y * width + x];
  const parts = ["result-cell--piece"];
  if (y === 0 || placementAt[(y - 1) * width + x] !== id) parts.push("piece-edge--top");
  if (x + 1 === width || placementAt[y * width + x + 1] !== id) parts.push("piece-edge--right");
  if (y + 1 === height || placementAt[(y + 1) * width + x] !== id) parts.push("piece-edge--bottom");
  if (x === 0 || placementAt[y * width + x - 1] !== id) parts.push("piece-edge--left");
  return parts.join(" ");
}

function hashHue(oreId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < oreId.length; i++) {
    hash ^= oreId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 360;
}

function oreOutlineColor(oreId: string, knownIndex: number | undefined): string {
  const hue = knownIndex != null ? (knownIndex * 137.508) % 360 : hashHue(oreId);
  return `hsl(${hue} 90% 89%)`;
}

function outlineStyle(oreId: string, oreIndexById: Map<string, number>): CSSProperties {
  return { ["--piece-outline"]: oreOutlineColor(oreId, oreIndexById.get(oreId)) } as CSSProperties;
}

type OreRow = { oreId: string; name: string; count: number; order: number };
type CatGroup = {
  category: string;
  count: number;
  known: boolean;
  rank: number | null;
  ores: OreRow[];
};

function usageGroups(
  solution: StoredSolution,
  ores: Ore[],
  oreById: Map<string, Ore>,
  priorities: string[],
): CatGroup[] {
  const order = new Map(ores.map((ore, i) => [ore.id, i]));
  const map = new Map<string, CatGroup>();
  for (const [oreId, count] of Object.entries(solution.usage)) {
    if (count <= 0) continue;
    const ore = oreById.get(oreId);
    const raw = ore?.category;
    const known = knownCategory(raw);
    const category = known ? raw : raw || "?";
    let group = map.get(category);
    if (!group) {
      const i = priorities.indexOf(category);
      group = { category, count: 0, known, rank: i >= 0 ? i + 1 : null, ores: [] };
      map.set(category, group);
    }
    group.count += count;
    group.ores.push({ oreId, name: ore?.name ?? oreId, count, order: order.get(oreId) ?? 1e9 });
  }
  for (const group of map.values()) {
    group.ores.sort((a, b) => b.count - a.count || a.order - b.order);
  }
  return [...map.values()].sort((a, b) => {
    if (a.rank != null && b.rank != null) return a.rank - b.rank;
    if (a.rank != null) return -1;
    if (b.rank != null) return 1;
    if (a.known !== b.known) return a.known ? -1 : 1;
    if (!a.known) return a.category < b.category ? -1 : a.category > b.category ? 1 : 0;
    return b.count - a.count || CATEGORIES.indexOf(a.category as Category) - CATEGORIES.indexOf(b.category as Category);
  });
}

export function SolutionViewer({
  ores,
  boardWidth,
  boardHeight,
  items,
  page,
  totalMatched,
  filter,
  disabled,
  onPageChange,
  onFilterChange,
}: SolutionViewerProps) {
  const pager = computePager(page, totalMatched, BigInt(PAGE_SIZE));
  const priorities = filter.categoryPriorities;

  return (
    <section className="panel" aria-labelledby="result-heading">
      <h2 id="result-heading">探索結果</h2>
      <fieldset className="filters" disabled={disabled}>
        <legend>属性の優先順位</legend>
        <p className="hint">
          チェック順が優先順位で、1が最優先です。優先1属性の配置鉱石ピース数（セル数ではなく鉱石ピース数）の多い解を先にします。同数なら優先2、以下同様の辞書式順位です。優先1の差は下位属性の差より常に強いです。全て同数なら保存順です。優先順位が空のときは保存順のままページングします。
        </p>
        {CATEGORIES.map((category) => {
          const rank = priorities.indexOf(category);
          return (
            <label key={category} className="check-label">
              <input
                type="checkbox"
                checked={rank >= 0}
                disabled={disabled}
                aria-label={rank >= 0 ? `${category} 優先${rank + 1}` : category}
                onChange={() =>
                  onFilterChange({
                    categoryPriorities: toggleCategoryPriority(priorities, category),
                  })
                }
              />
              {rank >= 0 ? `${rank + 1} ${category}` : category}
            </label>
          );
        })}
        <button
          type="button"
          disabled={disabled || priorities.length === 0}
          onClick={() => onFilterChange({ categoryPriorities: [] })}
        >
          優先順位を全解除
        </button>
      </fieldset>
      <p role="status">表示対象 {totalMatched.toString()} 件（この画面には現在ページのみ読み込み）</p>
      <div className="button-row">
        <button type="button" disabled={disabled || page <= 0} onClick={() => onPageChange(page - 1)}>
          前へ
        </button>
        <span>{pager.label}</span>
        <button type="button" disabled={disabled || !pager.canNext} onClick={() => onPageChange(page + 1)}>
          次へ
        </button>
      </div>
      {items.map((item, itemIndex) => (
        <article key={item.key} className="solution">
          <h3>
            配置 {page * PAGE_SIZE + itemIndex + 1}{" "}
            <span className="mono">{item.solutionId}</span>
          </h3>
          <SolutionBoard
            width={boardWidth}
            height={boardHeight}
            solution={item}
            ores={ores}
            categoryPriorities={priorities}
          />
        </article>
      ))}
    </section>
  );
}

function SolutionBoard({
  width,
  height,
  solution,
  ores,
  categoryPriorities,
}: {
  width: number;
  height: number;
  solution: StoredSolution;
  ores: Ore[];
  categoryPriorities: string[];
}) {
  const oreById = new Map(ores.map((ore) => [ore.id, ore]));
  const oreIndexById = new Map(ores.map((ore, i) => [ore.id, i]));
  const labels = new Array<string>(width * height).fill("");
  const cats = new Array<string | undefined>(width * height);
  const oreAt = new Array<string>(width * height).fill("");
  const placementAt = new Array<number>(width * height).fill(-1);
  for (const [index, placement] of solution.placements.entries()) {
    const category = oreById.get(placement.oreId)?.category;
    const letter = categoryLetter(category);
    for (const [x, y] of placement.cells) {
      const i = y * width + x;
      labels[i] = letter;
      cats[i] = category;
      oreAt[i] = placement.oreId;
      placementAt[i] = index;
    }
  }
  const groups = usageGroups(solution, ores, oreById, categoryPriorities);
  const oreLines = groups.flatMap((group) => group.ores.map((row) => `${row.name} × ${row.count}`));
  const categoryLines = groups.map((group) => `${group.category} ${group.count} ピース`);
  return (
    <div className="solution__layout">
      <div
        className="board board--result"
        role="img"
        aria-label={`配置図 ${oreLines.join("、")}。属性別の配置鉱石ピース数 ${categoryLines.join("、")}`}
        style={{ gridTemplateColumns: `repeat(${width}, minmax(1.6rem, 2rem))` }}
      >
        {Array.from({ length: height }, (_, y) =>
          Array.from({ length: width }, (_, x) => {
            const i = y * width + x;
            const filled = labels[i] !== "";
            return (
              <span
                key={`${x}-${y}`}
                className={
                  filled
                    ? `result-cell ${resultCategoryClass(cats[i])} ${pieceEdgeClass(x, y, width, height, placementAt)}`
                    : "result-cell result-cell--empty"
                }
                style={filled ? outlineStyle(oreAt[i], oreIndexById) : undefined}
              >
                {labels[i] || "·"}
              </span>
            );
          }),
        )}
      </div>
      <p className="hint">属性別の配置鉱石ピース数</p>
      <ul className="category-usage" aria-label="属性別の配置鉱石ピース数">
        {groups.map((group) => (
          <li key={group.category} className="category-usage__group">
            <span className="category-usage__label">
              {`${group.category} ${group.count} ピース`}
              {group.rank != null ? <span className="category-usage__priority">{`優先${group.rank}`}</span> : null}
            </span>
            <ul className="category-usage__ores">
              {group.ores.map((row) => (
                <li key={row.oreId} className="category-usage__ore">
                  {`${row.name} × ${row.count}`}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <div className="legend">
        {solution.placements.map((placement, index) => {
          const ore = oreById.get(placement.oreId);
          const name = ore?.name ?? placement.oreId;
          return (
            <div key={`${placement.oreId}-${index}`} className="legend__item">
              <span
                className={`legend__mark ${resultCategoryClass(ore?.category)}`}
                style={outlineStyle(placement.oreId, oreIndexById)}
                aria-hidden="true"
              >
                {categoryLetter(ore?.category)}
              </span>
              <span>{name}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
