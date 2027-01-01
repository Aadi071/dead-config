import type { Generated, Measurement, Problem } from "./types.js";

export interface Difference {
  added: Problem[];
  gone: Problem[];
  files: { added: Generated[]; gone: Generated[]; changed: Generated[]; moved: Generated[] };
}

const count = (n: number, one: string): string => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

/** Items of `b` that are not in `a`. The same item can be there several times. */
function extra<T>(a: T[], b: T[]): T[] {
  const left = new Map<string, number>();
  for (const item of a) left.set(JSON.stringify(item), (left.get(JSON.stringify(item)) ?? 0) + 1);
  return b.filter((item) => {
    const n = left.get(JSON.stringify(item)) ?? 0;
    if (n) left.set(JSON.stringify(item), n - 1);
    return !n;
  });
}

/** `undefined` when nothing changed. */
export function difference(before: Measurement, after: Measurement): Difference | undefined {
  const [added, gone] = [extra(before.problems, after.problems), extra(after.problems, before.problems)];
  const id = ({ config, file }: Generated): string => `${config ?? ""}\0${file}`;
  const [old, now] = [before.files ?? [], after.files ?? []].map((files) => new Map(files.map((file) => [id(file), file]))) as [Map<string, Generated>, Map<string, Generated>];
  const both = [...now].filter(([key]) => old.has(key)).map(([key, file]) => ({ file, was: old.get(key)! }));
  const files = {
    added: [...now].filter(([key]) => !old.has(key)).map(([, file]) => file),
    gone: [...old].filter(([key]) => !now.has(key)).map(([, file]) => file),
    changed: both.filter(({ file, was }) => file.hash !== was.hash).map(({ file }) => file),
    moved: both.filter(({ file, was }) => file.hash === was.hash && file.folder !== was.folder).map(({ file }) => file),
  };
  return added.length || gone.length || Object.values(files).some((list) => list.length) ? { added, gone, files } : undefined;
}

/** `212 errors: 200 TS17004, 12 TS2307` */
function counted(problems: Problem[], noun: string): string {
  const codes = [...Map.groupBy(problems, ({ code }) => code ?? "")].map(([code, all]) => [code, all.length] as const).sort((a, b) => b[1] - a[1]);
  const named = codes.filter(([code]) => code).slice(0, 3);
  const list = codes.length === 1 && named.length ? `, ${named[0]![0]}` : named.length ? `: ${named.map(([code, n]) => `${n} ${code}`).join(", ")}${codes.length > named.length ? " and more" : ""}` : "";
  return `${count(problems.length, noun)}${list}`;
}

export const place = ({ file, line }: Problem): string => (file ? `${file}${line ? `:${line}` : ""}` : "");

const example = (problem: Problem): string => {
  const text = problem.message.split("\n")[0]!.replace(/\.$/, "");
  const at = place(problem);
  return at ? `${at}: ${text}` : text;
};

/** One thing that only one of two runs had. */
export function onlyOnce({ added, gone, files }: Difference): string {
  const problem = added[0] ?? gone[0];
  return problem ? example(problem) : `the generated file ${Object.values(files).flat()[0]!.file}`;
}

/** Say what happens without the line. */
export function describe({ added, gone, files }: Difference, noun: string): string {
  const parts: string[] = [];
  if (added.length) parts.push(`Removing it causes ${counted(added, noun)}`);
  if (gone.length) parts.push(`${added.length ? "It also hides" : "Removing it hides"} ${counted(gone, noun)}`);
  const list = (what: string, all: Generated[]): void => {
    if (all.length) parts.push(`${parts.length ? "It also" : "Removing it"} ${what.replace("#", count(all.length, "generated file"))}, such as ${all[0]!.file}`);
  };
  list("changes #", files.changed);
  list("adds #", files.added);
  list("takes away #", files.gone);
  list("moves # to another folder", files.moved);
  const first = added[0] ?? gone[0];
  const configs = new Set([...added, ...gone, ...Object.values(files).flat()].map(({ config }) => config).filter(Boolean));
  const where = configs.size ? `. Seen with ${[...configs].join(", ")}` : "";
  return `${parts.join(". ")}${first ? `. ${example(first)}` : ""}${where}`;
}
