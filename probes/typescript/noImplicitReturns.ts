// error TS7030
// Reports functions that return a value on only some of their paths.
export function half(n: number) {
  if (n > 2) return n / 2;
}
