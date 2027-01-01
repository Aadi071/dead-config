// allows TS2304
// Does not check .d.ts files, such as those of packages.
// keep: No errors in .d.ts files today, but without it they are checked, which takes longer
export {};
// @file broken.d.ts
export declare const value: Missing;
