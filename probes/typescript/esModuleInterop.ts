// allows TS1259
// Allows default imports from older packages, and adds code that makes them work.
// needs: {"module": "commonjs"}
import old from "./old.js";
export const result = old();
// @file old.d.ts
declare function old(): number;
export = old;
