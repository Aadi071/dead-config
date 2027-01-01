import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SetupError } from "./types.js";

const NAME = /^dead-config-(\d+)-\d+\./;
const PREFIX = /dead-config-\d+-\d+\./g;

const all = new Set<Copies>();
const tidied = new Set<string>();
let count = 0;

/** Messages name the copy. The user knows only the original. */
export const originalName = (text: string): string => text.replace(PREFIX, "");

/** Another check may run at the same time, and its copies are no configs of the project. */
export const isCopy = (file: string): boolean => NAME.test(path.basename(file));

/** Whether a program with this number runs. */
function runs(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** A check that was ended by force leaves its copies behind. */
function tidy(dir: string): void {
  if (tidied.has(dir)) return;
  tidied.add(dir);
  for (const name of readdirSync(dir)) {
    const pid = Number(NAME.exec(name)?.[1]);
    if (pid && pid !== process.pid && !runs(pid)) rmSync(path.join(dir, name), { force: true });
  }
}

/** Everything that one check writes. */
export class Copies {
  /** Outside the project, for everything that is not a config. */
  readonly folder = mkdtempSync(path.join(tmpdir(), "dead-config-"));
  readonly #open = new Set<string>();

  constructor() {
    all.add(this);
  }

  /** Relative paths in a config count from its own folder, so a copy has to be next to the original. */
  readonly write = (original: string, text: string): string => {
    const [dir, name] = [path.dirname(original), path.basename(original)];
    const file = path.join(dir, `dead-config-${process.pid}-${++count}.${name}`);
    try {
      tidy(dir);
      this.#open.add(file);
      // Never writes over a file that exists.
      writeFileSync(file, text, { flag: "wx" });
    } catch (error) {
      this.#open.delete(file);
      throw new SetupError(`Could not write a temporary copy next to ${name}: ${(error as Error).message}`);
    }
    return file;
  };

  readonly remove = (...files: string[]): void => {
    for (const file of files) {
      rmSync(file, { force: true, maxRetries: 5, retryDelay: 100 });
      this.#open.delete(file);
    }
  };

  close(): void {
    this.remove(...this.#open);
    rmSync(this.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    all.delete(this);
  }
}

// Also runs after an error, and after Ctrl+C.
process.on("exit", () => {
  for (const copies of all) {
    try {
      copies.close();
    } catch {
      // The next check in this folder removes what is left.
    }
  }
});
