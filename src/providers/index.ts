import { ModelsConfigError, modelsSignature } from "./models.ts";
import { createRouter, type Router } from "./router.ts";
import type { Fix } from "./types.ts";

let cached: Promise<Router> | null = null;
let cachedSig = "";
let override: Router | null | undefined;

/**
 * Process-wide router, created once per version of models.toml (availability probes run in parallel at creation).
 * An edit to the file (see {@link modelsSignature}) drops the cached router, so a long-running serve uses a changed
 * config on its next call. A creation that fails (an unloadable models.toml) is not kept either.
 */
export function getRouter(): Promise<Router | null> {
  if (override !== undefined) return Promise.resolve(override);
  const sig = modelsSignature();
  if (cached && sig !== cachedSig) cached = null;
  if (!cached) {
    cachedSig = sig;
    const created = createRouter();
    cached = created;
    created.catch(() => {
      if (cached === created) cached = null;
    });
  }
  return cached;
}

/** Why the model steps are skipped: models.toml cannot be loaded. */
export interface ModelsNote {
  /** The models.toml that could not be loaded. */
  path: string;
  /** The file and the cause. */
  summary: string;
  /** {@link ModelsNote.summary} saying the model steps are skipped: what a terminal prints as `note:`. */
  message: string;
  /** The fix for this cause. */
  fix: Fix;
}

/**
 * {@link getRouter} for everything a model is only an extra to, which is every caller but `jarvis models` and
 * `jarvis doctor`: a models.toml that cannot be loaded gives no router and a note saying so, never a failure.
 */
export async function loadRouter(): Promise<{ router: Router | null; note: ModelsNote | null }> {
  try {
    return { router: await getRouter(), note: null };
  } catch (e) {
    if (!(e instanceof ModelsConfigError)) throw e;
    return { router: null, note: { path: e.path, summary: e.summary, message: `${e.summary}; model steps skipped`, fix: e.fix } };
  }
}

export function setRouterForTests(r: Router | null | undefined): void {
  override = r;
  cached = null;
}
