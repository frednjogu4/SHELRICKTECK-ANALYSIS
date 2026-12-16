/*
 * SAFE formula language for the Custom Formula Builder.
 *
 * A hand-written tokenizer + recursive-descent parser that builds a small AST
 * and evaluates it with Decimal arithmetic. There is NO eval, no Function
 * constructor, no property access, no strings, no assignment inside
 * expressions and no host-object access: the only names that resolve are the
 * whitelisted functions / constants below and the user's own variables.
 *
 *   numbers   12  0.5  1e-4      operators  + − * / ^ ( )  and unary −
 *   functions abs sqrt ln log10 exp floor ceil round(x[,dp]) min max pow avg sum
 *   constants pi  e
 */
import { Dec } from './decimal.ts';

export const FUNCS: Readonly<Record<string, { min: number; max: number; doc: string }>> = {
  abs: { min: 1, max: 1, doc: 'absolute value' }, sqrt: { min: 1, max: 1, doc: 'square root' }, ln: { min: 1, max: 1, doc: 'natural log' }, log10: { min: 1, max: 1, doc: 'base-10 log' },
  exp: { min: 1, max: 1, doc: 'e to the power x' }, floor: { min: 1, max: 1, doc: 'round down' }, ceil: { min: 1, max: 1, doc: 'round up' }, round: { min: 1, max: 2, doc: 'round half-up (x, decimals)' },
  min: { min: 1, max: 20, doc: 'smallest' }, max: { min: 1, max: 20, doc: 'largest' }, pow: { min: 2, max: 2, doc: 'x to the power y' }, avg: { min: 1, max: 20, doc: 'mean' }, sum: { min: 1, max: 20, doc: 'sum' }
};
export const CONSTS: Readonly<Record<string, string>> = { pi: '3.141592653589793238462643383279503', e: '2.718281828459045235360287471352662' };

export const LIMITS = { exprLen: 500, tokens: 400, depth: 40, vars: 30, nameLen: 32, power: 1000 } as const;

type Tok = { t: 'num'; v: string; p: number } | { t: 'id'; v: string; p: number } | { t: 'op'; v: string; p: number };
type Node =
  | { k: 'num'; v: Dec }
  | { k: 'var'; name: string }
  | { k: 'neg'; a: Node }
  | { k: 'bin'; op: '+' | '-' | '*' | '/' | '^'; a: Node; b: Node }
  | { k: 'call'; fn: string; args: Node[] };

export class FormulaError extends Error {}

