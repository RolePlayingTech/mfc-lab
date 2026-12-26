import { Fragment, type ReactNode } from 'react';
import type { Locale } from '../../i18n/types.ts';

/**
 * Pure, zero-dependency, strict-CSP textbook mathematics renderer for MFC Lab Docs.
 *
 * Converts canonical plain-text mathematical notation (preserving single-source-of-truth
 * strings in `equationsData.ts` and `methodologyData.ts` for unit tests) into clear
 * semantic HTML + CSS math typography:
 *  - Real `<sub>` and `<sup>` (e.g. D_eff,gdl -> D with subscript eff,gdl; E°_an -> stacked °/an)
 *  - Chemical digit subscripts inside symbols (O2 -> O₂, H2O -> H₂O, CO2 -> CO₂, HCO3 -> HCO₃)
 *  - Stacked textbook fractions with horizontal fraction bars (a / b -> numerator over denominator)
 *  - True square roots with radical symbol + top overbar (√(A_a · A_c), √(p_O2 / p_O2,ref))
 *  - Stacked limits on integrals (∫₀^{L_a}) and summations (Σ_{i=1}^{40})
 *  - Zero inline `style=""` attributes (100% compliant with `style-src 'self'` CSP).
 */

const SUPERSCRIPT_MAP: Readonly<Record<string, string>> = {
  '⁰': '0',
  '¹': '1',
  '²': '2',
  '³': '3',
  '⁴': '4',
  '⁵': '5',
  '⁶': '6',
  '⁷': '7',
  '⁸': '8',
  '⁹': '9',
  '⁻': '−',
  '⁺': '+',
  'ᵀ': 'T',
};

const SUBSCRIPT_DIGIT_MAP: Readonly<Record<string, string>> = {
  '₀': '0',
  '₁': '1',
  '₂': '2',
  '₃': '3',
  '₄': '4',
  '₅': '5',
  '₆': '6',
  '₇': '7',
  '₈': '8',
  '₉': '9',
};

const MATH_FUNCTIONS = new Set([
  'exp',
  'ln',
  'log',
  'max',
  'min',
  'clamp',
  'diag',
  'sum',
  'Cov',
  'ASR',
  'CE',
  'pH',
  'OCV',
  'COD',
  'ChZT',
  'sin',
  'cos',
]);

