// error TS2322
// Built-in iterators can end, so their value can be undefined.
// needs: {"strictNullChecks": true, "target": "es2022"}
export const first: string = new Map<string, number>().keys().next().value;
