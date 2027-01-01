// error TS7028
// With "false", a label that nothing uses is an error.
// example: false
export function one(n: number): number {
  label: if (n) return n;
  return 1;
}
