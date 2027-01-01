// error TS7006, TS2322, TS2345, TS2564, TS2683, TS18046
// Turns on all strict checks at once, such as those for null and for missing types.
export function twice(n) {
  return n * 2;
}
export const name: string = null;
type Handler = (value: string | number) => void;
export const handler: Handler = (value: string) => void value;
function add(n: number): number {
  return n + 1;
}
export const two = add.call(undefined, "1");
export class User {
  name: string;
}
export function area() {
  return this.width * 2;
}
export function message(): string {
  try {
    return "";
  } catch (error) {
    return error.message;
  }
}
export const first: string = new Map<string, number>().keys().next().value;
