import { parse, type ParserPlugin } from "@babel/parser";
import { SetupError, type Setting } from "../types.js";

/** One rule in the code of an ESLint config. */
export interface RuleLine extends Setting {
  start: number;
  end: number;
  /** The rule as it is written, such as `"no-console"`. */
  key: string;
}

interface Node {
  type: string;
  start: number;
  end: number;
  loc: { start: { line: number } };
  [key: string]: unknown;
}

const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && typeof (value as Node).type === "string";
const children = (node: Node): Node[] => Object.entries(node).flatMap(([key, value]) => (key.endsWith("Comments") || key === "loc" ? [] : [value].flat().filter(isNode)));

const nameOf = ({ computed, key }: Node): string | undefined => {
  if (computed || !isNode(key)) return undefined;
  return (key.type === "Identifier" ? key.name : key.type === "StringLiteral" ? key.value : undefined) as string | undefined;
};

/** `{ ... } as const` and `{ ... } satisfies X` are the object itself. */
const plain = (node: Node): Node => (/^(TS(As|Satisfies|NonNull|TypeAssertion)|Parenthesized)/.test(node.type) && isNode(node.expression) ? plain(node.expression) : node);

/** Every rule that the file itself writes down, and what could not be followed. */
export function findRules(code: string, name: string): { rules: RuleLine[]; notes: string[] } {
  const plugins: ParserPlugin[] = /\.[mc]?ts$/.test(name) ? ["typescript"] : ["jsx"];
  let program: Node;
  try {
    program = parse(code, { sourceType: "unambiguous", plugins, allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true }).program as unknown as Node;
  } catch (error) {
    throw new SetupError(`${name} is not valid: ${(error as Error).message}`);
  }
  const rules: RuleLine[] = [];
  const notes = new Set<string>();
  const variables = new Map<string, Node>();
  const imports = new Map<string, string>();
  const collected = new Set<Node>();

  const everywhere = (node: Node, visit: (node: Node) => boolean | undefined | void): void => {
    if (visit(node) !== false) for (const child of children(node)) everywhere(child, visit);
  };
  everywhere(program, (node) => {
    if (node.type === "VariableDeclarator" && isNode(node.id) && node.id.type === "Identifier" && isNode(node.init)) variables.set(node.id.name as string, plain(node.init));
    if (node.type === "ImportDeclaration") for (const one of node.specifiers as Node[]) imports.set((one.local as Node).name as string, (node.source as Node).value as string);
  });

  /** A value of `rules`, or something that is spread into one. */
  const collect = (given: Node): void => {
    const node = plain(given);
    if (collected.has(node)) return;
    collected.add(node);
    if (node.type === "ObjectExpression") {
      for (const one of node.properties as Node[]) {
        const rule = nameOf(one);
        if (one.type === "SpreadElement") collect(one.argument as Node);
        else if (one.type === "ObjectProperty" && rule !== undefined) {
          rules.push({ name: rule, line: one.loc.start.line, start: one.start, end: one.end, key: code.slice((one.key as Node).start, (one.key as Node).end) });
        } else notes.add(`Line ${one.loc.start.line} sets a rule whose name is computed. It was not checked`);
      }
    } else if (node.type === "ConditionalExpression") [node.consequent, node.alternate].forEach((one) => collect(one as Node));
    else if (node.type === "LogicalExpression") [node.left, node.right].forEach((one) => plain(one as Node).type === "ObjectExpression" && collect(one as Node));
    else if (node.type === "Identifier" && variables.has(node.name as string)) collect(variables.get(node.name as string)!);
    else {
      let from: Node = node;
      while (true) {
        const inner = [from.object, from.callee, from.expression].find(isNode);
        if (!inner) break;
        from = inner;
      }
      const source = from.type === "Identifier" ? imports.get(from.name as string) : undefined;
      // Rules of a package are not lines of this project.
      if (source === undefined || /^[.#/]/.test(source)) notes.add(`Line ${node.loc.start.line} takes rules from ${source ?? "code that cannot be followed"}. They were not checked`);
    }
  };

  everywhere(program, (node) => {
    if (node.type !== "ObjectExpression") return undefined;
    const properties = node.properties as Node[];
    // A plugin also has "rules", but these are the rules themselves.
    if (properties.some((one) => ["meta", "create", "configs"].includes(nameOf(one) ?? ""))) return false;
    for (const one of properties) if (one.type === "ObjectProperty" && nameOf(one) === "rules") collect(one.value as Node);
    return true;
  });
  const isPlugin = (start: number): boolean => inside.some(([from, to]) => start >= from && start < to);
  const inside: [number, number][] = [];
  everywhere(program, (node) => {
    if (node.type === "ObjectProperty" && nameOf(node) === "plugins" && isNode(node.value)) inside.push([node.value.start, node.value.end]);
  });
  return { rules: rules.filter(({ start }) => !isPlugin(start)).sort((a, b) => a.start - b.start), notes: [...notes] };
}

/** Put other code in the place of these lines. An empty spread is valid wherever a rule is. */
export function replaceRules(code: string, rules: RuleLine[], by: (rule: RuleLine) => string = () => "...{}"): string {
  return [...rules].sort((a, b) => b.start - a.start).reduce((text, rule) => text.slice(0, rule.start) + by(rule) + text.slice(rule.end), code);
}
