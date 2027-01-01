// error TS2345
// Checks the arguments of bind, call and apply.
function twice(n: number): number {
  return n * 2;
}
export const four = twice.call(undefined, "2");
