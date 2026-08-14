import { PAGE_SIZE, CATEGORIES, toggleCategoryPriority } from "../constants";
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

function pieceLabel(index: number): string {
  let n = index;
  let label = "";
  do {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return label;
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
  const oreById = new Map(ores.map((ore) => [ore.id, ore]));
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
            oreById={oreById}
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
  oreById,
}: {
  width: number;
  height: number;
  solution: StoredSolution;
  oreById: Map<string, Ore>;
}) {
  const labels = new Array<string>(width * height).fill("");
  const marks = new Array<number>(width * height).fill(-1);
  solution.placements.forEach((placement, index) => {
    const letter = pieceLabel(index);
    for (const [x, y] of placement.cells) {
      labels[y * width + x] = letter;
      marks[y * width + x] = index;
    }
  });
  const usage = Object.entries(solution.usage).map(([oreId, count]) => {
    const ore = oreById.get(oreId);
    return `${ore?.name ?? oreId} × ${count}`;
  });
  const categoryLines = CATEGORIES.filter((category) => (solution.categoryCounts[category] ?? 0) > 0).map(
    (category) => `${category} ${solution.categoryCounts[category]} ピース`,
  );
  return (
    <div className="solution__layout">
      <div
        className="board board--result"
        role="img"
        aria-label={`配置図 ${usage.join("、")}。属性別の配置鉱石ピース数 ${categoryLines.join("、")}`}
        style={{ gridTemplateColumns: `repeat(${width}, minmax(1.6rem, 2rem))` }}
      >
        {Array.from({ length: height }, (_, y) =>
          Array.from({ length: width }, (_, x) => {
            const i = y * width + x;
            const mark = marks[i];
            return (
              <span
                key={`${x}-${y}`}
                className={mark >= 0 ? `result-cell result-cell--${mark % 8}` : "result-cell result-cell--empty"}
              >
                {labels[i] || "·"}
              </span>
            );
          }),
        )}
      </div>
      <p className="hint">使用した鉱石の個数（鉱石ピース数）</p>
      <ul className="usage-list">
        {usage.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="hint">属性別の配置鉱石ピース数</p>
      <ul className="usage-list" aria-label="属性別の配置鉱石ピース数">
        {categoryLines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="legend">
        {solution.placements.map((placement, index) => {
          const ore = oreById.get(placement.oreId);
          const letter = pieceLabel(index);
          const name = ore?.name ?? placement.oreId;
          return (
            <div key={`${placement.oreId}-${index}`} className="legend__item">
              <span className={`legend__mark result-cell--${index % 8}`} aria-hidden="true">
                {letter}
              </span>
              <span>{name}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
