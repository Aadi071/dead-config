import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { applyEdits, findNodeAtLocation, modify, parse, parseTree, printParseErrorCode, type ParseError } from "jsonc-parser";
import { isCopy } from "../copies.js";
import { SetupError, type Setting } from "../types.js";

export type Options = Record<string, unknown>;

export interface Raw {
  extends?: string | string[];
  files?: string[];
  include?: string[];
  compilerOptions?: Options;
}

/** A config with everything that it extends. */
export interface Merged {
  options: Options;
  files?: string[];
  include?: string[];
}

export const read = (file: string): string => readFileSync(file, "utf8").replace(/^\uFEFF/, "");

/** Set a value in a config, or remove it with `undefined`. Comments stay. */
export function edit(text: string, at: (string | number)[], value: unknown): string {
  // A name can be there twice.
  if (value === undefined) {
    while (true) {
      const tree = parseTree(text);
      if (!tree || !findNodeAtLocation(tree, at)) return text;
      text = applyEdits(text, modify(text, at, undefined, {}));
    }
  }
  return applyEdits(text, modify(text, at, value, {}));
}

/** The compiler options in the file itself. */
export function settingsOf(text: string, name: string): Setting[] {
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, { allowTrailingComma: true });
  const lineAt = (offset: number): number => text.slice(0, offset).split("\n").length;
  if (errors[0]) throw new SetupError(`${name}:${lineAt(errors[0].offset)} is not valid: ${printParseErrorCode(errors[0].error)}`);
  const options = tree?.children?.findLast((one) => one.children?.[0]?.value === "compilerOptions")?.children?.[1];
  // The last one counts when a name is there twice.
  const lines = new Map((options?.children ?? []).map((one) => [one.children![0]!.value as string, lineAt(one.offset)]));
  return [...lines].map(([setting, line]) => ({ name: setting, line }));
}

/** Everything next to "compilerOptions". */
export function outside(text: string): Setting[] {
  const tree = parseTree(text, [], { allowTrailingComma: true });
  const all = (tree?.children ?? []).map((one) => ({ name: String(one.children?.[0]?.value), line: text.slice(0, one.offset).split("\n").length }));
  return all.filter(({ name }) => name !== "compilerOptions");
}

/** Find what `extends` names, the way TypeScript does. */
function resolveExtended(name: string, from: string): string | undefined {
  const isFile = (file: string): boolean => statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
  if (/^\.\.?([\\/]|$)/.test(name) || path.isAbsolute(name)) {
    const file = path.resolve(path.dirname(from), name);
    return [file, `${file}.json`].find(isFile);
  }
  const { resolve } = createRequire(from);
  for (const one of [name, `${name}.json`, `${name}/tsconfig.json`]) {
    try {
      const found = resolve(one);
      if (found.endsWith(".json")) return found;
    } catch {
      // Try the next one.
    }
  }
  return undefined;
}

/** Read a config that may have comments. Errors in it are reported elsewhere. */
export const parseLoose = (text: string): Raw => (parse(text, [], { allowTrailingComma: true }) ?? {}) as Raw;
const extended = (raw: Raw): string[] => [raw.extends ?? []].flat();
const PATHS = ["outDir", "outFile", "declarationDir", "rootDir", "tsBuildInfoFile"];

export function merge(file: string, above: string[] = []): Merged {
  if (above.includes(file)) throw new SetupError(`${path.basename(file)} extends itself`);
  const raw = parseLoose(read(file));
  const result: Merged = { options: {} };
  const take = ({ options, files, include }: Merged): void => {
    Object.assign(result.options, options);
    // Whoever names files also decides about the other list.
    if (files || include) Object.assign(result, { files, include });
  };
  for (const name of extended(raw)) {
    const found = resolveExtended(name, file);
    if (!found) throw new SetupError(`${path.basename(file)} extends ${name}, which was not found`);
    take(merge(found, [...above, file]));
  }
  const options = { ...raw.compilerOptions };
  for (const name of PATHS) if (typeof options[name] === "string") options[name] = path.resolve(path.dirname(file), options[name]);
  take({ options, ...(raw.files && { files: raw.files }), ...(raw.include && { include: raw.include }) });
  return result;
}

const real = (file: string): string => realpathSync.native(file);
const NAME = /(^|[\\/])[^\\/]*[tj]sconfig[^\\/]*\.json$/i;

/** Every tsconfig of the repo, or of the folder when there is no repo. */
function allConfigs(dir: string): string[] {
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28, windowsHide: true });
  try {
    const root = path.resolve(dir, git("rev-parse", "--show-cdup").trim());
    const names = git("ls-files", "-z", "--full-name", "--cached", "--others", "--exclude-standard", "--", root).split("\0");
    return [...new Set(names)].filter((name) => NAME.test(name)).map((name) => path.join(root, name)).filter((file) => existsSync(file));
  } catch {
    const found: string[] = [];
    const walk = (folder: string): void => {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        const full = path.join(folder, entry.name);
        if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules") walk(full);
        else if (entry.isFile() && NAME.test(entry.name)) found.push(full);
      }
    };
    walk(dir);
    return found;
  }
}

/** The configs that build on one config, also through others. */
export class Family {
  readonly #target: string;
  readonly #leads = new Map<string, boolean>();

  constructor(target: string) {
    this.#target = real(target);
  }

  #next(file: string): [name: string, found: string][] {
    const raw = parseLoose(read(file));
    return extended(raw).flatMap((name) => {
      const found = typeof name === "string" ? resolveExtended(name, file) : undefined;
      return found ? [[name, found] as [string, string]] : [];
    });
  }

  /** Whether this config extends the target. */
  #extends(file: string): boolean {
    const known = this.#leads.get(file);
    if (known !== undefined) return known;
    this.#leads.set(file, false);
    const answer = this.#next(file).some(([, found]) => real(found) === this.#target || this.#extends(found));
    this.#leads.set(file, answer);
    return answer;
  }

  members(): string[] {
    return allConfigs(path.dirname(this.#target)).filter((file) => !isCopy(file) && real(file) !== this.#target && this.#extends(file)).sort();
  }

  /** Copy a member, so that it builds on a copy of the target. */
  copy(member: string, target: string, write: (original: string, text: string) => string): string {
    if (real(member) === this.#target) return target;
    let text = read(member);
    const list = Array.isArray(parseLoose(text).extends);
    const names = this.#next(member);
    const all = extended(parseLoose(text));
    for (const [name, found] of names) {
      if (real(found) !== this.#target && !this.#extends(found)) continue;
      const copied = this.copy(found, target, write).replaceAll("\\", "/");
      text = edit(text, list ? ["extends", all.indexOf(name)] : ["extends"], copied);
    }
    return write(member, text);
  }
}
