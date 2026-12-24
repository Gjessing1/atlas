import { tr } from '@atlas/core';
import type { Steps } from '@atlas/core';

/**
 * An XML reader that can pause. A 24 MB activity is one uninterruptible call to an ordinary
 * parser (seconds on a phone), so this one is a generator and yields as it scans.
 *
 * It covers what track files use: elements, attributes, text, CDATA, comments, processing
 * instructions and the standard entities. Like the parser it replaced it is lenient: a file cut
 * off mid-write still gives back the elements that arrived.
 */
export type XmlNode = { [key: string]: XmlValue };
/** An element with only text is that text; a repeated element is an array. */
export type XmlValue = string | XmlNode | XmlValue[];

export interface XmlOptions {
  /** Elements that are always arrays, even when there is one. Names without prefix. */
  arrays: ReadonlySet<string>;
  /** Elements whose contents are not wanted, and are skipped without being built. */
  skip?: ReadonlySet<string>;
}

/** Characters scanned between pauses. */
const YIELD_CHARS = 16_384;
/** Real files nest under ten deep; the KML reader recurses, so depth must have an end. */
const MAX_DEPTH = 200;

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export function decodeXmlEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (whole, hex, dec, name) => {
    if (name !== undefined) return ENTITIES[name as string] ?? whole;
    const code = hex !== undefined ? parseInt(hex as string, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const localName = (name: string): string => {
  const local = name.slice(name.indexOf(':') + 1);
  // Never a real tag, and assigning it would replace the node's prototype.
  return local === '__proto__' ? '#proto' : local;
};

const ATTRIBUTE = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function readAttributes(source: string): XmlNode | null {
  let node: XmlNode | null = null;
  ATTRIBUTE.lastIndex = 0;
  for (let m = ATTRIBUTE.exec(source); m; m = ATTRIBUTE.exec(source)) {
    if (m[1]!.startsWith('xmlns')) continue;
    node ??= {};
    node[`@_${localName(m[1]!)}`] = decodeXmlEntities((m[2] ?? m[3])!.trim());
  }
  return node;
}

/** How far past its `<` a tag may run before a missing quote is assumed. */
const MAX_TAG_CHARS = 1_000_000;

/** The `>` that ends the tag whose name starts at `from`, ignoring any inside a quoted value. */
function tagEnd(xml: string, from: number): number {
  const first = xml.indexOf('>', from);
  if (first === -1) return -1;
  const head = xml.slice(from, first);
  if (!head.includes('"') && !head.includes("'")) return first;
  let quote = 0;
  const limit = Math.min(xml.length, from + MAX_TAG_CHARS);
  for (let i = from; i < limit; i++) {
    const c = xml.charCodeAt(i);
    if (quote) {
      if (c === quote) quote = 0;
    } else if (c === 34 || c === 39) quote = c;
    else if (c === 62) return i;
  }
  return first;
}

interface Frame {
  name: string;
  node: XmlNode | null;
  text: string;
}

export function* parseXmlSteps(xml: string, options: XmlOptions): Steps<XmlNode> {
  const { arrays } = options;
  let { skip } = options;
  const root: XmlNode = {};
  const stack: Frame[] = [{ name: '', node: root, text: '' }];
  let top = stack[0]!;

  const attach = (parent: Frame, name: string, value: XmlValue): void => {
    const node = (parent.node ??= {});
    const existing = node[name];
    if (existing === undefined) node[name] = arrays.has(name) ? [value] : value;
    else if (Array.isArray(existing)) existing.push(value);
    else node[name] = [existing, value];
  };
  const close = (): void => {
    const { name, node, text } = stack.pop()!;
    top = stack[stack.length - 1]!;
    const trimmed = text.trim();
    if (node && trimmed) node['#text'] = trimmed;
    attach(top, name, node ?? trimmed);
  };

  const length = xml.length;
  let at = 0;
  let pauseAt = YIELD_CHARS;
  while (at < length) {
    if (at >= pauseAt) {
      pauseAt = at + YIELD_CHARS;
      yield at / length;
    }
    const open = xml.indexOf('<', at);
    const textEnd = open === -1 ? length : open;
    if (textEnd > at && stack.length > 1) {
      const text = xml.slice(at, textEnd);
      // The whitespace between elements is most of the text nodes in a file.
      if (top.text || text.trim()) top.text += decodeXmlEntities(text);
    }
    if (open === -1) break;

    const next = xml.charCodeAt(open + 1);
    if (next === 33 /* ! */) {
      if (xml.startsWith('<!--', open)) {
        const end = xml.indexOf('-->', open + 4);
        at = end === -1 ? length : end + 3;
      } else if (xml.startsWith('<![CDATA[', open)) {
        const end = xml.indexOf(']]>', open + 9);
        if (stack.length > 1) top.text += xml.slice(open + 9, end === -1 ? length : end);
        at = end === -1 ? length : end + 3;
      } else {
        // A doctype. Its own entity definitions are deliberately not honoured.
        const end = xml.indexOf('>', open);
        const subset = xml.indexOf('[', open);
        const close = subset !== -1 && subset < end ? xml.indexOf(']>', subset) + 1 : end;
        at = close <= 0 ? length : close + 1;
      }
      continue;
    }
    if (next === 63 /* ? */) {
      const end = xml.indexOf('?>', open);
      at = end === -1 ? length : end + 2;
      continue;
    }
    if (next === 47 /* / */) {
      const end = xml.indexOf('>', open);
      const name = localName(xml.slice(open + 2, end === -1 ? length : end).trim());
      // Close back to the element this tag names; a stray end tag closes nothing.
      let depth = stack.length - 1;
      while (depth > 0 && stack[depth]!.name !== name) depth--;
      if (depth > 0) while (stack.length > depth) close();
      at = end === -1 ? length : end + 1;
      continue;
    }

    const end = tagEnd(xml, open + 1);
    if (end === -1) break;
    const selfClosing = xml.charCodeAt(end - 1) === 47;
    const tag = xml.slice(open + 1, selfClosing ? end - 1 : end);
    const space = tag.search(/\s/);
    const rawName = space === -1 ? tag : tag.slice(0, space);
    const name = localName(rawName);
    at = end + 1;
    if (skip?.has(name)) {
      if (selfClosing) continue;
      const closing = xml.indexOf(`</${rawName}>`, at);
      if (closing !== -1) {
        at = closing + rawName.length + 3;
        continue;
      }
      // Never closed (a cut-off file): read the rest normally rather than searching again.
      skip = undefined;
    }
    if (stack.length > MAX_DEPTH) throw new Error(tr('The file is nested too deeply to read'));
    top = { name, node: space === -1 ? null : readAttributes(tag.slice(space)), text: '' };
    stack.push(top);
    if (selfClosing) close();
  }
  while (stack.length > 1) close();
  return root;
}
