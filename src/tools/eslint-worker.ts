/**
 * Runs in its own process, in the folder of the config, with the project's own ESLint.
 * It stays open, so that plugins and type information are loaded only once.
 * Usage: node eslint-worker.js <folder of ESLint> <config file>
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Problem } from "../types.js";

export type Rule = [severity: number, ...options: unknown[]];

/** A rule whose final setting is different from the original one. */
export interface Change {
  rule: string;
  files: number;
  before: Rule;
  after: Rule;
}

export interface Answers {
  start: { files: number; rules: string[] };
  measure: { problems: Problem[]; changes: Change[] };
  final: { changes: Change[]; marked: number };
  source: string | undefined;
}

export type Request =
  | { type: "start"; config: string; patterns: string[] }
  | { type: "measure"; config: string }
  /** Only the final settings. `marker` is a rule, set to a value that only the copy has. */
  | { type: "final"; config: string; marker?: string }
  /** Where a rule comes from, when only one place sets it. */
  | { type: "source"; config: string; rule: string };

interface Message {
  ruleId: string | null;
  severity: number;
  message: string;
  line?: number;
  column?: number;
}
interface Config {
  rules?: Record<string, Rule>;
  processor?: { preprocess?: (text: string, file: string) => (string | { filename: string })[] };
}
interface ESLint {
  lintFiles(files: string[]): Promise<{ filePath: string; messages: Message[] }[]>;
  calculateConfigForFile(file: string): Promise<Config | undefined>;
  isPathIgnored(file: string): Promise<boolean>;
}
type ESLintClass = new (options: Record<string, unknown>) => ESLint;

const [home = "", configFile = ""] = process.argv.slice(2);
const { ESLint } = createRequire(configFile)(home) as { ESLint: ESLintClass };
const cwd = path.dirname(configFile);
export const MARK = 98765;

const open = (config: string, options: Record<string, unknown> = {}): ESLint => new ESLint({ cwd, overrideConfigFile: config, errorOnUnmatchedPattern: false, ...options });
const OFF: Rule = [0];

let base = "";
/** Real files that are checked. */
let files: string[] = [];
/** The same, and the parts of files that a processor takes out, such as code in Markdown. */
let places: string[] = [];
let settings: Record<string, Rule>[] = [];
let problems: Map<string, Problem[]> = new Map();

/** Newer versions of ESLint use the config that is nearest to a file. */
function nearest(): (file: string) => boolean {
  const known = new Map<string, boolean>([[cwd, true]]);
  const ours = (dir: string): boolean => {
    let answer = known.get(dir);
    if (answer === undefined) {
      const other = existsSync(dir) && readdirSync(dir).some((name) => /^eslint\.config\.[mc]?[jt]s$/.test(name));
      answer = !other && path.dirname(dir) !== dir && ours(path.dirname(dir));
      known.set(dir, answer);
    }
    return answer;
  };
  return (file) => ours(path.dirname(file));
}

async function lint(config: string, list: string[], only?: Set<string>): Promise<Map<string, Problem[]>> {
  const eslint = open(config, only && { ruleFilter: ({ ruleId }: { ruleId: string }) => only.has(ruleId) });
  const found = new Map<string, Problem[]>();
  for (const { filePath, messages } of await eslint.lintFiles(list)) {
    const file = path.relative(cwd, filePath).replaceAll("\\", "/");
    found.set(filePath, messages.map(({ ruleId, message, severity, line, column }) => ({ file, ...(line && { line }), ...(column && { column }), ...(ruleId && { code: ruleId }), message: severity === 1 ? `${message} (warning)` : message })));
  }
  return found;
}

/** The final rules for each place. Rules that are off are left out, which means the same. */
async function finals(config: string): Promise<Record<string, Rule>[]> {
  const eslint = open(config);
  const known = new Map<Config, Record<string, Rule>>();
  const result: Record<string, Rule>[] = [];
  for (const place of places) {
    const found = (await eslint.calculateConfigForFile(place)) ?? {};
    let rules = known.get(found);
    if (!rules) known.set(found, (rules = Object.fromEntries(Object.entries(found.rules ?? {}).filter(([, [severity]]) => severity !== 0))));
    result.push(rules);
  }
  return result;
}

