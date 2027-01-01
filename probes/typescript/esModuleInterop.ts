// allows TS1259
// Allows default imports from older packages, and adds code that makes them work.
// needs: {"module": "commonjs"}
import old from "./old.js";
import * as whole from "./old.js";
export const result = old();
export const other = whole();
// @file old.d.ts
declare function old(): number;
declare namespace old {
  const version: number;
}
export = old;
