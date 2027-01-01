// allows TS17004
// Decides how JSX is compiled. Without it, JSX is an error.
// example: "preserve"
// other: ["react", "preserve"]
export const box = <div />;
// @file jsx.d.ts
declare namespace JSX {
  interface Element {}
  interface IntrinsicElements {
    div: {};
  }
}
declare namespace React {
  function createElement(name: string, props: unknown): JSX.Element;
}
declare module "react/jsx-runtime" {
  export { JSX };
  export function jsx(name: string, props: unknown): JSX.Element;
}
