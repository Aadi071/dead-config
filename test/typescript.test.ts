import { afterAll, describe, expect, test } from "vitest";
import { text } from "../dist/report.js";
import { CODE, cleanUp, FAST, left, repo, result, run, tsconfig, verdicts, write, folder } from "./fixture.js";

afterAll(cleanUp);

describe("F3, F4, F5, F6: one result for each line", () => {
  test("a config with six settings has six results, and names the version", async () => {
    const options = { strict: true, noImplicitReturns: true, removeComments: true, madeUp: true, plugins: [], noEmit: true };
    const report = await run(repo({ ...CODE, "tsconfig.json": tsconfig(options) }));
    expect(verdicts(report)).toEqual({ strict: "repeats", noImplicitReturns: "protects", removeComments: "no effect", madeUp: "unknown", plugins: "not checked", noEmit: "needed" });
    expect(report.version).toMatch(/^7\./);
    expect(text(report)).toContain(`checked with TypeScript ${report.version}`);
    expect(result(report, "strict").reason).toBe(`TypeScript ${report.version} does the same without it`);
    expect(result(report, "noImplicitReturns").reason).toContain("TS7030");
    expect(result(report, "removeComments").reason).toBe('It does nothing together with "noEmit"');
    expect(result(report, "noEmit").reason).toContain("adds 1 generated file, such as src/a.js");
    expect(report.results.map(({ line }) => line)).toEqual([3, 4, 5, 6, 7, 8]);
  });

  test("whether a line repeats the default depends on the version", async () => {
    const files = { ...CODE, "tsconfig.json": tsconfig({ strict: true, ...FAST }) };
    const [old, now] = await Promise.all([run(repo(files, { typescript: "typescript-5" }), undefined, { only: ["strict"] }), run(repo(files), undefined, { only: ["strict"] })]);
    expect([old.version[0], ...Object.values(verdicts(old))]).toEqual(["5", "protects"]);
    expect([now.version[0], ...Object.values(verdicts(now))]).toEqual(["7", "repeats"]);
  });

  test("a line that hides errors is needed, and existing errors do not stop the check", async () => {
    const files = { "src/a.ts": "export const wrong: string = 1;\nexport function f(n) { return n; }\n", "tsconfig.json": tsconfig({ noImplicitAny: false, noUnusedLocals: true, ...FAST }) };
    const report = await run(repo(files), undefined, { only: ["noImplicitAny", "noUnusedLocals"] });
    expect(verdicts(report)).toEqual({ noImplicitAny: "needed", noUnusedLocals: "protects" });
    expect(result(report, "noImplicitAny").reason).toBe("Removing it causes 1 error, TS7006. src/a.ts:2: Parameter 'n' implicitly has an 'any' type");
  });
});

// Found with ofetch. Each of these was once called "no effect".
describe("settings that only seem to do nothing", () => {
  test.for([["TypeScript 5", "typescript-5"], ["TypeScript 7", "typescript"]])("declaration errors with noEmit, %s", async ([, typescript]) => {
    const options = { ...FAST, strict: true, declaration: true, isolatedDeclarations: true };
    const report = await run(repo({ ...CODE, "tsconfig.json": tsconfig(options) }, { typescript: typescript! }), undefined, { only: ["isolatedDeclarations"] });
    expect(result(report, "isolatedDeclarations")).toMatchObject({ verdict: "protects", reason: expect.stringMatching(/TS90(07|13)/) });
    const plain = await run(repo({ ...CODE, "tsconfig.json": tsconfig({ ...FAST, declaration: true }) }, { typescript: typescript! }), undefined, { only: ["declaration"] });
    expect(result(plain, "declaration")).toMatchObject({ verdict: "protects", reason: expect.stringContaining("TS4094") });
  });

  test("esModuleInterop next to allowSyntheticDefaultImports", async () => {
    const options = { ...FAST, strict: true, module: "nodenext", esModuleInterop: false, allowSyntheticDefaultImports: true };
    const report = await run(repo({ ...CODE, "tsconfig.json": tsconfig(options) }, { typescript: "typescript-5" }), undefined, { only: ["esModuleInterop"] });
    // Not "your other settings make it do nothing": new code can need it.
    expect(result(report, "esModuleInterop")).toMatchObject({ verdict: "not used yet", reason: "Nothing in this project needs it. Without it, new code that does gets TS2349" });
  });
});

