import { createContext, useContext } from 'react';
import type { Part, Recipe } from './catalog';
export type Binding = { recipe: Recipe; part: Part };
export type LinkTarget =
  | { tab: 'recipes'; id?: number; partId?: number; runId?: string; seed?: number }
  | { tab: 'workpieces'; id: number }
  | { tab: 'monitor'; binding: Binding }
  | { tab: 'task'; taskId: number }
  | { tab: 'flow'; flowId?: string }
  | { tab: 'trace'; runId: string };

export interface RunBinding {
  recipeId: number; recipeCode: string; recipeVersion: number; recipeName: string;
  partId: number; partCode: string; partVersion: number; partName: string;
  label: string; source: string; destination: string; minScore?: number;
}
export const ProductionLinks = createContext<{
  target?: LinkTarget;
  go: (target: LinkTarget) => void;
}>({ go: () => {} });
export const useProductionLinks = () => useContext(ProductionLinks);
