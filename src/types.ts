/** A mistake that the user can correct. Shown without a stack trace. */
export class SetupError extends Error {}

/** One line of a config file. */
export interface Setting {
  name: string;
  /** Counted from 1. */
  line: number;
}

export interface Problem {
  /** The config that was used, when more than one is checked. */
  config?: string;
  file?: string;
  line?: number;
  column?: number;
  /** Such as `TS7030`, or the name of a rule. */
  code?: string;
  message: string;
}

export interface Generated {
  config?: string;
  /** The folder that the config names for it. */
  folder?: string;
  file: string;
  hash?: string;
}

/** Everything that can be compared. */
export interface Measurement {
  problems: Problem[];
  files?: Generated[];
}

/** From "can go" to "has to stay". */
export const VERDICTS = ["repeats", "no effect", "not used yet", "unknown", "not checked", "protects", "needed"] as const;
export type Verdict = (typeof VERDICTS)[number];

/** What a tool says about a line whose removal changed nothing in the project. */
export interface Look {
  verdict: Exclude<Verdict, "needed">;
  /** One sentence, without the full stop. */
  reason: string;
  /** Something to know before the line is deleted. */
  note?: string;
}

/** A config file that is being checked. Every path that it gets is a temporary copy, next to the original. */
export interface OpenConfig {
  /** Version of the tool that is installed in the project. */
  version: string;
  settings: Setting[];
  /** What the results are based on, such as "120 files". */
  checked: string[];
  notes: string[];
  /** The text of the config without these lines. */
  without(removed: Setting[]): string;
  measure(config: string): Promise<Measurement>;
  /** Lines whose answer is known without removing them. Called after the first run. */
  settled?(setting: Setting): Look | undefined;
  /** Look closer at a line whose removal changed nothing. Without this, every such line is "unknown". */
  look?(setting: Setting, original: string, without: string): Promise<Look>;
  /** What the setting does in a test. Has to be the same text when it does the same. Used to check lines together. */
  behaviour?(setting: Setting, config: string): Promise<string>;
  /** One line that explains the setting, and a link to its documentation. */
  about?(setting: Setting): { text?: string; link?: string };
  close?(): void;
}

export interface Context {
  /** Full path of the config file. */
  file: string;
  /** A folder that is deleted after the check. */
  temporary: string;
  /** Write a temporary copy next to a file, and get its path. Copies are deleted, also when the check is stopped. */
  copy(original: string, text: string): string;
  /** Delete copies early. */
  remove(...copies: string[]): void;
  /** Files to check, from `--files`. */
  files: string[];
  /** Folders with more test files, from `--probes`. */
  probes: string[];
  /** Leave out configs that extend this one. */
  alone: boolean;
}

export interface ConfigTool {
  name: string;
  /** What its findings are called, such as "error". */
  noun: string;
  /** Whether this tool reads a file with this name. */
  reads(name: string): boolean;
  open(context: Context): Promise<OpenConfig>;
}

export interface Result extends Setting, Omit<Look, "verdict"> {
  verdict: Verdict;
  about?: string;
  link?: string;
}

export interface Report {
  config: string;
  tool: string;
  version: string;
  checked: string[];
  results: Result[];
  /** All lines that seem to do nothing, removed at the same time. `null` with fewer than two of them. */
  together: null | {
    same: boolean;
    /** Lines that can go at the same time. */
    remove: Setting[];
    /** Lines that do the job of the others, and have to stay when those go. */
    keep: (Setting & { reason: string })[];
  };
  notes: string[];
}
