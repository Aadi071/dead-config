// error TS6133
// Reports parameters that are never read.
export function one(unused: number): number {
  return 1;
}
