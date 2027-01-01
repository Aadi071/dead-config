// error TS7006
// Reports values without a type, where TypeScript would silently use "any".
export function twice(n) {
  return n * 2;
}
