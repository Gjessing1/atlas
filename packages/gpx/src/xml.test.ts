import { drainSteps } from '@atlas/core';
import { XMLParser } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import { parseGpxSteps } from './parse.js';
import { decodeXmlEntities, parseXmlSteps } from './xml.js';

const arrays = new Set(['trk', 'trkseg', 'trkpt', 'wpt', 'Placemark', 'Folder']);
const read = (xml: string) => drainSteps(parseXmlSteps(xml, { arrays }));

/** The parser this reader replaced, configured as it was: the reference for what files mean. */
const reference = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (name) => arrays.has(name),
});

describe('parseXmlSteps', () => {
  it.each([
    [
      'a GPX with namespaces and extensions',
      `<?xml version="1.0"?>\n<gpx version="1.1" xmlns="u" xmlns:g="v">
        <metadata><name>A &amp; B</name></metadata>
        <trk><name>One</name><trkseg>
          <trkpt lat="1.5" lon="-2"><ele>3</ele><extensions><g:hr>120</g:hr></extensions></trkpt>
          <trkpt lon='3' lat='4'/>
        </trkseg></trk></gpx>`,
    ],
    ['repeated and single elements', '<a><b>1</b><b>2</b><c>3</c><wpt/></a>'],
    ['prefixed elements', '<g:gpx><g:wpt lat="1"><g:name>x</g:name></g:wpt></g:gpx>'],
    ['CDATA beside text', '<a><d>x<![CDATA[<b>&amp;</b>]]>y</d></a>'],
    ['comments holding markup', '<a><!-- <b>1</b> > --><b>2</b></a>'],
    ['a doctype', '<!DOCTYPE kml><kml><a>1</a></kml>'],
    ['mixed text', '<a>x<b/>y</a>'],
    ['attributes with quotes, brackets and spaces', `<a t="x > 'y'" u = '"'>1</a>`],
    ['line breaks inside a tag', '<a\n  k="1"\n  m="2"\n><b\n/></a>'],
    ['a file cut off mid-element', '<a><b>1</b><trk><name>q</name><trkseg><trkpt lat="1">'],
    ['empty and blank elements', '<a><b></b><c> \n </c></a>'],
    ['text that is not XML', 'not xml at all'],
  ])('reads %s as the previous parser did', (_, xml) => {
    const { '?xml': _header, ...expected } = reference.parse(xml) as Record<string, unknown>;
    expect(read(xml)).toEqual(expected);
  });

  it('decodes numeric entities, once', () => {
    expect(decodeXmlEntities('Bod&#248; &#xF8; &amp;lt; &bogus; &#0;')).toBe(
      'Bodø ø &lt; &bogus; &#0;',
    );
  });

  it('ignores a stray closing tag', () => {
    expect(read('<a><b>1</c></b><d>2</d></a>')).toEqual({ a: { b: '1', d: '2' } });
  });

  it('does not expand entities a document defines for itself', () => {
    const xml = '<!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]><gpx><name>&b;</name></gpx>';
    expect(read(xml)).toEqual({ gpx: { name: '&b;' } });
  });

  it('cannot reach the prototype, and refuses endless nesting', () => {
    read('<__proto__><polluted>1</polluted></__proto__>');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(() => read('<a>'.repeat(5000))).toThrow(/nested too deeply/);
  });

  it('stays fast on input made to be slow', () => {
    const started = performance.now();
    read('<a k="'.repeat(20_000) + '>');
    read('<a><!--'.repeat(50_000));
    drainSteps(parseGpxSteps('<gpx>' + '<extensions><b>'.repeat(90)));
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
