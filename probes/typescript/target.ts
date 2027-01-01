// output
// The oldest version of JavaScript that has to run the output. It also decides which built-in functions are known.
// example: "es2022"
// other: ["es2015", "esnext"]
export const es2016 = [1].includes(2 ** 2);
export const es2017 = async (): Promise<[string, number][]> => Object.entries({ a: 1 });
export const es2018 = [/(?<year>\d)/su, ({ a, ...rest }: Record<string, number>) => rest];
export const es2019 = [[1]].flat();
export const es2020 = [1n, "a".matchAll(/a/g), ({ a }: { a?: { b: number } }) => a?.b ?? 1];
export const es2021 = ["a".replaceAll("a", "b"), 1_000, (a: number | null) => (a ??= 1)];
export class Es2022 {
  static #count = 1;
  static {
    this.#count = 2;
  }
  size = [1].at(0);
  match = /a/d;
}
export const es2023 = [1].toSorted();
export const es2024 = [Object.groupBy([1], () => "a"), /[a--b]/v];
export const es2025 = [new Set([1]).union(new Set([2])), /(?i:a)/];
export function esnext(): void {
  using _file = { [Symbol.dispose](): void {} };
}
