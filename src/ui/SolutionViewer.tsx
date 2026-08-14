import { PAGE_SIZE } from "../constants";
import type { Ore, SolutionFilter, StoredSolution } from "../model/types";
import { OrePreview } from "./OrePreview";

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

  return (
    <section className="panel" aria-labelledby="result-heading">
      <h2 id="result-heading">探索結果</h2>
      <fieldset className="filters">
        <legend>絞り込み</legend>
        <p className="hint">
          後段の絞り込みは保持した解IDだけが対象です。探索時の必須鉱石条件とは別です。
        </p>
        <label>
          含む鉱石
          <select
            value={filter.includeOreIds[0] ?? ""}
            disabled={disabled}
            onChange={(event) =>
              onFilterChange({
                ...filter,
                includeOreIds: event.target.value ? [event.target.value] : [],
              })
            }
          >
            <option value="">指定なし</option>
            {ores.map((ore) => (
              <option key={ore.id} value={ore.id}>
                {ore.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          含まない鉱石
          <select
            value={filter.excludeOreIds[0] ?? ""}
            disabled={disabled}
            onChange={(event) =>
              onFilterChange({
                ...filter,
                excludeOreIds: event.target.value ? [event.target.value] : [],
              })
            }
          >
            <option value="">指定なし</option>
            {ores.map((ore) => (
              <option key={ore.id} value={ore.id}>
                {ore.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          属性
          <select
            value={filter.category}
            disabled={disabled}
            onChange={(event) => onFilterChange({ ...filter, category: event.target.value })}
          >
            <option value="">指定なし</option>
            {[...new Set(ores.map((ore) => ore.category))].map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </label>
        <label>
          使用ピース数
          <input
            type="number"
            min={1}
            disabled={disabled}
            value={filter.pieceCount ?? ""}
            onChange={(event) =>
              onFilterChange({
                ...filter,
                pieceCount: event.target.value === "" ? null : Number(event.target.value),
              })
            }
          />
        </label>
        <label>
          特定鉱石
          <select
            value={filter.oreCountId}
            disabled={disabled}
            onChange={(event) => onFilterChange({ ...filter, oreCountId: event.target.value })}
          >
            <option value="">指定なし</option>
            {ores.map((ore) => (
              <option key={ore.id} value={ore.id}>
                {ore.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          特定鉱石の個数
          <input
            type="number"
            min={0}
            disabled={disabled || !filter.oreCountId}
            value={filter.oreCountValue ?? ""}
            onChange={(event) =>
              onFilterChange({
                ...filter,
                oreCountValue: event.target.value === "" ? null : Number(event.target.value),
              })
            }
          />
        </label>
      </fieldset>
      <p role="status">表示対象 {totalMatched.toString()} 件（この画面には現在ページのみ読み込み）</p>
      <div className="button-row">
        <button type="button" disabled={disabled || page <= 0} onClick={() => onPageChange(page - 1)}>
          前へ
        </button>
        <span>
          {pager.label}
        </span>
        <button
          type="button"
          disabled={disabled || !pager.canNext}
          onClick={() => onPageChange(page + 1)}
        >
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
  return (
    <div className="solution__layout">
      <div
        className="board board--result"
        role="img"
        aria-label={`配置図 ${usage.join("、")}`}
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
      <ul className="usage-list">
        {usage.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="legend">
        {solution.placements.map((placement, index) => {
          const ore = oreById.get(placement.oreId);
          return (
            <div key={`${placement.oreId}-${index}`} className="legend__item">
              <span className={`result-cell result-cell--${index % 8}`}>{pieceLabel(index)}</span>
              <span>
                {ore?.name ?? placement.oreId}
                {placement.mirrored ? "（左右反転）" : ""}
              </span>
              {ore ? <OrePreview cells={ore.cells} name={ore.name} /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
