import { afterAll, describe, expect, test } from "vitest";
import { cleanUp, repo, result, run } from "./fixture.js";
import type { Files } from "./fixture.js";
import type { Report } from "../dist/index.js";

afterAll(cleanUp);

const PROJECT: Files = {
  "package.json": { type: "module" },
  "src/a.js": "export const a = 1;\nconsole.log(a);\n",
  "eslint.config.js": `export default [
  { name: "preset", rules: { "no-var": "error", "no-debugger": "error" } },
  {
    rules: {
      "no-var": "error",
      "no-console": "warn",
      "eqeqeq": "error",
      "no-empty": "off",
      "max-lines": ["error", 300],
    },
  },
  { files: ["**/*.vue"], rules: { "no-alert": "error" } },
  { files: ["**/*.js"], rules: { "max-lines": ["error", 500] } },
];
`,
};
const at = ({ results }: Report, line: number): [string, string] => results.filter((one) => one.line === line).map(({ verdict, reason }): [string, string] => [verdict, reason])[0]!;

test.for([["9", "eslint-9"], ["10", "eslint"]])("every rule has a result, with ESLint %s", async ([version, from]) => {
  const report = await run(repo(PROJECT, { eslint: from! }), "eslint.config.js");
  expect(report.version.split(".")[0]).toBe(version);
  expect(at(report, 5)).toEqual(["repeats", '"preset" already sets the same value']);
  expect(at(report, 6)).toEqual(["needed", "Removing it hides 1 problem, no-console. src/a.js:2: Unexpected console statement. (warning)"]);
  expect(at(report, 7)).toEqual(["protects", "No problems today, but it would report new ones. Without it, the rule is off for 2 files"]);
  expect(at(report, 8)).toEqual(["repeats", "The rule is off without it too"]);
  expect(at(report, 9)).toEqual(["no effect", "A later part of the config sets the rule again"]);
  expect(at(report, 12)).toEqual(["not used yet", "It is for files that this check did not find any of"]);
  expect(at(report, 13)[0]).toBe("protects");
  expect(report.results).toHaveLength(9);
  // Each "no-var" does the job of the other.
  expect(report.together).toMatchObject({ same: false, keep: [{ name: "no-var", line: 5 }] });
});

test("a rule for files that --files leaves out is never called unused", async () => {
  const report = await run(repo(PROJECT, { eslint: "eslint" }), "eslint.config.js", { files: ["src/**/*.js"], only: ["no-alert"] });
  expect(result(report, "no-alert").verdict).toBe("not checked");
});

test("turning a rule off that finds nothing is not used yet", async () => {
  const config = 'export default [{ rules: { "no-var": "error" } }, { rules: { "no-var": "off" } }];\n';
  const report = await run(repo({ ...PROJECT, "eslint.config.js": config }, { eslint: "eslint" }), "eslint.config.js");
  expect(at(report, 1)[0]).toBe("no effect");
  expect(report.results[1]).toMatchObject({ verdict: "not used yet", reason: expect.stringContaining("the rule finds nothing here") });
});

test("F2: random results stop the check", async () => {
  const config = `const random = { create: (context) => ({ Program: (node) => context.report({ node, message: String(Math.random()) }) }) };
export default [{ plugins: { x: { rules: { random } } }, rules: { "x/random": "error" } }];
`;
  await expect(run(repo({ ...PROJECT, "eslint.config.js": config }, { eslint: "eslint" }), "eslint.config.js")).rejects.toThrow("Two runs without any change give different results");
});

describe("rules that are written in other ways", () => {
  test("variables, spreads and a config in parts", async () => {
    const config = `const shared = { "no-var": "error" };
const strict = true;
export default [
  { rules: { ...shared, ...(strict ? { eqeqeq: "error" } : {}), ["no-" + "eval"]: "error" } },
  // The rules of a plugin are no settings.
  { plugins: { own: { rules: { one: { create: () => ({}) } } } } },
];
`;
    const report = await run(repo({ ...PROJECT, "eslint.config.js": config }, { eslint: "eslint" }), "eslint.config.js");
    expect(report.results.map(({ name, line, verdict }) => [name, line, verdict])).toEqual([["no-var", 1, "protects"], ["eqeqeq", 4, "protects"]]);
    expect(report.notes).toEqual(["Line 4 sets a rule whose name is computed. It was not checked"]);
  });

  test("a mistake in the config is explained", async () => {
    await expect(run(repo({ ...PROJECT, "eslint.config.js": "export default [" }, { eslint: "eslint" }), "eslint.config.js")).rejects.toThrow("eslint.config.js is not valid");
    await expect(run(repo({ ...PROJECT, "eslint.config.js": "export default [{ rules: { nothing: 'error' } }];" }, { eslint: "eslint" }), "eslint.config.js")).rejects.toThrow("ESLint cannot use this config");
  });
});
