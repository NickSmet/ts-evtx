import { BinaryReader } from '../src/binary/BinaryReader';
import { VariantType } from '../src/evtx/enums';
import { VariantValueParser } from '../src/evtx/VariantValueParser';

/**
 * Substitution values are packed back to back, each with a declared size. Whatever one value
 * looks like, the next one has to be read from where the declared size says it starts.
 */

type Decl = [type: VariantType, size: number];

function parseAll(bytes: number[], decls: Decl[]) {
  const reader = new BinaryReader(Uint8Array.from(bytes));
  const parser = new VariantValueParser(reader);
  const values = decls.map(([type, size]) => parser.parse(type, size).value);
  return { values, position: reader.tell() };
}

const utf16 = (s: string): number[] => [...Buffer.from(s, 'utf16le')];
const MARKER = [0x34, 0x12];
const NEXT: Decl = [VariantType.UnsignedWord, 2];

describe('Boolean substitutions', () => {
  it('reads a 4-byte Boolean without shifting the fields after it (#4)', () => {
    const ip = utf16('93.184.216.34');
    const { values, position } = parseAll(
      [1, 0, 0, 0, 0, 0, 0, 0, ...ip, 80, 0],
      [[VariantType.Boolean, 4], [VariantType.Boolean, 4], [VariantType.WString, ip.length], NEXT],
    );
    expect(values).toEqual([true, false, '93.184.216.34', 80]);
    expect(position).toBe(8 + ip.length + 2);
  });

  it('looks at all four bytes', () => {
    expect(parseAll([0, 1, 0, 0], [[VariantType.Boolean, 4]]).values).toEqual([true]);
  });

  it('still reads a 1-byte Boolean', () => {
    expect(parseAll([1, 0, ...MARKER], [[VariantType.Boolean, 1], [VariantType.Boolean, 1], NEXT]).values)
      .toEqual([true, false, 0x1234]);
  });
});

describe('SizeT substitutions', () => {
  it('reads 4 and 8 byte values in full', () => {
    const { values } = parseAll(
      [0x44, 0x33, 0x22, 0x11, 0x88, 0x77, 0x66, 0x55, 0x44, 0x33, 0x22, 0x11, ...MARKER],
      [[VariantType.Size, 4], [VariantType.Size, 8], NEXT],
    );
    expect(values).toEqual([0x11223344, 0x1122334455667788n, 0x1234]);
  });
});

describe('a declared size that does not fit the type', () => {
  it('skips the rest of a value that is larger than its type', () => {
    expect(parseAll([7, 0, 0, 0, 0xff, 0xff, ...MARKER], [[VariantType.UnsignedDWord, 6], NEXT]).values)
      .toEqual([7, 0x1234]);
  });

  it.each([
    ['UnsignedDWord', VariantType.UnsignedDWord, 2],
    ['FileTime', VariantType.FileTime, 4],
    ['Guid', VariantType.Guid, 8],
    ['Boolean', VariantType.Boolean, 0],
  ])('returns null rather than bytes of the next value: %s', (_name, type, size) => {
    const bytes = [...new Array(size).fill(1), ...MARKER, ...new Array(32).fill(0xee)];
    expect(parseAll(bytes, [[type, size], NEXT]).values).toEqual([null, 0x1234]);
  });
});

describe('a value cut off by the end of the data', () => {
  it.each([
    ['Boolean', VariantType.Boolean, 4],
    ['UnsignedDWord', VariantType.UnsignedDWord, 4],
    ['WString', VariantType.WString, 20],
  ])('is null and keeps the values before it: %s', (_name, type, size) => {
    const { values, position } = parseAll([...MARKER, 1, 0], [NEXT, [type, size]]);
    expect(values).toEqual([0x1234, null]);
    expect(position).toBe(4);
  });
});

describe('SYSTEMTIME substitutions', () => {
  it('are read as UTC whatever the local time zone is', () => {
    expect(new Date(2025, 5, 3).getTimezoneOffset()).not.toBe(0); // set in jest.config.cjs
    const fields = [2025, 6, 2, 3, 1, 42, 15, 7]; // the third one is the day of the week
    const bytes = fields.flatMap((v) => [v & 0xff, v >> 8]);
    const [value] = parseAll(bytes, [[VariantType.SystemTime, 16]]).values;
    expect((value as Date).toISOString()).toBe('2025-06-03T01:42:15.007Z');
  });
});
