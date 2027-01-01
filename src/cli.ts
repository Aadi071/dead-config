#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { stopAll } from "./process.js";
import { FORMATS, loose, text, type Format } from "./report.js";
import { check } from "./run.js";
import { SetupError, type ConfigTool } from "./types.js";

const HELP = `Usage:
  dead-config <config file> [options]

Removes one line of a config at a time, in a temporary copy, runs the tool, and
says what the line does. Reads tsconfig.json and eslint.config.js.

Options:
  -o, --only <names>     only check these settings, with commas between them
      --files <pattern>  files that ESLint checks. Default: all. Can be given several times
      --alone            leave out configs that extend this one
      --probes <folder>  more test files for TypeScript. Can be given several times
  -p, --plugin <file>    read configs of one more tool. Can be given several times
  -e, --explain          also say what each setting is for, with a link
  -f, --format <name>    text (default) or json
  -h, --help             show this help
  -v, --version          show the version

Exit codes:
  0  every line does something, or may do something
  1  at least one line changed nothing when it was removed
  2  the check could not finish

It runs the compiler and the linter of your project. Only use it on projects that you trust.`;

async function load(file: string): Promise<ConfigTool[]> {
  let given: unknown;
  try {
    given = ((await import(pathToFileURL(path.resolve(file)).href)) as { default?: unknown }).default;
  } catch (error) {
    throw new SetupError(`Could not load the plugin ${file}: ${(error as Error).message}`);
  }
  const tools = [given].flat() as Partial<ConfigTool>[];
  const right = tools.every((one) => typeof one?.name === "string" && typeof one.noun === "string" && typeof one.reads === "function" && typeof one.open === "function");
  if (!right) throw new SetupError(`${file} is not a plugin. Its default export needs "name", "noun", "reads" and "open"`);
  return tools as ConfigTool[];
}

/** Tell people how long it takes. The result itself goes to standard output. */
function progress(): (text: string, done: number, all: number, seconds: number) => void {
  const { stderr } = process;
  const began = Date.now();
  return (name, done, all, seconds) => {
    if (stderr.isTTY) {
      const left = done ? Math.ceil((((Date.now() - began) / done) * (all - done)) / 1000) : 0;
      stderr.write(`\r\x1b[2K${done === all ? "" : `${done} of ${all}${done ? `, about ${left} s left` : `, one run took ${seconds.toFixed(1)} s`}  ${name}`.slice(0, (stderr.columns || 80) - 1)}`);
    } else if (!done) stderr.write(`${all} lines to check. One run takes ${seconds.toFixed(1)} s\n`);
  };
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      only: { type: "string", short: "o", multiple: true },
      files: { type: "string", multiple: true, default: [] },
      alone: { type: "boolean", default: false },
      probes: { type: "string", multiple: true, default: [] },
      plugin: { type: "string", short: "p", multiple: true, default: [] },
      explain: { type: "boolean", short: "e", default: false },
      format: { type: "string", short: "f", default: "text" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  if (values.version) {
    const manifest = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    console.log((JSON.parse(manifest) as { version: string }).version);
    return 0;
  }
  const format = values.format as Format;
  if (!FORMATS.includes(format)) throw new SetupError(`Unknown format: ${format}`);
  const [config, ...more] = positionals;
  if (!config || more.length) throw new SetupError("Name one config file, such as: dead-config tsconfig.json");
  const only = values.only?.flatMap((names) => names.split(",")).map((name) => name.trim()).filter(Boolean);
  const report = await check({
    config,
    files: values.files,
    probes: values.probes.map((folder) => path.resolve(folder)),
    alone: values.alone,
    plugins: (await Promise.all(values.plugin.map(load))).flat(),
    onProgress: progress(),
    ...(only && { only }),
  });
  console.log(format === "json" ? JSON.stringify(report, null, 2) : text(report, { width: Math.min(process.stdout.columns || 100, 120), explain: values.explain }));
  return loose(report).length ? 1 : 0;
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => {
    stopAll();
    // Temporary copies are deleted while the program ends.
    process.exit(2);
  });
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const expected = error instanceof SetupError || String((error as { code?: string }).code).startsWith("ERR_PARSE_ARGS");
    if (process.stderr.isTTY) process.stderr.write("\r\x1b[2K");
    console.error(`dead-config: ${expected ? (error as Error).message : ((error as Error).stack ?? String(error))}`);
    process.exitCode = 2;
  },
);
