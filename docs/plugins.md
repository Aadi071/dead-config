# Writing a plugin

A plugin lets dead-config read the config of one more tool. It is a JavaScript module whose default export is one tool, or a list:

```sh
npx dead-config .prettierrc.json --plugin ./prettier-plugin.mjs
```

It runs with the rights of the command, so only use plugins that you trust.

```ts
interface ConfigTool {
  name: string;
  /** What its findings are called, such as "error". */
  noun: string;
  /** Whether this tool reads a file with this name. */
  reads(name: string): boolean;
  open(context: Context): Promise<OpenConfig>;
}

interface OpenConfig {
  /** The version that is installed in the project. */
  version: string;
  settings: { name: string; line: number }[];
  /** What the results are based on, such as "120 files". */
  checked: string[];
  notes: string[];
  /** The text of the config without these lines. */
  without(removed: Setting[]): string;
  /** Everything that can be compared. */
  measure(config: string): Promise<{ problems: Problem[]; files?: { file: string; hash?: string }[] }>;
  look?(setting: Setting, original: string, without: string): Promise<{ verdict: string; reason: string; note?: string }>;
  behaviour?(setting: Setting, config: string): Promise<string>;
}
```

**`open`** gets the full path of the config as `context.file`. Find the tool in the user's project, because defaults depend on the version.

**`measure`** gets the path of a temporary copy, next to the original. It has to give the same answer every time. Never write into the project: there is a folder for that, `context.temporary`.

**`look`** is called for a line whose removal changed nothing. Its verdict is one of:

| Verdict | When |
|---|---|
| `repeats` | The final value is the same without the line |
| `protects` | New code would be treated differently |
| `no effect` | It is known that new code would be treated the same |
| `not used yet` | Nothing here uses the line, but new code may |
| `unknown` | Anything else |

Without `look`, every such line is "unknown". **When in doubt, say `unknown`.** Somebody may delete a line because of your answer.

**`behaviour`** is used to check lines together. It returns a text that changes when the setting does something else.

More is in [`src/types.ts`](../src/types.ts). [`examples/prettier-plugin.mjs`](../examples/prettier-plugin.mjs) is a complete example.
