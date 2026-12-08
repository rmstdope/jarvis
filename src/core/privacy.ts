import { loadTeamConfig } from "./config.ts";
import type { ResolvedModel } from "../providers/types.ts";

/** Whether a document body may be included in a prompt sent to this model. */
export function maySendDocumentBodyToModel(dataDir: string, model: Pick<ResolvedModel, "local">, source: string): boolean {
  return model.local || source !== "meeting" || loadTeamConfig(dataDir).privacy.transcriptsToCloud;
}