export function tokenize(src: string): Tok[] {
  const s = String(src ?? '');
  if (s.length > LIMITS.exprLen) throw new FormulaError(`The expression is longer than ${LIMITS.exprLen} characters.`);
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i] as string;
    if (/\s/.test(ch)) { i++; continue; }
    const num = /^(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?/.exec(s.slice(i));
    if (num) { out.push({ t: 'num', v: num[0], p: i }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (id) { out.push({ t: 'id', v: id[0], p: i }); i += id[0].length; continue; }
    const op = ch === '×' ? '*' : ch === '÷' ? '/' : ch === '−' ? '-' : ch;
    if ('+-*/^(),'.includes(op)) { out.push({ t: 'op', v: op, p: i }); i++; continue; }
    throw new FormulaError(`Character “${ch}” at position ${i + 1} is not allowed. Only numbers, names, + − * / ^ ( ) and commas are accepted.`);
  }
  if (out.length > LIMITS.tokens) throw new FormulaError('The expression is too long.');
  return out;
}

export function parse(src: string): Node {
  const toks = tokenize(src);
  if (!toks.length) throw new FormulaError('The expression is empty.');
  let i = 0, depth = 0;
  const peek = () => toks[i];
  const eat = (v: string) => { const t = toks[i]; if (t && t.t === 'op' && t.v === v) { i++; return true; } return false; };
  const where = () => { const t = toks[i]; return t ? `at position ${t.p + 1}` : 'at the end'; };
  const enter = () => { if (++depth > LIMITS.depth) throw new FormulaError('The expression is nested too deeply.'); };
  const expr = (): Node => {
    enter();
    let a = term();
    for (;;) { if (eat('+')) a = { k: 'bin', op: '+', a, b: term() }; else if (eat('-')) a = { k: 'bin', op: '-', a, b: term() }; else break; }
    depth--; return a;
  };
  const term = (): Node => {
    let a = unary();
    for (;;) { if (eat('*')) a = { k: 'bin', op: '*', a, b: unary() }; else if (eat('/')) a = { k: 'bin', op: '/', a, b: unary() }; else break; }
    return a;
  };
  const unary = (): Node => { enter(); let n: Node; if (eat('-')) n = { k: 'neg', a: unary() }; else if (eat('+')) n = unary(); else n = power(); depth--; return n; };
  const power = (): Node => { const a = primary(); if (eat('^')) return { k: 'bin', op: '^', a, b: unary() }; return a; };
  const primary = (): Node => {
    const t = peek();
    if (!t) throw new FormulaError('The expression ends too early.');
    if (t.t === 'num') { i++; return { k: 'num', v: new Dec(t.v) }; }
    if (t.t === 'id') {
      i++;
      const name = t.v;
      if (eat('(')) {
        const f = FUNCS[name.toLowerCase()];
        if (!f || !Object.prototype.hasOwnProperty.call(FUNCS, name.toLowerCase())) throw new FormulaError(`Unknown function “${name}”. Allowed: ${Object.keys(FUNCS).join(', ')}.`);
        const args: Node[] = [];
        if (!eat(')')) { do { args.push(expr()); } while (eat(',')); if (!eat(')')) throw new FormulaError(`Missing “)” ${where()}.`); }
        if (args.length < f.min || args.length > f.max) throw new FormulaError(`${name}() takes ${f.min === f.max ? f.min : `${f.min}–${f.max}`} argument(s).`);
        return { k: 'call', fn: name.toLowerCase(), args };
      }
      return { k: 'var', name };
    }
    if (eat('(')) { const e = expr(); if (!eat(')')) throw new FormulaError(`Missing “)” ${where()}.`); return e; }
    throw new FormulaError(`Unexpected “${t.v}” ${where()}.`);
  };
  const n = expr();
  if (i < toks.length) throw new FormulaError(`Unexpected “${(toks[i] as Tok).v}” ${where()}.`);
  return n;
}

export function namesIn(n: Node, out = new Set<string>()): Set<string> {
  if (n.k === 'var') out.add(n.name);
  else if (n.k === 'neg') namesIn(n.a, out);
  else if (n.k === 'bin') { namesIn(n.a, out); namesIn(n.b, out); }
  else if (n.k === 'call') n.args.forEach(a => namesIn(a, out));
  return out;
}

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export function evaluate(n: Node, vars: ReadonlyMap<string, Dec>): Dec {
  const ev = (x: Node): Dec => {
    switch (x.k) {
      case 'num': return x.v;
      case 'var': {
        if (vars.has(x.name)) return vars.get(x.name) as Dec;
        const c = x.name.toLowerCase();
        if (own(CONSTS, c)) return new Dec(CONSTS[c] as string);
        throw new FormulaError(`Unknown variable “${x.name}”.`);
      }
      case 'neg': return ev(x.a).neg();
      case 'bin': {
        const a = ev(x.a), b = ev(x.b);
        if (x.op === '+') return a.plus(b);
        if (x.op === '-') return a.minus(b);
        if (x.op === '*') return a.times(b);
        if (x.op === '/') { if (b.isZero()) throw new FormulaError('Division by zero.'); return a.div(b); }
        if (b.abs().gt(LIMITS.power)) throw new FormulaError(`Exponents are limited to ±${LIMITS.power}.`);
        if (a.isNeg() && !b.isInteger()) throw new FormulaError('A negative number cannot be raised to a fractional power.');
        if (a.isZero() && b.isNeg()) throw new FormulaError('Zero cannot be raised to a negative power.');
        return a.pow(b);
      }
      case 'call': {
        const v = x.args.map(ev);
        const a = v[0] as Dec;
        switch (x.fn) {
          case 'abs': return a.abs();
          case 'sqrt': if (a.isNeg()) throw new FormulaError('sqrt() of a negative number.'); return a.sqrt();
          case 'ln': if (!a.gt(0)) throw new FormulaError('ln() needs a positive number.'); return a.ln();
          case 'log10': if (!a.gt(0)) throw new FormulaError('log10() needs a positive number.'); return a.log(10);
          case 'exp': if (a.gt(2000)) throw new FormulaError('exp() argument too large.'); return a.exp();
          case 'floor': return a.floor();
          case 'ceil': return a.ceil();
          case 'round': { const dp = v[1] ? v[1].toNumber() : 0; if (!Number.isInteger(dp) || dp < 0 || dp > 20) throw new FormulaError('round() decimals must be a whole number 0–20.'); return a.toDecimalPlaces(dp, Dec.ROUND_HALF_UP); }
          case 'min': return Dec.min(...v);
          case 'max': return Dec.max(...v);
          case 'pow': return ev({ k: 'bin', op: '^', a: { k: 'num', v: a }, b: { k: 'num', v: v[1] as Dec } });
          case 'avg': return v.reduce((s, y) => s.plus(y), new Dec(0)).div(v.length);
          case 'sum': return v.reduce((s, y) => s.plus(y), new Dec(0));
        }
        throw new FormulaError(`Unknown function “${x.fn}”.`);
      }
    }
  };
  const out = ev(n);
  if (!out.isFinite()) throw new FormulaError('The result is not a finite number.');
  return out;
}

export interface VarLine { readonly name: string; readonly expr: string; readonly value: Dec }
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Variable definitions, one per line: `name = expression` (may use earlier variables). */
export function parseVars(text: string): VarLine[] {
  const lines = String(text || '').split(/\n+/).map(s => s.trim()).filter(s => s && !s.startsWith('#'));
  if (lines.length > LIMITS.vars) throw new FormulaError(`At most ${LIMITS.vars} variables.`);
  const vars = new Map<string, Dec>();
  const out: VarLine[] = [];
  lines.forEach((line, k) => {
    const m = /^([^=]+)=(.+)$/.exec(line);
    if (!m) throw new FormulaError(`Variable line ${k + 1}: write it as “name = value”.`);
    const name = (m[1] as string).trim(), expr = (m[2] as string).trim();
    if (!NAME_RE.test(name) || name.length > LIMITS.nameLen) throw new FormulaError(`Variable line ${k + 1}: “${name.slice(0, 20)}” is not a valid name (letters, digits, _; must start with a letter).`);
    if (own(FUNCS, name.toLowerCase()) || own(CONSTS, name.toLowerCase())) throw new FormulaError(`Variable line ${k + 1}: “${name}” is a reserved name.`);
    if (vars.has(name)) throw new FormulaError(`Variable “${name}” is defined twice.`);
    let value: Dec;
    try { value = evaluate(parse(expr), vars); } catch (e) { throw new FormulaError(`Variable “${name}”: ${(e as Error).message}`); }
    vars.set(name, value);
    out.push({ name, expr, value });
  });
  return out;
}

/** Validate and run: returns the value, or throws FormulaError with a readable message. */
export function runFormula(expr: string, varsText: string): { value: Dec; vars: VarLine[]; used: string[] } {
  const vars = parseVars(varsText);
  const map = new Map(vars.map(v => [v.name, v.value] as const));
  const ast = parse(expr);
  const used = [...namesIn(ast)];
  const unknown = used.filter(n => !map.has(n) && !own(CONSTS, n.toLowerCase()));
  if (unknown.length) throw new FormulaError(`Undefined variable(s): ${unknown.join(', ')}.`);
  return { value: evaluate(ast, map), vars, used };
}
