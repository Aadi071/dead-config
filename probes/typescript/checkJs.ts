// error TS2322
// Checks the types in JavaScript files too.
// needs: {"allowJs": true}
export { count } from "./count.js";
// @file count.js
// not listed
/** @type {number} */
export const count = "1";
