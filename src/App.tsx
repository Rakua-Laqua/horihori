import { useEffect, useMemo, useRef, useState } from "react";
import { clampRetentionCap, CATEGORIES, DEFAULT_BATCH_SIZE, DEFAULT_BOARD_SIZE, DEFAULT_RETENTION_CAP, normalizeRequiredCategories, PAGE_SIZE } from "./constants";
import { loadOreMaster } from "./data/loadOres";
import {
  cloneBoard,
  countTargets,
  createBoard,
  deserializeBoard,
  EMPTY,
  fillAll,
  serializeBoard,
  TARGET,
  toggleCell,
} from "./model/board";
import { hashConditions } from "./model/hash";
import type { Board, OreMaster, RetentionMode, SolutionFilter, StoredSolution } from "./model/types";
import { precheck } from "./solver/feasibility";
import {
  defaultFilter,
  loadBoardSnapshot,
  loadSettings,
  saveBoardSnapshot,
  saveSettings,
} from "./storage/SettingsStorage";
import { createSolutionStore } from "./storage/SolutionStore";
import { formatBytes, getStorageEstimate, requestPersistentStorage } from "./storage/StorageQuota";
import { BoardEditor } from "./ui/BoardEditor";
import { OreEditor } from "./ui/OreEditor";
import { OreSelector } from "./ui/OreSelector";
import { SolutionViewer } from "./ui/SolutionViewer";
import { SolverStatus } from "./ui/SolverStatus";
import type { SessionSnapshot } from "./workers/messages";
import { SearchSession } from "./workers/SearchSession";
import { WorkerPool } from "./workers/WorkerPool";

function defaultWorkerCount(): number {
  const hc = globalThis.navigator?.hardwareConcurrency ?? 2;
  const ua = globalThis.navigator?.userAgent ?? "";
  const mobile = /Mobi|Android|iPhone|iPad/i.test(ua);
  if (mobile) return Math.max(1, Math.min(2, Math.floor(hc / 2) || 1));
  return Math.max(1, Math.min(8, Math.floor(hc / 2) || 1));
}

const idleSnapshot: SessionSnapshot = {
  runId: null,
  status: "idle",
  foundCount: 0n,
  savedCount: 0n,
  nodeCount: 0n,
  workerCount: 0,
  startedAt: null,
  elapsedMs: 0,
  errorMessage: null,
  interruptReason: null,
  requiredCategories: [],
  retentionCap: DEFAULT_RETENTION_CAP,
  retentionMode: "stop",
};

