// error TS6133
// Reports variables that are never read.
export function one(): number {
  const unused = 2;
  return 1;
}
