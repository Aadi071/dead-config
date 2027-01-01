# Writing a test file

When a line changes nothing in your project, it may still protect you. `noImplicitReturns` does nothing in clean code, until somebody forgets a `return`. A test file is a few lines of code that show the difference. Without one, dead-config says "unknown".

The name of the file is the name of the setting. This is [`probes/typescript/noImplicitReturns.ts`](../probes/typescript/noImplicitReturns.ts):

```ts
// error TS7030
// Reports functions that return a value on only some of their paths.
export function half(n: number) {
  if (n > 2) return n / 2;
}
```

**The first line** says what the setting does to this code:

| First line | The setting |
|---|---|
| `// error TS7030` | reports at least one of these errors, which are not there without it |
| `// allows TS17004` | takes at least one of these errors away |
| `// output` | changes something else, such as the generated files |

Name several codes when versions of TypeScript differ: `// error TS2307, TS2882`.

**The next lines** explain the setting. `--explain` shows them. After that, these are possible:

| Line | Meaning |
|---|---|
| `// example: "es2022"` | A value that shows the effect, as JSON. Default: `true` |
| `// other: ["es2015", "esnext"]` | Values to compare with. Needed for everything that is not `true` or `false` |
| `// needs: {"declaration": true}` | Settings that the effect depends on |
| `// keep: A reason` | Why the line is useful even when no code depends on it |
| `// project: What new code may need it for` | For settings that name files or packages of the project, such as `paths`. The test cannot use those, so when nothing changed, the result is "not used yet" |
| `// @file more/b.ts` | The lines below it are another file. Start it with `// not listed` when only an import should load it |

## Use it

Your own files, in any folder:

```sh
npx dead-config tsconfig.json --probes ./my-test-files
```

To add one for everybody, put it into `probes/typescript` and run:

```sh
npm run build
npx vitest run test/probes.test.ts -t noImplicitReturns
```

The test checks that the first line is true. `TYPESCRIPT=typescript-5` and `TYPESCRIPT=typescript-6` try it with older versions.
