// error TS1484
// Imports of types have to say "import type". All other imports stay in the output.
import { Name } from "./names.js";
export const name: Name = "";
// @file names.ts
export type Name = string;
