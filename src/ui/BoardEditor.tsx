import { cellAt, TARGET } from "../model/board";
import type { Board } from "../model/types";

interface BoardEditorProps {
  board: Board;
  disabled?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onToggle: (x: number, y: number) => void;
  onClear: () => void;
  onFill: () => void;
  onReset: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onLoad: () => void;
}

export function BoardEditor({
  board,
  disabled,
  canUndo,
  canRedo,
  onToggle,
  onClear,
  onFill,
  onReset,
  onUndo,
  onRedo,
  onSave,
  onLoad,
}: BoardEditorProps) {
  return (
    <section className="panel" aria-labelledby="board-heading">
      <h2 id="board-heading">設計図入力</h2>
      <p className="hint">マスをクリックして対象（■）と対象外（□）を切り替えます。</p>
      <div
        className="board"
        role="grid"
        aria-label="設計図盤面"
        style={{ gridTemplateColumns: `repeat(${board.width}, minmax(2rem, 2.4rem))` }}
      >
        {Array.from({ length: board.height }, (_, y) =>
          Array.from({ length: board.width }, (_, x) => {
            const target = cellAt(board, x, y) === TARGET;
            return (
              <button
                key={`${x}-${y}`}
                type="button"
                role="gridcell"
                className={target ? "board__cell board__cell--target" : "board__cell"}
                aria-pressed={target}
                aria-label={`${y + 1}行 ${x + 1}列 ${target ? "対象" : "対象外"}`}
                disabled={disabled}
                onClick={() => onToggle(x, y)}
              >
                <span aria-hidden="true">{target ? "■" : "□"}</span>
              </button>
            );
          }),
        )}
      </div>
      <div className="button-row">
        <button type="button" onClick={onClear} disabled={disabled}>
          全マス解除
        </button>
        <button type="button" onClick={onFill} disabled={disabled}>
          全マス選択
        </button>
        <button type="button" onClick={onReset} disabled={disabled}>
          リセット
        </button>
        <button type="button" onClick={onUndo} disabled={disabled || !canUndo}>
          1手戻す
        </button>
        <button type="button" onClick={onRedo} disabled={disabled || !canRedo}>
          1手進む
        </button>
        <button type="button" onClick={onSave} disabled={disabled}>
          盤面を保存
        </button>
        <button type="button" onClick={onLoad} disabled={disabled}>
          盤面を読み込み
        </button>
      </div>
    </section>
  );
}
