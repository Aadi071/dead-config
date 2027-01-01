import { createHash } from "node:crypto";
import fs from "node:fs";
import module from "node:module";
import path from "node:path";
import url from "node:url";
import { originalName } from "../copies.js";
import { findInstalled, run, type Installed } from "../process.js";
import { SetupError, type ConfigTool, type Context, type Generated, type Look, type Measurement, type OpenConfig, type Problem, type Setting } from "../types.js";
import { loadProbes, type Probe } from "./probes.js";
import { edit, Family, merge, outside, parseLoose, read, settingsOf, type Merged, type Options } from "./tsconfigs.js";

/** Settings that the compiler does not use while it checks or generates files. */
const ELSEWHERE: Record<string, string> = {
  ...Object.fromEntries(["plugins", "disableReferencedProjectLoad", "disableSizeLimit", "disableSolutionSearching", "disableSourceOfProjectReferenceRedirect"].map((name) => [name, "Used by editors, not checked"])),
  ...Object.fromEntries(["assumeChangesOnlyAffectDirectDependencies", "preserveWatchOutput"].map((name) => [name, "Used by tsc --watch and --build, not checked"])),
  ...Object.fromEntries(["diagnostics", "explainFiles", "extendedDiagnostics", "listEmittedFiles", "listFiles", "noErrorTruncation", "pretty", "traceResolution"].map((name) => [name, "Changes what tsc prints, not checked"])),
};

/** Settings that esbuild also reads, and so do Vite and tsx, which use it. */
const ESBUILD = new Set(["alwaysStrict", "baseUrl", "experimentalDecorators", "importsNotUsedAsValues", "jsx", "jsxFactory", "jsxFragmentFactory", "jsxImportSource", "paths", "preserveValueImports", "strict", "target", "useDefineForClassFields", "verbatimModuleSyntax"]);

/** Settings that often decide about others. */
const DECIDING = ["extends", "strict", "noEmit", "module", "moduleResolution", "target", "composite", "checkJs", "allowJs", "isolatedModules", "verbatimModuleSyntax", "esModuleInterop", "declaration", "emitDeclarationOnly", "jsx"];

/** More compiler options, to recognise them in the wrong place. Most others have a test file. */
const OTHERS = ["baseUrl", "customConditions", "incremental", "jsxFactory", "jsxFragmentFactory", "jsxImportSource", "noEmitHelpers", "noLib", "paths", "preserveSymlinks", "rootDir", "rootDirs", "skipDefaultLibCheck", "sourceRoot", "tsBuildInfoFile", "typeRoots", "types"];

/** The name of an option is wrong. TypeScript reports it and goes on. */
const UNKNOWN_OPTION = /^Unknown compiler option '([^']+)'/;
const GOES_ON = new Set(["TS5023", "TS5024", "TS5025", "TS6046"]);
const NO_FILES = new Set(["TS18002", "TS18003"]);

const CANARY = "dead-config-canary.ts";
/** With "noEmit", TypeScript reports these only when there is no other error. */
const DECLARATION_ERROR = /^TS(?:9\d{3}|4094)$/;
const LINE = /^(?:(.+?)\((\d+),(\d+)\): )?error (TS\d+): (.*)$/;

type Compiler = (args: string[], cwd: string) => ReturnType<typeof run>;

export async function compiler({ home, bin }: Installed): Promise<Compiler> {
  const native = path.join(home, "lib", "getExePath.js");
  if (!fs.existsSync(native)) return (args, cwd) => run(process.execPath, [bin, ...args], cwd);
  // Since version 7, `tsc` starts another program. Starting that one directly makes it possible to stop it.
  const { default: getExePath } = (await import(url.pathToFileURL(native).href)) as { default: (modules: object) => string };
  const exe = getExePath({ fs, module, path, url });
  return (args, cwd) => run(exe, args, cwd);
}

export function parseErrors(output: string): Problem[] {
  const problems: Problem[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = LINE.exec(line);
    if (match) {
      const [, file, row, column, code, message] = match;
      problems.push({ ...(file && { file, line: Number(row), column: Number(column) }), code: code!, message: message! });
    } else if (/^\s+\S/.test(line) && problems.length) problems.at(-1)!.message += `\n${line}`;
  }
  return problems;
}

