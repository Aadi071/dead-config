// allows TS2307
// Other names for files and folders, for use in imports.
// example: {"example": ["./other.ts"]}
// other: [{}]
// project: New code that imports these names gets TS2307 without it
export { one } from "example";
// @file other.ts
export const one = 1;
