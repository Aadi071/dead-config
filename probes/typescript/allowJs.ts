// allows TS2322, TS7016
// Makes JavaScript files part of the project.
// needs: {"strict": true}
import { count } from "./count.js";
export const known: 0 extends 1 & typeof count ? never : number = 1;
// @file count.js
// not listed
export const count = 1;
