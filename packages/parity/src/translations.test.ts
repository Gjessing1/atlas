import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DICTIONARY = 'packages/core/src/i18n/nb.ts';

/** `apps/android` is not in the docker build context, so it is checked only where it exists. */
const hasAndroid = existsSync(join(repoRoot, 'apps/android/src'));

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return /^(dist|node_modules|i18n)$/.test(entry.name) ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$|\.d\.ts$/.test(entry.name) ? [path] : [];
  });
}

const parse = (path: string) =>
  ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

const appRoots = ['apps/web/src', 'apps/android/src'];
const roots = [
  ...appRoots,
  'backend/src',
  ...readdirSync(join(repoRoot, 'packages'))
    .filter((name) => name !== 'parity')
    .map((name) => `packages/${name}/src`),
];

/** The server writes English for the app to translate, and the drive log is a report for support. */
const ENGLISH_ONLY = /\/backend\/src\/|\/navlog\.ts$/;

/** The dictionary read as source, so this package needs no dependency on the one it checks. */
function dictionary(): Map<string, string> {
  const entries = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && ts.isStringLiteralLike(node.initializer)) {
      const key = node.name;
      if (ts.isIdentifier(key) || ts.isStringLiteralLike(key))
        entries.set(key.text, node.initializer.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(join(repoRoot, DICTIONARY)));
  return entries;
}

const SPOKEN_ATTRIBUTES = new Set([
  'title',
  'aria-label',
  'accessibilityLabel',
  'accessibilityHint',
  'placeholder',
  'alt',
  'label',
]);

/** Names and units, the same in both languages. */
const SAME_IN_BOTH = new Set(
  'https://www.inatur.no/jakt/…|Wikimedia Commons|Wikipedia|OpenStreetMap ↗|MET Norway · Kystverket · Kartverket|· NORAD|Garmin ·|AB 12345|hPa|Atlas|OpenStreetMap|Garmin|Garmin Connect|km/h|km|kn|nm|min|OK|SOG|COG|ETA|GPX|GeoJSON|KML|MOB|px|kr|kg|XTE|DTW|m/s|English|Norsk'.split(
    '|',
  ),
);
const isWords = (text: string) => /[A-Za-z]{2,}/.test(text) && !SAME_IN_BOTH.has(text.trim());

interface Scan {
  /** Every text handed to `tr`/`trn`, and where. */
  used: Map<string, string>;
  /** Every string written in the sources: what an entry must match to be in use. */
  strings: Set<string>;
  /** Readable text in an app that never went through `tr`. */
  bare: string[];
  /** Row headings: written in English where the row is made, translated where the card is. */
  headings: Map<string, string>;
  /** `tr(...)` given something other than a fixed text, which no dictionary can answer. */
  dynamic: string[];
}

const isTr = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) &&
  ts.isIdentifier(node.expression) &&
  /^trn?$/.test(node.expression.text);

