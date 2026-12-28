import * as fs from 'fs';
import * as path from 'path';
import { EvtxFile } from '../src/evtx/EvtxFile';

/**
 * Compares the EventData of every record with what Windows itself exported for the same log.
 * The golden digests only notice that output changed; this checks that the values are right.
 */

const fixturesDir = path.join(__dirname, 'fixtures');

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const unescape = (s: string) =>
  s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(+dec) : ENTITIES[name] ?? all);

const recordId = (xml: string) => /<EventRecordID>\s*(\d+)/.exec(xml)?.[1];

/** Known differences in notation, not in value: hex or decimal, GUID case, sub-millisecond digits, spacing. */
function normalise(value: string): string {
  const v = unescape(value).replace(/\s+/g, ' ').trim();
  if (/^0x[0-9a-f]+$/i.test(v)) return BigInt(v).toString();
  if (/^\{[0-9a-f-]{36}\}$/i.test(v)) return v.toLowerCase();
  return v.replace(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3})\d*Z$/, '$1Z');
}

function eventData(xml: string): Array<[name: string, value: string]> | null {
  const body = /<EventData[^>]*>([\s\S]*?)<\/EventData>/.exec(xml)?.[1];
  if (body === undefined) return null;
  return [...body.matchAll(/<Data(?:\s+Name=(['"])(.*?)\1)?\s*(?:\/>|>([\s\S]*?)<\/Data>)/g)]
    .map((m) => [m[2] ?? '', m[3] ?? '']);
}

describe('EventData agrees with the Windows XML export', () => {
  jest.setTimeout(120000);

  it.each([['System', 1247], ['Application', 366], ['Security', 1715]])('%s.evtx', (name, total) => {
    const exported = new Map(
      [...fs.readFileSync(path.join(fixturesDir, `${name}.xml`), 'utf8').matchAll(/<Event[ >][\s\S]*?<\/Event>/g)]
        .map((m) => [recordId(m[0]), m[0]]),
    );
    expect(exported.size).toBe(total);

    const differences: string[] = [];
    let records = 0;
    for (const record of EvtxFile.openSync(path.join(fixturesDir, `${name}.evtx`)).records()) {
      records++;
      const xml = record.renderXml();
      const id = recordId(xml);
      const ours = eventData(xml);
      let theirs = eventData(exported.get(id) ?? '');
      // Windows writes a list of unnamed strings as separate elements; we join them into one.
      if (ours && theirs && ours.length === 1 && ours[0][0] === '' && theirs.length !== 1) {
        theirs = [['', theirs.map(([, v]) => v).join(', ')]];
      }
      const [a, b] = [ours, theirs].map((d) => JSON.stringify(d?.map(([n, v]) => [n, normalise(v)]) ?? null));
      if (a !== b) differences.push(`record ${id}:\n  ours    ${a}\n  Windows ${b}`);
    }
    expect(records).toBe(total);
    expect(differences).toEqual([]);
  });
});