const VALID_SUBSCRIPT_BASE_RX =
  /^(?:Δ?[A-Za-zα-ωΑ-Ωφϕ](?:[°'′]|\u0307)*|pH|CE|ASR|OCV|Cov|COD|ChZT|relief|axial|sum)$/;

/** Known unit or ratio tokens that MUST stay inline and never become stacked fractions */
const INLINE_SLASH_TOKENS = new Set([
  'Ag/AgCl',
  'm/s',
  'm²/s',
  'm2/s',
  'S/m',
  'A/m²',
  'A/m2',
  'W/m³',
  'W/m3',
  'mW/m²',
  'mW/m2',
  'kg/m³',
  'kg/m3',
  'kg/s',
  'V/K',
  'V/dec',
  'V/dek',
  'mV/dec',
  'mV/dek',
  'mg/cm²',
  'mg/cm2',
  'mg/L',
  'g/L',
  'C/mol',
  'J/mol',
  'kJ/mol',
  'm²/m³',
  'm2/m3',
  'mol/m³',
  'mol/s',
  'L0/L1/L2',
  'L1/L2',
]);

function normalizeChemicalSubscripts(text: string): string {
  return text
    .replace(/\bO2\b/g, 'O₂')
    .replace(/O2(?=[,)\]\s]|$)/g, 'O₂')
    .replace(/\bCO2\b/g, 'CO₂')
    .replace(/\bH2O\b/g, 'H₂O')
    .replace(/\bH2O2\b/g, 'H₂O₂')
    .replace(/\bHCO3\b/g, 'HCO₃')
    .replace(/\bH2\b/g, 'H₂');
}

function localizeNumber(numStr: string, locale?: Locale): string {
  if (locale === 'pl' && /^\d+\.\d+$/.test(numStr)) {
    return numStr.replace('.', ',');
  }
  return numStr;
}

// ============================================================================
// AST TYPES FOR DISPLAY EQUATION PARSER
// ============================================================================

export type MathNode =
  | { readonly kind: 'seq'; readonly items: readonly MathNode[] }
  | { readonly kind: 'frac'; readonly num: MathNode; readonly den: MathNode }
  | { readonly kind: 'sqrt'; readonly radicand: MathNode }
  | { readonly kind: 'call'; readonly fn: MathNode; readonly args: MathNode }
  | { readonly kind: 'group'; readonly open: string; readonly close: string; readonly inner: MathNode; readonly tall?: boolean }
  | { readonly kind: 'bigop'; readonly op: string; readonly lower?: MathNode; readonly upper?: MathNode }
  | { readonly kind: 'script'; readonly base: MathNode; readonly sub?: MathNode; readonly sup?: MathNode }
  | { readonly kind: 'fn'; readonly name: string }
  | { readonly kind: 'var'; readonly text: string }
  | { readonly kind: 'num'; readonly text: string }
  | { readonly kind: 'op'; readonly text: string }
  | { readonly kind: 'text'; readonly text: string };

type TokenKind =
  | 'ident'
  | 'num'
  | 'op'
  | 'rel'
  | 'slash'
  | 'open'
  | 'close'
  | 'sqrt'
  | 'bigop'
  | 'sub'
  | 'sup'
  | 'unisup'
  | 'unisub'
  | 'brace_open'
  | 'brace_close'
  | 'comma'
  | 'space'
  | 'quote'
  | 'other';

interface Token {
  readonly kind: TokenKind;
  readonly value: string;
}

const REL_OPS = new Set(['=', '≤', '≥', '<', '>', '∈', '→', '≈', '≠', '~', '±']);
const ADD_OPS = new Set(['+', '−', '-']);
const MUL_OPS = new Set(['·', '×', '*']);

function isIdentStart(ch: string): boolean {
  return /[A-Za-zα-ωΑ-ΩφϕΔπρσσττκλμνηχξθΩ]/.test(ch);
}

function isIdentCont(ch: string): boolean {
  return ch === '\u0307' || /[A-Za-z0-9α-ωΑ-ΩφϕΔπρσσττκλμνηχξθ°'′]/.test(ch);
}

function tokenizeMath(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = input.length;

  while (i < n) {
    const ch = input[i];

    // Whitespace
    if (/\s/.test(ch)) {
      let j = i + 1;
      while (j < n && /\s/.test(input[j])) j++;
      tokens.push({ kind: 'space', value: input.slice(i, j) });
      i = j;
      continue;
    }

    // Quoted string literal (e.g. "reference_25C")
    if (ch === '"') {
      let j = i + 1;
      while (j < n && input[j] !== '"') j++;
      if (j < n) j++;
      tokens.push({ kind: 'quote', value: input.slice(i, j) });
      i = j;
      continue;
    }

    // Radical symbol
    if (ch === '√') {
      tokens.push({ kind: 'sqrt', value: '√' });
      i++;
      continue;
    }

    // Big operators: integral / sum
    if (ch === '∫' || ch === 'Σ') {
      tokens.push({ kind: 'bigop', value: ch });
      i++;
      continue;
    }

    // Subscript / superscript markers
    if (ch === '_') {
      tokens.push({ kind: 'sub', value: '_' });
      i++;
      continue;
    }
    if (ch === '^') {
      tokens.push({ kind: 'sup', value: '^' });
      i++;
      continue;
    }

    // Curly braces (used for grouped script args like _{i=1}^{40} or ^{L_a})
    if (ch === '{') {
      tokens.push({ kind: 'brace_open', value: '{' });
      i++;
      continue;
    }
    if (ch === '}') {
      tokens.push({ kind: 'brace_close', value: '}' });
      i++;
      continue;
    }

    // Unicode superscript runs (e.g. ⁻⁵, ², ⁻¹², ᵀ)
    if (SUPERSCRIPT_MAP[ch] !== undefined) {
      let out = '';
      let j = i;
      while (j < n && SUPERSCRIPT_MAP[input[j]] !== undefined) {
        out += SUPERSCRIPT_MAP[input[j]];
        j++;
      }
      tokens.push({ kind: 'unisup', value: out });
      i = j;
      continue;
    }

    // Unicode subscript digit runs (e.g. ₀)
    if (SUBSCRIPT_DIGIT_MAP[ch] !== undefined) {
      let out = '';
      let j = i;
      while (j < n && SUBSCRIPT_DIGIT_MAP[input[j]] !== undefined) {
        out += SUBSCRIPT_DIGIT_MAP[input[j]];
        j++;
      }
      tokens.push({ kind: 'unisub', value: out });
      i = j;
      continue;
    }

    // Grouping brackets
    if (ch === '(' || ch === '[') {
      tokens.push({ kind: 'open', value: ch });
      i++;
      continue;
    }
    if (ch === ')' || ch === ']') {
      tokens.push({ kind: 'close', value: ch });
      i++;
      continue;
    }

    // Division slash
    if (ch === '/') {
      tokens.push({ kind: 'slash', value: '/' });
      i++;
      continue;
    }

    // Comma or semicolon
    if (ch === ',' || ch === ';') {
      tokens.push({ kind: 'comma', value: ch });
      i++;
      continue;
    }

    // Numbers (e.g. 611.21, 0.999, 298.15)
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[0-9]/.test(input[j])) j++;
      if (j < n && input[j] === '.' && j + 1 < n && /[0-9]/.test(input[j + 1])) {
        j++;
        while (j < n && /[0-9]/.test(input[j])) j++;
      }
      tokens.push({ kind: 'num', value: input.slice(i, j) });
      i = j;
      continue;
    }

    // Relations
    if (REL_OPS.has(ch)) {
      tokens.push({ kind: 'rel', value: ch });
      i++;
      continue;
    }

    // Arithmetic / multiplication operators
    if (ADD_OPS.has(ch) || MUL_OPS.has(ch) || ch === '|') {
      tokens.push({ kind: 'op', value: ch });
      i++;
      continue;
    }

    // Identifiers & symbols (including °, combining dot \u0307, primes ''')
    if (isIdentStart(ch)) {
      // Special check: differential d/dx or dS/dx or dφ_s/dx — keep `d` + variable attached
      let j = i + 1;
      while (j < n && isIdentCont(input[j])) j++;
      tokens.push({ kind: 'ident', value: input.slice(i, j) });
      i = j;
      continue;
    }

    tokens.push({ kind: 'other', value: ch });
    i++;
  }

  return tokens;
}

