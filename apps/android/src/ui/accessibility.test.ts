import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * The parts of the accessibility baseline a screen reader depends on and nobody
 * notices missing by looking: a control with only an icon or a ✕ is announced
 * as nothing at all. Read from the source, because rendering every sheet in
 * every state is not something a test can do.
 */

const root = fileURLToPath(new URL('../..', import.meta.url));
const files = [
  join(root, 'App.tsx'),
  ...readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.tsx'))
    .map((file) => join(root, 'src', file)),
];
const WORDS = /[\p{L}\d]/u;

/** Whether the element's visible text says anything: words, or a value that could be words. */
function hasVisibleName(element: ts.Node): boolean {
  let named = false;
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node) && WORDS.test(node.text)) named = true;
    if (ts.isJsxExpression(node) && node.expression && ts.isJsxElement(node.parent)) {
      const tag = node.parent.openingElement.tagName.getText();
      const { expression } = node;
      const strings = ts.isConditionalExpression(expression)
        ? [expression.whenTrue, expression.whenFalse]
        : [expression];
      const onlySymbols = strings.every(
        (part) => ts.isStringLiteralLike(part) && !WORDS.test(part.text),
      );
      if (tag.endsWith('Text') && !onlySymbols) named = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(element);
  return named;
}

function unnamedControls(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const opening = ts.isJsxElement(node)
      ? node.openingElement
      : ts.isJsxSelfClosingElement(node)
        ? node
        : null;
    if (opening?.tagName.getText() === 'Pressable') {
      const props = opening.attributes.properties.map((prop) => prop.name?.getText());
      const labelled = props.includes('accessibilityLabel') || props.includes('accessible');
      if (!labelled && !hasVisibleName(node)) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart());
        found.push(`${relative(root, file)}:${line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('accessibility baseline', () => {
  it('every control has words to announce, on its face or as a label', () => {
    expect(files.flatMap(unnamedControls)).toEqual([]);
  });

  it('controls come from the shared Pressable, which carries the role', () => {
    const stock = files.filter(
      (file) =>
        !file.endsWith(join('ui', 'Pressable.tsx')) &&
        /import \{[^}]*\bPressable\b[^}]*\} from 'react-native';/.test(readFileSync(file, 'utf8')),
    );
    expect(stock.map((file) => relative(root, file))).toEqual([]);
  });
});
