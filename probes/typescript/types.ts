// allows TS2304
// The packages whose global names are known everywhere, such as "node" or "vitest/globals".
// example: ["example"]
// other: [[]]
// project: New code may use the global names of these packages
export const one: number = fromExample;
// @file node_modules/@types/example/index.d.ts
declare const fromExample: number;
// @file node_modules/@types/example/package.json
{ "name": "@types/example", "version": "1.0.0", "types": "index.d.ts" }
