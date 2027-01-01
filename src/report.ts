import { VERDICTS, type Report, type Result, type Verdict } from "./types.js";

export const FORMATS = ["text", "json"] as const;
export type Format = (typeof FORMATS)[number];

const LABELS: Record<Verdict, string> = {
  repeats: "repeats the default",
  "no effect": "no effect seen",
  "not used yet": "not used yet",
  unknown: "unknown",
  "not checked": "not checked",
  protects: "protects you",
  needed: "needed",
};

/** Lines that do nothing. They are what the exit code is about. A line that is not used yet does not count, because new code can need it. */
export const loose = ({ results }: Report): Result[] => results.filter(({ verdict }) => verdict === "repeats" || verdict === "no effect");

/** Make characters visible that cannot be seen, or that change how the text around them is shown. */
const visible = (text: string): string => text.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (char) => (char === "\t" ? " " : `\\u{${char.codePointAt(0)!.toString(16)}}`));

/** Break a text into lines of at most `width` characters, at spaces. */
function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(" ")) {
    if (lines.length && lines.at(-1)!.length + word.length < width) lines[lines.length - 1] += ` ${word}`;
    else lines.push(word);
  }
  return lines;
}

const names = (settings: { name: string; line: number }[], all: { name: string }[]): string =>
  settings.map(({ name, line }) => (all.filter((one) => one.name === name).length > 1 ? `${name} (line ${line})` : name)).join(", ");

export function text(report: Report, { width = 100, explain = false }: { width?: number; explain?: boolean } = {}): string {
  const { config, tool, version, checked, results, together, notes } = report;
  const lines = [`${config}, checked with ${tool} ${version}${checked.length && checked.join() !== config ? `: ${checked.join(", ")}` : ""}`, ""];
  const title = ({ name, line }: Result): string => `${line}  ${name}`;
  const numbers = Math.max(...results.map(({ line }) => String(line).length));
  const first = Math.min(40, Math.max(...results.map((one) => title(one).length)));
  const indent = 2 + numbers + 2;
  for (const one of [...results].sort((a, b) => VERDICTS.indexOf(a.verdict) - VERDICTS.indexOf(b.verdict) || a.line - b.line)) {
    const start = `  ${String(one.line).padStart(numbers)}  ${one.name.padEnd(first - 3)}  ${LABELS[one.verdict]}`;
    lines.push(visible(start.trimEnd()));
    const more = [one.reason, ...(one.note ? [`Note: ${one.note}`] : []), ...(explain && one.about ? [one.about] : []), ...(explain && one.link ? [one.link] : [])];
    for (const part of more) lines.push(...wrap(visible(part), Math.max(40, width - indent - 2)).map((line) => `${" ".repeat(indent + 2)}${line}`));
  }
  lines.push("");
  const free = loose(report);
  const count = `${free.length} of ${results.length} ${results.length === 1 ? "line" : "lines"}`;
  lines.push(free.length ? `${count} changed nothing when removed: ${names(free, results)}` : "Every line does something, or may do something");
  if (together?.same) lines.push("Removing them together also changes nothing.");
  else if (together) {
    lines.push(`But not all of them can go at the same time. Together, these can: ${names(together.remove, results)}`);
    for (const { reason, ...setting } of together.keep) lines.push(`  Then keep ${names([setting], results)}. ${visible(reason)}`);
  }
  const later = results.filter(({ verdict }) => verdict === "not used yet");
  if (later.length) lines.push(`Not needed today, but new code may need: ${names(later, results)}`);
  for (const note of notes) lines.push(`Note: ${visible(note)}`);
  lines.push("", "No file was changed.");
  return lines.join("\n");
}
