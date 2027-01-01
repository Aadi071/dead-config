import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { findInstalled } from "../dist/process.js";
import { loadProbes, parseProbe, type Probe } from "../dist/tools/probes.js";
import { compiler, parseErrors } from "../dist/tools/typescript.js";
import { cleanUp, folder, ROOT } from "./fixture.js";

afterAll(cleanUp);

/** The newest version comes first. An older one is for settings that were removed since. `TYPESCRIPT=typescript-5` tries all of them with one version. */
const VERSIONS = process.env.TYPESCRIPT ? [process.env.TYPESCRIPT] : ["typescript", "typescript-6", "typescript-5"];
/** An error in every test, as in the real check. `noEmitOnError` needs one. */
const CANARY = "canary.ts";
const REMOVED = new Set(["TS5023", "TS5101", "TS5102", "TS5107", "TS5108"]);

/** What one version does with a test file: the errors in it, and everything that it generates. */
async function compile(version: string, { setting, needs, files }: Probe, value: unknown): Promise<{ codes: string[]; seen: string; removed: boolean }> {
  const dir = folder();
  for (const [name, code] of Object.entries({ "package.json": '{"name":"test"}', [CANARY]: "export const canary: never = 1;\n", ...files })) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), code);
  }
  const own = Object.keys(files).filter((name) => /\.[mc]?[jt]sx?$/.test(name) && !name.includes("node_modules/") && !files[name]!.startsWith("// not listed"));
  const compilerOptions = { types: [], skipLibCheck: true, noEmitOnError: false, ...needs, [setting]: value };
  writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions, files: [CANARY, ...own] }));
  const tsc = await compiler(findInstalled(version, ROOT)!);
  const { stdout } = await tsc(["-p", "tsconfig.json", "--pretty", "false", "--rootDir", ".", ...(setting === "outDir" ? [] : ["--outDir", "out"])], dir);
  const codes = parseErrors(stdout).flatMap(({ file, code }) => (file === CANARY ? [] : [code!]));
  const given = new Set([...Object.keys(files).map((name) => path.normalize(name)), "package.json", "tsconfig.json", CANARY]);
  const generated = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !given.has(path.relative(dir, file)))
    .sort()
    .map((file) => [path.relative(dir, file), readFileSync(file, "utf8")]);
  return { codes, seen: JSON.stringify([codes, generated]), removed: codes.some((code) => REMOVED.has(code)) };
}

/** On Linux, `A.ts` and `a.ts` are two files, so there is nothing to report. */
const ONLY_WITHOUT_CASE = "forceConsistentCasingInFileNames";
const caseMatters = !existsSync(path.join(ROOT, "PACKAGE.JSON"));

describe("every test file shows the effect that its first line promises", () => {
  const probes = [...loadProbes([]).values()];

  test("there are at least 25 of them", () => {
    expect(probes.length).toBeGreaterThanOrEqual(25);
  });

  test.for(probes.map((probe) => [probe.setting, probe] as const))("%s", async ([, probe], { skip }) => {
    if (caseMatters && probe.setting === ONLY_WITHOUT_CASE) skip("only on Windows and macOS");
    const { example } = probe;
    const other = typeof example === "boolean" ? !example : probe.other.find((one) => JSON.stringify(one) !== JSON.stringify(example));
    expect(other, "a value to compare with").toBeDefined();
    for (const version of VERSIONS) {
      const [on, off] = await Promise.all([compile(version, probe, example), compile(version, probe, other)]);
      if (on.removed || off.removed) continue;
      expect(on.seen).not.toBe(off.seen);
      if (probe.effect === "error") {
        expect(on.codes.some((code) => probe.codes.includes(code)), `${probe.codes.join()} in ${on.codes.join()}`).toBe(true);
        for (const code of probe.codes) expect(off.codes).not.toContain(code);
      }
      if (probe.effect === "allows") {
        // Without the setting at all, or with the other value.
        const { codes } = await compile(version, probe, undefined);
        expect([...off.codes, ...codes].some((code) => probe.codes.includes(code)), `${probe.codes.join()} in ${[...off.codes, ...codes].join()}`).toBe(true);
        for (const code of probe.codes) expect(on.codes).not.toContain(code);
      }
      return;
    }
    skip(`not in ${VERSIONS.join()}`);
  });
});

describe("reading a test file", () => {
  test("all parts", () => {
    const probe = parseProbe('// error TS1, TS2\n// First part\n// and second.\n// example: "a"\n// other: ["b"]\n// needs: {"strict":true}\n// keep: A reason\nexport {};\n// @file more/b.ts\nlet b;\n', "jsx.tsx");
    expect(probe).toEqual({ setting: "jsx", effect: "error", codes: ["TS1", "TS2"], about: "First part and second.", example: "a", other: ["b"], needs: { strict: true }, keep: "A reason", files: { "test.tsx": "export {};\n", "more/b.ts": "let b;\n\n" } });
  });

  test("a mistake in it is explained", () => {
    expect(() => parseProbe("export {};", "a.ts")).toThrow("The first line of the test file a.ts has to be");
    expect(() => parseProbe("// output\n// needs: {a}\n", "a.ts")).toThrow('"needs" in the test file a.ts is not valid JSON');
  });
});
