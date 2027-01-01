// output
// How TypeScript finds the file that an import names.
// example: "bundler"
// other: ["nodenext", "bundler"]
// needs: {"module": "esnext"}
export { one } from "./one";
export { two } from "./folder";
export { hidden } from "test-package/hidden";
export { shown } from "test-package/shown";
export { style } from "test-package/style";
// @file one.ts
export const one = 1;
// @file folder/index.ts
export const two = 2;
// @file node_modules/test-package/package.json
{ "name": "test-package", "version": "1.0.0", "exports": { "./shown": "./real.js", "./style": { "import": "./real.js", "require": "./hidden.js" } } }
// @file node_modules/test-package/real.d.ts
export declare const shown: number;
export declare const style: number;
// @file node_modules/test-package/hidden.d.ts
export declare const hidden: number;