describe("F7: lines are also checked together", () => {
  test("strict is not called unused when its parts are listed too, but the parts are", async () => {
    const files = { ...CODE, "tsconfig.json": tsconfig({ strictNullChecks: true, strict: true, noImplicitAny: true, strictFunctionTypes: true, strictBindCallApply: true, strictPropertyInitialization: true, noImplicitThis: true, alwaysStrict: true, useUnknownInCatchVariables: true, strictBuiltinIteratorReturn: true, ...FAST }) };
    const report = await run(repo(files, { typescript: "typescript-5" }), undefined, { only: ["strictNullChecks", "strict", "noImplicitAny"] });
    expect(verdicts(report)).toEqual({ strictNullChecks: "repeats", strict: "unknown", noImplicitAny: "repeats" });
    expect(result(report, "strictNullChecks").reason).toBe('"strict" already does this');
    expect(report.together).toMatchObject({ same: true, remove: [{ name: "strictNullChecks" }, { name: "noImplicitAny" }], keep: [] });
  });

  test("lines that have nothing to do with each other can", async () => {
    const report = await run(repo({ ...CODE, "tsconfig.json": tsconfig({ strict: true, removeComments: true, ...FAST }) }), undefined, { only: ["strict", "removeComments"] });
    expect(report.together).toMatchObject({ same: true, keep: [] });
  });
});

describe("configs that build on others", () => {
  test("a value from the base is named", async () => {
    const files = { ...CODE, "base.json": { compilerOptions: { noUnusedLocals: true } }, "tsconfig.json": tsconfig({ noUnusedLocals: true, ...FAST }, { extends: "./base.json" }) };
    const report = await run(repo(files), undefined, { only: ["noUnusedLocals"] });
    expect(result(report, "noUnusedLocals")).toMatchObject({ verdict: "repeats", reason: "./base.json already sets the same value" });
  });

  // Found with interceptors, where the reason was another setting that has nothing to do with it.
  test("a line in a base that every other config sets again", async () => {
    const base = { compilerOptions: { module: "nodenext", moduleResolution: "nodenext", types: ["one"], strict: true, noImplicitReturns: true } };
    const own = { ...FAST, module: "preserve", moduleResolution: "bundler" };
    const files = { ...CODE, "tsconfig.base.json": base, "tsconfig.json": tsconfig(own, { extends: "./tsconfig.base.json" }), "tsconfig.build.json": tsconfig(own, { extends: "./tsconfig.base.json" }) };
    const report = await run(repo(files), "tsconfig.base.json");
    expect(verdicts(report)).toEqual({ module: "no effect", moduleResolution: "no effect", types: "no effect", strict: "repeats", noImplicitReturns: "protects" });
    for (const name of ["module", "moduleResolution", "types"]) expect(result(report, name).reason).toBe("Every config that extends this one sets it again");
  });

  test("a line is needed when only a config that extends this one needs it", async () => {
    const files = { ...CODE, "web/b.ts": "export function f(n) { return n; }\n", "web/tsconfig.json": { extends: "../tsconfig.json", include: ["."] }, "tsconfig.json": tsconfig({ noImplicitAny: false, ...FAST }) };
    const only = ["noImplicitAny"];
    const [all, alone] = await Promise.all([run(repo(files), undefined, { only }), run(repo(files), undefined, { only, alone: true })]);
    expect(all.checked).toEqual(["tsconfig.json", "web/tsconfig.json"]);
    expect(result(all, "noImplicitAny").verdict).toBe("needed");
    expect(result(all, "noImplicitAny").reason).toContain("Seen with web/tsconfig.json");
    expect(alone.checked).toEqual(["tsconfig.json"]);
    expect(result(alone, "noImplicitAny").verdict).not.toBe("needed");
  });
});

test("copies of another check that runs at the same time are no configs of the project", async () => {
  const name = `dead-config-${process.ppid}-1.tsconfig.json`;
  const dir = repo({ ...CODE, [name]: { extends: "./tsconfig.json" }, "tsconfig.json": tsconfig({ strict: true, ...FAST }) });
  expect((await run(dir, undefined, { only: ["strict"] })).checked).toEqual(["tsconfig.json"]);
});

describe("the check stops instead of giving answers that mean nothing", () => {
  test.for<[string, string, object, string]>([
    ["no files", "tsconfig.json", tsconfig(FAST, { include: ["nowhere"] }), "names no files, so there is nothing to check"],
    ["only references", "tsconfig.json", { files: [], references: [], compilerOptions: FAST }, "names no files itself"],
    ["a setting that stops the compiler", "tsconfig.json", tsconfig({ ...FAST, sourceMap: true, inlineSourceMap: true }), "does not check any code with tsconfig.json until this is fixed. TS5053"],
    ["an unknown base", "tsconfig.json", tsconfig(FAST, { extends: "./nothing.json" }), "extends ./nothing.json, which was not found"],
  ])("%s", async ([, name, config, message]) => {
    await expect(run(repo({ ...CODE, [name]: config }), name)).rejects.toThrow(message);
  });

  test("wrong syntax, because types are not checked then", async () => {
    await expect(run(repo({ "src/a.ts": "export const = 1;\n", "tsconfig.json": tsconfig(FAST) }))).rejects.toThrow("TypeScript does not check types until the syntax is right");
  });

  test("TypeScript is not installed", async () => {
    await expect(run(repo({ ...CODE, "tsconfig.json": tsconfig(FAST) }, {}))).rejects.toThrow("TypeScript is not installed in this project");
  });
});

