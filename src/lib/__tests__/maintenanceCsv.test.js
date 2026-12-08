import { describe, expect, it } from 'vitest';
import { parseMaintenanceCsv } from '../maintenanceCsv.js';

describe('maintenance CSV', () => {
  it('keeps quoted commas, escaped quotes and line breaks in a field', () => {
    expect(parseMaintenanceCsv('\uFEFFunit_code,location\r\nAC01,"Lantai 1, ruang ""A""\nbarat"\r\n')).toEqual([
      ['unit_code', 'location'], ['AC01', 'Lantai 1, ruang "A"\nbarat'],
    ]);
  });
  it('rejects malformed quotes instead of shifting columns', () => {
    expect(() => parseMaintenanceCsv('a,b\n1,"broken')).toThrow();
    expect(() => parseMaintenanceCsv('a,b\n1,"done"x')).toThrow();
  });
});