function changesTo(now: Record<string, Rule>[]): { changes: Change[]; affected: Set<string> } {
  const changes = new Map<string, Change>();
  const affected = new Set<string>();
  const compared = new Map<Record<string, Rule>, Map<Record<string, Rule>, [string, Rule, Rule][]>>();
  for (const [i, before] of settings.entries()) {
    const after = now[i]!;
    let inner = compared.get(before);
    if (!inner) compared.set(before, (inner = new Map()));
    let list = inner.get(after);
    if (!list) {
      list = [...new Set([...Object.keys(before), ...Object.keys(after)])]
        .map((rule): [string, Rule, Rule] => [rule, before[rule] ?? OFF, after[rule] ?? OFF])
        .filter(([, one, two]) => JSON.stringify(one) !== JSON.stringify(two));
      inner.set(after, list);
    }
    for (const [rule, one, two] of list) {
      affected.add(places[i]!);
      const key = JSON.stringify([rule, one, two]);
      const known = changes.get(key);
      if (known) known.files++;
      else changes.set(key, { rule, files: 1, before: one, after: two });
    }
  }
  return { changes: [...changes.values()], affected };
}

/** Parts of a file have names such as `README.md/0.js`. */
async function withParts(config: string): Promise<string[]> {
  const eslint = open(config);
  const all: string[] = [];
  for (const file of files) {
    all.push(file);
    const { processor } = (await eslint.calculateConfigForFile(file)) ?? {};
    try {
      const parts = processor?.preprocess?.(readFileSync(file, "utf8"), file) ?? [];
      parts.forEach((part, i) => typeof part === "object" && all.push(path.join(file, `${i}_${part.filename}`)));
    } catch {
      // ESLint reports it when it checks the file.
    }
  }
  return all;
}

const flat = (list: Map<string, Problem[]>): Problem[] => [...list.values()].flat();

const handlers: { [T in Request["type"]]: (request: Extract<Request, { type: T }>) => Promise<Answers[T]> } = {
  async start({ config, patterns }) {
    base = config;
    const isOurs = nearest();
    const temporary = /^dead-config-\d+-\d+\./;
    problems = new Map([...(await lint(config, patterns))].filter(([file]) => isOurs(file) && !temporary.test(path.basename(file))));
    const eslint = open(config);
    files = [];
    for (const file of problems.keys()) if (!(await eslint.isPathIgnored(file))) files.push(file);
    places = await withParts(config);
    settings = await finals(config);
    return { files: files.length, rules: [...new Set(settings.flatMap((rules) => Object.keys(rules)))] };
  },

  async measure({ config }) {
    if (config === base) return { problems: flat(files.length ? await lint(config, files) : new Map()), changes: [] };
    const { changes, affected } = changesTo(await finals(config));
    const list = files.filter((file) => affected.has(file) || [...affected].some((place) => place.startsWith(file + path.sep)));
    const all = flat(problems);
    if (!list.length) return { problems: all, changes };
    // Only the rules that changed can give other results.
    const rules = new Set(changes.map(({ rule }) => rule));
    const [before, after] = [flat(await lint(base, list, rules)), flat(await lint(config, list, rules))];
    const left = after.map((problem) => JSON.stringify(problem));
    const gone: string[] = [];
    for (const problem of before) {
      const at = left.indexOf(JSON.stringify(problem));
      if (at < 0) gone.push(JSON.stringify(problem));
      else left.splice(at, 1);
    }
    const kept = all.filter((problem) => {
      const at = gone.indexOf(JSON.stringify(problem));
      if (at >= 0) gone.splice(at, 1);
      return at < 0;
    });
    return { problems: [...kept, ...left.map((problem) => JSON.parse(problem) as Problem)], changes };
  },

  async final({ config, marker }) {
    const now = await finals(config);
    const marked = marker ? now.filter((rules) => rules[marker]?.[1] === MARK).length : 0;
    const { changes } = changesTo(now);
    return { changes: changes.filter(({ rule }) => rule !== marker), marked };
  },

  async source({ config, rule }) {
    // ESLint loads a config in TypeScript in its own way.
    if (/ts$/.test(config)) return undefined;
    const { default: given } = (await import(pathToFileURL(config).href)) as { default: unknown };
    const items = ([await given].flat(Infinity) as { name?: string; rules?: Record<string, unknown> }[]).filter((item) => item?.rules && rule in item.rules);
    return items.length === 1 ? items[0]!.name : undefined;
  },
};

process.on("message", ({ id, request }: { id: number; request: Request }) => {
  (handlers[request.type] as (request: Request) => Promise<unknown>)(request).then(
    (answer) => process.send!({ id, answer }),
    (error: unknown) => process.send!({ id, error: String((error as Error)?.message ?? error) }),
  );
});
process.on("disconnect", () => process.exit());
