import { ulid } from "ulid";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { AcpClient, spawnCopilotAcp, type AcpTransport } from "./acp.ts";
import { COPILOT_CLI_DEFAULT } from "../providers/copilot.ts";
import { ActionFilter, resolveRefs, type ParsedAction } from "./action-blocks.ts";
import { TOOLS, isTranscriptFile, runTool } from "./actions.ts";
import { ChangeLog, type Change } from "./changes.ts";
import { configuredChatModel, loadConfig } from "../core/config.ts";
import { ftsQuery, keywordSearchRaw } from "../core/search.ts";
import { openDb } from "../core/db.ts";
import { readDocFile } from "../core/docs.ts";
import { readInitiative } from "../core/initiatives.ts";
import { requireInitiative } from "../core/initiativeRef.ts";
import { formatInitiativeShow, PLAIN } from "../core/initiativeView.ts";
import { readBriefing } from "../briefings/store.ts";
import { readPresentation } from "../core/presentations.ts";
import { maySendDocumentBodyToModel } from "../core/privacy.ts";
import { OpenFilter } from "./open.ts";
import { distinguish } from "./choice.ts";
import { ReferenceState } from "./reference.ts";

export const CHAT_GROUNDED_BODY_CHARS = 60_000;
export const CHAT_SNIPPET_CHARS = 8_000;
export const CHAT_RESULTS = 6;
export const CHAT_MAX_TERMS = 8;
export const CHAT_IDLE_MS = 60 * 60_000;
/** The chat agent is the Copilot CLI, which never runs on this computer. */
const CHAT_MODEL_POLICY = { local: false };
/** Shown above a chat opened on a meeting whose transcript the agent may not read (jv-slx). */
export const MEETING_NOTE = "Your team doesn't allow sending meeting transcripts to the model I'm using, so I can only see this meeting's title.";
/** What the agent is told instead of that meeting's transcript, so it says why rather than calling the meeting empty. */
const heldMeetingRule = (title: string): string => `(You may not read this meeting's transcript, so you have only its title. When asked about the meeting, say you can't read the transcript and why, in your own words, for example: "I can't read this meeting's transcript: your team keeps transcripts off the model I'm using. I can only see its title, "${title}"." Never say the meeting is empty or guess what was said.)`;

export type ChatScope = { type: "jarvis" | "item" | "briefing" | "initiative"; ids: string[] };
export type ChatEvent =
  | { type: "source"; docId: string; title: string; source: string; detail?: string }
  | { type: "open"; docId: string; title: string; source: string }
  | { type: "message"; text: string }
  | { type: "change"; change: Change }
  | { type: "status"; text: string }
  | { type: "usage"; used: number; size: number }
  | { type: "done"; stopReason?: string }
  | { type: "error"; error: string };

