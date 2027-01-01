import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { SetupError } from "./types.js";

export interface Installed {
  version: string;
  home: string;
  bin: string;
}

/** Find a package the way Node does: in this folder's node_modules, then upwards. */
export function findInstalled(name: string, from: string): Installed | undefined {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const home = path.join(dir, "node_modules", name);
    const manifest = path.join(home, "package.json");
    if (existsSync(manifest)) {
      const { version, bin } = JSON.parse(readFileSync(manifest, "utf8")) as { version: string; bin?: string | Record<string, string> };
      const file = typeof bin === "string" ? bin : (bin?.[name] ?? Object.values(bin ?? {})[0] ?? "");
      return { version, home, bin: path.join(home, file) };
    }
    if (existsSync(path.join(dir, ".pnp.cjs"))) throw new SetupError("Yarn Plug'n'Play is not supported yet");
    if (path.dirname(dir) === dir) return undefined;
  }
}

/** The project's own code runs in these programs, so they never get a token of the CI. */
export function safeEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" };
  for (const name of Object.keys(env)) {
    if (/^(GITHUB_TOKEN|GH_TOKEN|INPUT_.*|ACTIONS_.*TOKEN)$/i.test(name)) delete env[name];
  }
  return env;
}

const running = new Set<ChildProcess>();
let stopped = false;

export function track(child: ChildProcess): ChildProcess {
  running.add(child);
  child.on("close", () => running.delete(child));
  return child;
}

/** Stop every program, and start no new ones. */
export function stopAll(): void {
  stopped = true;
  for (const child of running) child.kill();
}

export interface Output {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Only a few programs at the same time, so that a large project does not fill the memory. */
let free = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
const waiting: (() => void)[] = [];

/** Run a program without a shell, so arguments are never interpreted. */
export async function run(command: string, args: string[], cwd: string): Promise<Output> {
  if (free > 0) free--;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    if (stopped) throw new SetupError("The check was interrupted");
    return await new Promise((resolve, reject) => {
      const child = spawn(command, args, { cwd, env: safeEnv(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      track(child);
      const parts: Record<"stdout" | "stderr", string[]> = { stdout: [], stderr: [] };
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => parts.stdout.push(chunk));
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => parts.stderr.push(chunk));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout: parts.stdout.join(""), stderr: parts.stderr.join("") }));
    });
  } finally {
    const next = waiting.shift();
    if (next) next();
    else free++;
  }
}
