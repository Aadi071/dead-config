// Reads a Prettier config in JSON: dead-config .prettierrc.json --plugin ./prettier-plugin.mjs
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

/** Every file that Prettier can format. Hidden folders and node_modules are left out. */
function* filesIn(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    if (entry.isDirectory()) yield* filesIn(full);
    else yield full;
  }
}

export default {
  name: "Prettier",
  noun: "problem",
  reads: (name) => name === ".prettierrc" || name === ".prettierrc.json",

  async open({ file }) {
    const folder = path.dirname(file);
    // The Prettier of the project, because the defaults depend on the version.
    const prettier = createRequire(file)("prettier");
    const text = readFileSync(file, "utf8");
    const config = JSON.parse(text);
    const { options } = await prettier.getSupportInfo();
    const defaults = new Map(options.map((option) => [option.name, option.default]));
    const ignorePath = path.join(folder, ".prettierignore");
    const files = [];
    for (const one of filesIn(folder)) {
      const { ignored, inferredParser } = await prettier.getFileInfo(one, { ignorePath });
      if (!ignored && inferredParser && !path.basename(one).startsWith("dead-config-")) files.push(one);
    }

    return {
      version: prettier.version,
      checked: [`${files.length} files`],
      notes: [],
      settings: Object.keys(config)
        .filter((name) => name !== "$schema" && name !== "overrides")
        .map((name) => ({ name, line: text.slice(0, text.indexOf(`"${name}"`)).split("\n").length })),

      without(removed) {
        const names = removed.map(({ name }) => name);
        return JSON.stringify(Object.fromEntries(Object.entries(config).filter(([name]) => !names.includes(name))));
      },

      // What the files look like after formatting. The files themselves stay as they are.
      async measure(copy) {
        const result = { problems: [], files: [] };
        for (const one of files) {
          const name = path.relative(folder, one).replaceAll("\\", "/");
          try {
            const settings = await prettier.resolveConfig(one, { config: copy, useCache: false });
            const output = await prettier.format(readFileSync(one, "utf8"), { ...settings, filepath: one });
            result.files.push({ file: name, hash: createHash("sha256").update(output).digest("hex") });
          } catch (error) {
            result.problems.push({ file: name, message: String(error.message).split("\n")[0] });
          }
        }
        return result;
      },

      // Without a good reason, a line that changed nothing is "unknown", and never "no effect".
      async look({ name }) {
        if (defaults.get(name) === config[name]) return { verdict: "repeats", reason: `This is the default of Prettier ${prettier.version}` };
        return { verdict: "unknown", reason: "Your files look the same without it, but new ones may not" };
      },
    };
  },
};
