/**
 * A small, safe formula language for calculated columns and custom fits. Formulas are
 * parsed and compiled to closures; nothing is ever passed to `eval`.
 */
export type Env = Record<string, number>;
export interface Expr { eval: (env: Env) => number; names: string[] }

const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);
const mean = (a: number[]) => sum(a) / a.length;
const sd = (a: number[]) => {
  const m = mean(a);
  return Math.sqrt(sum(a.map((v) => (v - m) ** 2)) / (a.length - 1));
};

const one = (f: (x: number) => number) => ({ min: 1, max: 1, f: (a: number[]) => f(a[0]!) });
const many = (f: (a: number[]) => number, min = 1) => ({ min, max: Infinity, f });

const FUNCTIONS: Record<string, { min: number; max: number; f: (a: number[]) => number }> = {
  sin: one(Math.sin), cos: one(Math.cos), tan: one(Math.tan),
  asin: one(Math.asin), acos: one(Math.acos), atan: one(Math.atan),
  sinh: one(Math.sinh), cosh: one(Math.cosh), tanh: one(Math.tanh),
  exp: one(Math.exp), ln: one(Math.log), log: one(Math.log10), log10: one(Math.log10), log2: one(Math.log2),
  sqrt: one(Math.sqrt), abs: one(Math.abs), round: one(Math.round), floor: one(Math.floor), ceil: one(Math.ceil),
  min: many((a) => Math.min(...a)), max: many((a) => Math.max(...a)),
  sum: many(sum), mean: many(mean),
  sd: many(sd, 2), sem: many((a) => sd(a) / Math.sqrt(a.length), 2),
};
export const FUNCTION_NAMES = Object.keys(FUNCTIONS);

const CONSTANTS: Env = { pi: Math.PI, e: Math.E };

type Node = (env: Env) => number;
type Token = { k: 'num' | 'id' | 'op'; v: string; at: number };

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  const re = /\s*(?:((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(\*\*|[-+*/^(),]))/y;
  const text = src.replace(/[\u2212\u2013]/g, '-').replace(/[×·]/g, '*').replace(/π/g, 'pi');
  while (text.slice(re.lastIndex).trim()) {
    const at = re.lastIndex;
    const m = re.exec(text);
    if (!m) throw new Error(`Unexpected "${text.slice(at).trim()[0]}"`);
    if (m[1] !== undefined) out.push({ k: 'num', v: m[1], at });
    else if (m[2] !== undefined) out.push({ k: 'id', v: m[2], at });
    else out.push({ k: 'op', v: m[3] === '**' ? '^' : m[3]!, at });
  }
  return out;
}

export function compile(source: string): Expr {
  const tokens = tokenize(source.replace(/^\s*(y\s*)?=/, ''));
  const names = new Set<string>();
  let i = 0;
  const peek = () => tokens[i];
  const isOp = (v: string) => peek()?.k === 'op' && peek()!.v === v;
  const take = (v: string) => isOp(v) && !!++i;
  const expect = (v: string) => {
    if (!take(v)) throw new Error(peek() ? `Expected "${v}" before "${peek()!.v}"` : `Missing "${v}"`);
  };

  function additive(): Node {
    let left = product();
    for (;;) {
      const a = left;
      if (take('+')) { const b = product(); left = (e) => a(e) + b(e); }
      else if (take('-')) { const b = product(); left = (e) => a(e) - b(e); }
      else return left;
    }
  }
  function product(): Node {
    let left = unary();
    for (;;) {
      const a = left;
      const t = peek();
      if (take('*')) { const b = unary(); left = (e) => a(e) * b(e); }
      else if (take('/')) { const b = unary(); left = (e) => a(e) / b(e); }
      // implicit multiplication: 2x, 3(x+1)
      else if (t && (t.k !== 'op' || t.v === '(')) { const b = power(); left = (e) => a(e) * b(e); }
      else return left;
    }
  }
  function unary(): Node {
    if (take('-')) { const a = unary(); return (e) => -a(e); }
    if (take('+')) return unary();
    return power();
  }
  function power(): Node {
    const a = atom();
    if (take('^')) { const b = unary(); return (e) => Math.pow(a(e), b(e)); }
    return a;
  }
  function atom(): Node {
    const t = tokens[i++];
    if (!t) throw new Error('The formula is incomplete');
    if (t.k === 'num') { const v = Number(t.v); return () => v; }
    if (t.k === 'op') {
      if (t.v !== '(') throw new Error(`Unexpected "${t.v}"`);
      const inner = additive();
      expect(')');
      return inner;
    }
    if (isOp('(') && Object.hasOwn(FUNCTIONS, t.v.toLowerCase())) {
      i++;
      const { f, min, max } = FUNCTIONS[t.v.toLowerCase()]!;
      const args = [additive()];
      while (take(',')) args.push(additive());
      expect(')');
      if (args.length < min || args.length > max)
        throw new Error(`${t.v}() takes ${max === 1 ? 'one value' : `at least ${min} values`}`);
      return (e) => f(args.map((a) => a(e)));
    }
    if (isOp('(') && t.v.length > 1) throw new Error(`Unknown function "${t.v}"`);
    if (Object.hasOwn(CONSTANTS, t.v)) { const v = CONSTANTS[t.v]!; return () => v; }
    names.add(t.v);
    return (e) => (Object.hasOwn(e, t.v) ? e[t.v]! : NaN);
  }

  if (!tokens.length) throw new Error('Enter a formula');
  const root = additive();
  if (peek()) throw new Error(`Unexpected "${peek()!.v}"`);
  return { eval: root, names: [...names] };
}