function stripOuterParens(node: MathNode): MathNode {
  if (node.kind === 'group' && node.open === '(' && node.close === ')') {
    return node.inner;
  }
  return node;
}

function containsTallNode(node: MathNode): boolean {
  switch (node.kind) {
    case 'frac':
    case 'bigop':
      return true;
    case 'sqrt':
      return containsTallNode(node.radicand);
    case 'call':
      return containsTallNode(node.args);
    case 'group':
      return Boolean(node.tall) || containsTallNode(node.inner);
    case 'script':
      return containsTallNode(node.base);
    case 'seq':
      return node.items.some(containsTallNode);
    default:
      return false;
  }
}

class MathParser {
  private readonly tokens: readonly Token[];
  private pos = 0;

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  private peek(offset = 0): Token | undefined {
    return this.tokens[this.pos + offset];
  }

  private skipSpaces(): void {
    while (this.pos < this.tokens.length && this.tokens[this.pos].kind === 'space') {
      this.pos++;
    }
  }

  private peekNonSpace(): Token | undefined {
    let k = this.pos;
    while (k < this.tokens.length && this.tokens[k].kind === 'space') k++;
    return this.tokens[k];
  }

  private isAtStop(stopCloses: readonly string[]): boolean {
    const t = this.peekNonSpace();
    if (!t) return true;
    if (t.kind === 'close' && stopCloses.includes(t.value)) return true;
    if (t.kind === 'brace_close' && stopCloses.includes('}')) return true;
    if (t.kind === 'op' && t.value === '|' && stopCloses.includes('|')) return true;
    return false;
  }

  parseExpression(stopCloses: readonly string[] = []): MathNode {
    const items: MathNode[] = [];
    while (!this.isAtStop(stopCloses)) {
      this.skipSpaces();
      const t = this.peek();
      if (!t) break;

      if (t.kind === 'rel') {
        this.pos++;
        items.push({ kind: 'op', text: t.value });
        continue;
      }

      if (t.kind === 'comma') {
        this.pos++;
        items.push({ kind: 'op', text: t.value });
        continue;
      }

      if (t.kind === 'op' && ADD_OPS.has(t.value)) {
        this.pos++;
        items.push({ kind: 'op', text: t.value === '-' ? '−' : t.value });
        continue;
      }

      const term = this.parseTerm(stopCloses);
      items.push(term);
    }

    if (items.length === 1) return items[0];
    return { kind: 'seq', items };
  }

