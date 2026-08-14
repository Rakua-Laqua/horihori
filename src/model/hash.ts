import { normalizeRequiredCategories } from "../constants";

export function hashConditions(input: {
  width: number;
  height: number;
  cells: ArrayLike<number>;
  selectedOreIds: string[];
  unlimited: boolean;
  limits: Record<string, number>;
  masterVersion: string;
  requiredCategories?: string[];
}): string {
  const payload = JSON.stringify({
    w: input.width,
    h: input.height,
    c: Array.from(input.cells),
    o: [...input.selectedOreIds].sort(),
    u: input.unlimited,
    l: input.unlimited ? null : input.limits,
    m: input.masterVersion,
    r: normalizeRequiredCategories(input.requiredCategories),
  });
  return fnv1a(payload);
}

function fnv1a(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
