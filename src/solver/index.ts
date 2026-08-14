export { generateVariants, makeSolutionId, mirrorX, normalizeCells } from "./geometry";
export { canSumTo, precheck } from "./feasibility";
export {
  getRootPlacementIndices,
  prepareProblem,
  sliceExclusive,
  solvePartition,
} from "./engine";
export type { PreparedProblem, SolveInput, SolveStats } from "./engine";
