import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Ajv } from "ajv";
import { afterAll, describe, expect, test } from "vitest";
import { cleanUp, cli, CODE, FAST, git, left, repo, ROOT, start, tsconfig, write } from "./fixture.js";

afterAll(cleanUp);

const files = { ...CODE, "wrong.mjs": "export default { name: 1 };\n", "tsconfig.json": tsconfig({ strict: true, noImplicitReturns: true, ...FAST }) };

describe("exit codes", () => {
  test("0 when every line may do something, and the text for people", async () => {
    const { code, stdout } = await cli(["tsconfig.json", "--only", "noImplicitReturns", "--explain"], repo(files));
    expect(stdout).toContain("noImplicitReturns  protects you");
    expect(stdout).toContain("Reports functions that return a value on only some of their paths.");
    expect(stdout).toContain("https://www.typescriptlang.org/tsconfig/#noImplicitReturns");
    expect(stdout).toContain("No file was changed.");
    expect(code).toBe(0);
  });

  test("1 when a line changed nothing, and JSON that follows the schema", async () => {
    const { code, stdout, stderr } = await cli(["tsconfig.json", "-o", "strict,noImplicitReturns", "-f", "json"], repo(files));
    const report: unknown = JSON.parse(stdout);
    const validate = new Ajv().compile(JSON.parse(readFileSync(path.join(ROOT, "schema/report.schema.json"), "utf8")) as object);
    expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
    expect(report).toMatchObject({ config: "tsconfig.json", tool: "TypeScript", results: [{ name: "strict", verdict: "repeats" }, { name: "noImplicitReturns", verdict: "protects" }] });
    expect(stderr).toContain("2 lines to check. One run takes");
    expect(code).toBe(1);
  });

  test.for([
    [[], "Name one config file"],
    [["nothing.json"], "does not exist"],
    [["src/a.ts"], "No tool reads a.ts. Known: TypeScript, ESLint"],
    [["tsconfig.json", "--only", "nothing"], "tsconfig.json does not set nothing"],
    [["tsconfig.json", "--format", "xml"], "Unknown format: xml"],
    [["tsconfig.json", "--wrong"], "Unknown option '--wrong'"],
    [["tsconfig.json", "--plugin", "wrong.mjs"], "wrong.mjs is not a plugin"],
    [["tsconfig.json", "--plugin", "nothing.mjs"], "Could not load the plugin nothing.mjs"],
  ] as [string[], string][])("2 for %j", async ([args, message]) => {
    const { code, stdout, stderr } = await cli(args, repo(files));
    expect(stderr).toContain(message);
    // No stack trace for a mistake that the user can correct.
    expect(stderr).not.toContain("    at ");
    expect([code, stdout]).toEqual([2, ""]);
  });
});

test("help and version", async () => {
  const [help, version] = await Promise.all([cli(["--help"], ROOT), cli(["--version"], ROOT)]);
  expect(help).toMatchObject({ code: 0, stdout: expect.stringContaining("Usage:") });
  expect(version.stdout.trim()).toBe((JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { version: string }).version);
});

test("F1: stopping it halfway leaves the project as it was", async () => {
  const dir = repo(files);
  const { child, ended } = start(["tsconfig.json"], dir);
  for (let i = 0; i < 400 && !left(dir).length; i++) await sleep(50);
  expect(left(dir).length).toBeGreaterThan(0);
  child.kill("SIGINT");
  const { code } = await ended;
  if (process.platform === "win32") {
    // Here a signal from another program ends it at once. The next check tidies up.
    expect(git(dir, "diff", "--name-only")).toBe("");
    expect((await cli(["tsconfig.json", "--only", "strict"], dir)).code).toBe(1);
  } else expect(code).toBe(2);
  expect(left(dir)).toEqual([]);
  expect(git(dir, "status", "--porcelain")).toBe("");
});

test("F9: the Prettier example reads one more kind of config", async () => {
  const plugin = path.join(ROOT, "examples/prettier-plugin.mjs");
  expect(existsSync(plugin)).toBe(true);
  const dir = repo({ "a.js": 'const a = "1";\n', ".prettierrc.json": { semi: true, tabWidth: 4, singleQuote: true } }, { prettier: "prettier" });
  write(dir, {});
  const { code, stdout } = await cli([".prettierrc.json", "--plugin", plugin, "-f", "json"], dir);
  const { results } = JSON.parse(stdout) as { results: { name: string; verdict: string }[] };
  expect(results.map(({ name, verdict }) => [name, verdict])).toEqual([["semi", "repeats"], ["tabWidth", "unknown"], ["singleQuote", "needed"]]);
  expect(code).toBe(1);
  expect(git(dir, "status", "--porcelain")).toBe("");
});
