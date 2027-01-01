// error TS7027
// With "false", code that can never run is an error.
// example: false
export function one(): number {
  return 1;
  console;
}
declare const console: unknown;
