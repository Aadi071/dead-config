// error TS2322
// Compares the parameters of functions strictly.
type Handler = (value: string | number) => void;
export const handler: Handler = (value: string) => void value;
