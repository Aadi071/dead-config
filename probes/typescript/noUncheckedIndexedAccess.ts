// error TS2322
// A value read by its index can be undefined.
// needs: {"strictNullChecks": true}
const names: string[] = [];
export const first: string = names[0];