export const CHAT_MAX_FILE_BYTES = 25 * 1024 * 1024;
export const CHAT_FILE_EXT = [".txt", ".md", ".markdown", ".pdf", ".vtt", ".srt"];
/** Text that reads like a transcript (timestamped lines), whatever the file is called. */
export function looksLikeTranscript(text: string): boolean {
  return (text.match(/^\s*\[?\(?\d{1,2}:\d{2}(:\d{2})?([.,]\d+)?\]?\)?\s/gm) ?? []).length >= 3;
}
/** What the agent says when it captured a transcript it may not read. */
export const TRANSCRIPT_NOTICE = "I saved the transcript, but your team doesn't allow sending meeting transcripts to the model I'm using, so I can't read it to find the decisions.";
/** A file sent with a message. */
export interface ChatFile { name: string; bytes: Uint8Array }
/** The action block format and the actions the agent may write, as the prompt shows them. */
const sample = (p: unknown): unknown => {
  const d = p as { type?: string; enum?: string[] };
  return d.enum ? d.enum.join("|") : d.type === "array" ? ["…"] : d.type === "boolean" ? true : "…";
};
export const ACTION_REFERENCE = TOOLS.map((t) => `${t.name} ${JSON.stringify(Object.fromEntries(Object.entries(t.properties).map(([k, p]) => [t.required.includes(k) ? k : `${k}?`, sample(p)])))} — ${t.description}`).join("\n");
/** The ask rule, in `CHAT_RULES` on the first turn and in `ASK_REMINDER` after it, so the two cannot drift (jv-xbz). */
const ASK_RULE = "When several items of one kind share the name the user said, still write the action, with the title or the id you picked: J.A.R.V.I.S. then asks the user which one, with a button for each, and tells you. Never ask which one in your answer yourself and never put an id or a list in a question.";
/** Restated in the prompt of every turn after the first, where `CHAT_RULES` are no longer sent: a long conversation drifts to asking which one in text (jv-xbz). */
export const ASK_REMINDER = `Reminder: ${ASK_RULE}`;
/** The rules every conversation starts with. */
export const CHAT_RULES = `You can act on the knowledge base by writing action blocks in your answer: capture notes, links and attached files; create and update tasks; create and edit initiatives and file tasks under them; link items; draft briefings and presentations. A block is a fenced code block whose info string is jarvis-action, holding one JSON object {"tool": …, "args": {…}, "as": "name"} (as is optional):

\`\`\`jarvis-action
{"tool": "jarvis_create_task", "args": {"title": "Ring the vendor", "due": "2026-11-13"}, "as": "t1"}
\`\`\`

Later blocks of the same answer may pass "$t1" wherever an id is needed (for example link or initiative). Ids of existing items are in square brackets in the context; for an existing item whose id you do not have, pass its exact title instead. ${ASK_RULE} Once the user has chosen, pass its id, never the title again. Actions (a key ending in ? is optional; write it without the ?):
${ACTION_REFERENCE}

When the user asks for a change, write its block straight away without asking first; every change can be undone. Write one block per change. After the blocks run you are told what happened; if something failed, say so plainly. The blocks are removed from what the person reads and a card in your answer, where the first block ran, shows what was done or failed, so do not claim a result and do not repeat the block's content. Word what you write before an action as what you are about to do ("I'll link Weekly sync to Q4 planning."), never as already happening or done ("I'm linking…", "Linked…"); explain any failure after the results, in a sentence or two. Never publish or approve anything: a briefing or presentation you make is a draft, and you say so. Give the whole result in this answer: you cannot browse the web or use any tools besides the action blocks above, so never end on what you will check, look up or do next; answer from what you know and the knowledge base, and say plainly what you could not check. Capture an attached file only when the user asks. To open a document for the user in a tab beside the chat, write <<open:ID>> with its id in your answer.

Every time you name an initiative in an answer, write it as a link [Title](jarvis://initiative/ID): the title exactly as it is stored, the id from the context or from a result. This holds for the initiative the chat is about and for any other you name, and for each repeat in the same answer, not only the first. Any other wording stays outside the link ("As the initiative [Software Principles](jarvis://initiative/ID) puts it…", never "[the principles initiative](…)"). If you do not know an initiative's id, write its name as plain words. This is for initiatives only, not notes, tasks or briefings.

Ids are for action blocks, links and <<open:ID>> only. Never write an id in your prose unless the user asks for one; in particular, not even in square brackets after a name: when you list initiatives, tasks or notes, name each by its title alone, even though the context shows "[id] title". When the user asks for an item's id, give it after the item's title in code formatting (\`ID\`) and write no action block unless they also ask you to make a change: a command they will run themselves is not a request for you to make that change.`;

/**
 * What the agent is told about the item a scoped chat is about. In an initiative's chat, "it" and a
 * change asked for mean that initiative: it is edited by its id, never re-created (jv-2uf).
 */
function scopeRule(type: ChatScope["type"], id: string): string {
  const answer = "Answer from its content; say when it does not cover the question.";
  if (type !== "initiative") return answer;
  return `"It", "this" and "the initiative" mean this initiative. When the user asks to change its title, goal or owner, write jarvis_edit_initiative with initiative "${id}" and only the fields to change; never jarvis_create_initiative unless they ask for a new, separate initiative. Otherwise answer from its content; say when it does not cover the question.`;
}

