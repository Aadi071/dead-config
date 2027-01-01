import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, type Options, type Report, type Result } from "../dist/index.js";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
const created: string[] = [];
const links: string[] = [];

export function cleanUp(): void {
  // The links first, so that nothing can delete what they lead to.
  links.splice(0).forEach((link) => unlinkSync(link));
  created.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
}

export function folder(): string {
  // Windows and macOS have another name for the same folder.
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), "dc-test-")));
  created.push(dir);
  return dir;
}

export type Files = Record<string, string | object>;

export function write(dir: string, files: Files): void {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`);
  }
}

export const git = (dir: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** A repo with these files. `tools` are packages of this project, such as `{ typescript: "typescript-5" }`. */
export function repo(files: Files, tools: Record<string, string> = { typescript: "typescript" }): string {
  const dir = folder();
  write(dir, { ".gitignore": "node_modules\n", ...files });
  mkdirSync(path.join(dir, "node_modules"), { recursive: true });
  for (const [name, from] of Object.entries(tools)) {
    const link = path.join(dir, "node_modules", name);
    symlinkSync(path.join(ROOT, "node_modules", from), link, "junction");
    links.push(link);
  }
  git(dir, "init", "--quiet", "--initial-branch=main");
  git(dir, "add", "-A");
  git(dir, "commit", "--quiet", "-m", "start");
  return dir;
}

export const left = (dir: string): string[] => (readdirSync(dir, { recursive: true }) as string[]).filter((name) => !name.startsWith("node_modules") && path.basename(name).startsWith("dead-config-"));

/** Check a config, and make sure that nothing in the repo is different afterwards. */
export async function run(dir: string, config = "tsconfig.json", options: Partial<Options> = {}): Promise<Report> {
  const before = git(dir, "status", "--porcelain");
  try {
    return await check({ config: path.join(dir, config), ...options });
  } finally {
    const after = git(dir, "status", "--porcelain");
    if (after !== before) throw new Error(`The check changed the repo:\n${after}`);
  }
}

export const verdicts = ({ results }: Report): Record<string, string> => Object.fromEntries(results.map(({ name, verdict }) => [name, verdict]));
export const result = ({ results }: Report, name: string): Result => results.find((one) => one.name === name)!;

/** Small and fast: no library files to check, and nothing generated. */
export const FAST = { skipLibCheck: true, noEmit: true, types: [], lib: ["es5"] };
export const tsconfig = (compilerOptions: object, more: object = {}): object => ({ compilerOptions, include: ["src"], ...more });
export const CODE = { "src/a.ts": "export const half = (n: number): number => n / 2;\n" };

export interface Ended {
  code: number | null;
  stdout: string;
  stderr: string;
}

export function start(args: string[], cwd: string): { child: ReturnType<typeof spawn>; ended: Promise<Ended> } {
  const child = spawn(process.execPath, [path.join(ROOT, "dist/cli.js"), ...args], { cwd });
  const ended = new Promise<Ended>((resolve, reject) => {
    let [stdout, stderr] = ["", ""];
    child.stdout.on("data", (part) => (stdout += part));
    child.stderr.on("data", (part) => (stderr += part));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
  return { child, ended };
}

export const cli = (args: string[], cwd: string): Promise<Ended> => start(args, cwd).ended;
