// Where the names of the features are in the text of a UVL model.

export interface NameUse {
  /** Without quotes. */
  name: string;
  /** In the text, with its quotes. */
  start: number;
  end: number;
  declaration: boolean;
}

export interface UvlNames {
  uses: NameUse[];
  /** The lines of the block of constraints: where each one is and the features that it has. */
  constraints: Array<{ start: number; end: number; features: Set<string> }>;
}

const TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'[^'\n]*'|"[^"\n]*"|[\p{L}_][\p{L}\p{N}_]*|\d+(?:\.\d+)?|\n|[^\s]/gu;
const GROUPS = new Set(['mandatory', 'optional', 'alternative', 'or']);
const TYPES = new Set(['Boolean', 'Integer', 'Real', 'String']);
const SECTIONS = new Set(['namespace', 'imports', 'include', 'features', 'constraints']);
const KEYWORDS = new Set([...GROUPS, ...TYPES, ...SECTIONS, 'cardinality', 'as', 'true', 'false', 'constraint', 'sum', 'avg', 'len', 'floor', 'ceil']);

export function uvlNames(text: string): UvlNames {
  const uses: NameUse[] = [];
  const candidates: NameUse[] = [];
  const constraints: UvlNames['constraints'] = [];
  let section = '';
  let line: RegExpExecArray[] = [];
  let depth = 0;

  const isName = (token: string) => token.startsWith('"') || /^[\p{L}_]/u.test(token);
  const use = (token: RegExpExecArray, declaration: boolean): NameUse => ({
    name: token[0].replace(/^"|"$/g, ''), start: token.index, end: token.index + token[0].length, declaration,
  });
  /** The names of a formula. In Feature.attribute only the first is a feature. */
  const formula = (tokens: RegExpExecArray[]): NameUse[] => tokens.filter((token, i) =>
    isName(token[0]) && !KEYWORDS.has(token[0]) && tokens[i - 1]?.[0] !== '.').map((token) => use(token, false));

  const endLine = () => {
    const [first] = line;
    if (first) {
      const alone = line.length === 1;
      const indented = first.index > 0 && text[first.index - 1] !== '\n';
      if (!indented && SECTIONS.has(first[0])) {
        section = first[0];
      } else if (section === 'constraints') {
        const names = formula(line);
        const last = line[line.length - 1]!;
        candidates.push(...names);
        constraints.push({ start: first.index, end: last.index + last[0].length, features: new Set(names.map(({ name }) => name)) });
      } else if (section === 'features' && first[0] !== '[' && !(alone && GROUPS.has(first[0]))) {
        const at = TYPES.has(first[0]) && line[1] && isName(line[1][0]) ? 1 : 0;
        if (isName(line[at]![0])) uses.push(use(line[at]!, true));
        // The constraints in the attributes: {constraint A => B, constraints [A, B]}
        let open = 0;
        for (let i = at + 1; i < line.length; i++) {
          if (!/^constraints?$/.test(line[i]![0]) || !['{', ','].includes(line[i - 1]![0])) continue;
          const start = i + 1;
          for (i = start; i < line.length; i++) {
            const token = line[i]![0];
            if ('([{'.includes(token)) open += 1;
            else if (open > 0 && ')]}'.includes(token)) open -= 1;
            else if (open === 0 && (token === ',' || token === '}')) break;
          }
          candidates.push(...formula(line.slice(start, i)));
          i -= 1;
        }
      }
    }
    line = [];
  };

  for (const token of text.matchAll(TOKEN)) {
    const value = token[0];
    if (value.startsWith('//') || value.startsWith('/*')) continue;
    if (value === '\n') {
      if (depth === 0) endLine();
      continue;
    }
    if (value === '{') depth += 1;
    if (value === '}') depth = Math.max(0, depth - 1);
    line.push(token);
  }
  endLine();

  // What is not declared is something else: an attribute, or a feature of an imported model.
  const declared = new Set(uses.map(({ name }) => name));
  uses.push(...candidates.filter(({ name }) => declared.has(name)));
  for (const constraint of constraints) constraint.features = new Set([...constraint.features].filter((name) => declared.has(name)));
  return { uses: uses.sort((a, b) => a.start - b.start), constraints };
}

/** How a name is written in UVL. */
export function uvlName(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !KEYWORDS.has(name) ? name : `"${name}"`;
}

/** What is wrong with a name for a feature. */
export function nameProblem(name: string): string | undefined {
  if (!name.trim() || name !== name.trim()) return 'A name cannot be empty, nor start or end with spaces.';
  return /["'.\n\r]/.test(name) ? 'A name cannot have quotes or dots.' : undefined;
}
