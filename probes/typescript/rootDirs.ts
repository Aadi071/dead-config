// allows TS2307
// Treats several folders as one, so that files in them can import each other as if they were side by side.
// example: ["./one", "./two"]
// other: [["./one"]]
// project: New code with imports between these folders gets TS2307 without it
export { second } from "./one/first.js";
// @file one/first.ts
export { second } from "./second.js";
// @file two/second.ts
export const second = 2;
