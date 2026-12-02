import { expect, it } from 'vitest';
import { tokenExpired } from './sdrApi';
const tok = (payload: object) => `h.${btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.s`;
const now = Date.parse('2026-12-02T12:00:00Z');
it('treats a token past its expiry as signed out', () => {
  expect(tokenExpired(tok({ sub: 'u', exp: now / 1000 - 3600 }), now)).toBe(true);
  expect(tokenExpired(tok({ sub: 'u', exp: now / 1000 + 10 }), now)).toBe(true);
});
it('keeps a live token', () => {
  expect(tokenExpired(tok({ sub: 'u', exp: now / 1000 + 3600 }), now)).toBe(false);
  expect(tokenExpired(tok({ sub: 'u' }), now)).toBe(false);
});
it('treats an unreadable token as signed out', () => {
  expect(tokenExpired('garbage', now)).toBe(true);
  expect(tokenExpired('a.%%%.b', now)).toBe(true);
});
