import { useEffect, useMemo, useRef, useState } from "react";
import { CATEGORIES, DEFAULT_BATCH_SIZE, DEFAULT_BOARD_SIZE, normalizeCategoryPriorities, normalizeRequiredCategories, PAGE_SIZE, toggleCategoryPriority } from "./constants";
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
import type { Board, OreMaster, SolutionFilter, StoredSolution } from "./model/types";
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
        setRequiredCategories(normalizeCategoryPriorities(saved?.requiredCategories));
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
    });
  }, [board, selected, unlimited, limits, workerCount, filter, requiredCategories, master]);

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
    const clickOrder = normalizeCategoryPriorities(requiredCategories);
    const categories = normalizeRequiredCategories(requiredCategories);
    const check = precheck(board, selectedOres, unlimited ? null : limits, categories);
    if (!check.ok) {
      setPrecheckMessage(check.message);
      return;
    }
    setFilter({ categoryPriorities: clickOrder });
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
          だけで探索します。必須属性のAND条件に一致する解だけを数え、一致した解IDは上限なく IndexedDB へ保存します。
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
            {CATEGORIES.map((category) => {
              const rank = requiredCategories.indexOf(category);
              return (
                <label key={category} className="check-label">
                  <input
                    type="checkbox"
                    checked={rank >= 0}
                    disabled={searching}
                    aria-label={rank >= 0 ? `${category} 選択順${rank + 1}` : category}
                    onChange={() => setRequiredCategories((cur) => toggleCategoryPriority(cur, category))}
                  />
                  {rank >= 0 ? `${rank + 1} ${category}` : category}
                </label>
              );
            })}
          </fieldset>
        </div>
        <p id="worker-help" className="hint">
          端末の hardwareConcurrency を参考にした初期値です。スマートフォンでは少なめにしています。
        </p>
        <p id="required-category-help" className="hint">
          必須属性は複数選択できます。選んだ全属性を各1個以上含む解だけを一致解とします（AND条件）。0個選択は条件なしです。選択順が結果の優先順位、1が最優先です。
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
