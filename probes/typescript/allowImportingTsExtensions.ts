// allows TS5097
// Allows imports that end in .ts.
// needs: {"noEmit": true, "module": "esnext", "moduleResolution": "bundler"}
export { one } from "./one.ts";
// @file one.ts
export const one = 1;
