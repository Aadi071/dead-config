// allows TS1259
// Allows default imports from modules that have no default export.
// needs: {"module": "commonjs", "esModuleInterop": false}
import old from "./old.js";
export const result = old();
// @file old.d.ts
declare function old(): number;
export = old;
