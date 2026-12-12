/**
 * Checks real JSON from the service against the TypeScript declarations that describe it (jv-sph). The web
 * and the extension mirror the server's shapes by hand, so this is what tells a developer a mirror must follow.
 */
import { resolve } from "node:path";
import ts from "typescript";

const ROOT = resolve(import.meta.dir, "..").replace(/\\/g, "/");
const VIRTUAL = `${ROOT}/tests/__contract__.ts`;

/** One declaration and the real values it has to describe. Paths are dotted field names; arrays are transparent. */
export interface ContractCase {
  label: string;
  /** Repo-relative module the declaration lives in. */
  module: string;
  /** The declared type, naming the module's exports through `M`, e.g. `M.Change`. */
  type: string;
  samples: unknown[];
  /** Fields the service sends that this declaration deliberately leaves out. */
  omits?: string[];
  /** Declared fields (with everything under them) that no sample here can carry. */
  unsampled?: string[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Whether any object under `value` has the field at `path`. */
function carries(value: unknown, path: string[]): boolean {
  if (Array.isArray(value)) return value.some((v) => carries(v, path));
  return isObject(value) && path[0] in value && (path.length === 1 || carries(value[path[0]], path.slice(1)));
}

/** `value` without the field at `path`. */
function without(value: unknown, path: string[]): unknown {
  if (Array.isArray(value)) return value.map((v) => without(v, path));
  if (!isObject(value) || !(path[0] in value)) return value;
  const { [path[0]]: field, ...rest } = value;
  return path.length === 1 ? rest : { ...rest, [path[0]]: without(field, path.slice(1)) };
}

/**
 * The declared fields under `type` that none of `values` carries. Fields of a union of object types are not
 * looked for; a value that does not fit such a union still fails the compile.
 */
function neverSent(checker: ts.TypeChecker, type: ts.Type, values: unknown[], path: string, seen: number): string[] {
  const t = checker.getNonNullableType(type);
  const flat = values.flat(Infinity).filter((v) => v !== null && v !== undefined);
  if (checker.isArrayType(t)) return neverSent(checker, checker.getTypeArguments(t as ts.TypeReference)[0], flat, path, seen);
  if (seen > 6 || !(t.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) || t.getStringIndexType()) return [];
  const objects = flat.filter(isObject);
  return checker.getPropertiesOfType(t).flatMap((prop) => {
    const at = path ? `${path}.${prop.name}` : prop.name;
    const present = objects.filter((o) => prop.name in o).map((o) => o[prop.name]);
    if (!present.length) return [at];
    const inner = present.flat(Infinity).filter((v) => v !== null);
    // An empty list says nothing about its elements, so an element with fields is reported as never sent.
    return inner.length || present.some(Array.isArray) ? neverSent(checker, checker.getTypeOfSymbol(prop), inner, at, seen + 1) : [];
  });
}

/** Every way the cases' samples and declarations disagree; empty when they match. */
export function mismatches(cases: ContractCase[]): string[] {
  const lines: string[] = [];
  const owner: ContractCase[] = [];
  cases.forEach((c, i) => {
    const samples = (c.omits ?? []).reduce<unknown[]>((acc, p) => without(acc, p.split(".")) as unknown[], c.samples);
    lines.push(`import type * as m${i} from "${ROOT}/${c.module}";`);
    owner.push(c);
    lines.push(`export const v${i}: Array<${c.type.replace(/\bM\./g, `m${i}.`)}> = ${JSON.stringify(samples)};`);
    owner.push(c);
  });
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: true, allowImportingTsExtensions: true, verbatimModuleSyntax: true,
    lib: ["lib.esnext.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"], types: ["bun-types", "chrome"],
  };
  const host = ts.createCompilerHost(options);
  const source = ts.createSourceFile(VIRTUAL, lines.join("\n"), ts.ScriptTarget.ESNext, true);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, ...rest) => (name === VIRTUAL ? source : read(name, ...rest));
  const exists = host.fileExists.bind(host);
  host.fileExists = (name) => name === VIRTUAL || exists(name);
  host.getCurrentDirectory = () => ROOT;
  const program = ts.createProgram([VIRTUAL], options, host);
  const checker = program.getTypeChecker();
  const out = program.getSemanticDiagnostics(source).concat(program.getSyntacticDiagnostics(source) as ts.Diagnostic[]).map((d) => {
    const line = source.getLineAndCharacterOfPosition(d.start ?? 0).line;
    return `${owner[line].label}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`;
  });
  source.statements.filter(ts.isVariableStatement).forEach((s, i) => {
    const c = cases[i];
    const type = checker.getTypeAtLocation(s.declarationList.declarations[0].name);
    for (const path of c.omits ?? []) if (!carries(c.samples, path.split("."))) out.push(`${c.label}: omits "${path}", which the service does not send`);
    const excused = (path: string) => !!c.unsampled?.some((u) => path === u || path.startsWith(`${u}.`));
    for (const path of neverSent(checker, type, c.samples, "", 0)) if (!excused(path)) out.push(`${c.label}: declares "${path || "(an element)"}", which no sample carries`);
  });
  return out;
}
