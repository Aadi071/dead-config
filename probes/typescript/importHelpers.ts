// output
// Takes helper functions from the package tslib instead of repeating them in each file.
// needs: {"target": "es2015"}
export async function one({ a, ...rest }: Record<string, number>): Promise<unknown> {
  return rest;
}
