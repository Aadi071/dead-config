// error TS4094
// Generates .d.ts files, and reports exports that cannot be described in one.
export const Hidden = class {
  private one = 1;
};