test("comments, commas at the end and a BOM are no problem", async () => {
  const config = '\uFEFF{\n  // All of it\n  "compilerOptions": {\n    "noEmit": true, /* no files */\n    "strict": true, // the default\n  },\n  "include": ["src"],\n}\n';
  const report = await run(repo({ ...CODE, "tsconfig.json": config }), undefined, { only: ["strict"] });
  expect(result(report, "strict")).toMatchObject({ line: 5, verdict: "repeats" });
});

// Found with redux-thunk, where such a line was called "no effect".
test("a setting that only new code would need is not used yet, and does not count as unused", async () => {
  const report = await run(repo({ ...CODE, "tsconfig.json": tsconfig({ jsx: "preserve", strict: true, ...FAST }) }), undefined, { only: ["jsx", "strict"] });
  expect(result(report, "jsx")).toMatchObject({ verdict: "not used yet", reason: "Nothing in this project needs it. Without it, new code that does gets TS17004" });
  expect(text(report)).toContain("1 of 2 lines changed nothing when removed: strict\nNot needed today, but new code may need: jsx");
  expect(report.together).toBeNull();
});

describe("settings that name files or packages of the project", () => {
  test("they are not used yet when nothing changes without them", async () => {
    const options = { ...FAST, types: undefined, strict: true, paths: { "@/*": ["./src/*"] }, rootDirs: ["./src", "./generated"] };
    const report = await run(repo({ ...CODE, "tsconfig.json": tsconfig(options) }), undefined, { only: ["paths", "rootDirs"] });
    expect(verdicts(report)).toEqual({ paths: "not used yet", rootDirs: "not used yet" });
    expect(result(report, "paths").reason).toBe("Nothing in this project needs it. New code that imports these names gets TS2307 without it");
  });

  test("they are needed when something uses them", async () => {
    const files = { "src/a.ts": 'export { two } from "@/b";\n', "src/b.ts": "export const two: number = fromExample;\n", "node_modules/@types/example/index.d.ts": "declare const fromExample: number;\n" };
    const options = { ...FAST, moduleResolution: "bundler", module: "esnext", types: ["example"], paths: { "@/*": ["./src/*"] } };
    const report = await run(repo({ ...files, "tsconfig.json": tsconfig(options) }), undefined, { only: ["types", "paths"] });
    expect(verdicts(report)).toEqual({ types: "needed", paths: "needed" });
  });

  // Found with axios.
  test("an empty list of types repeats the default since TypeScript 6, but not before", async () => {
    const files = { ...CODE, "tsconfig.json": tsconfig(FAST) };
    const only = ["types"];
    const [old, now] = await Promise.all([run(repo(files, { typescript: "typescript-5" }), undefined, { only }), run(repo(files), undefined, { only })]);
    expect([verdicts(old).types, verdicts(now).types]).toEqual(["protects", "repeats"]);
  });
});

// Found with tinybench.
test("settings outside compilerOptions are named in a note", async () => {
  const more = { removeComments: true, newLine: "lf", compileOnSave: true, "ts-node": { strict: true } };
  const report = await run(repo({ ...CODE, "tsconfig.json": tsconfig({ strict: true, ...FAST }, more) }), undefined, { only: ["strict"] });
  expect(report.notes).toEqual(['TypeScript ignores "removeComments" in line 14 and "newLine" in line 15, because they are outside "compilerOptions"']);
  expect(text(report)).toContain('Note: TypeScript ignores "removeComments"');
  expect(verdicts(report)).toEqual({ strict: "repeats" });
});

test("F9: a new test file needs no code change", async () => {
  const dir = repo({ ...CODE, "tsconfig.json": tsconfig({ maxNodeModuleJsDepth: 2, ...FAST }) });
  const probes = folder();
  write(probes, { "maxNodeModuleJsDepth.ts": "// output\n// Explains it.\n// example: 2\n// other: [0]\nexport const one = 1;\n" });
  const only = ["maxNodeModuleJsDepth"];
  const without = await run(dir, undefined, { only });
  expect(result(without, only[0]!)).toMatchObject({ verdict: "unknown", reason: expect.stringContaining("There is no test file for this setting") });
  // This test file shows no difference, so the line is still not called unused.
  const report = await run(dir, undefined, { only, probes: [probes] });
  expect(result(report, only[0]!)).toMatchObject({ verdict: "unknown", reason: expect.stringContaining("The test file shows no difference"), about: "Explains it." });
  expect(left(dir)).toEqual([]);
});
