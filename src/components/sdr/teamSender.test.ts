import { expect, it } from 'vitest';
import { isTeamSender } from './teamSender';
it('recognises teammates on either company domain', () => {
  expect(isTeamSender('Terry Harris <th@proswppp.com>')).toBe(true);
  expect(isTeamSender('dc@proswppp.co')).toBe(true);
  expect(isTeamSender('"Pro SWPPP" <TH@ProSWPPP.com>')).toBe(true);
});
it('treats buyers and look-alike domains as outside senders', () => {
  expect(isTeamSender('Nate <nater@krccontractors.com>')).toBe(false);
  expect(isTeamSender('x@notproswppp.com')).toBe(false);
  expect(isTeamSender('x@proswppp.com.evil.test')).toBe(false);
  expect(isTeamSender(null)).toBe(false);
});
