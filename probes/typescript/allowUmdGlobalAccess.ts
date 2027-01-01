// allows TS2686
// Allows the global name of a UMD package inside modules.
export const result = Umd.value;
// @file umd.d.ts
export declare const value: number;
export as namespace Umd;
