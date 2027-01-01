// error TS7029
// Reports a case that runs into the next one.
export function size(n: number): string {
  let text = "";
  switch (n) {
    case 1:
      text = "small";
    case 2:
      text = "large";
      break;
  }
  return text;
}