  /**
   * Parses multiplication & division terms:
   *  - `a · b / (c · d)` groups `(a · b)` over `(c · d)` cleanly when `/` has spaces around it
   *    or when numerator is a compact product without spaces (like `ln(10)·R·T/F` or `R·T/(n·F)`).
   *  - `k · X · V · S/(K_S + S)` keeps `S/(K_S + S)` as a clean fraction multiplied by `k · X · V`!
   *  - Denominator after `/` is always ONE factor (`parseFactor`), so `(a / b) · c` never leaks `c` into denominator.
   */
  private parseTerm(stopCloses: readonly string[]): MathNode {
    const factors: Array<{ node: MathNode; opBefore?: string; spacedBefore?: boolean }> = [];

    const first = this.parseFactor(stopCloses);
    factors.push({ node: first });

    while (!this.isAtStop(stopCloses)) {
      const spaceBefore = this.peek()?.kind === 'space';
      this.skipSpaces();
      const next = this.peek();
      if (!next) break;

      if (next.kind === 'slash') {
        const slashTokenIdx = this.pos;
        const spaceAfterSlash = this.tokens[slashTokenIdx + 1]?.kind === 'space';
        this.pos++; // consume '/'
        this.skipSpaces();
        const denRaw = this.parseFactor(stopCloses);
        const den = stripOuterParens(denRaw);

        // Decide whether `/` applies only to the last factor (e.g. `k · X · S/(K_S + S)`)
        // or to the preceding tight product (e.g. `M_O2 · I / (4 · F)` or `ln(10)·R·T/F`).
        const hasSpacesAroundSlash = spaceBefore || spaceAfterSlash;
        let numStart = factors.length - 1;
        while (numStart > 0) {
          const entry = factors[numStart];
          const isTightMul = entry.opBefore === '·' && !entry.spacedBefore;
          const isSpacedMulWithSpacedSlash = entry.opBefore === '·' && hasSpacesAroundSlash;
          // Don't swallow a leading big-op integral/sum or standalone function call like `100 · [...] / P_op`
          const prevNode = factors[numStart - 1].node;
          if (
            prevNode.kind === 'bigop' ||
            prevNode.kind === 'frac' ||
            (prevNode.kind === 'num' && factors[numStart].node.kind === 'group')
          ) {
            break;
          }
          if (isTightMul || isSpacedMulWithSpacedSlash) {
            numStart--;
          } else {
            break;
          }
        }

        const numParts = factors.splice(numStart);
        let numNode: MathNode;
        if (numParts.length === 1) {
          numNode = stripOuterParens(numParts[0].node);
        } else {
          const seqItems: MathNode[] = [];
          for (let k = 0; k < numParts.length; k++) {
            if (k > 0 && numParts[k].opBefore) {
              seqItems.push({ kind: 'op', text: numParts[k].opBefore! });
            }
            seqItems.push(numParts[k].node);
          }
          numNode = { kind: 'seq', items: seqItems };
        }

        const fracNode: MathNode = { kind: 'frac', num: numNode, den };
        factors.push({
          node: fracNode,
          opBefore: numParts[0].opBefore,
          spacedBefore: numParts[0].spacedBefore,
        });
        continue;
      }

      if (next.kind === 'op' && MUL_OPS.has(next.value)) {
        const spaceAfterOp = this.tokens[this.pos + 1]?.kind === 'space';
        this.pos++;
        this.skipSpaces();
        const rhs = this.parseFactor(stopCloses);
        factors.push({
          node: rhs,
          opBefore: next.value === '*' ? '·' : next.value,
          spacedBefore: spaceBefore || spaceAfterOp,
        });
        continue;
      }

      // Implicit juxtaposition inside a term (e.g. `4F`, `dx`, `w(x) dx`, `a_s j_F(x)`, `exp[...]`)
      if (
        next.kind === 'ident' ||
        next.kind === 'num' ||
        next.kind === 'open' ||
        next.kind === 'sqrt' ||
        next.kind === 'bigop' ||
        next.kind === 'quote' ||
        (next.kind === 'op' && next.value === '|' && !stopCloses.includes('|'))
      ) {
        const rhs = this.parseFactor(stopCloses);
        factors.push({ node: rhs, spacedBefore: spaceBefore });
        continue;
      }

      break;
    }

    if (factors.length === 1) return factors[0].node;
    const seqItems: MathNode[] = [];
    for (let i = 0; i < factors.length; i++) {
      const prevNode = i > 0 ? factors[i - 1].node : undefined;
      const curRaw = factors[i].node;
      // Strip redundant `(...)` around a bare standalone fraction (e.g. `(m/n)·(R·T/(n·F))`),
      // while preserving parentheses for function calls like `ln(p_O2/P_atm)` and powers like `(T/298.15)^1.75`.
      const isFuncCallArg =
        prevNode !== undefined &&
        !factors[i].opBefore &&
        (prevNode.kind === 'fn' || prevNode.kind === 'var' || prevNode.kind === 'script');
      const curNode =
        !isFuncCallArg &&
        curRaw.kind === 'group' &&
        curRaw.open === '(' &&
        curRaw.close === ')' &&
        curRaw.inner.kind === 'frac'
          ? curRaw.inner
          : curRaw;

      if (i > 0 && factors[i].opBefore) {
        seqItems.push({ kind: 'op', text: factors[i].opBefore! });
      } else if (i > 0 && factors[i].spacedBefore) {
        seqItems.push({ kind: 'text', text: ' ' });
      }
      seqItems.push(curNode);
    }
    return { kind: 'seq', items: seqItems };
  }

  private parseFactor(stopCloses: readonly string[]): MathNode {
    this.skipSpaces();
    let base = this.parsePrimary(stopCloses);

    // Attach subscript / superscript / unicode scripts tightly onto base
    let sub: MathNode | undefined;
    let sup: MathNode | undefined;

    while (this.pos < this.tokens.length) {
      const t = this.peek();
      if (!t) break;

      if (t.kind === 'sub') {
        this.pos++;
        sub = this.parseScriptArg();
        continue;
      }
      if (t.kind === 'sup') {
        this.pos++;
        sup = this.parseScriptArg();
        continue;
      }
      if (t.kind === 'unisup') {
        this.pos++;
        sup = { kind: 'text', text: t.value };
        continue;
      }
      if (t.kind === 'unisub') {
        this.pos++;
        sub = { kind: 'text', text: t.value };
        continue;
      }
      break;
    }

    if (sub || sup) {
      if (base.kind === 'bigop') {
        return { kind: 'bigop', op: base.op, lower: sub, upper: sup };
      }
      base = { kind: 'script', base, sub, sup };
    }

    // Attach immediately-following call arguments `(...)` (no intervening space) onto a function/symbol
    // so `ln(10)`, `max(S, S_floor)`, `ASR(L)`, `D_O2,w(T)` stay atomic inside fraction numerators/denominators!
    while (
      (base.kind === 'fn' || base.kind === 'var' || base.kind === 'script') &&
      this.peek()?.kind === 'open' &&
      this.peek()?.value === '('
    ) {
      this.pos++; // consume '('
      const inner = this.parseExpression([')']);
      if (this.peekNonSpace()?.kind === 'close' && this.peekNonSpace()?.value === ')') {
        this.skipSpaces();
        this.pos++;
      }
      const argsGroup: MathNode = {
        kind: 'group',
        open: '(',
        close: ')',
        inner,
        tall: containsTallNode(inner),
      };
      base = { kind: 'call', fn: base, args: argsGroup };
    }

    return base;
  }

