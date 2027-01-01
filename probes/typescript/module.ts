// output
// The kind of modules in the output. It also decides how imports are looked up.
// example: "esnext"
// other: ["commonjs", "esnext"]
import { one } from "./one";
import * as data from "./data.js" with { type: "text" };
import old = require("./old.js");
export const all = [one, data, old, import.meta.url, import("./one.js")];
export const later = await Promise.resolve(1);
// @file one.ts
export const one = 1;
// @file data.d.ts
export declare const text: string;
// @file old.d.ts
declare const old: number;
export = old;