/** Every generated file, with the folder that the config names for it. `top` is where its path starts, when that is not in the project. */
function collect(out: string, { options }: Merged, file: string, top?: string): Generated[] {
  const own = path.dirname(file);
  const js = (options.outFile ? path.dirname(options.outFile as string) : options.outDir) as string | undefined;
  const folders: Record<string, string | undefined> = { js, types: (options.declarationDir as string | undefined) ?? js, info: (options.tsBuildInfoFile as string | undefined) ?? js };
  return Object.entries(folders).flatMap(([part, folder]) => {
    const root = path.join(out, part);
    if (!fs.existsSync(root)) return [];
    const names = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    return names.map((entry): Generated => {
      const full = path.join(entry.parentPath, entry.name);
      const inside = path.relative(root, full);
      const name = (top && part !== "info" ? path.relative(own, path.join(top, inside)) : inside).replaceAll("\\", "/");
      const shown = folder && path.relative(own, folder).replaceAll("\\", "/");
      const base = { file: name, ...(shown !== undefined && { folder: shown }) };
      // This one holds the settings themselves, so it always differs.
      return part === "info" ? base : { ...base, hash: createHash("sha256").update(fs.readFileSync(full)).digest("hex") };
    });
  });
}

/** What happened to a test file. */
interface Tried {
  problems: Problem[];
  seen: string;
}

const sorted = (options: Options): [string, unknown][] => Object.entries(options).sort(([a], [b]) => (a < b ? -1 : 1));

/** Paths in these start at the config that they are written in, so an equal text can mean something else. */
const RELATIVE = ["baseUrl", "paths", "rootDirs", "typeRoots"];

class TypeScriptConfig implements OpenConfig {
  readonly settings: Setting[];
  readonly checked: string[] = [];
  readonly notes: string[] = [];
  readonly version: string;
  readonly #context: Context;
  readonly #tsc: Compiler;
  readonly #text: string;
  readonly #dir: string;
  readonly #family: Family;
  readonly #probes: Map<string, Probe>;
  readonly #unknown = new Map<string, string>();
  readonly #behaviours = new Map<string, Promise<string>>();
  readonly #tried = new Map<string, Promise<Tried | undefined>>();
  /** What the unchanged config gave in each of the configs that are checked. */
  readonly #before = new Map<string, { key: string; result: Measurement }>();
  #original = "";
  readonly #esbuild: boolean;
  /** The configs that are checked: this one, and those that extend it. */
  #members: string[];
  #first = true;
  #runs = 0;

