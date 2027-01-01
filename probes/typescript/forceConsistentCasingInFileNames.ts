// error TS1149, TS1261
// Reports imports that spell a file name with other capital letters. Shows only on Windows and macOS.
import { one } from "./Other.js";
import { one as two } from "./other.js";
export const three = one + two;
// @file other.ts
export const one = 1;
