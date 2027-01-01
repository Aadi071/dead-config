// error TS2375
// An optional property may be missing, but not set to undefined.
// needs: {"strictNullChecks": true}
interface Options {
  size?: number;
}
export const options: Options = { size: undefined };
