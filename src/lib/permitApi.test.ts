import { it, expect } from 'vitest';
import { permitDataDate } from './permitApi';
it('formats the permit data date in Chicago time and ignores missing dates', () => {
  expect(permitDataDate('2026-06-23T18:00:00Z')).toBe('Jun 23');
  expect(permitDataDate('2026-06-24T03:00:00Z')).toBe('Jun 23');
  expect(permitDataDate(null)).toBeNull();
  expect(permitDataDate('not a date')).toBeNull();
});
