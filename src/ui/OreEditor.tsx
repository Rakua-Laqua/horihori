import { useMemo, useState } from "react";
import { CATEGORIES } from "../constants";
import { normalizeCells } from "../solver/geometry";

const SIZE = 4;

export function OreEditor() {
  const [cells, setCells] = useState<boolean[]>(() => Array.from({ length: SIZE * SIZE }, () => false));
  const [name, setName] = useState("新しい鉱石");
  const [id, setId] = useState("new_ore");
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [allowMirror, setAllowMirror] = useState(true);
  const [source, setSource] = useState("");
  const [verifiedAt, setVerifiedAt] = useState("2026-08-14");
  const [copied, setCopied] = useState(false);

  const json = useMemo(() => {
    const selected: Array<[number, number]> = [];
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        if (cells[y * SIZE + x]) selected.push([x, y]);
      }
    }
    return JSON.stringify(
      {
        id,
        name,
        canonicalName: name,
        aliases: [],
        category,
        cells: normalizeCells(selected),
        allowMirror,
        source,
        verifiedAt,
        gameVersion: "1.1.0",
      },
      null,
      2,
    );
  }, [allowMirror, category, cells, id, name, source, verifiedAt]);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <details className="panel">
      <summary>開発用 鉱石エディター</summary>
      <p className="hint">4×4をクリックして形状を作り、JSONを生成します。回転は生成しません。</p>
      <div
        className="board"
        role="grid"
        aria-label="鉱石形状エディター"
        style={{ gridTemplateColumns: `repeat(${SIZE}, minmax(2rem, 2.4rem))` }}
      >
        {Array.from({ length: SIZE }, (_, y) =>
          Array.from({ length: SIZE }, (_, x) => {
            const on = cells[y * SIZE + x];
            return (
              <button
                key={`${x}-${y}`}
                type="button"
                role="gridcell"
                className={on ? "board__cell board__cell--target" : "board__cell"}
                aria-pressed={on}
                aria-label={`${y + 1}行 ${x + 1}列 ${on ? "使用" : "未使用"}`}
                onClick={() => {
                  const next = cells.slice();
                  next[y * SIZE + x] = !next[y * SIZE + x];
                  setCells(next);
                }}
              >
                {on ? "■" : "□"}
              </button>
            );
          }),
        )}
      </div>
      <div className="editor-fields">
        <label>
          ID
          <input value={id} onChange={(event) => setId(event.target.value)} />
        </label>
        <label>
          名称
          <input value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          属性
          <select value={category} onChange={(event) => setCategory(event.target.value)}>
            {CATEGORIES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            checked={allowMirror}
            onChange={(event) => setAllowMirror(event.target.checked)}
          />
          左右反転を許可
        </label>
        <label>
          出典
          <input value={source} onChange={(event) => setSource(event.target.value)} />
        </label>
        <label>
          確認日
          <input type="date" value={verifiedAt} onChange={(event) => setVerifiedAt(event.target.value)} />
        </label>
      </div>
      <div className="button-row">
        <button type="button" onClick={() => void copy()}>
          JSONをコピー
        </button>
        {copied ? <span role="status">コピーしました</span> : null}
      </div>
      <label>
        生成JSON
        <textarea readOnly rows={16} value={json} spellCheck={false} />
      </label>
    </details>
  );
}
