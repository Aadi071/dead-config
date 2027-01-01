// error TS9007, TS9013
// Exports need written types, so that other tools can make .d.ts files.
// needs: {"declaration": true}
export function random() {
  return Math.random();
}
