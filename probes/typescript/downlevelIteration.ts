// allows TS2802
// Makes loops over any iterable work in very old browsers.
// needs: {"target": "es5", "lib": ["es2015"]}
export const all = [...new Set([1])];