export function App() {
  const storeRef = useRef(createSolutionStore());
  const sessionRef = useRef<SearchSession | null>(null);
  const [master, setMaster] = useState<OreMaster | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [board, setBoard] = useState<Board>(() => createBoard());
  const [history, setHistory] = useState<Board[]>(() => [createBoard()]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [unlimited, setUnlimited] = useState(true);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [workerCount, setWorkerCount] = useState(defaultWorkerCount);
  const [requiredCategories, setRequiredCategories] = useState<string[]>([]);
  const [retentionCapText, setRetentionCapText] = useState(String(DEFAULT_RETENTION_CAP));
  const [retentionMode, setRetentionMode] = useState<RetentionMode>("stop");
  const [filter, setFilter] = useState<SolutionFilter>(() => defaultFilter());
  const [snapshot, setSnapshot] = useState<SessionSnapshot>(idleSnapshot);
  const [now, setNow] = useState(Date.now());
  const [precheckMessage, setPrecheckMessage] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [pageItems, setPageItems] = useState<StoredSolution[]>([]);
  const [totalMatched, setTotalMatched] = useState(0n);
  const [estimateText, setEstimateText] = useState("ストレージ使用量を確認中");
  const [persistText, setPersistText] = useState<string | null>(null);
  const [boardMessage, setBoardMessage] = useState<string | null>(null);

  const ores = master?.ores ?? [];
  const searching = snapshot.status === "running";

  useEffect(() => {
    let cancelled = false;
    void loadOreMaster()
      .then((data) => {
        if (cancelled) return;
        setMaster(data);
        const saved = loadSettings();
        const initialSelected: Record<string, boolean> = {};
        const initialLimits: Record<string, number> = {};
        for (const ore of data.ores) {
          initialSelected[ore.id] = saved?.selectedOreIds ? saved.selectedOreIds.includes(ore.id) : true;
          initialLimits[ore.id] = saved?.limits[ore.id] ?? 0;
        }
        if (saved?.board) setBoard(deserializeBoard(saved.board));
        if (saved?.board) {
          const restored = deserializeBoard(saved.board);
          setHistory([restored]);
          setHistoryIndex(0);
        }
        setSelected(initialSelected);
        setUnlimited(saved?.unlimited ?? true);
        setLimits(initialLimits);
        setWorkerCount(saved?.workerCount ?? defaultWorkerCount());
        setRequiredCategories(normalizeRequiredCategories(saved?.requiredCategories));
        setRetentionCapText(String(saved?.retentionCap ?? DEFAULT_RETENTION_CAP));
        setRetentionMode(saved?.retentionMode === "count" ? "count" : "stop");
        setFilter(saved?.filter ?? defaultFilter());
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : "鉱石マスターを読み込めませんでした");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const session = new SearchSession(storeRef.current, new WorkerPool());
    sessionRef.current = session;
    const unsub = session.subscribe(setSnapshot);
    void session.restoreFromStore();
    return () => {
      unsub();
      session.cancel();
    };
  }, []);

  useEffect(() => {
    if (!searching) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [searching]);

  useEffect(() => {
    if (!master) return;
    saveSettings({
      board: serializeBoard(board),
      selectedOreIds: Object.entries(selected)
        .filter(([, on]) => on)
        .map(([id]) => id),
      unlimited,
      limits,
      workerCount,
      filter,
      requiredCategories,
      retentionCap: clampRetentionCap(retentionCapText),
      retentionMode,
    });
  }, [board, selected, unlimited, limits, workerCount, filter, requiredCategories, retentionCapText, retentionMode, master]);

  useEffect(() => {
    let cancelled = false;
    const runId = snapshot.runId;
    if (!runId || snapshot.status === "running" || !master) {
      if (!runId) {
        setPageItems([]);
        setTotalMatched(0n);
      }
      return;
    }
    const offset = page * PAGE_SIZE;
    void storeRef.current.getPage(runId, offset, PAGE_SIZE, filter, master.ores).then((result) => {
      if (cancelled) return;
      setPageItems(result.items);
      setTotalMatched(result.totalMatched);
    });
    return () => {
      cancelled = true;
    };
  }, [snapshot.runId, snapshot.status, page, filter, master]);

  useEffect(() => {
    void refreshEstimate();
  }, [snapshot.status]);

  const liveSnapshot = useMemo(() => {
    if (snapshot.status !== "running" || !snapshot.startedAt) return snapshot;
    return { ...snapshot, elapsedMs: now - snapshot.startedAt };
  }, [now, snapshot]);

  const selectedOres = useMemo(() => ores.filter((ore) => selected[ore.id]), [ores, selected]);

  const pushBoard = (next: Board): void => {
    const trimmed = history.slice(0, historyIndex + 1);
    trimmed.push(cloneBoard(next));
    if (trimmed.length > 200) trimmed.shift();
    setHistory(trimmed);
    setHistoryIndex(trimmed.length - 1);
    setBoard(next);
  };

  const refreshEstimate = async (): Promise<void> => {
    const estimate = await getStorageEstimate();
    if (!estimate) {
      setEstimateText("このブラウザはストレージ使用量の概算を提供しません。");
      return;
    }
    setEstimateText(
      `使用量 ${formatBytes(estimate.usage)} / 推定クォータ ${formatBytes(estimate.quota)}（許可は前提にしません）`,
    );
  };

  const startSearch = async (): Promise<void> => {
    setPrecheckMessage(null);
    const cap = clampRetentionCap(retentionCapText);
    setRetentionCapText(String(cap));
    const categories = normalizeRequiredCategories(requiredCategories);
    const check = precheck(board, selectedOres, unlimited ? null : limits, categories);
    if (!check.ok) {
      setPrecheckMessage(check.message);
      return;
    }
    setPage(0);
    setPageItems([]);
    setTotalMatched(0n);
    try {
      await sessionRef.current?.start(
        {
          board,
          ores: selectedOres,
          limits: unlimited ? null : limits,
          batchSize: DEFAULT_BATCH_SIZE,
          masterVersion: master?.masterVersion ?? "1.0.0",
          conditionHash: hashConditions({
            width: board.width,
            height: board.height,
            cells: board.cells,
            selectedOreIds: selectedOres.map((ore) => ore.id),
            unlimited,
            limits,
            masterVersion: master?.masterVersion ?? "1.0.0",
            requiredCategories: categories,
          }),
          requiredCategories: categories,
          retentionCap: cap,
          retentionMode,
        },
        workerCount,
      );
    } catch (error) {
      setPrecheckMessage(error instanceof Error ? error.message : "探索を開始できませんでした。");
    }
  };

  if (loadError) {
    return (
      <main className="app">
        <h1>ほりほりドリル 全埋め配置ソルバー</h1>
        <p role="alert">{loadError}</p>
      </main>
    );
  }

  if (!master) {
    return (
      <main className="app">
        <h1>ほりほりドリル 全埋め配置ソルバー</h1>
        <p role="status">鉱石マスターを読み込み中です。</p>
      </main>
    );
  }

  return (
    <main className="app">
      <header className="hero">
        <h1>ほりほりドリル 全埋め配置ソルバー</h1>
        <p>
          対象マスを鉱石で隙間なく埋める配置を、このブラウザ内の Worker
          だけで探索します。必須属性のAND条件に一致する解だけを数え、解IDは大域上限の範囲で保持します。
        </p>
      </header>
      <BoardEditor
        board={board}
        disabled={searching}
        canUndo={historyIndex > 0}
        canRedo={historyIndex < history.length - 1}
        onToggle={(x, y) => pushBoard(toggleCell(board, x, y))}
        onClear={() => pushBoard(fillAll(board, EMPTY))}
        onFill={() => pushBoard(fillAll(board, TARGET))}
        onReset={() => {
          const reset = createBoard(DEFAULT_BOARD_SIZE, DEFAULT_BOARD_SIZE);
          setHistory([reset]);
          setHistoryIndex(0);
          setBoard(reset);
        }}
        onUndo={() => {
          if (historyIndex <= 0) return;
          const next = historyIndex - 1;
          setHistoryIndex(next);
          setBoard(cloneBoard(history[next]));
        }}
        onRedo={() => {
          if (historyIndex >= history.length - 1) return;
          const next = historyIndex + 1;
          setHistoryIndex(next);
          setBoard(cloneBoard(history[next]));
        }}
        onSave={() => {
          saveBoardSnapshot(board);
          setBoardMessage("盤面を LocalStorage に保存しました。");
        }}
        onLoad={() => {
          const loaded = loadBoardSnapshot();
          if (!loaded) {
            setBoardMessage("保存された盤面がありません。");
            return;
          }
          pushBoard(loaded);
          setBoardMessage("保存した盤面を読み込みました。");
        }}
      />
      {boardMessage ? <p role="status">{boardMessage}</p> : null}
      <p className="hint">対象マス {countTargets(board)} / 鉱石マスター {master.masterVersion}</p>
      <OreSelector
        ores={ores}
        selected={selected}
        unlimited={unlimited}
        limits={limits}
        disabled={searching}
        onToggle={(oreId) => setSelected((cur) => ({ ...cur, [oreId]: !cur[oreId] }))}
        onSelectAll={(value) => {
          const next: Record<string, boolean> = {};
          for (const ore of ores) next[ore.id] = value;
          setSelected(next);
        }}
        onSelectCategory={(category, value) => {
          setSelected((cur) => {
            const next = { ...cur };
            for (const ore of ores) {
              if (ore.category === category) next[ore.id] = value;
            }
            return next;
          });
        }}
        onUnlimited={setUnlimited}
        onLimitChange={(oreId, value) => setLimits((cur) => ({ ...cur, [oreId]: Math.max(0, value) }))}
      />
      <section className="panel" aria-labelledby="run-heading">
        <h2 id="run-heading">探索実行</h2>
        <div className="search-controls">
          <label>
            Worker数
            <input
              type="number"
              min={1}
              max={16}
              value={workerCount}
              disabled={searching}
              aria-describedby="worker-help"
              onChange={(event) => setWorkerCount(Math.max(1, Math.min(16, Number(event.target.value) || 1)))}
            />
          </label>
          <fieldset className="search-required" disabled={searching} aria-describedby="required-category-help">
            <legend>必須属性</legend>
            {CATEGORIES.map((category) => (
              <label key={category} className="check-label">
                <input
                  type="checkbox"
                  checked={requiredCategories.includes(category)}
                  disabled={searching}
                  onChange={() => {
                    setRequiredCategories((cur) =>
                      normalizeRequiredCategories(
                        cur.includes(category) ? cur.filter((item) => item !== category) : [...cur, category],
                      ),
                    );
                  }}
                />
                {category}
              </label>
            ))}
          </fieldset>
          <label>
            保持上限
            <input
              type="number"
              min={1}
              max={50000}
              value={retentionCapText}
              disabled={searching}
              aria-describedby="retention-help"
              onChange={(event) => setRetentionCapText(event.target.value)}
            />
          </label>
          <fieldset className="search-mode" disabled={searching}>
            <legend>上限到達時</legend>
            <label className="check-label">
              <input
                type="radio"
                name="retention-mode"
                value="stop"
                checked={retentionMode === "stop"}
                disabled={searching}
                onChange={() => setRetentionMode("stop")}
              />
              停止（stop）
            </label>
            <label className="check-label">
              <input
                type="radio"
                name="retention-mode"
                value="count"
                checked={retentionMode === "count"}
                disabled={searching}
                onChange={() => setRetentionMode("count")}
              />
              総数だけ数える（count）
            </label>
          </fieldset>
        </div>
        <p id="worker-help" className="hint">
          端末の hardwareConcurrency を参考にした初期値です。スマートフォンでは少なめにしています。
        </p>
        <p id="required-category-help" className="hint">
          必須属性は複数選択できます。選んだ全属性を各1個以上含む解だけを一致解とします（AND条件）。0個選択は条件なしです。
        </p>
        <p id="retention-help" className="hint">
          保持上限は開始時に1〜50000へ丸めます。既定は5000件・stopです。stopは上限で探索を止め、countはID保持を止めて一致総数を最後まで数えます。
        </p>
        <div className="button-row">
          <button type="button" className="primary" onClick={() => void startSearch()} disabled={searching}>
            全配置を計算
          </button>
        </div>
      </section>
      <SolverStatus
        snapshot={liveSnapshot}
        searching={searching}
        precheckMessage={precheckMessage}
        onStop={() => sessionRef.current?.cancel()}
      />
      <SolutionViewer
        ores={ores}
        boardWidth={board.width}
        boardHeight={board.height}
        items={pageItems}
        page={page}
        totalMatched={totalMatched}
        filter={filter}
        disabled={searching}
        onPageChange={setPage}
        onFilterChange={(next) => {
          setFilter(next);
          setPage(0);
        }}
      />
      <section className="panel" aria-labelledby="storage-heading">
        <h2 id="storage-heading">保存領域</h2>
        <p role="status">{estimateText}</p>
        <div className="button-row">
          <button
            type="button"
            onClick={() => {
              void requestPersistentStorage().then((ok) => {
                setPersistText(ok ? "永続ストレージが許可されました。" : "永続ストレージは許可されませんでした。通常保存で継続します。");
              });
            }}
          >
            永続ストレージを要求
          </button>
          <button
            type="button"
            disabled={searching}
            onClick={() => {
              void (async () => {
                await storeRef.current.deleteAll();
                await sessionRef.current?.restoreFromStore();
                setPageItems([]);
                setTotalMatched(0n);
                void refreshEstimate();
              })();
            }}
          >
            過去の探索結果を削除
          </button>
          <button type="button" onClick={() => void refreshEstimate()}>
            使用量を再表示
          </button>
        </div>
        {persistText ? <p role="status">{persistText}</p> : null}
      </section>
      <OreEditor />
    </main>
  );
}