  private parseScriptArg(): MathNode {
    const t = this.peek();
    if (!t) return { kind: 'text', text: '' };

    // Braced group: _{i=1}, ^{L_a}, _{0.975, dof}
    if (t.kind === 'brace_open') {
      this.pos++;
      const inner = this.parseExpression(['}']);
      if (this.peekNonSpace()?.kind === 'brace_close') {
        this.skipSpaces();
        this.pos++;
      }
      return inner;
    }

    // Parenthesized script group: e.g. 10^(pK_a1(T) − pH)
    if (t.kind === 'open' && t.value === '(') {
      this.pos++;
      const inner = this.parseExpression([')']);
      if (this.peekNonSpace()?.kind === 'close' && this.peekNonSpace()?.value === ')') {
        this.skipSpaces();
        this.pos++;
      }
      return inner;
    }

    // Compact multi-segment subscript/superscript token: e.g. `eff,gdl`, `an,eq`, `lim,O2`, `Ag/AgCl`, `2.5`, `1,far`, `0,eff`, `a,σ`
    let raw = '';
    while (this.pos < this.tokens.length) {
      const cur = this.tokens[this.pos];
      if (cur.kind === 'ident' || cur.kind === 'num') {
        raw += cur.value;
        this.pos++;
        continue;
      }
      // Allow comma inside subscript ONLY when immediately followed by ident/num (no space!)
      if (
        cur.kind === 'comma' &&
        cur.value === ',' &&
        this.tokens[this.pos + 1] &&
        (this.tokens[this.pos + 1].kind === 'ident' || this.tokens[this.pos + 1].kind === 'num')
      ) {
        raw += ',';
        this.pos++;
        continue;
      }
      // Special: Ag/AgCl reference electrode subscript
      if (
        cur.kind === 'slash' &&
        raw === 'Ag' &&
        this.tokens[this.pos + 1]?.kind === 'ident' &&
        this.tokens[this.pos + 1]?.value === 'AgCl'
      ) {
        raw += '/AgCl';
        this.pos += 2;
        continue;
      }
      // Allow hyphen inside subscript like `liq-eq`
      if (
        cur.kind === 'op' &&
        cur.value === '-' &&
        raw.length > 0 &&
        this.tokens[this.pos + 1]?.kind === 'ident'
      ) {
        raw += '-';
        this.pos++;
        continue;
      }
      break;
    }

    return { kind: 'text', text: normalizeChemicalSubscripts(raw) };
  }

  private parsePrimary(stopCloses: readonly string[]): MathNode {
    this.skipSpaces();
    const t = this.peek();
    if (!t) return { kind: 'text', text: '' };

    // Square root: √(...) or √atom
    if (t.kind === 'sqrt') {
      this.pos++;
      this.skipSpaces();
      const next = this.peek();
      if (next && next.kind === 'open' && next.value === '(') {
        this.pos++;
        const inner = this.parseExpression([')']);
        if (this.peekNonSpace()?.kind === 'close' && this.peekNonSpace()?.value === ')') {
          this.skipSpaces();
          this.pos++;
        }
        return { kind: 'sqrt', radicand: inner };
      }
      const atom = this.parseFactor(stopCloses);
      return { kind: 'sqrt', radicand: atom };
    }

    // Big operator: ∫ or Σ
    if (t.kind === 'bigop') {
      this.pos++;
      return { kind: 'bigop', op: t.value };
    }

    // Parentheses or brackets
    if (t.kind === 'open') {
      const open = t.value;
      const close = open === '(' ? ')' : ']';
      this.pos++;
      const inner = this.parseExpression([close]);
      if (this.peekNonSpace()?.kind === 'close' && this.peekNonSpace()?.value === close) {
        this.skipSpaces();
        this.pos++;
      }
      return { kind: 'group', open, close, inner, tall: containsTallNode(inner) };
    }

    // Absolute value bars |...|
    if (t.kind === 'op' && t.value === '|' && !stopCloses.includes('|')) {
      this.pos++;
      const inner = this.parseExpression(['|']);
      if (this.peekNonSpace()?.kind === 'op' && this.peekNonSpace()?.value === '|') {
        this.skipSpaces();
        this.pos++;
      }
      return { kind: 'group', open: '|', close: '|', inner, tall: containsTallNode(inner) };
    }

    // Numbers
    if (t.kind === 'num') {
      this.pos++;
      return { kind: 'num', text: t.value };
    }

    // Quoted strings
    if (t.kind === 'quote') {
      this.pos++;
      return { kind: 'text', text: t.value };
    }

    // Identifiers / variables / functions
    if (t.kind === 'ident') {
      this.pos++;
      if (MATH_FUNCTIONS.has(t.value)) {
        return { kind: 'fn', name: t.value };
      }
      // Split degree sign `°` off base so `E°_an` renders stacked ° and `an`!
      if (t.value.endsWith('°') && t.value.length > 1) {
        const baseName = t.value.slice(0, -1);
        return {
          kind: 'script',
          base: { kind: 'var', text: baseName },
          sup: { kind: 'text', text: '°' },
        };
      }
      return { kind: 'var', text: normalizeChemicalSubscripts(t.value) };
    }

    // Fallback single character
    this.pos++;
    return { kind: 'text', text: t.value };
  }
}

