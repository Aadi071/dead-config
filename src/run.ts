import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, difference, onlyOnce } from "./compare.js";
import { Copies } from "./copies.js";
import { eslint } from "./tools/eslint.js";
import { typescript } from "./tools/typescript.js";
import { SetupError, type ConfigTool, type Measurement, type OpenConfig, type Report, type Result, type Setting } from "./types.js";

export interface Options {
  /** The config file. */
  config: string;
  /** Only check these settings. */
  only?: string[];
  /** Files to check, for tools that need them. */
  files?: string[];
  /** Folders with more test files. */
  probes?: string[];
  /** Leave out configs that extend this one. */
  alone?: boolean;
  /** More tools. They come before the built-in ones. */
  plugins?: ConfigTool[];
  /** `seconds` is how long one run took. */
  onProgress?: (text: string, done: number, all: number, seconds: number) => void;
}

const JOBS = 4;

/** Like `Promise.all` with `map`, but only a few at the same time. The first error stops it. */
async function mapSome<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const at = next++;
      try {
        results[at] = await work(items[at]!);
      } catch (error) {
        next = items.length;
        throw error;
      }
    }
  };
  // Wait for all of them, because they still use the temporary files.
  const ended = await Promise.allSettled(Array.from({ length: Math.min(JOBS, items.length) }, worker));
  const failed = ended.find((one) => one.status === "rejected");
  if (failed) throw failed.reason;
  return results;
}

export async function check(options: Options): Promise<Report> {
  const file = path.resolve(options.config);
  const name = path.basename(file);
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new SetupError(`${options.config} does not exist, or is not a file`);
  const tools = [...(options.plugins ?? []), typescript, eslint];
  const tool = tools.find((one) => one.reads(name));
  if (!tool) throw new SetupError(`No tool reads ${name}. Known: ${[...new Set(tools.map((one) => one.name))].join(", ")}`);
  const copies = new Copies();
  let open: OpenConfig | undefined;
  try {
    open = await tool.open({ file, temporary: copies.folder, copy: copies.write, remove: copies.remove, files: options.files ?? [], probes: options.probes ?? [], alone: options.alone ?? false });
    return await compareAll(file, name, tool, open, options, copies);
  } finally {
    open?.close?.();
    copies.close();
  }
}

function choose(settings: Setting[], only: string[] | undefined, name: string): Setting[] {
  if (!only) return settings;
  const missing = only.filter((one) => !settings.some((setting) => setting.name === one));
  if (missing.length) throw new SetupError(`${name} does not set ${missing.join(", ")}`);
  return settings.filter((setting) => only.includes(setting.name));
}

async function compareAll(file: string, name: string, tool: ConfigTool, open: OpenConfig, options: Options, copies: Copies): Promise<Report> {
  const settings = choose(open.settings, options.only, name);
  if (!settings.length) throw new SetupError(`${name} has no settings that can be checked`);
  const { noun } = tool;
  const original = copies.write(file, readFileSync(file, "utf8"));
  const without = async <T>(removed: Setting[], work: (config: string) => Promise<T>): Promise<T> => {
    const config = copies.write(file, open.without(removed));
    try {
      return await work(config);
    } finally {
      copies.remove(config);
    }
  };

  const began = Date.now();
  const first = await open.measure(original);
  const seconds = (Date.now() - began) / 1000;
  let done = 0;
  options.onProgress?.("", done, settings.length, seconds);
  const random = difference(first, await open.measure(original));
  if (random) throw new SetupError(`Two runs without any change give different results, so nothing can be concluded. Only one of them had ${onlyOnce(random)}`);

  const finish = (setting: Setting, look: Omit<Result, "name" | "line">): Result => {
    const { text, link } = open.about?.(setting) ?? {};
    options.onProgress?.(setting.name, ++done, settings.length, seconds);
    return { name: setting.name, line: setting.line, ...look, ...(text && { about: text }), ...(link && { link }) };
  };
  const results = await mapSome(settings, async (setting): Promise<Result> => {
    const settled = open.settled?.(setting);
    if (settled) return finish(setting, settled);
    return without([setting], async (config) => {
      const change = difference(first, await open.measure(config));
      const look = change
        ? { verdict: "needed" as const, reason: describe(change, noun) }
        : ((await open.look?.(setting, original, config)) ?? { verdict: "unknown" as const, reason: "Nothing changed here. There is no test for this setting, so that is not enough to call it unused" });
      return finish(setting, look);
    });
  });

  const loose = settings.filter((_, i) => ["repeats", "no effect"].includes(results[i]!.verdict));
  const together = loose.length < 2 ? null : await checkTogether(loose, first, open, noun, without);

  // Somebody may have saved a file during the check. Then the runs cannot be compared.
  if (difference(first, await open.measure(original))) throw new SetupError("Files changed during the check, so the results cannot be compared. Run it again");
  return { config: name, tool: tool.name, version: open.version, checked: open.checked, results, together, notes: open.notes };
}

/** Two lines can each seem useless because the other one does the job. */
async function checkTogether(
  settings: Setting[],
  first: Measurement,
  open: OpenConfig,
  noun: string,
  without: <T>(removed: Setting[], work: (config: string) => Promise<T>) => Promise<T>,
): Promise<Report["together"]> {
  const alone = new Map<Setting, string | undefined>();
  await mapSome(settings, (setting) => without([setting], async (config) => void alone.set(setting, await open.behaviour?.(setting, config))));

  /** Why these lines cannot go at the same time. */
  const conflict = (removed: Setting[]): Promise<string | undefined> =>
    without(removed, async (config) => {
      const change = difference(first, await open.measure(config));
      if (change) return describe(change, noun).replace(/^Removing it/, "Removing them together");
      const same = await mapSome(removed, async (setting) => (await open.behaviour?.(setting, config)) === alone.get(setting));
      const other = removed.filter((_, i) => !same[i]);
      return other.length ? `Together, new code would be treated differently because of ${[...new Set(other.map((setting) => setting.name))].join(", ")}` : undefined;
    });

  const short = ({ name, line }: Setting): Setting => ({ name, line });
  if (!(await conflict(settings))) return { same: true, remove: settings.map(short), keep: [] };
  const [remove, keep]: [Setting[], (Setting & { reason: string })[]] = [[], []];
  for (const setting of settings) {
    const reason = remove.length ? await conflict([...remove, setting]) : undefined;
    if (reason) keep.push({ ...short(setting), reason });
    else remove.push(setting);
  }
  return { same: false, remove: remove.map(short), keep };
}