function scan(): Scan {
  const result: Scan = {
    used: new Map(),
    strings: new Set(),
    bare: [],
    headings: new Map(),
    dynamic: [],
  };
  for (const root of roots) {
    const isApp = appRoots.includes(root);
    for (const path of sourceFiles(join(repoRoot, root))) {
      const file = parse(path);
      const where = (node: ts.Node) =>
        `${relative(repoRoot, path)}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
      const take = (node: ts.Expression | undefined): void => {
        if (!node) return;
        if (ts.isStringLiteralLike(node)) result.used.set(node.text, where(node));
        else if (ts.isConditionalExpression(node)) {
          take(node.whenTrue);
          take(node.whenFalse);
        } else result.dynamic.push(`${where(node)} ${node.getText().slice(0, 60)}`);
      };
      const visit = (node: ts.Node): void => {
        if (ts.isStringLiteralLike(node) || ts.isBinaryExpression(node)) {
          const text = joined(node);
          if (text !== null) result.strings.add(text);
        }
        if (ts.isPropertyName(node) && ts.isIdentifier(node)) result.strings.add(node.text);
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
          if (node.expression.text === 'tr') take(node.arguments[0]);
          if (node.expression.text === 'trn') {
            take(node.arguments[1]);
            take(node.arguments[2]);
          }
        }
        if (
          ts.isBinaryExpression(node) &&
          node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          ts.isElementAccessExpression(node.left) &&
          /^(rows|properties)$/.test(node.left.expression.getText()) &&
          ts.isStringLiteral(node.left.argumentExpression) &&
          /^[A-Z]/.test(node.left.argumentExpression.text)
        ) {
          result.headings.set(node.left.argumentExpression.text, where(node));
        }
        // `{ side: left ? 'left' : 'right' }`, or one branch translated and the other not.
        const bareWord = (part: ts.Node) => {
          if (ts.isStringLiteralLike(part) && isWords(part.text)) {
            result.bare.push(`${where(part)} ${part.text.slice(0, 60)}`);
          }
        };
        if (isTr(node)) {
          for (const params of node.arguments.filter(ts.isObjectLiteralExpression)) {
            for (const { initializer } of params.properties.filter(ts.isPropertyAssignment)) {
              bareWord(initializer);
              if (ts.isConditionalExpression(initializer)) {
                bareWord(initializer.whenTrue);
                bareWord(initializer.whenFalse);
              }
            }
          }
        }
        if (ts.isConditionalExpression(node)) {
          if (isTr(node.whenTrue)) bareWord(node.whenFalse);
          if (isTr(node.whenFalse)) bareWord(node.whenTrue);
          // A plural made by adding an s.
          if (
            !ENGLISH_ONLY.test(path) &&
            /^'e?s'$/.test(node.whenFalse.getText()) &&
            node.whenTrue.getText() === "''"
          ) {
            result.bare.push(`${where(node)} ${node.getText()}`);
          }
        }
        if (isApp && ts.isJsxText(node) && isWords(node.text)) {
          result.bare.push(`${where(node)} ${node.text.trim().slice(0, 60)}`);
        }
        if (
          isApp &&
          ts.isJsxAttribute(node) &&
          SPOKEN_ATTRIBUTES.has(node.name.getText()) &&
          node.initializer &&
          ts.isStringLiteral(node.initializer) &&
          isWords(node.initializer.text)
        ) {
          result.bare.push(`${where(node)} ${node.initializer.text.slice(0, 60)}`);
        }
        ts.forEachChild(node, visit);
      };
      visit(file);
    }
  }
  return result;
}

/** `'a' + 'b'` is one text to the reader, and long ones are written that way. */
function joined(node: ts.Expression): string | null {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isParenthesizedExpression(node)) return joined(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = joined(node.left);
    const right = joined(node.right);
    return left === null || right === null ? null : left + right;
  }
  return null;
}

const nb = dictionary();
const found = scan();
const placeholders = (text: string) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort().join(' ');

describe('Norwegian texts', () => {
  it('has every text the code shows', () => {
    const missing = [...found.used].filter(([text]) => !nb.has(text));
    expect(missing.map(([text, where]) => `${where} ${text}`)).toEqual([]);
  });

  it('has every heading of a tapped place', () => {
    const names = new Set(['Regobs', 'Varsom', 'VHF']);
    const missing = [...found.headings].filter(([text]) => !nb.has(text) && !names.has(text));
    expect(missing.map(([text, where]) => `${where} ${text}`)).toEqual([]);
  });

  it('is only ever asked for fixed texts', () => {
    // The one place a caller passes the text on: the action a failed save names.
    expect(found.dynamic.filter((line) => !line.includes('useUserData.ts'))).toEqual([]);
  });

  it('keeps the same placeholders on both sides', () => {
    const wrong = [...nb].filter(([en, no]) => placeholders(en) !== placeholders(no));
    expect(wrong).toEqual([]);
  });

  it('has no leftover entries', () => {
    if (!hasAndroid) return;
    // Species captions are put together by the server; the backend's own test holds those.
    const leftover = [...nb.keys()].filter(
      (text) => !found.strings.has(text) && !/ weigh heaviest\./.test(text),
    );
    expect(leftover).toEqual([]);
  });

  it('leaves no English standing bare in either app', () => {
    expect(found.bare).toEqual([]);
  });
});
