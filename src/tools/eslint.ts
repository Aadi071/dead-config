import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { originalName } from "../copies.js";
import { findInstalled, safeEnv, track } from "../process.js";
import { SetupError, type ConfigTool, type Context, type Look, type Measurement, type OpenConfig, type Setting } from "../types.js";
import type { Answers, Change, Request, Rule } from "./eslint-worker.js";
import { findRules, replaceRules, type RuleLine } from "./rules.js";
import { read } from "./tsconfigs.js";

const WORKER = fileURLToPath(new URL("./eslint-worker.js", import.meta.url));
const MARK = 98765;
/** Rules of ESLint itself that take a number. One that the config does not use shows which files a line reaches. */
const MARKERS = ["max-depth", "max-nested-callbacks", "max-params", "max-statements", "max-classes-per-file"];
const LEVELS = ["off", "warn", "error"];

/** ESLint in its own process. Questions are answered one after another. */
class Worker {
  readonly #child: ChildProcess;
  readonly #waiting = new Map<number, { resolve: (answer: never) => void; reject: (error: Error) => void }>();
  #last: Promise<unknown> = Promise.resolve();
  #count = 0;
  #stderr = "";

  constructor(home: string, config: string) {
    this.#child = track(spawn(process.execPath, [WORKER, home, config], { cwd: path.dirname(config), env: safeEnv(), stdio: ["ignore", "ignore", "pipe", "ipc"], windowsHide: true }));
    this.#child.stderr!.setEncoding("utf8").on("data", (chunk: string) => (this.#stderr = (this.#stderr + chunk).slice(-5000)));
    this.#child.on("message", ({ id, answer, error }: { id: number; answer: never; error?: string }) => {
      const waiting = this.#waiting.get(id);
      this.#waiting.delete(id);
      if (error === undefined) waiting?.resolve(answer);
      else waiting?.reject(new Error(originalName(error)));
    });
    const ended = (): void => {
      const text = this.#stderr.split("\n").find((line) => /error/i.test(line))?.trim();
      for (const { reject } of this.#waiting.values()) reject(new SetupError(`ESLint stopped without a result${text ? `: ${text}` : ""}`));
      this.#waiting.clear();
    };
    this.#child.on("error", ended).on("close", ended);
  }

  ask<T extends Request["type"]>(request: Extract<Request, { type: T }>): Promise<Answers[T]> {
    const answer = this.#last.then(
      () =>
        new Promise<Answers[T]>((resolve, reject) => {
          if (!this.#child.connected) return reject(new SetupError("ESLint stopped without a result"));
          const id = ++this.#count;
          this.#waiting.set(id, { resolve, reject });
          this.#child.send({ id, request });
        }),
    );
    this.#last = answer.catch(() => {});
    return answer;
  }

  close(): void {
    this.#child.kill();
  }
}

const level = ([severity]: Rule): string => LEVELS[severity] ?? "off";

class ESLintConfig implements OpenConfig {
  readonly checked: string[] = [];
  readonly notes: string[];
  readonly version: string;
  settings: RuleLine[];
  readonly #context: Context;
  readonly #worker: Worker;
  readonly #text: string;
  readonly #changes = new Map<string, Promise<Change[]>>();
  #original = "";
  #used: string[] = [];

