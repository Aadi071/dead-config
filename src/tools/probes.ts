import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SetupError } from "../types.js";

const OWN = fileURLToPath(new URL("../../probes/typescript", import.meta.url));

/** A few lines of code that TypeScript treats differently because of one setting. */
export interface Probe {
  setting: string;
  /** What the setting does to this code: it reports an error, it allows the code, or it changes the output. */
  effect: "error" | "allows" | "output";
  /** At least one of them. Which one depends on the version of TypeScript. */
  codes: string[];
  about: string;
  /** Values to compare with. Booleans do not need it. */
  other: unknown[];
  /** A value that shows the effect, when it is not `true`. */
  example: unknown;
  /** Settings that the effect depends on. */
  needs: Record<string, unknown>;
  /** Why the line is useful even when nothing depends on it. */
  keep?: string;
  /** For a value that names things of the project itself, so the test cannot use it. Says what new code may need it for. */
  project?: string;
  files: Record<string, string>;
}

const FIRST = /^\/\/ (?:(error|allows) (TS\d+(?:, TS\d+)*)|(output))$/;

export function parseProbe(text: string, name: string): Probe {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const first = FIRST.exec(lines[0] ?? "");
  if (!first) throw new SetupError(`The first line of the test file ${name} has to be "// error TS1234", "// allows TS1234" or "// output"`);
  const extension = path.extname(name);
  const probe: Probe = {
    setting: path.basename(name, extension),
    effect: (first[1] ?? first[3]) as Probe["effect"],
    codes: first[2]?.split(", ") ?? [],
    about: "",
    other: [],
    example: true,
    needs: {},
    files: {},
  };
  const json = (key: string, value: string): unknown => {
    try {
      return JSON.parse(value);
    } catch {
      throw new SetupError(`"${key}" in the test file ${name} is not valid JSON: ${value}`);
    }
  };
  let at = 1;
  for (; lines[at]?.startsWith("// ") && !lines[at]!.startsWith("// @file"); at++) {
    const [, key, value] = /^\/\/ (other|example|needs|keep|project): (.+)$/.exec(lines[at]!) ?? [];
    if (key === "other") probe.other = json(key, value!) as unknown[];
    else if (key === "example") probe.example = json(key, value!);
    else if (key === "needs") probe.needs = json(key, value!) as Record<string, unknown>;
    else if (key === "keep" || key === "project") probe[key] = value!;
    else probe.about = `${probe.about} ${lines[at]!.slice(3)}`.trim();
  }
  let file = `test${extension}`;
  for (const line of lines.slice(at)) {
    const next = /^\/\/ @file (\S+)$/.exec(line)?.[1];
    if (next) file = next;
    else probe.files[file] = `${probe.files[file] ?? ""}${line}\n`;
  }
  // The part before the first `@file` is often empty.
  probe.files = Object.fromEntries(Object.entries(probe.files).filter(([, code]) => code.trim()));
  return probe;
}

/** All test files. One from the user goes before one of ours. */
export function loadProbes(folders: string[]): Map<string, Probe> {
  const probes = new Map<string, Probe>();
  for (const folder of [OWN, ...folders]) {
    if (!existsSync(folder)) throw new SetupError(`There is no folder ${folder}`);
    for (const name of readdirSync(folder)) {
      if (!/\.[mc]?tsx?$/.test(name)) continue;
      const probe = parseProbe(readFileSync(path.join(folder, name), "utf8"), name);
      probes.set(probe.setting, probe);
    }
  }
  return probes;
}
