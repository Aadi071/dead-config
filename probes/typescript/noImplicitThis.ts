// error TS2683
// Reports "this" where its type is not known.
export function area() {
  return this.width * 2;
}
