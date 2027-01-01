// allows TS2732
// Allows imports of .json files.
// needs: {"module": "commonjs"}
export type Data = typeof import("./data.json");
// @file data.json
{ "name": "test" }
