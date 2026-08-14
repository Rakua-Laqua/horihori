interface OrePreviewProps {
  cells: Array<[number, number]>;
  name: string;
}

export function OrePreview({ cells, name }: OrePreviewProps) {
  const width = cells.reduce((max, [x]) => Math.max(max, x + 1), 1);
  const height = cells.reduce((max, [, y]) => Math.max(max, y + 1), 1);
  const filled = new Set(cells.map(([x, y]) => `${x},${y}`));
  return (
    <div
      className="ore-preview"
      role="img"
      aria-label={`${name}の形状`}
      style={{ gridTemplateColumns: `repeat(${width}, 0.7rem)` }}
    >
      {Array.from({ length: height }, (_, y) =>
        Array.from({ length: width }, (_, x) => (
          <span
            key={`${x}-${y}`}
            className={filled.has(`${x},${y}`) ? "ore-preview__fill" : "ore-preview__empty"}
            aria-hidden="true"
          >
            {filled.has(`${x},${y}`) ? "■" : "·"}
          </span>
        )),
      )}
    </div>
  );
}
