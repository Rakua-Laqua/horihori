import type { SessionSnapshot } from "../workers/messages";

function formatCount(value: bigint): string {
  return value.toString();
}

function formatElapsed(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes === 0) return `${rest}秒`;
  return `${minutes}分${rest}秒`;
}

interface SolverStatusProps {
  snapshot: SessionSnapshot;
  searching: boolean;
  precheckMessage: string | null;
  onStop: () => void;
}

export function SolverStatus({ snapshot, searching, precheckMessage, onStop }: SolverStatusProps) {
  const statusText = statusLabel(snapshot);
  const complete = snapshot.status === "completed";
  const incomplete = snapshot.status === "cancelled" || snapshot.status === "failed";

  return (
    <section className="panel" aria-labelledby="status-heading">
      <h2 id="status-heading">探索状況</h2>
      <p role="status" aria-live="polite" className="status-line">
        <span className={`badge badge--${snapshot.status}`}>{statusText}</span>
        {complete ? " 全探索完了" : ""}
        {complete && snapshot.savedCount > 0n ? " / 全配置" : ""}
      </p>
      {complete && snapshot.savedCount > 0n ? (
        <p role="status">全 {formatCount(snapshot.savedCount)} 件</p>
      ) : null}
      {complete && snapshot.savedCount === 0n ? (
        <p role="status">条件を満たす全埋め配置はありません。</p>
      ) : null}
      {incomplete ? (
        <p role="status">
          探索未完了。現在までに {formatCount(snapshot.foundCount)} 件発見、
          {formatCount(snapshot.savedCount)} 件保存。
        </p>
      ) : null}
      {snapshot.interruptReason === "interrupted" ? <p role="status">前回の探索は未完了</p> : null}
      {snapshot.interruptReason === "quota" ? (
        <p role="status">
          保存容量が不足したため探索を停止しました。現在までに {formatCount(snapshot.savedCount)} 件を保存しました。
        </p>
      ) : null}
      {snapshot.errorMessage && snapshot.interruptReason !== "quota" && snapshot.interruptReason !== "interrupted" ? (
        <p role="status">{snapshot.errorMessage}</p>
      ) : null}
      {precheckMessage ? <p role="status">{precheckMessage}</p> : null}
      <dl className="stats">
        <div>
          <dt>発見済み解数</dt>
          <dd>{formatCount(snapshot.foundCount)}</dd>
        </div>
        <div>
          <dt>保存済み件数</dt>
          <dd>{formatCount(snapshot.savedCount)}</dd>
        </div>
        <div>
          <dt>探索ノード数</dt>
          <dd>{formatCount(snapshot.nodeCount)}</dd>
        </div>
        <div>
          <dt>経過時間</dt>
          <dd>{formatElapsed(snapshot.elapsedMs)}</dd>
        </div>
        <div>
          <dt>Worker数</dt>
          <dd>{snapshot.workerCount}</dd>
        </div>
      </dl>
      <button type="button" onClick={onStop} disabled={!searching}>
        停止
      </button>
      <p className="hint">
        全解数は探索が完走するまで確定表示しません。計算は GitHub Pages
        ではなく、この端末のブラウザ内だけで実行されます。
      </p>
    </section>
  );
}

function statusLabel(snapshot: SessionSnapshot): string {
  if (snapshot.status === "running") return "探索中";
  if (snapshot.status === "completed") return "完了";
  if (snapshot.status === "cancelled") return "停止";
  if (snapshot.status === "failed") return "未完了";
  return "待機";
}
