import { CATEGORIES } from "../constants";
import type { Ore } from "../model/types";
import { OrePreview } from "./OrePreview";

interface OreSelectorProps {
  ores: Ore[];
  selected: Record<string, boolean>;
  unlimited: boolean;
  limits: Record<string, number>;
  disabled?: boolean;
  onToggle: (oreId: string) => void;
  onSelectAll: (value: boolean) => void;
  onSelectCategory: (category: string, value: boolean) => void;
  onUnlimited: (value: boolean) => void;
  onLimitChange: (oreId: string, value: number) => void;
}

export function OreSelector({
  ores,
  selected,
  unlimited,
  limits,
  disabled,
  onToggle,
  onSelectAll,
  onSelectCategory,
  onUnlimited,
  onLimitChange,
}: OreSelectorProps) {
  const selectedCount = ores.filter((ore) => selected[ore.id]).length;
  const limitLabel = unlimited ? "所持数制限なし" : "所持数制限あり";

  return (
    <section className="panel" aria-labelledby="ore-heading">
      <details className="ore-selector">
        <summary className="ore-selector__summary">
          <span id="ore-heading" className="ore-selector__title" role="heading" aria-level={2}>
            使用鉱石
          </span>
          <span className="ore-selector__status">
            選択中 {selectedCount} / {ores.length}種類
          </span>
          <span className="ore-selector__limit">{limitLabel}</span>
        </summary>
      <div className="button-row">
        <button type="button" onClick={() => onSelectAll(true)} disabled={disabled}>
          すべて選択
        </button>
        <button type="button" onClick={() => onSelectAll(false)} disabled={disabled}>
          すべて解除
        </button>
        <label className="check-label">
          <input
            type="checkbox"
            checked={unlimited}
            disabled={disabled}
            onChange={(event) => onUnlimited(event.target.checked)}
          />
          所持数制限を使用しない
        </label>
      </div>
      {CATEGORIES.map((category) => {
        const group = ores.filter((ore) => ore.category === category);
        if (group.length === 0) return null;
        const allOn = group.every((ore) => selected[ore.id]);
        return (
          <fieldset key={category} className="ore-group">
            <legend>{category}</legend>
            <button
              type="button"
              className="linkish"
              disabled={disabled}
              onClick={() => onSelectCategory(category, !allOn)}
            >
              {allOn ? `${category}を解除` : `${category}を選択`}
            </button>
            <ul className="ore-list">
              {group.map((ore) => (
                <li key={ore.id} className="ore-item">
                  <label className="ore-item__select">
                    <input
                      type="checkbox"
                      checked={Boolean(selected[ore.id])}
                      disabled={disabled}
                      onChange={() => onToggle(ore.id)}
                    />
                    <span>
                      {ore.name}
                      {ore.aliases.length > 0 ? `（${ore.aliases.join("、")}）` : ""}
                    </span>
                  </label>
                  <OrePreview cells={ore.cells} name={ore.name} />
                  <label className="ore-item__limit">
                    所持数
                    <input
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      disabled={disabled || unlimited || !selected[ore.id]}
                      value={limits[ore.id] ?? 0}
                      aria-label={`${ore.name}の所持数`}
                      onChange={(event) => onLimitChange(ore.id, Number(event.target.value) || 0)}
                    />
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        );
      })}
      </details>
    </section>
  );
}