  constructor(context: Context, version: string, home: string) {
    this.#context = context;
    this.version = version;
    this.#text = read(context.file);
    const { rules, notes } = findRules(this.#text, path.basename(context.file));
    this.settings = rules;
    this.notes = notes;
    this.#worker = new Worker(home, context.file);
  }

  without(removed: Setting[]): string {
    return replaceRules(this.#text, removed as RuleLine[]);
  }

  close(): void {
    this.#worker.close();
  }

  async measure(config: string): Promise<Measurement> {
    if (!this.#original) {
      this.#original = config;
      const patterns = this.#context.files.length ? this.#context.files : ["."];
      let answer: Answers["start"];
      try {
        answer = await this.#worker.ask({ type: "start", config, patterns });
      } catch (error) {
        throw error instanceof SetupError ? error : new SetupError(`ESLint cannot use this config: ${(error as Error).message}`);
      }
      if (!answer.files) throw new SetupError(`ESLint found no files to check with ${patterns.join(", ")}`);
      this.#used = answer.rules;
      this.checked.push(`${answer.files.toLocaleString("en-US")} file${answer.files === 1 ? "" : "s"}`);
    }
    try {
      const { problems, changes } = await this.#worker.ask({ type: "measure", config });
      this.#changes.set(config, Promise.resolve(changes));
      return { problems };
    } catch (error) {
      if (error instanceof SetupError || config === this.#original) throw error;
      return { problems: [{ code: "config", message: `ESLint cannot use the config: ${(error as Error).message}` }] };
    }
  }

  #changed(config: string): Promise<Change[]> {
    let known = this.#changes.get(config);
    if (!known) this.#changes.set(config, (known = this.#worker.ask({ type: "final", config }).then(({ changes }) => changes)));
    return known;
  }

  async behaviour({ name }: Setting, config: string): Promise<string> {
    return JSON.stringify((await this.#changed(config)).filter(({ rule }) => rule === name));
  }

  async look(setting: Setting, _original: string, without: string): Promise<Look> {
    const changes = await this.#changed(without);
    if (!changes.length) return this.#sameWithout(setting as RuleLine, without);
    const where = (files: number): string => `${files.toLocaleString("en-US")} file${files === 1 ? "" : "s"}`;
    const stricter = changes.find(({ before, after }) => before[0] > after[0]);
    if (stricter) return { verdict: "protects", reason: `No problems today, but it would report new ones. Without it, the rule is ${stricter.after[0] ? "only a warning" : "off"} for ${where(stricter.files)}` };
    const options = changes.find(({ before, after }) => before[0] === after[0]);
    if (options) return { verdict: "protects", reason: `No problems today, but without it the rule has other options for ${where(options.files)}` };
    const { before, after, files } = changes[0]!;
    return { verdict: "not used yet", reason: `It ${before[0] ? "makes the rule a warning" : "turns the rule off"}, but the rule finds nothing here. Without it, the rule is "${level(after)}" for ${where(files)}` };
  }

  /** The final settings are the same without this line. Is it repeated, or never used? */
  async #sameWithout(rule: RuleLine, without: string): Promise<Look> {
    const marker = MARKERS.find((one) => !this.#text.includes(one) && !this.#used.includes(one));
    let reached = -1;
    for (const value of ["off", "warn"]) {
      const text = replaceRules(this.#text, [rule], ({ key }) => `${key}: "${value}"${marker ? `, "${marker}": ["warn", ${MARK}]` : ""}`);
      const copy = this.#context.copy(this.#context.file, text);
      try {
        const { changes, marked } = await this.#worker.ask({ type: "final", config: copy, ...(marker && { marker }) });
        if (marker) reached = marked;
        if (!changes.length) continue;
        // With another value, something changes. So the same value also comes from somewhere else.
        const own = changes.find((one) => one.rule === rule.name);
        if (own && !own.before[0]) return { verdict: "repeats", reason: "The rule is off without it too" };
        const source = await this.#worker.ask({ type: "source", config: without, rule: rule.name }).catch(() => undefined);
        return { verdict: "repeats", reason: `${source ? `"${source}"` : "An earlier part of the config"} already sets the same value` };
      } catch (error) {
        if (error instanceof SetupError) throw error;
        return { verdict: "unknown", reason: "Nothing changed here, but the reason could not be found" };
      } finally {
        this.#context.remove(copy);
      }
    }
    // The user chose the files, so this says nothing about the others.
    if (reached <= 0 && this.#context.files.length) return { verdict: "not checked", reason: "It may be for files that --files leaves out" };
    if (reached === 0) return { verdict: "not used yet", reason: "It is for files that this check did not find any of" };
    if (reached > 0) return { verdict: "no effect", reason: "A later part of the config sets the rule again" };
    return { verdict: "not used yet", reason: "It is for files that were not found, or a later part of the config sets the rule again" };
  }

  about({ name }: Setting): { link?: string } {
    return name.includes("/") ? {} : { link: `https://eslint.org/docs/latest/rules/${name}` };
  }
}

export const eslint: ConfigTool = {
  name: "ESLint",
  noun: "problem",
  reads: (name) => /eslint.*\.[mc]?[jt]s$/i.test(name),
  async open(context) {
    const installed = findInstalled("eslint", path.dirname(context.file));
    if (!installed) throw new SetupError("ESLint is not installed in this project. Install the dependencies first");
    if (Number.parseInt(installed.version) < 9) throw new SetupError(`ESLint 9 or newer is needed. This project has ${installed.version}`);
    return new ESLintConfig(context, installed.version, installed.home);
  },
};
