# Contributing

Thank you for helping. Small pull requests are the easiest to review.

## Set up

```sh
npm ci
npm test
npm run typecheck
```

Tests and type checks build first, because the tests use the built files. `npx vitest run test/eslint.test.ts` runs one file, without building. The tests start many compilers, so all of them take a few minutes.

## The three rules

**Never call a line unused without proof.** Somebody may delete it. When nothing changed and the reason is not known, the answer is "unknown".

**Never change the user's files.** Everything happens in temporary copies, which are deleted, also after Ctrl+C.

**Name the version.** What a line does depends on the installed TypeScript or ESLint.

## Where things are

| File | Job |
|---|---|
| `src/run.ts` | The check: measure, remove one line, compare, and then all loose lines together |
| `src/compare.ts` | The difference between two runs, and the sentence about it |
| `src/copies.ts` | Temporary copies next to the original |
| `src/tools/typescript.ts` | Running the compiler, and the test files |
| `src/tools/tsconfigs.ts` | `extends`, and configs that extend this one |
| `src/tools/probes.ts`, `probes/` | Reading the test files |
| `src/tools/eslint.ts`, `src/tools/eslint-worker.ts` | ESLint, in its own process |
| `src/tools/rules.ts` | Finding rules in the code of an ESLint config |
| `src/process.ts`, `src/cli.ts`, `src/report.ts` | Starting programs, the command, and the text |

## Tests

`typescript` and `eslint` have the details of each tool, `cli` runs the real command, and `probes` checks that every test file does what its first line says. A bug fix needs a test that fails without it.

## Good first contributions

- A [test file](docs/test-files.md) for a setting that is "unknown"
- A [plugin](docs/plugins.md) for another tool, such as Babel, Jest or Stylelint
- A config of a real project with a wrong result
