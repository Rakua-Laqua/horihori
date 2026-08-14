import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { iron, pearl } from "../test/helpers";
import { OreSelector } from "./OreSelector";

const noop = (): void => {};

function renderOreSelector(overrides: {
  selected?: Record<string, boolean>;
  unlimited?: boolean;
  disabled?: boolean;
} = {}): string {
  return renderToStaticMarkup(
    <OreSelector
      ores={[pearl, iron]}
      selected={overrides.selected ?? { pearl: true, iron: false }}
      unlimited={overrides.unlimited ?? true}
      limits={{ pearl: 3, iron: 1 }}
      disabled={overrides.disabled}
      onToggle={noop}
      onSelectAll={noop}
      onSelectCategory={noop}
      onUnlimited={noop}
      onLimitChange={noop}
    />,
  );
}

describe("OreSelector", () => {
  it("初期状態ではdetailsが閉じ、要約と既存操作領域を出力する", () => {
    const html = renderOreSelector();
    const detailsTag = html.match(/<details\b[^>]*>/)?.[0];
    expect(detailsTag).toBeDefined();
    expect(detailsTag?.includes("open")).toBe(false);
    expect(html).toContain("<summary");
    expect(html).toContain('id="ore-heading"');
    expect(html).toContain('role="heading"');
    expect(html).toContain('aria-level="2"');
    expect(html).toContain("使用鉱石");
    expect(html).toContain("選択中 1 / 2種類");
    expect(html).toContain("所持数制限なし");
    expect(html).toContain("すべて選択");
    expect(html).toContain("すべて解除");
    expect(html).toContain("所持数制限を使用しない");
    expect(html).toContain("ラッキーを解除");
    expect(html).toContain("破壊を選択");
    expect(html).toContain("pearl");
    expect(html).toContain("iron");
    expect(html).toContain("pearlの形状");
    expect(html).toContain("ironの形状");
    expect(html).toContain("pearlの所持数");
    expect(html).toContain("ironの所持数");
  });

  it("選択数と制限状態はpropsに合わせて更新される", () => {
    const html = renderOreSelector({
      selected: { pearl: true, iron: true },
      unlimited: false,
    });
    expect(html).toContain("選択中 2 / 2種類");
    expect(html).toContain("所持数制限あり");
    expect(html.includes("所持数制限なし")).toBe(false);
  });
});
