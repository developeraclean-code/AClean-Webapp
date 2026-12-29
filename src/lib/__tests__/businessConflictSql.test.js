import { describe, expect, it } from 'vitest';
import { findRetryingBusinessErrors } from '../../../scripts/lib/business-conflict-sql.mjs';

describe('migration guard against infinite PostgREST business retries', () => {
  it.each([
    "RAISE EXCEPTION 'stale' USING ERRCODE='40001';",
    "raise exception 'stale' using errcode = 'serialization_failure';",
    "RAISE SQLSTATE '40001' USING MESSAGE='stale';",
    "RAISE serialization_failure USING MESSAGE='stale';",
  ])('rejects an explicitly raised serialization conflict: %s', sql => {
    expect(findRetryingBusinessErrors(`CREATE FUNCTION f() RETURNS void AS $$\nBEGIN ${sql} END $$ LANGUAGE plpgsql;`)).toEqual([{ line: 2 }]);
  });
  it('accepts PT409, true serialization handlers and commented historical examples', () => {
    expect(findRetryingBusinessErrors(`-- ERRCODE='40001' was unsafe
      /* RAISE SQLSTATE '40001'; */
      RAISE EXCEPTION 'stale' USING ERRCODE='PT409';
      EXCEPTION WHEN serialization_failure THEN RAISE;
      EXCEPTION WHEN SQLSTATE '40001' THEN RAISE;`)).toEqual([]);
  });
  it('keeps quoted comment markers and reports the correct line', () => {
    expect(findRetryingBusinessErrors("RAISE EXCEPTION 'stale -- input /* text */'\n USING ERRCODE='40001';")).toEqual([{ line: 2 }]);
  });
});
