// output
// Turns .ts into .js in the imports of generated files.
// needs: {"module": "esnext", "moduleResolution": "bundler", "allowImportingTsExtensions": true}
export { one } from "./one.ts";
// @file one.ts
export const one = 1;
