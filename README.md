# dead-config

Finds config lines that change nothing when you remove them, and lines that only look unused.

Config files grow for years. Lines are copied from old projects, and nobody dares to delete them, because nobody knows what they do. `dead-config` removes one line at a time in a temporary copy, runs your own TypeScript or ESLint, and tells you what the line does.

```
$ npx dead-config tsconfig.json

tsconfig.json, checked with TypeScript 7.1.2

  3  strict             repeats the default
       TypeScript 7.1.2 does the same without it
  6  removeComments     no effect seen
       It does nothing together with "noEmit"
  5  noImplicitReturns  protects you
       No errors today, but it would catch new ones: TS7030
  4  jsx                needed
       Removing it causes 2 errors, TS17004. src/box.tsx:2: Cannot use JSX unless the '--jsx' flag
       is provided
  7  noEmit             needed
       Removing it adds 2 generated files, such as src/a.js

2 of 5 lines changed nothing when removed: strict, removeComments
Removing them together also changes nothing.

No file was changed.
```

It never edits your config. You decide what to delete.

## Use it

You need Node 22.12 or newer, and a project with its dependencies installed.

```sh
npx dead-config tsconfig.json
npx dead-config eslint.config.js --files "src/**/*.ts"
npx dead-config tsconfig.json --only strict,jsx
```

**It runs the compiler and the linter of your project**, and they load your config and plugins. Only use it on projects that you trust.

| Option | Meaning |
|---|---|
| `-o, --only` | Only check these settings, with commas between them |
| `--files` | Files that ESLint checks. Default: all. Can be given several times |
| `--alone` | Leave out configs that extend this one |
| `--probes` | A folder with more [test files](docs/test-files.md) for TypeScript |
| `-p, --plugin` | Read configs of one more tool. See [Writing a plugin](docs/plugins.md) |
| `-e, --explain` | Also say what each setting is for, with a link |
| `-f, --format` | `text` or `json`, which follows [`schema/report.schema.json`](schema/report.schema.json) |

The exit code is 0 when every line does something, or may do something. It is 1 when at least one line repeats the default or has no effect, and 2 when the check could not finish.

## What the results mean

| Result | Meaning |
|---|---|
| **needed** | Without the line, there are other errors or other generated files |
| **protects you** | Nothing changes today, but the line would catch mistakes in new code |
| **repeats the default** | The final value is the same without it: it is the default of your version, or comes from a preset, a base config or another line |
| **no effect seen** | Another setting makes it do nothing |
| **not used yet** | Nothing here needs it today, but new code may. For example, `jsx` in a project without JSX |
| **not checked** | It is for editors or for what `tsc` prints, or for files that `--files` leaves out |
| **unknown** | Nothing changed, but that is not enough to call it unused |

**"Protects you" is the reason for this tool.** `noImplicitReturns` does nothing in clean code, and deleting it would still be a mistake. So each line that changed nothing is tried again on a few lines of code that show its effect. There are such [test files](docs/test-files.md) for more than 50 TypeScript settings. A setting without one is "unknown", and never "unused".

**Lines are also checked together.** When an ESLint config sets the same rule in two places, each of them can look unused, because the other one does the job. Then the report says which of them can go at the same time.

## TypeScript

- Errors and generated files are compared, each with the version that is installed in your project. `strict` repeats the default in TypeScript 7, but not in 5.
- Configs that extend this one are checked too, such as those of the packages in a monorepo.
- Errors that you already have do not stop the check. Wrong syntax does, because TypeScript does not check types then.

## ESLint

- For flat config with ESLint 9 or newer, in JavaScript or TypeScript.
- The final rules of every file are compared, and the problems that ESLint finds.
- Only rules that are written in the config file itself are checked. Rules that come from another file are named in a note.

## Limits

- Other programs may read the same file. When esbuild is installed, which Vite and tsx use, the report says so for the settings that it reads. Babel, Jest and others are not checked.
- One line needs one run, so a large project takes a while. The time is shown after the first run, and `--only` makes it shorter.
- While it runs, there are files such as `dead-config-123-1.tsconfig.json` next to your config. They are deleted at the end, also after Ctrl+C. After a crash, the next check deletes them.
- Yarn Plug'n'Play is not supported.

## Other tools

[ts-reconf](https://github.com/rockcoder/ts-reconf) explains a `tsconfig.json` with fixed rules, such as "`strict` already enables this", and also gives advice on risky settings. [eslint-config-prettier](https://github.com/prettier/eslint-config-prettier) finds ESLint rules that clash with Prettier. [prune-overrides](https://github.com/PKief/prune-overrides) finds npm overrides that are no longer needed.

## Contributing

Bug reports, test files and plugins are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[MIT](LICENSE)
