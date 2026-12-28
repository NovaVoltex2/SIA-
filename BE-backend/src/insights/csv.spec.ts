import { csvCell, toCsv } from './csv.js';

describe('csvCell', () => {
  it('leaves plain values alone', () => {
    expect(csvCell('housing')).toBe('housing');
    expect(csvCell(12)).toBe('12');
    expect(csvCell(-3)).toBe('-3');
    expect(csvCell(true)).toBe('true');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(new Date('2026-12-01T00:00:00Z'))).toBe('2026-12-01T00:00:00.000Z');
  });

  it('quotes commas, quotes, line breaks and edge spaces, doubling quotes', () => {
    expect(csvCell('Legal, Clinic')).toBe('"Legal, Clinic"');
    expect(csvCell('The "Best" Clinic')).toBe('"The ""Best"" Clinic"');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell('cr\rlf')).toBe('"cr\rlf"');
    expect(csvCell(' padded')).toBe('" padded"');
  });

  it('defuses text a spreadsheet would run as a formula', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
  });
});

describe('toCsv', () => {
  it('writes a BOM, the header and rows with CRLF line endings', () => {
    expect(toCsv(['a', 'b'], [[1, 'x,y'], [null, 'z']])).toBe('﻿a,b\r\n1,"x,y"\r\n,z\r\n');
  });
});