/** Matches a statement of intent: "I'll check…", "I'm checking…", "Let me look…" (not "let me know", "let me be clear"). */
const PROMISE = /\b(i(?:'|\u2019)ll|i will|i(?:'|\u2019)m going to|i am going to|let me(?! know| be)|i(?:'|\u2019)m (?:now )?(?:checking|looking|searching|verifying|pulling|gathering|fetching|researching|compiling|putting together|working on)|i am (?:now )?(?:checking|looking|searching|verifying|pulling|gathering|fetching|researching|compiling|putting together|working on))\b/i;
/**
 * An offer waiting on the user, not a promise: a sentence that opens on its condition ("If you'd
 * like, I'll…", "Once you pick one, I'll…"), or one that asks leave ("say the word", "want me to").
 * A condition after the promise ("I'll look into it when you have a moment.") stays a promise.
 */
const OFFER = /^(?:if|once|when|after|should) you\b|\b(?:say the word|want me to|would you like)\b/i;
/**
 * Whether an answer ends on a promise of work instead of its result (jv-61t): its last sentence
 * states what the agent will do or is doing, and is neither a question nor an offer to the user.
 */
export function endsOnPromise(text: string): boolean {
  const sentences = text.trim().split(/(?<=[.!?…])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  const last = sentences.at(-1) ?? "";
  return !last.endsWith("?") && !OFFER.test(last) && PROMISE.test(last);
}
/** The one nudge sent when an answer that made no change ends on a promise (jv-61t); its reply may speak but never act. */
export const FINISH_NUDGE = "You ended your answer on what you would do instead of doing it, and the user is waiting. Do it now and give the full result in this answer. You cannot browse the web or use any tools besides action blocks, and none run in this reply: answer from what you know and what the knowledge base gave you, say plainly what you could not check, and do not end on what you will do next. If what you promised was a change, say plainly that it has not been made and ask whether to make it.";

export interface ChatSession {
  id: string;
  /** The browser's conversation; the change log is keyed by it so Undo outlives this session. */
  conversationId: string;
  /** The answer being written now; changes made during it share this id. */
  turn: string;
  /** Files of the message in flight: name → saved path. */
  attachments: Record<string, string>;
  scope: ChatScope;
  acpSessionId: string;
  createdAt: number;
  lastActive: number;
  turns: number;
  /** What the agent's actions did in its previous answer (titles and ids), told to it with the next question. */
  lastResults: string[];
  busy: boolean;
  sources: { docId: string; title: string; source: string }[];
  /** Reference question history for this session. */
  references: ReferenceState;
}

/** The configured chat model id (`JARVIS_CHAT_MODEL`, else config `chatModel`); default lets Copilot pick its account model. */
export function chatModel(): string {
  return configuredChatModel() ?? COPILOT_CLI_DEFAULT;
}

const STOP = new Set("a an the and or of to in on for with is are was were be been it this that these those i you we they he she what which who whom how why when where do does did can could should would will shall may might about from by as at into over under not no yes me my our your their its than then there here up down out off just so if but".split(" "));
/** ≤ 8 unique keyword terms from a message, stop words removed. */
export function retrievalTerms(message: string): string[] {
  const out: string[] = [];
  for (const w of message.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) ?? []) {
    if (w.length < 3 || STOP.has(w) || out.includes(w)) continue;
    out.push(w);
    if (out.length >= CHAT_MAX_TERMS) break;
  }
  return out;
}

/** For sources sharing a title (any case): the detail that tells each apart in its link (jv-bt4). */
function sourceDetails(dataDir: string, sources: { docId: string; title: string }[]): Map<string, string> {
  const out = new Map<string, string>();
  const groups = new Map<string, string[]>();
  for (const s of sources) groups.set(s.title.toLowerCase(), [...(groups.get(s.title.toLowerCase()) ?? []), s.docId]);
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    const rows = ids.flatMap((id) => { const d = readDocFile(dataDir, id); return d ? [{ id, title: d.frontmatter.title, created_at: d.frontmatter.created_at, body: d.body }] : []; });
    for (const o of distinguish(rows)) out.set(o.id, o.chip);
  }
  return out;
}

export interface ChatDeps {
  spawn?: (model: string, cwd: string) => AcpTransport;
  now?: () => number;
}

/** One shared ACP process; one ACP session per chat session; ephemeral, never written to the content repo. */
export class ChatService {
  private client: AcpClient | null = null;
  private clientInit: Promise<AcpClient> | null = null;
  /** The agent spawned by a pending clientInit, until its initialize settles. */
  private starting: AcpClient | null = null;
  private sessions = new Map<string, ChatSession>();
  private updateHandlers = new Map<string, (u: Record<string, unknown>) => void>();
  private now: () => number;
  constructor(private dataDir: string, private deps: ChatDeps = {}) {
    this.now = deps.now ?? (() => Date.now());
  }
  private async agent(): Promise<AcpClient> {
    if (this.client && !this.client.isClosed) return this.client;
    if (this.clientInit) return this.clientInit;
    this.clientInit = (async () => {
      const spawn = this.deps.spawn ?? spawnCopilotAcp;
      const c = new AcpClient(spawn(chatModel(), this.dataDir));
      this.starting = c;
      try {
        await c.initialize();
      } catch (e) {
        await c.close();
        throw e;
      } finally {
        this.starting = null;
      }
      c.onUpdate((u) => this.updateHandlers.get(u.sessionId)?.(u.update));
      this.client = c;
      return c;
    })().finally(() => (this.clientInit = null));
    return this.clientInit;
  }
  expire(): void {
    for (const [id, s] of this.sessions) if (!s.busy && this.now() - s.lastActive > CHAT_IDLE_MS) this.delete(id);
  }
  list(): ChatSession[] {
    return [...this.sessions.values()];
  }
  get(id: string): ChatSession | undefined {
    return this.sessions.get(id);
  }
  async create(scope: ChatScope, conversationId?: string): Promise<ChatSession> {
    this.expire();
    if (!["jarvis", "item", "briefing", "initiative"].includes(scope?.type)) throw new Error("scope.type must be jarvis|item|briefing|initiative");
    const ids = Array.isArray(scope.ids) ? scope.ids : [];
    if (scope.type !== "jarvis" && ids.length !== 1) throw new Error(`scope ${scope.type} requires exactly one id`);
    const sources: ChatSession["sources"] = [];
    if (scope.type === "item") {
      const d = this.readItem(ids[0]);
      if (!d) throw new Error(`item ${ids[0]} not found`);
      sources.push({ docId: ids[0], title: d.title, source: d.source });
    } else if (scope.type === "initiative") {
      try { requireInitiative(this.dataDir, ids[0]); } catch { throw new Error(`initiative ${ids[0]} not found`); }
      sources.push({ docId: ids[0], title: readDocFile(this.dataDir, ids[0])!.frontmatter.title, source: "initiative" });
    } else if (scope.type === "briefing") {
      const b = readBriefing(this.dataDir, ids[0]);
      if (!b) throw new Error(`briefing ${ids[0]} not found`);
      sources.push({ docId: ids[0], title: b.title, source: "briefing" });
    }
    const agent = await this.agent();
    const id = ulid();
    const acpSessionId = await agent.newSession(this.dataDir);
    new ChangeLog(this.dataDir, conversationId ?? id); // validates the id
    const s: ChatSession = { id, conversationId: conversationId ?? id, turn: "", attachments: {}, scope: { type: scope.type, ids }, acpSessionId, createdAt: this.now(), lastActive: this.now(), turns: 0, lastResults: [], busy: false, sources, references: new ReferenceState() };
    this.sessions.set(s.id, s);
    return s;
  }
  /** An item the chat can be about: a captured doc, or a presentation (kept as a bundle, not under docs/). */
  private readItem(id: string): { title: string; body: string; source: string } | null {
    const d = readDocFile(this.dataDir, id);
    if (d) return { title: d.frontmatter.title, body: d.body, source: d.frontmatter.source };
    const p = readPresentation(this.dataDir, id);
    return p ? { title: p.frontmatter.title, body: p.body, source: "presentation" } : null;
  }
  /** The note for a chat about item `id`: set only for a meeting the team keeps off the agent's model. */
  heldNote(id: string): string | null {
    const d = readDocFile(this.dataDir, id);
    return d && !maySendDocumentBodyToModel(this.dataDir, CHAT_MODEL_POLICY, d.frontmatter.source) ? MEETING_NOTE : null;
  }
  /** The prompt of a turn: tool rules on the first turn, the question, and a line per attached file. */
  buildPrompt(s: ChatSession, message: string, files: ChatFile[] = []): { prompt: string; sources: ChatSession["sources"] } {
    const r = this.buildQuestion(s, message);
    const lines = files.map((f) => {
      const ext = extname(f.name).toLowerCase();
      const size = `${f.bytes.length} bytes`;
      if (ext === ".pdf") return `- ${f.name} (PDF, ${size})`;
      const text = new TextDecoder().decode(f.bytes).slice(0, CHAT_GROUNDED_BODY_CHARS);
      if ((isTranscriptFile(f.name) || looksLikeTranscript(text)) && !maySendDocumentBodyToModel(this.dataDir, CHAT_MODEL_POLICY, "meeting")) return `- ${f.name} (meeting transcript, ${size}). You may not read it. If asked to capture it, write a jarvis_capture_file action with meeting true, then tell the user exactly: "${TRANSCRIPT_NOTICE}"`;
      return `- ${f.name} (${size}):\n${text}`;
    });
    const attach = lines.length ? `\n\nAttached files (capture one only if asked; pass its name as attachment):\n${lines.join("\n")}` : "";
    const question = s.turns === 0 && !r.prompt.includes("User: ") ? `User: ${r.prompt}` : r.prompt;
    const prev = s.lastResults.length ? `Results of your actions in your previous answer:\n${s.lastResults.map((r) => `- ${r}`).join("\n")}\n\n` : "";
    return { prompt: `${s.turns === 0 ? `${CHAT_RULES}\n\n` : `${ASK_REMINDER}\n\n`}${prev}${question}${attach}`, sources: r.sources };
  }
  /** Grounded body on the first turn for item/briefing; retrieval snippets every turn for jarvis. */
  private buildQuestion(s: ChatSession, message: string): { prompt: string; sources: ChatSession["sources"] } {
    const sources: ChatSession["sources"] = [];
    if (s.scope.type === "jarvis") {
      const terms = retrievalTerms(message);
      let ctx = "";
      if (terms.length) {
        const db = openDb(this.dataDir);
        try {
          const hits = keywordSearchRaw(db, terms.map((t) => ftsQuery(t)).join(" OR "), CHAT_RESULTS * 2);
          for (const h of hits.slice(0, CHAT_RESULTS)) {
            // a transcript the team keeps off cloud models never reaches the prompt; the meeting's id and title do, so it can be linked
            const text = maySendDocumentBodyToModel(this.dataDir, CHAT_MODEL_POLICY, h.source) ? `${h.snippet.replace(/[[\]]/g, "")}\n` : "";
            const part = `[${h.docId}] ${h.title} (${h.source})\n${text}\n`;
            if (ctx.length + part.length > CHAT_SNIPPET_CHARS) break;
            ctx += part;
            sources.push({ docId: h.docId, title: h.title, source: h.source });
          }
        } finally {
          db.close();
        }
      }
      const prompt = ctx ? `You are discussing a team knowledge base. Relevant captured items, each as [id] title (never write an id in your prose unless the user asks for one; to open one for the user write <<open:ID>> after its name):\n\n${ctx}\nUser: ${message}` : message;
      return { prompt, sources };
    }
    if (s.turns === 0) {
      const id = s.scope.ids[0];
      let title = "";
      let body = "";
      let source: string = s.scope.type;
      if (s.scope.type === "item") {
        const d = this.readItem(id)!;
        title = d.title;
        body = d.body;
        source = d.source;
      } else if (s.scope.type === "initiative") {
        const d = readInitiative(this.dataDir, id, { all: true });
        title = d.initiative.title;
        body = formatInitiativeShow(d, null, PLAIN);
      } else {
        const b = readBriefing(this.dataDir, id)!;
        title = b.title;
        body = b.body;
      }
      const readableBody = maySendDocumentBodyToModel(this.dataDir, CHAT_MODEL_POLICY, source) ? body.slice(0, CHAT_GROUNDED_BODY_CHARS) : heldMeetingRule(title);
      return { prompt: `You are discussing one ${s.scope.type} from a team knowledge base. ${scopeRule(s.scope.type, id)}\n\n[${id}] ${title}\n\n${readableBody}\n\n---\nUser: ${message}`, sources: s.sources };
    }
    return { prompt: message, sources: [] };
  }
  /** Stream one turn. Exactly one in-flight prompt per session. */
  async *send(id: string, message: string, files: ChatFile[] = []): AsyncGenerator<ChatEvent> {
    const s = this.sessions.get(id);
    if (!s) throw new ChatError("session not found", 404);
    if (s.busy) throw new ChatError("a prompt is already in flight for this session", 409);
    if (!message || !message.trim()) throw new ChatError("message is required", 400);
    for (const f of files) {
      if (!CHAT_FILE_EXT.includes(extname(f.name).toLowerCase())) throw new ChatError(`${f.name} — can't capture this kind of file`, 400);
      if (f.bytes.length > CHAT_MAX_FILE_BYTES) throw new ChatError(`${f.name} — larger than 25 MB`, 400);
    }
    s.busy = true;
    s.lastActive = this.now();
    const turn = (s.turn = ulid());
    s.attachments = {};
    const attachments = s.attachments;
    const names: ChatFile[] = [];
    if (files.length) {
      const dir = join(this.dataDir, ".index", "chat", "uploads", s.turn);
      mkdirSync(dir, { recursive: true });
      for (const f of files) {
        let safe = f.name.replace(/[\\/]/g, "_");
        for (let n = 2; safe in s.attachments; n++) safe = `${basename(f.name, extname(f.name))}-${n}${extname(f.name)}`;
        writeFileSync(join(dir, safe), f.bytes);
        s.attachments[safe] = join(dir, safe);
        names.push({ ...f, name: safe });
      }
    }
    const queue: ChatEvent[] = [];
    let wake: (() => void) | null = null;
    const push = (e: ChatEvent) => {
      queue.push(e);
      wake?.();
    };
    const actions = new ActionFilter();
    const filter = new OpenFilter();
    const aliases: Record<string, string> = {};
    let chain: Promise<void> = Promise.resolve();
    const results: string[] = [];
    const failed: string[] = [];
    const asks: string[] = []; // questions to the user: not failures (jv-bt4)
    let seen: ChatSession["sources"] = [];
    /** Run the agent's actions in order, each recorded and pushed as a `change` event. */
    let acted = false; // an answer that wrote an action block is never nudged to finish (jv-61t)
    let said = ""; // the text the person reads of this answer
    const act = (list: { tool: string; args: Record<string, unknown>; as?: string }[]) => {
      for (const a of list) {
        acted = true;
        chain = chain.then(async () => {
          try {
            const r = await runTool(new ChangeLog(this.dataDir, s.conversationId), turn, a.tool, resolveRefs(a.args, aliases), { dataDir: this.dataDir, attachments, seen, references: s.references, about: s.scope.type === "initiative" ? s.scope.ids[0] : undefined });
            results.push(r.text);
            if (r.asked) asks.push(r.question ?? r.text);
            else if (r.change && !r.change.ok) failed.push(r.text);
            if (r.change) {
              push({ type: "change", change: r.change });
              for (const m of r.more) push({ type: "change", change: m });
              if (a.as && r.change.ok && r.change.items[0]) aliases[a.as] = r.change.items[0].id;
            }
          } catch { /* an unknown tool: nothing was attempted, so there is nothing to show */ }
        });
      }
    };
    let textOnly = false; // the follow-ups (the finish nudge, failures, asks) may speak but never act
    const feed = (chunk: string) => {
      route(actions.push(chunk));
    };
    /** Text and actions in the order the agent wrote them, so a change is sent where its block stood. */
    const route = (r: { parts: ({ text: string } | { action: ParsedAction })[] }) => {
      for (const p of r.parts) {
        if ("action" in p) { if (!textOnly) act([p.action]); }
        else pushText(filter.push(p.text));
      }
    };
    /** Send after every action queued so far has reported its change. */
    // Progress events (status, usage, source) bypass the chain on purpose: they only feed the steps list.
    const emit = (e: ChatEvent) => { chain = chain.then(() => push(e)); };
    const finishText = () => {
      route(actions.end());
      const rest = filter.end();
      if (rest) { said += rest; emit({ type: "message", text: rest }); }
    };
    const opened = new Set<string>();
    const pushText = (r: { text: string; opens: string[] }) => {
      if (r.text) { said += r.text; emit({ type: "message", text: r.text }); }
      for (const id of r.opens) {
        if (opened.has(id)) continue;
        const doc = this.resolveDoc(id);
        if (doc) { opened.add(id); emit({ type: "open", ...doc }); }
      }
    };
    this.updateHandlers.set(s.acpSessionId, (u) => {
      const kind = String(u.sessionUpdate ?? "");
      if (kind === "agent_message_chunk") {
        const c = u.content as { type?: string; text?: string } | undefined;
        if (c?.type === "text" && c.text) feed(c.text);
      } else if (kind === "usage_update") {
        const used = Number(u.used ?? (u.usage as { used?: number })?.used ?? 0), size = Number(u.size ?? (u.usage as { size?: number })?.size ?? 0);
        push({ type: "usage", used, size });
      } else if (kind === "tool_call" || kind === "tool_call_update") push({ type: "status", text: String(u.title ?? u.status ?? kind) });
      else if (kind === "agent_thought_chunk") push({ type: "status", text: "thinking" });
    });
    try {
      const { prompt, sources } = this.buildPrompt(s, message, names);
      seen = sources;
      const details = sourceDetails(this.dataDir, sources);
      for (const src of sources) push({ type: "source", ...src, ...(details.has(src.docId) ? { detail: details.get(src.docId) } : {}) });
      const agent = await this.agent();
      let finished = false;
      const done = agent.prompt(s.acpSessionId, prompt).then(async (r) => {
        finishText();
        await chain;
        if (!acted && r?.stopReason !== "cancelled" && endsOnPromise(said)) { // the result, not a promise of it, in this same answer (jv-61t)
          textOnly = true; // a nudge must never turn an offer into a change the user did not ask for
          push({ type: "message", text: "\n\n" });
          r = (await agent.prompt(s.acpSessionId, FINISH_NUDGE).catch(() => null)) ?? r;
          finishText();
          await chain;
        }
        if ((failed.length || asks.length) && r?.stopReason !== "cancelled") { // the agent says so in its answer: one more prompt, with what failed and what the user must choose
          textOnly = true;
          push({ type: "message", text: "\n\n" });
          const bad = failed.length ? `Some of your actions failed:\n${failed.map((f) => `- ${f}`).join("\n")}\nTell the user plainly, in one or two sentences, what did not work and why. ` : "";
          const ask = asks.length ? `You need the user to choose:\n${asks.map((f) => `- ${f}`).join("\n")}\nAsk it in one sentence in your own words: the count, the kind and whether the dates match, then what you will do once they choose. Never write an id and do not list the items; they are shown as buttons. ` : "";
          await agent.prompt(s.acpSessionId, `${bad}${ask}Do not write action blocks.`).catch(() => null);
          finishText();
          await chain; // the follow-up's last text goes out before done
        }
        push({ type: "done", stopReason: r?.stopReason }); finished = true; }, async (e: Error) => { finishText(); await chain; push({ type: "error", error: e.message }); finished = true; });
      while (!finished || queue.length) {
        if (queue.length) {
          yield queue.shift()!;
          continue;
        }
        await new Promise<void>((r) => (wake = r));
        wake = null;
      }
      await done;
      s.turns++;
    } finally {
      s.busy = false;
      if (files.length) rmSync(join(this.dataDir, ".index", "chat", "uploads", turn), { recursive: true, force: true }); // captured files were copied into the content repo
      s.lastResults = results;
      s.references.turnEnded();
      s.attachments = {};
      s.lastActive = this.now();
      this.updateHandlers.delete(s.acpSessionId);
    }
  }
  /** The change log of a conversation (it outlives chat sessions). */
  changes(conversationId: string): ChangeLog {
    return new ChangeLog(this.dataDir, conversationId);
  }
  /** The document an `<<open:ID>>` marker names, or null when there is none. */
  private resolveDoc(id: string): { docId: string; title: string; source: string } | null {
    try { return this.lookupDoc(id); } catch { return null; } // a broken file must never take the agent connection down
  }
  private lookupDoc(id: string): { docId: string; title: string; source: string } | null {
    const d = readDocFile(this.dataDir, id);
    if (d) return { docId: id, title: d.frontmatter.title, source: d.frontmatter.source };
    const b = readBriefing(this.dataDir, id);
    if (b) return { docId: id, title: b.title, source: "briefing" };
    const p = readPresentation(this.dataDir, id);
    return p ? { docId: p.slug, title: p.frontmatter.title, source: "presentation" } : null;
  }
  async cancel(id: string): Promise<void> {
    const s = this.sessions.get(id);
    if (!s) throw new ChatError("session not found", 404);
    if (s.busy && this.client) await this.client.cancel(s.acpSessionId);
  }
  delete(id: string): void {
    this.sessions.delete(id);
    this.updateHandlers.delete(this.sessions.get(id)?.acpSessionId ?? "");
  }
  /**
   * Drop every session and stop the agent, including one still starting; resolves once its
   * process has exited.
   */
  async shutdown(): Promise<void> {
    const clients = [this.client, this.starting];
    this.client = null;
    this.sessions.clear();
    await Promise.all(clients.map((c) => c?.close()));
  }
}
export class ChatError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}
