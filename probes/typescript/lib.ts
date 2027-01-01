// output
// The built-in functions that TypeScript knows. Without it, they follow from "target", and browser functions are included.
// example: ["es2022"]
// other: [["es2015"], ["es2022", "dom"]]
export const es2015 = new Map([[1, 2]]);
export const es2016 = [1].includes(1);
export const es2017 = Object.entries({ a: 1 });
export const es2018 = Promise.resolve(1).finally(() => {});
export const es2019 = [[1]].flat();
export const es2020 = "a".matchAll(/a/g);
export const es2021 = "a".replaceAll("a", "b");
export const es2022 = [1].at(0);
export const es2023 = [1].toSorted();
export const es2024 = Object.groupBy([1], () => "a");
export const es2025 = new Set([1]).union(new Set([2]));
export const esnextDisposable = Symbol.dispose;
export const esnextBytes = new Uint8Array().toBase64();
export const esnextArray = Array.fromAsync([1]);
export const esnextError = Error.isError(1);
export const dom = document.title;
export const domIterable = [...document.querySelectorAll("a")];
export async function domAsyncIterable(stream: ReadableStream): Promise<void> {
  for await (const _part of stream);
}
export const worker = importScripts;
export const scriptHost = ActiveXObject;
