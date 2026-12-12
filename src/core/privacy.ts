import { loadTeamConfig } from "./config.ts";
import type { ResolvedModel } from "../providers/types.ts";

/** Why a meeting was held back, in the words every step uses. */
export const HELD_REASON = "your team keeps meeting transcripts off cloud models";
/** The fix a step that refuses one meeting prints. */
export const ADD_LOCAL_MODEL = "fix: add a local model in ~/.jarvis/models.toml";
/** {@link ADD_LOCAL_MODEL} where meetings were left out of work that otherwise ran. */
export const ADD_LOCAL_MODEL_TO_INCLUDE = `${ADD_LOCAL_MODEL} to include them`;

/** The count line and fix line that follow a step's summary; none when it held nothing back. */
export function heldBackLines(count: number, from = ""): string[] {
  return count ? [`held back ${count} meeting(s)${from}: ${HELD_REASON}`, ADD_LOCAL_MODEL_TO_INCLUDE] : [];
}

/** Whether a document body may be included in a prompt sent to this model. */
export function maySendDocumentBodyToModel(dataDir: string, model: Pick<ResolvedModel, "local">, source: string): boolean {
  return model.local || source !== "meeting" || loadTeamConfig(dataDir).privacy.transcriptsToCloud;
}