  constructor(context: Context, version: string, tsc: Compiler) {
    this.#context = context;
    this.version = version;
    this.#tsc = tsc;
    this.#text = read(context.file);
    this.#dir = path.dirname(context.file);
    this.settings = settingsOf(this.#text, path.basename(context.file));
    this.#probes = loadProbes(context.probes);
    const known = new Set([...this.#probes.keys(), ...Object.keys(ELSEWHERE), ...DECIDING, ...OTHERS]);
    known.delete("extends");
    const misplaced = outside(this.#text).filter(({ name }) => known.has(name));
    if (misplaced.length) this.notes.push(`TypeScript ignores ${misplaced.map(({ name, line }) => `"${name}" in line ${line}`).join(" and ")}, because ${misplaced.length > 1 ? "they are" : "it is"} outside "compilerOptions"`);
    this.#family = new Family(context.file);
    this.#esbuild = findInstalled("esbuild", this.#dir) !== undefined;
    const others = context.alone ? [] : this.#family.members();
    const { files, include } = merge(context.file);
    const empty = files?.length === 0 && !include?.length;
    // A shared base such as tsconfig.base.json is only used through others.
    const base = others.length > 0 && !files && !include && !/^[tj]sconfig\.json$/i.test(path.basename(context.file));
    if (empty && !others.length) throw new SetupError(`${path.basename(context.file)} names no files itself, so its settings are not used. Check the configs that it refers to`);
    this.#members = [...(empty || base ? [] : [context.file]), ...others];
  }

  #label(member: string): string {
    return path.relative(this.#dir, member).replaceAll("\\", "/");
  }

  without(removed: Setting[]): string {
    return removed.reduce((text, { name }) => edit(text, ["compilerOptions", name], undefined), this.#text);
  }

  about({ name }: Setting): { text?: string; link: string } {
    const text = this.#probes.get(name)?.about;
    return { ...(text && { text }), link: `https://www.typescriptlang.org/tsconfig/#${name}` };
  }

  settled({ name }: Setting): Look | undefined {
    const elsewhere = ELSEWHERE[name];
    if (elsewhere) return { verdict: "not checked", reason: elsewhere };
    const message = this.#unknown.get(name);
    return message === undefined ? undefined : { verdict: "unknown", reason: `TypeScript ${this.version} does not know this setting: ${message}` };
  }

  /** Run the compiler. Whatever it generates goes to a temporary folder. */
  async #compile(config: string, { root, also = [] }: { root?: string; also?: string[] } = {}): Promise<Measurement> {
    const merged = merge(config);
    const { noEmit, composite, incremental, outDir, outFile, declarationDir } = merged.options;
    const out = path.join(this.#context.temporary, "out", String(++this.#runs));
    const args = ["-p", config, "--pretty", "false", ...also];
    if (composite || incremental) args.push("--tsBuildInfoFile", path.join(out, "info", "tsconfig.tsbuildinfo"));
    if (!noEmit) {
      args.push("--outDir", path.join(out, "js"));
      if (outFile) args.push("--outFile", path.join(out, "js", path.basename(outFile as string)));
      if (declarationDir) args.push("--declarationDir", path.join(out, "types"));
    }
    // Without a folder for the output, the files go next to the code. Their full path says the same.
    const top = !root && !noEmit && !outDir && !outFile && !composite ? path.parse(config).root : undefined;
    if (root ?? top) args.push("--rootDir", (root ?? top)!);
    const { code, stdout, stderr } = await this.#tsc(args, path.dirname(config));
    const name = path.basename(config);
    const problems = parseErrors(stdout).map(({ line, column, ...problem }): Problem => {
      const file = problem.file?.replaceAll("\\", "/");
      const message = originalName(problem.message);
      // Without a line, everything below it in the config moves up.
      if (!file || path.posix.basename(file) === name) return { ...problem, ...(file && { file: originalName(file) }), message };
      return { ...problem, file, line: line!, column: column!, message };
    });
    if (code !== 0 && !problems.length) throw new SetupError(`TypeScript stopped without a result: ${(stderr || stdout).trim().split("\n")[0] || `code ${code}`}`);
    const files = collect(out, merged, config, top);
    fs.rmSync(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    return { problems, files };
  }

  /** Copies of all configs that are checked, on top of a copy of the target. */
  async #withMembers<T>(target: string, work: (config: string, member: string) => Promise<T>): Promise<T[]> {
    const copies: string[] = [];
    const write = (original: string, text: string): string => {
      copies.push(this.#context.copy(original, text));
      return copies.at(-1)!;
    };
    try {
      const configs = this.#members.map((member) => [this.#family.copy(member, target, write), member] as const);
      const ended = await Promise.allSettled(configs.map(([config, member]) => work(config, member)));
      return ended.map((one) => {
        if (one.status === "rejected") throw one.reason;
        return one.value;
      });
    } finally {
      this.#context.remove(...copies);
    }
  }

  async measure(target: string): Promise<Measurement> {
    this.#original ||= target;
    const all = await this.#withMembers(target, async (config, member) => ({ member, config, ...(await this.#measureOne(config, member, target)), stop: "" }));
    if (this.#first) {
      this.#first = false;
      for (const one of all) one.stop = await this.#whyStopped(one.member, one.problems, target);
      const stopped = all.filter(({ stop }) => stop);
      const own = stopped.find(({ member }) => member === this.#context.file) ?? (stopped.length === all.length ? stopped[0] : undefined);
      if (own) throw new SetupError(own.stop);
      for (const { member, stop } of stopped) this.notes.push(`${this.#label(member)} extends this config, and was not checked. ${stop}`);
      this.#members = this.#members.filter((member) => !stopped.some((one) => one.member === member));
      this.checked.push(...this.#members.map((member) => this.#label(member)));
      for (const { problems } of all) {
        for (const { message, code } of problems) {
          const name = UNKNOWN_OPTION.exec(message)?.[1];
          if (name && this.settings.some((setting) => setting.name === name)) this.#unknown.set(name, `${code}: ${message}`);
        }
      }
    }
    const kept = all.filter(({ member }) => this.#members.includes(member));
    const mark = (member: string): { config?: string } => (this.#members.length > 1 || member !== this.#context.file ? { config: this.#label(member) } : {});
    return {
      problems: kept.flatMap(({ member, problems }) => problems.map((problem) => ({ ...mark(member), ...problem }))),
      files: kept.flatMap(({ member, files }) => (files ?? []).map((file) => ({ ...mark(member), ...file }))),
    };
  }

  /** A config that overrides the removed line does not need to run again. The unchanged one always runs. */
  async #measureOne(config: string, member: string, target: string): Promise<Measurement> {
    const own = parseLoose(read(target)).compilerOptions ?? {};
    const { options, files, include } = merge(config);
    const key = JSON.stringify([sorted(options), files, include, RELATIVE.map((name) => own[name] ?? null)]);
    const before = this.#before.get(member);
    if (target !== this.#original && before?.key === key) return before.result;
    const result = await this.#compile(config);
    if (target === this.#original && !before) this.#before.set(member, { key, result });
    return result;
  }

  /** TypeScript does not check types while the config or the syntax is wrong. Then every line would seem useless. */
  async #whyStopped(member: string, problems: Problem[], target: string): Promise<string> {
    const name = path.basename(member);
    const inConfig = problems.filter(({ line, code }) => line === undefined && !GOES_ON.has(code!));
    if (inConfig.some(({ code }) => NO_FILES.has(code!))) return `${name} names no files, so there is nothing to check`;
    const show = ({ file, line, code, message }: Problem): string => `${file && line ? `${file}:${line}: ` : ""}${code}: ${message.split("\n")[0]}`;
    if (inConfig.length) return `TypeScript ${this.version} does not check any code with ${name} until this is fixed. ${show(inConfig[0]!)}`;
    if (!problems.length || !problems.every(({ code }) => /^TS1\d{3}$/.test(code!))) return "";
    // Are these the errors that stop it? Add a file with a wrong type, and see if it is reported.
    const { options, files, include } = merge(member);
    const canary = this.#context.copy(path.join((options.rootDir as string | undefined) ?? path.dirname(member), CANARY), CANARY_CODE);
    try {
      const [found] = await this.#withMembers(target, async (config, one) => {
        if (one !== member) return true;
        let text = edit(read(config), ["files"], [...(files ?? []), canary.replaceAll("\\", "/")]);
        if (!files && !include) text = edit(text, ["include"], ["**/*"]);
        const copy = this.#context.copy(member, text);
        const { problems: now } = await this.#compile(copy);
        this.#context.remove(copy);
        return now.some(({ file }) => file?.endsWith(CANARY));
      }).then((all) => all.filter((one) => !one).concat(true));
      return found ? "" : `TypeScript does not check types until the syntax is right. ${show(problems[0]!)}`;
    } finally {
      this.#context.remove(canary);
    }
  }

  // Test files

  #write(probe: Probe): string {
    const root = path.join(this.#context.temporary, "probes", probe.setting);
    if (fs.existsSync(root)) return root;
    // Whether a file is a module can depend on this.
    const manifest = path.join(this.#dir, "package.json");
    const type = fs.existsSync(manifest) ? (JSON.parse(read(manifest)) as { type?: string }).type : undefined;
    const files = { "package.json": JSON.stringify({ name: "test", ...(type && { type }) }), [CANARY]: CANARY_CODE, ...probe.files };
    for (const [name, code] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), code);
    }
    return root;
  }

  /** What TypeScript does with a test file, as text. `undefined` when it did not check types. */
  async #try(probe: Probe, original: string, text: string, write: Context["copy"]): Promise<Tried | undefined> {
    const root = this.#write(probe);
    const own = Object.keys(probe.files).filter((name) => /\.[mc]?[jt]sx?$/.test(name) && !name.includes("node_modules/") && !probe.files[name]!.startsWith("// not listed"));
    let config = edit(text, ["files"], [CANARY, ...own].map((name) => path.join(root, name).replaceAll("\\", "/")));
    config = edit(edit(edit(config, ["include"], []), ["exclude"], []), ["references"], undefined);
    // These have no effect on the test, but they can make it slow or stop it.
    for (const [name, value] of Object.entries({ types: [], skipLibCheck: true, noEmitOnError: false })) {
      if (name !== probe.setting) config = edit(config, ["compilerOptions", name], value);
    }
    const file = write(original, config);
    // The same test with the same settings has the same result.
    const key = JSON.stringify([probe.setting, path.dirname(file), sorted(merge(file).options)]);
    let known = this.#tried.get(key);
    if (!known) {
      known = this.#tryOnce(probe, root, own, original, config, file, write);
      this.#tried.set(key, known);
    }
    try {
      return await known;
    } finally {
      this.#context.remove(file);
    }
  }

  async #tryOnce(probe: Probe, root: string, own: string[], original: string, config: string, file: string, write: Context["copy"]): Promise<Tried | undefined> {
    const { problems, files } = await this.#compile(file, { root });
    if (!problems.some((problem) => problem.file?.endsWith(CANARY))) return undefined;
    const isCanary = (problem: Problem): boolean => !!problem.file?.endsWith(CANARY);
    if (probe.codes.some((code) => DECLARATION_ERROR.test(code)) && problems.every(isCanary)) {
      // The canary itself hides them, so once more without it.
      const alone = write(original, edit(config, ["files"], own.map((name) => path.join(root, name).replaceAll("\\", "/"))));
      problems.push(...(await this.#compile(alone, { root })).problems);
      this.#context.remove(alone);
    }
    const rest = problems.filter((problem) => !isCanary(problem)).map(({ file: name, ...problem }) => ({
      ...problem,
      // Errors in the config itself have no line. Its name says nothing here.
      ...(name && problem.line !== undefined && { file: path.basename(name) }),
    }));
    return { problems: rest, seen: JSON.stringify([rest.map(({ file: name, line, column, code }) => [name, line, column, code]), files]) };
  }

  /** The value of a setting in the file itself. */
  #value(name: string): unknown {
    return merge(this.#context.file).options[name];
  }

  /** The text of a copy with another value, or without a line. `extends` is a line too. */
  #change(text: string, name: string, value: unknown): string {
    return edit(text, name === "extends" ? ["extends"] : ["compilerOptions", name], value);
  }

  /** Configs with different settings. A test in each of them says the same as a test in all. */
  async #distinct<T>(target: string, work: (config: string, member: string) => Promise<T>): Promise<T[]> {
    const seen = new Set<string>();
    const all = await this.#withMembers(target, async (config, member) => {
      const { types: _types, ...options } = merge(member).options;
      const key = JSON.stringify(sorted(options));
      if (seen.has(key)) return undefined;
      seen.add(key);
      return { value: await work(config, member) };
    });
    return all.flatMap((one) => (one ? [one.value] : []));
  }

  behaviour({ name }: Setting, target: string): Promise<string> {
    const key = `${name}\0${target}`;
    let known = this.#behaviours.get(key);
    if (!known) {
      const probe = this.#probes.get(name);
      known = this.#distinct(target, async (config, member) =>
        probe ? ((await this.#try(probe, member, read(config), this.#context.copy))?.seen ?? "stopped") : JSON.stringify(merge(config).options[name] ?? null),
      ).then((all) => all.join("\n"));
      this.#behaviours.set(key, known);
    }
    return known;
  }

  async look(setting: Setting, original: string, without: string): Promise<Look> {
    const look = await this.#look(setting, original, without);
    const gone = ["repeats", "no effect", "not used yet"].includes(look.verdict);
    if (gone && this.#esbuild && ESBUILD.has(setting.name)) look.note = "esbuild, which Vite and tsx use, also reads this line. That was not checked";
    return look;
  }

  async #look(setting: Setting, original: string, without: string): Promise<Look> {
    const { name } = setting;
    const value = this.#value(name);
    const probe = this.#probes.get(name);
    const inherited = merge(without).options[name];
    if (inherited !== undefined && JSON.stringify(inherited) === JSON.stringify(value)) {
      return { verdict: "repeats", reason: `${this.#extended()} already sets the same value` };
    }
    if (await this.#setAgain(name, original, without)) return { verdict: "no effect", reason: "Every config that extends this one sets it again" };
    if (!probe) return { verdict: "unknown", reason: "Nothing changed here. There is no test file for this setting, so that is not enough to call it unused" };
    if (probe.project) return this.#lookAtProject(probe, value, inherited !== undefined);
    const other = typeof value === "boolean" ? !value : probe.other.find((one) => JSON.stringify(one) !== JSON.stringify(value));
    if (other === undefined) return { verdict: "unknown", reason: "Nothing changed here. The test file does not cover this value" };

    const changed = this.#context.copy(this.#context.file, this.#change(this.#text, name, other));
    const looks: (Look & { rank: number })[] = [];
    try {
      for (const member of this.#members) {
        const [on, off] = await Promise.all([this.#tryIn(member, probe, original), this.#tryIn(member, probe, without)]);
        const same = on && off && on.seen === off.seen;
        const look = await this.#judge(setting, probe, value, other, on, off, same ? await this.#tryIn(member, probe, changed) : undefined);
        looks.push(look);
        // Nothing that comes later can change this answer.
        if (look.rank === 0) break;
      }
    } finally {
      this.#context.remove(changed);
    }
    const { rank: _rank, ...look } = looks.sort((one, two) => one.rank - two.rank)[0]!;
    return look;
  }

  /** Nothing changed without the line, so nothing here uses what it names. Only an empty value can be tried. */
  async #lookAtProject(probe: Probe, value: unknown, inherited: boolean): Promise<Look> {
    if (!inherited && typeof value === "object" && value !== null && !Object.keys(value).length) {
      const [bare, set] = await Promise.all([this.#minimal(probe, {}), this.#minimal(probe, { [probe.setting]: value })]);
      if (bare && bare.seen === set?.seen) return { verdict: "repeats", reason: `TypeScript ${this.version} does the same without it` };
      return { verdict: "protects", reason: "Nothing changed here, but it changes how other code is compiled" };
    }
    return { verdict: "not used yet", reason: `Nothing in this project needs it. ${probe.project}` };
  }

  /** A test in a config that builds on a copy of the target. */
  async #tryIn(member: string, probe: Probe, target: string): Promise<Tried | undefined> {
    const copies: string[] = [];
    try {
      const config = this.#family.copy(member, target, (original, text) => {
        copies.push(this.#context.copy(original, text));
        return copies.at(-1)!;
      });
      return await this.#try(probe, member, read(config), this.#context.copy);
    } finally {
      this.#context.remove(...copies);
    }
  }

  /** Whether this file is only a base, and all configs that build on it have the same value without the line. */
  async #setAgain(name: string, original: string, without: string): Promise<boolean> {
    if (this.#members.includes(this.#context.file)) return false;
    const values = (target: string): Promise<(string | undefined)[]> => this.#withMembers(target, async (config) => JSON.stringify(merge(config).options[name]));
    const [on, off] = [await values(original), await values(without)];
    return on.length > 0 && on.every((value, i) => value !== undefined && value === off[i]);
  }

  #extended(): string {
    const { extends: name } = parseLoose(this.#text);
    return [name ?? []].flat().join(", ") || "Another config";
  }

  /** `on`, `off` and `changed`: the test with the line, without it, and with another value. */
  async #judge(
    { name }: Setting,
    probe: Probe,
    value: unknown,
    other: unknown,
    on: { problems: Problem[]; seen: string } | undefined,
    off: { problems: Problem[]; seen: string } | undefined,
    changed: { seen: string } | undefined,
  ): Promise<Look & { rank: number }> {
    if (!on || !off) return { rank: 1, verdict: "unknown", reason: "Nothing changed here. The test file cannot be used with your other settings" };
    if (on.seen === off.seen) {
      if (changed?.seen !== on.seen) return { rank: 3, verdict: "repeats", reason: await this.#whoRepeats(probe, name, value) };
      if (!(await this.#works(probe, value, other))) return { rank: 1, verdict: "unknown", reason: "Nothing changed here. The test file shows no difference for this value" };
      const by = await this.#whoHides(probe, name, other);
      // One test file does not cover everything that a setting does, so a reason is needed.
      if (!by) return { rank: 1, verdict: "unknown", reason: "Nothing changed here. The test file shows no difference with your other settings" };
      return { rank: 4, verdict: "no effect", reason: `It does nothing together with ${by}` };
    }
    const missing = (from: Problem[], list: Problem[]): string[] => {
      const id = ({ file, line, code }: Problem): string => `${file}:${line}:${code}`;
      const known = new Set(list.map(id));
      return [...new Set(from.filter((one) => !known.has(id(one))).map(({ code }) => code!))];
    };
    const [caught, allowed] = [missing(on.problems, off.problems), missing(off.problems, on.problems)];
    if (caught.length) return { rank: 0, verdict: "protects", reason: `No errors today, but it would catch new ones: ${caught.slice(0, 3).join(", ")}` };
    if (probe.keep) return { rank: 0, verdict: "protects", reason: probe.keep };
    if (allowed.length) return { rank: 2, verdict: "not used yet", reason: `Nothing in this project needs it. Without it, new code that does gets ${allowed.slice(0, 3).join(", ")}` };
    return { rank: 0, verdict: "protects", reason: "Nothing changed here, but it changes how other code is compiled" };
  }

  /** The test in a config with only this setting. */
  #minimal(probe: Probe, options: Options): Promise<{ seen: string } | undefined> {
    // Next to the test, where TypeScript finds the packages of the test.
    const dir = this.#write(probe);
    const write = (_original: string, text: string): string => {
      const file = path.join(dir, `minimal-${++this.#runs}.json`);
      fs.writeFileSync(file, text);
      return file;
    };
    return this.#try(probe, dir, JSON.stringify({ compilerOptions: { ...probe.needs, ...options } }), write);
  }

  /** Whether the test shows a difference at all between these two values. */
  async #works(probe: Probe, value: unknown, other: unknown): Promise<boolean> {
    const [one, two] = await Promise.all([this.#minimal(probe, { [probe.setting]: value }), this.#minimal(probe, { [probe.setting]: other })]);
    return one !== undefined && one.seen !== two?.seen;
  }

  async #whoRepeats(probe: Probe, name: string, value: unknown): Promise<string> {
    const [bare, set] = await Promise.all([this.#minimal(probe, {}), this.#minimal(probe, { [name]: value })]);
    if (bare && bare.seen === set?.seen) return `TypeScript ${this.version} does the same without it`;
    const by = await this.#find(name, async (text) => {
      const [on, off] = await Promise.all([this.#here(probe, text), this.#here(probe, this.#change(text, name, undefined))]);
      return on !== off;
    });
    return by ? `${by} already does this` : "Your other settings already do this";
  }

  #whoHides(probe: Probe, name: string, other: unknown): Promise<string | undefined> {
    return this.#find(name, async (text) => {
      const [on, off] = await Promise.all([this.#here(probe, text), this.#here(probe, this.#change(text, name, other))]);
      return on !== undefined && on !== off;
    });
  }

  async #here(probe: Probe, text: string): Promise<string | undefined> {
    return (await this.#try(probe, this.#context.file, text, this.#context.copy))?.seen;
  }

  /** The line without which the test ends in another way. */
  async #find(name: string, differs: (text: string) => Promise<boolean>): Promise<string | undefined> {
    // A base that is only used through others says nothing when it is tested by itself.
    if (!this.#members.includes(this.#context.file)) return undefined;
    const own = new Set(this.settings.map((setting) => setting.name));
    if (parseLoose(this.#text).extends) own.add("extends");
    for (const one of DECIDING.filter((one) => one !== name && own.has(one))) {
      if (await differs(this.#change(this.#text, one, undefined))) return one === "extends" ? this.#extended() : `"${one}"`;
    }
    return undefined;
  }
}

/** TS2322 whenever types are checked. */
const CANARY_CODE = "export const canary: never = 1;\n";

export const typescript: ConfigTool = {
  name: "TypeScript",
  noun: "error",
  reads: (name) => /[tj]sconfig.*\.json$/i.test(name) || /\.json$/.test(name),
  async open(context) {
    const installed = findInstalled("typescript", path.dirname(context.file));
    if (!installed) throw new SetupError("TypeScript is not installed in this project. Install the dependencies first");
    return new TypeScriptConfig(context, installed.version, await compiler(installed));
  },
};
