/** Saving as you type: debounced, one request at a time, retrying until the newest text is written. DOM-free. */

/** What is being edited. */
export interface Draft { title: string; body: string }
/** `clean` nothing changed yet; `empty` a title or text is missing, so nothing is written. */
export type SaveState = "clean" | "saving" | "saved" | "empty" | "failed";

export interface AutosaveOpts {
  save(draft: Draft): Promise<unknown>;
  onState?(state: SaveState): void;
  delayMs?: number;
  retryMs?: number;
}

export interface Autosave {
  change(draft: Draft): void;
  /** Save now; true when the newest text is written. */
  flush(): Promise<boolean>;
  state(): SaveState;
  /** True once the draft differs from what it started as. */
  changed(): boolean;
  /** The newest draft is not written yet. */
  unsaved(): boolean;
  draft(): Draft;
  /** Forget what is not saved and stop retrying; resolves when a request already under way is over. */
  stop(): Promise<void>;
}

const same = (a: Draft, b: Draft): boolean => a.title === b.title && a.body === b.body;
const complete = (d: Draft): boolean => !!d.title.trim() && !!d.body.trim();

export function createAutosave(start: Draft, o: AutosaveOpts): Autosave {
  let latest = start;
  let written = start;
  let state: SaveState = "clean";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  let stopped = false;

  const set = (s: SaveState): void => {
    if (s === state) return;
    state = s;
    o.onState?.(s);
  };
  const schedule = (ms: number): void => {
    clearTimeout(timer);
    timer = setTimeout(() => void pump(), ms);
  };
  const pump = (): Promise<void> => {
    clearTimeout(timer);
    if (running) return running;
    if (stopped || !complete(latest) || same(latest, written)) return Promise.resolve();
    const sending = latest;
    set("saving");
    running = Promise.resolve()
      .then(() => o.save(sending))
      .then(() => {
        running = null;
        written = sending;
        if (stopped) return;
        if (!complete(latest)) set("empty");
        else if (same(latest, written)) set("saved");
        else schedule(o.delayMs ?? 1000);
      }, () => {
        running = null;
        if (stopped) return;
        if (complete(latest) && same(latest, written)) return set(same(latest, start) ? "clean" : "saved"); // typed back to what is on disk
        set(complete(latest) ? "failed" : "empty");
        schedule(o.retryMs ?? 5000);
      });
    return running;
  };

  return {
    change(draft) {
      if (stopped || same(draft, latest)) return;
      latest = draft;
      if (!complete(draft)) { clearTimeout(timer); set("empty"); return; }
      // Back to what is on disk with nothing in flight: nothing to send.
      if (!running && same(draft, written)) { clearTimeout(timer); set(same(draft, start) ? "clean" : "saved"); return; }
      set("saving");
      schedule(o.delayMs ?? 1000);
    },
    async flush() {
      // Each turn either writes something newer or fails: a failure ends the loop.
      for (;;) {
        await pump();
        if (stopped || !complete(latest)) return false;
        if (same(latest, written)) return true;
        if (state === "failed") return false;
      }
    },
    state: () => state,
    changed: () => !same(latest, start),
    unsaved: () => !same(latest, written),
    draft: () => latest,
    stop() {
      stopped = true;
      clearTimeout(timer);
      return running ?? Promise.resolve();
    },
  };
}