export function parseMathExpression(expr: string): MathNode {
  const tokens = tokenizeMath(expr);
  return new MathParser(tokens).parseExpression();
}

// ============================================================================
// REACT RENDERER FOR AST NODES
// ============================================================================

function mergeDegreeScript(node: MathNode): { base: MathNode; sub?: MathNode; sup?: MathNode } | null {
  if (node.kind !== 'script') return null;
  // Combine (E^°)_an -> E with both sup="°" and sub="an"
  if (node.base.kind === 'script' && node.base.sup && !node.base.sub && node.sub && !node.sup) {
    return { base: node.base.base, sub: node.sub, sup: node.base.sup };
  }
  return { base: node.base, sub: node.sub, sup: node.sup };
}

function renderMathNode(node: MathNode, key: string, locale?: Locale): ReactNode {
  switch (node.kind) {
    case 'seq':
      return (
        <Fragment key={key}>
          {node.items.map((item, idx) => renderMathNode(item, `${key}-${idx}`, locale))}
        </Fragment>
      );

    case 'frac':
      return (
        <span key={key} className="math-frac">
          <span className="math-num">{renderMathNode(node.num, `${key}-n`, locale)}</span>
          <span className="math-den">{renderMathNode(node.den, `${key}-d`, locale)}</span>
        </span>
      );

    case 'sqrt':
      return (
        <span key={key} className={`math-sqrt${containsTallNode(node.radicand) ? ' math-sqrt-tall' : ''}`}>
          <span className="math-rad" aria-hidden="true">
            √
          </span>
          <span className="math-radicand">{renderMathNode(node.radicand, `${key}-r`, locale)}</span>
        </span>
      );

    case 'call':
      return (
        <span key={key} className="math-call">
          {renderMathNode(node.fn, `${key}-fn`, locale)}
          {renderMathNode(node.args, `${key}-args`, locale)}
        </span>
      );

    case 'group':
      return (
        <span key={key} className={`math-group${node.tall ? ' math-group-tall' : ''}`}>
          <span className="math-delim">{node.open}</span>
          <span className="math-group-inner">{renderMathNode(node.inner, `${key}-g`, locale)}</span>
          <span className="math-delim">{node.close}</span>
        </span>
      );

    case 'bigop':
      return (
        <span key={key} className="math-bigop">
          <span className="math-bigop-sym">{node.op}</span>
          {(node.upper || node.lower) && (
            <span className="math-bigop-limits">
              <span className="math-bigop-upper">
                {node.upper ? renderMathNode(node.upper, `${key}-u`, locale) : '\u200B'}
              </span>
              <span className="math-bigop-lower">
                {node.lower ? renderMathNode(node.lower, `${key}-l`, locale) : '\u200B'}
              </span>
            </span>
          )}
        </span>
      );

    case 'script': {
      const merged = mergeDegreeScript(node);
      if (!merged) return null;
      // A single-letter variable with a subscript (e.g. A_a, V_liq, s_w, h_grow) is ALWAYS a math variable, never a bare SI unit!
      const baseEl =
        merged.sub && merged.base.kind === 'var' && /^[A-Za-zα-ωφϕχξημρσκτλθ](?:['′]|\u0307)*$/.test(merged.base.text)
          ? (
              <span key={`${key}-b`} className="math-var">
                {merged.base.text}
              </span>
            )
          : renderMathNode(merged.base, `${key}-b`, locale);
      if (merged.sub && merged.sup) {
        return (
          <span key={key} className="math-script-wrap">
            {baseEl}
            <span className="math-supsub">
              <sup className="math-sup">{renderMathNode(merged.sup, `${key}-sup`, locale)}</sup>
              <sub className="math-sub">{renderMathNode(merged.sub, `${key}-sub`, locale)}</sub>
            </span>
          </span>
        );
      }
      return (
        <span key={key} className="math-script-wrap">
          {baseEl}
          {merged.sub && <sub className="math-sub">{renderMathNode(merged.sub, `${key}-sub`, locale)}</sub>}
          {merged.sup && <sup className="math-sup">{renderMathNode(merged.sup, `${key}-sup`, locale)}</sup>}
        </span>
      );
    }

    case 'fn':
      return (
        <span key={key} className="math-fn">
          {node.name}
        </span>
      );

    case 'var': {
      // Differentials like dS, dT, dC, dX, dE, dφ, dx, dt -> upright d + italic variable
      const diffMatch = node.text.match(/^d([A-Zα-ωφϕ]|x|t)$/);
      if (diffMatch) {
        return (
          <span key={key} className="math-diff-var">
            <span className="math-upright">d</span>
            <span className="math-var">{diffMatch[1]}</span>
          </span>
        );
      }
      const isDeltaVar = /^Δ[A-Za-zα-ωφϕ]$/.test(node.text);
      if (isDeltaVar) {
        return (
          <span key={key} className="math-delta-var">
            <span className="math-upright">Δ</span>
            <span className="math-var">{node.text.slice(1)}</span>
          </span>
        );
      }
      // Single-letter math variables are italic; SI unit abbreviations stay upright
      const isSingleVar =
        /^[A-Za-zα-ωφϕχξημρσκτλθ](?:['′]|\u0307)*$/.test(node.text) &&
        !['K', 'V', 'A', 'W', 'J', 'Ω', 'h', 's'].includes(node.text);
      return (
        <span key={key} className={isSingleVar ? 'math-var' : 'math-upright'}>
          {node.text}
        </span>
      );
    }

    case 'num':
      return (
        <span key={key} className="math-num-lit">
          {localizeNumber(node.text, locale)}
        </span>
      );

    case 'op': {
      if (node.text === ',' || node.text === ';') {
        return (
          <span key={key} className="math-punct">
            {node.text}{' '}
          </span>
        );
      }
      const tight = node.text === '·' || node.text === '×';
      return (
        <span key={key} className={tight ? 'math-op math-op-mul' : 'math-op'}>
          {node.text}
        </span>
      );
    }

    case 'text':
      if (node.text === ' ') {
        return (
          <span key={key} className="math-space" aria-hidden="true">
            {'\u00A0'}
          </span>
        );
      }
      return (
        <span key={key} className="math-text-lit">
          {localizeNumber(node.text, locale)}
        </span>
      );
  }
}

// ============================================================================
// DISPLAY LINE SPLITTER (Separates Prose Prefixes, Unit Tags & Annotations)
// ============================================================================

interface ParsedFormulaLine {
  readonly kind: 'prose' | 'equation';
  readonly prefix?: string;
  readonly clauses: readonly string[];
  readonly unitTag?: string;
  readonly annotation?: string;
  readonly raw: string;
}

const PROSE_LINE_RX =
  /^(?:Note:|Domain\s|BC\s+at\s|Air-breathing\s|Submerged\s|Polarization\s+grid:|Mechanisms\s+tested:|Tested:|Subject\s+to\s|Depleted\s+if\s|Too\s+early\s+if\s|Stabilized\s+if\s|Stratified\s+LHS\s|Linear\s+triangular\s|Outputs:|Find\s+I\s|8-substep\s|At\s+each\s+substep:)/i;

function splitEquationLine(rawLine: string): ParsedFormulaLine {
  const trimmed = rawLine.trim();
  if (!trimmed) {
    return { kind: 'prose', clauses: [], raw: rawLine };
  }

  // Lines that are primarily prose sentences/conditions with embedded math
  if (PROSE_LINE_RX.test(trimmed)) {
    return { kind: 'prose', clauses: [], raw: trimmed };
  }

  let body = trimmed;
  let prefix: string | undefined;

  // Extract leading label prefix like "(1) Substrate:  ..." or "Exact Tafel slope:  ..."
  const prefixMatch = body.match(/^([^=:]{2,56}:)\s{2,}(.+)$/);
  if (prefixMatch) {
    prefix = prefixMatch[1].trim();
    body = prefixMatch[2].trim();
  }

  // Extract trailing parenthetical annotation separated by 2+ spaces: `   (for finite R_ext > 0)`
  let annotation: string | undefined;
  const annotMatch = body.match(/^(.*?)\s{2,}(\([^)]+\))\s*$/);
  if (annotMatch && annotMatch[1].trim().length > 0) {
    body = annotMatch[1].trim();
    annotation = annotMatch[2].trim();
  }

  // Extract trailing unit bracket tag separated by 2+ spaces: `   [Pa]`, `   [m²/s]`, `   [A/m² cathode]`
  let unitTag: string | undefined;
  const unitMatch = body.match(/^(.*?)\s{2,}(\[[^\]]+\])\s*$/);
  if (unitMatch && unitMatch[1].trim().length > 0) {
    body = unitMatch[1].trim();
    unitTag = unitMatch[2].trim();
  }

  // Handle a second trailing annotation if unit tag came after it (e.g. `[Pa]   (Buck/Tetens)`)
  if (!unitTag) {
    const unitBeforeAnnot = body.match(/^(.*?)\s{2,}(\[[^\]]+\])\s*$/);
    if (unitBeforeAnnot && unitBeforeAnnot[1].trim().length > 0) {
      body = unitBeforeAnnot[1].trim();
      unitTag = unitBeforeAnnot[2].trim();
    }
  }

  // Split multiple sibling equations on one line separated by `,   ` or `;   ` (2+ spaces)
  const clauses = body
    .split(/[,;]\s{2,}/)
    .map((c) => c.trim())
    .filter(Boolean);

  // If none of the clauses contain a math relation/operator (`=`, `≤`, `≥`, `/`, `√`, `∫`, `Σ`), treat as prose
  const looksLikeMath = clauses.some((c) => /[=≤≥<>∫Σ√/]/.test(c));
  if (!looksLikeMath) {
    return { kind: 'prose', clauses: [], raw: trimmed };
  }

  return { kind: 'equation', prefix, clauses, unitTag, annotation, raw: trimmed };
}

// ============================================================================
// INLINE MATH FORMATTER (For Symbol Chips, Table Cells, Headings & Annotations)
// ============================================================================

/**
 * Renders inline text with real `<sub>`, `<sup>`, and `√(...)` radicals while
 * strictly preserving prose, unit strings (e.g. `mW/m²`, `Ag/AgCl`), and snake_case code IDs.
 */
export function MathInline({
  text,
  locale,
}: {
  readonly text: string;
  readonly locale?: Locale;
}) {
  if (!text) return null;

  // Fast path: if text has none of _, ^, √, ∫, Σ, or Unicode superscripts/subscripts
  if (!/[_^√∫Σ⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺ᵀ₀₁₂₃₄₅₆₇₈₉]/.test(text)) {
    return <>{text}</>;
  }

  const parts: ReactNode[] = [];
  // Match inline square roots √(...), integrals/sums with limits (∫₀^{L_a}, Σ_{i=1}^{40}), scripted symbols like D_eff,gdl / E°_an / u_{i,j} / (1 − s_w)^2.5, or standalone unicode scripts like 10⁻⁶
  const rx =
    /(√\([^()]+\)|[∫Σ](?:_(?:\{[^}]+\}|[A-Za-z0-9]+)|[₀₁₂₃₄₅₆₇₈₉]+)(?:\^(?:\{[^}]+\}|[A-Za-z0-9]+))?|(?:Δ?[A-Za-zα-ωΑ-Ωφϕ](?:[°'′]|\u0307)*|pH|CE|ASR|OCV|Cov|COD|ChZT|relief)(?:_(?:\{[^}]+\}|Ag\/AgCl|[A-Za-z0-9α-ωΑ-Ωφϕσ]+(?:[,.-][A-Za-z0-9α-ωΑ-Ωφϕσ]+)*))(?:\^(?:\{[^}]+\}|[0-9.+-]+)|[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺ᵀ]+)?|\b\d+(?:\.\d+)?(?:\^(?:\{[^}]+\}|[0-9.+-]+)|[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺ᵀ]+)|(?:\([^()]+\))\^(?:\{[^}]+\}|[0-9.+-]+))/g;

  let lastIdx = 0;
  let match: RegExpExecArray | null = rx.exec(text);
  let k = 0;

  while (match !== null) {
    const start = match.index;
    const raw = match[0];

    // Guard against matching inside snake_case code identifiers (e.g. `fixed_chamber_depth`)
    const prevChar = start > 0 ? text[start - 1] : '';
    const nextChar = start + raw.length < text.length ? text[start + raw.length] : '';
    const isBigOrRoot =
      raw.startsWith('∫') || raw.startsWith('Σ') || raw.startsWith('√') || raw.startsWith('(');
    const isCodeSnake =
      !isBigOrRoot &&
      (/[A-Za-z0-9_-]/.test(prevChar) ||
        nextChar === '_' ||
        (raw.includes('_') && !VALID_SUBSCRIPT_BASE_RX.test(raw.split('_')[0])));

    if (isCodeSnake || INLINE_SLASH_TOKENS.has(raw)) {
      match = rx.exec(text);
      continue;
    }

    if (start > lastIdx) {
      parts.push(<Fragment key={`t-${k++}`}>{text.slice(lastIdx, start)}</Fragment>);
    }

    const ast = parseMathExpression(raw);
    parts.push(
      <span key={`m-${k++}`} className="math-inline-expr">
        {renderMathNode(ast, `in-${k}`, locale)}
      </span>
    );

    lastIdx = start + raw.length;
    match = rx.exec(text);
  }

  if (lastIdx < text.length) {
    parts.push(<Fragment key={`tail-${k}`}>{text.slice(lastIdx)}</Fragment>);
  }

  return <>{parts}</>;
}

// ============================================================================
// DISPLAY FORMULA LINE & BLOCK COMPONENTS
// ============================================================================

export function MathFormulaLine({
  line,
  locale,
}: {
  readonly line: string;
  readonly locale?: Locale;
}) {
  const parsed = splitEquationLine(line);

  if (parsed.kind === 'prose') {
    return (
      <div className="math-formula-prose-line">
        <MathInline text={parsed.raw} locale={locale} />
      </div>
    );
  }

  return (
    <div className="math-formula-line">
      {parsed.prefix && (
        <span className="math-label-prefix">
          <MathInline text={parsed.prefix} locale={locale} />
        </span>
      )}

      <span className="math-clauses">
        {parsed.clauses.map((clause, idx) => {
          const ast = parseMathExpression(clause);
          return (
            <span key={idx} className="math-clause">
              {renderMathNode(ast, `cl-${idx}`, locale)}
            </span>
          );
        })}
      </span>

      {parsed.unitTag && (
        <span className="math-unit-tag">
          <MathInline text={parsed.unitTag} locale={locale} />
        </span>
      )}

      {parsed.annotation && (
        <span className="math-annotation">
          <MathInline text={parsed.annotation} locale={locale} />
        </span>
      )}
    </div>
  );
}

export function MathFormulaBlock({
  lines,
  locale,
  ariaLabel,
}: {
  readonly lines: readonly string[];
  readonly locale?: Locale;
  readonly ariaLabel?: string;
}) {
  return (
    <div className="docs-formula-block math-formula-block" aria-label={ariaLabel}>
      {lines.map((line, i) => (
        <MathFormulaLine key={i} line={line} locale={locale} />
      ))}
    </div>
  );
}
