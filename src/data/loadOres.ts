import type { OreMaster } from "../model/types";
import oresUrl from "./ores.v1.json?url";

export async function loadOreMaster(): Promise<OreMaster> {
  const response = await fetch(oresUrl);
  if (!response.ok) {
    throw new Error(`鉱石マスターの読み込みに失敗しました (${response.status})`);
  }
  return (await response.json()) as OreMaster;
}
