import { describe, it, expect } from 'vitest';
import { nextWindowSlot, inSendWindow, stateTimezone, e1DueAt, e2DueAt, e3DueAt, bidSlot, buildBatches, jitterMinutes, MAX_JITTER_MINUTES,
  planFollowUp, followUpDeadline, recipientTimezone, areaCodeOf, areaCodeState, companyDomain } from '../bidInvitePlan.js';

const Z = (s) => new Date(s);
const iso = (d) => d.toISOString();
// 2026-11-03 is a Tuesday. US daylight saving time ended on Sunday 2026-11-01 (Chicago = UTC-6 after, UTC-5 before).

describe('send windows (recipient time zone, weekdays, 06:30-08:30 and 16:00-17:30)', () => {
  const CHI = 'America/Chicago';
  it.each([
    ['2026-07-03T11:40:00Z', '2026-07-06T11:30:00Z'], // observed Independence Day
    ['2026-11-26T22:10:00Z', '2026-11-30T12:30:00Z'], // Thanksgiving and Friday
    ['2026-12-24T13:00:00Z', '2026-12-28T12:30:00Z'],
    ['2026-12-31T23:10:00Z', '2027-01-04T12:30:00Z'],
    ['2027-01-01T13:00:00Z', '2027-01-04T12:30:00Z'],
    ['2029-07-04T13:00:00Z', '2029-07-05T11:30:00Z'],
  ])('moves an office closure at %s to the next open morning', (at, next) => {
    expect(inSendWindow(Z(at), CHI)).toBe(false);
    expect(nextWindowSlot(Z(at), CHI)).toEqual(Z(next));
    expect(inSendWindow(Z(next), CHI)).toBe(true);
  });

  it('uses the local date at the UTC day boundary and keeps the contact gap after a delay', () => {
    const tz = 'America/Los_Angeles';
    expect(inSendWindow(Z('2026-12-24T00:15:00Z'), tz)).toBe(true); // Dec 23 locally
    expect(inSendWindow(Z('2026-12-25T00:15:00Z'), tz)).toBe(false);
    expect(bidSlot(Z('2026-12-24T13:00:00Z'), { reserved: [Z('2026-12-28T13:00:00Z')] }))
      .toEqual(Z('2026-12-30T13:00:00Z'));
  });

  it('moves a follow-up due on Christmas to the next open day and respects its expiry', () => {
    const next = planFollowUp({ anchor: '2026-11-27', after: 'e1', sentAt: Z('2026-12-01T13:00:00Z') });
    expect(next.dueAt).toEqual(Z('2026-12-28T12:30:00Z'));
    const expired = planFollowUp({ anchor: '2026-10-16', after: 'e2', sentAt: Z('2026-12-11T13:00:00Z') });
    expect(expired.step).toBeNull();
  });

  it('window edges', () => {
    expect(inSendWindow(Z('2026-11-03T12:29:00Z'), CHI)).toBe(false); // 06:29
    expect(inSendWindow(Z('2026-11-03T12:30:00Z'), CHI)).toBe(true);  // 06:30
    expect(inSendWindow(Z('2026-11-03T14:29:00Z'), CHI)).toBe(true);  // 08:29
    expect(inSendWindow(Z('2026-11-03T14:30:00Z'), CHI)).toBe(false); // 08:30
    expect(inSendWindow(Z('2026-11-03T22:00:00Z'), CHI)).toBe(true);  // 16:00
    expect(inSendWindow(Z('2026-11-03T23:29:00Z'), CHI)).toBe(true);  // 17:29
    expect(inSendWindow(Z('2026-11-03T23:30:00Z'), CHI)).toBe(false); // 17:30
    expect(iso(nextWindowSlot(Z('2026-11-03T12:29:00Z'), CHI))).toBe('2026-11-03T12:30:00.000Z');
    expect(iso(nextWindowSlot(Z('2026-11-03T12:30:00Z'), CHI))).toBe('2026-11-03T12:30:00.000Z');
    expect(iso(nextWindowSlot(Z('2026-11-03T14:30:00Z'), CHI))).toBe('2026-11-03T22:00:00.000Z');
    expect(iso(nextWindowSlot(Z('2026-11-03T23:30:00Z'), CHI))).toBe('2026-11-04T12:30:00.000Z');
  });
  it('Saturday goes to Monday 06:30, Friday evening too', () => {
    expect(iso(nextWindowSlot(Z('2026-11-07T16:00:00Z'), CHI))).toBe('2026-11-09T12:30:00.000Z');
    expect(iso(nextWindowSlot(Z('2026-11-06T23:45:00Z'), CHI))).toBe('2026-11-09T12:30:00.000Z');
    expect(inSendWindow(Z('2026-11-07T13:00:00Z'), CHI)).toBe(false); // Saturday 07:00
  });
  it('DST week: Saturday before the change lands on Monday 06:30 standard time', () => {
    expect(iso(nextWindowSlot(Z('2026-10-31T15:00:00Z'), CHI))).toBe('2026-11-02T12:30:00.000Z');
    expect(iso(nextWindowSlot(Z('2026-10-30T10:00:00Z'), CHI))).toBe('2026-10-30T11:30:00.000Z'); // Friday, still daylight time
  });
  it('uses the recipient zone, not ours', () => {
    const at = Z('2026-11-03T12:00:00Z');
    expect(inSendWindow(at, 'America/New_York')).toBe(true); // 07:00 Eastern
    expect(inSendWindow(at, 'America/Phoenix')).toBe(false); // 05:00 Arizona
    expect(iso(nextWindowSlot(at, 'America/Phoenix'))).toBe('2026-11-03T13:30:00.000Z');
    expect(iso(nextWindowSlot(at, 'America/Los_Angeles'))).toBe('2026-11-03T14:30:00.000Z');
  });
  it('a stable 0-45 minute jitter from the batch id, inside the window', () => {
    const key = 'batch-7';
    const a = nextWindowSlot(Z('2026-11-03T12:00:00Z'), CHI, { jitterKey: key });
    expect(+a).toBe(+nextWindowSlot(Z('2026-11-03T12:00:00Z'), CHI, { jitterKey: key }));
    expect(+a - +Z('2026-11-03T12:30:00Z')).toBe(jitterMinutes(key) * 60000);
    expect(jitterMinutes(key)).toBeLessThanOrEqual(MAX_JITTER_MINUTES);
    expect(inSendWindow(a, CHI)).toBe(true);
  });
  it('time zone from the organization state, Central by default', () => {
    expect(stateTimezone('TX')).toBe('America/Chicago');
    expect(stateTimezone('Texas')).toBe('America/Chicago');
    expect(stateTimezone('fl')).toBe('America/New_York');
    expect(stateTimezone('AZ')).toBe('America/Phoenix');
    expect(stateTimezone('California')).toBe('America/Los_Angeles');
    expect(stateTimezone('New Mexico')).toBe('America/Denver');
    for (const v of [null, '', 'Ontario', 'XX']) expect(stateTimezone(v)).toBe('America/Chicago');
  });
});

describe('when each email is due', () => {
  it('nothing before the bid date: a future bid waits 2 business days after it (Fri -> Tue)', () => {
    expect(iso(e1DueAt({ bidDate: '2026-11-06', firstSeenAt: Z('2026-11-03T15:00:00Z') }))).toBe('2026-11-10T06:00:00.000Z');
    expect(iso(e1DueAt({ bidDate: '2026-11-03', firstSeenAt: Z('2026-11-03T15:00:00Z') }))).toBe('2026-11-05T06:00:00.000Z'); // bid today
  });
  it('bid already passed at upload: due right away (then the next window)', () => {
    const seen = Z('2026-11-03T15:00:00Z');
    expect(iso(e1DueAt({ bidDate: '2026-10-20', firstSeenAt: seen }))).toBe(iso(seen));
    expect(iso(nextWindowSlot(e1DueAt({ bidDate: '2026-10-20', firstSeenAt: seen }), 'America/Chicago'))).toBe('2026-11-03T22:00:00.000Z');
    expect(e1DueAt({ bidDate: null, firstSeenAt: seen })).toBeNull();
  });
  it('Saturday upload of a passed bid goes out Monday 06:30 local', () => {
    const sat = Z('2026-11-07T17:00:00Z');
    expect(iso(nextWindowSlot(e1DueAt({ bidDate: '2026-10-01', firstSeenAt: sat }), 'America/New_York'))).toBe('2026-11-09T11:30:00.000Z');
  });
  it('Email 2 at max(bid + 28 days, Email 1 + 14 days); Email 3 at max(bid + 42, Email 2 + 14)', () => {
    // Fresh bid: the bid anchor wins.
    expect(iso(e2DueAt({ anchor: '2026-11-06', e1SentAt: Z('2026-11-10T13:00:00Z') }))).toBe('2026-12-04T06:00:00.000Z');
    expect(iso(e3DueAt({ anchor: '2026-11-06', e2SentAt: Z('2026-12-04T13:00:00Z') }))).toBe('2026-12-18T13:00:00.000Z');
    // A 50-day-old bid: two weeks after the email before it wins.
    expect(iso(e2DueAt({ anchor: '2026-09-14', e1SentAt: Z('2026-11-03T13:00:00Z') }))).toBe('2026-11-17T13:00:00.000Z');
    expect(iso(e3DueAt({ anchor: '2026-09-14', e2SentAt: Z('2026-11-17T13:00:00Z') }))).toBe('2026-12-01T13:00:00.000Z');
  });
});

describe('48-hour spacing', () => {
  const due = Z('2026-11-10T13:00:00Z');
  it('allows exactly 48 hours and waits the remaining minute at 47:59', () => {
    expect(bidSlot(due, { lastOutboundAt: Z('2026-11-08T13:00:00Z') })).toEqual(due);
    expect(bidSlot(due, { lastOutboundAt: Z('2026-11-08T13:01:00Z') })).toEqual(Z('2026-11-10T13:01:00Z'));
  });
  it('checks later collisions after shifts and skips weekends', () => {
    const reserved = [Z('2026-11-13T14:00:00Z'), Z('2026-11-11T13:00:00Z')];
    expect(bidSlot(due, { reserved })).toEqual(Z('2026-11-16T12:30:00Z'));
    expect(bidSlot(due, { reserved: [Z('2026-11-12T13:00:00Z')] })).toEqual(due);
  });
});

describe('one thread per project', () => {
  const lead = (id, email, bidDate, shortName, customer = false) => ({ leadId: id, email, bidDate, shortName, customer, personId: 'p1' });
  it('six separate bids for one contact, newest first on a tie', () => {
    const leads = [
      lead('a', 'Rodger@GC.test ', '2026-09-10', 'Alpha SWPPP'), lead('b', 'rodger@gc.test', '2026-10-01', 'Bravo SWPPP'),
      lead('c', 'rodger@gc.test', '2026-09-20', 'Charlie SWPPP'), lead('d', 'rodger@gc.test', '2026-10-15', 'Delta SWPPP'),
      lead('e', 'rodger@gc.test', '2026-09-01', 'Echo SWPPP'), lead('f', 'rodger@gc.test', '2026-10-05', 'Fox SWPPP'),
    ];
    const batches = buildBatches(leads);
    expect(batches).toHaveLength(6);
    expect(batches.every(b => b.email === 'rodger@gc.test' && b.names.length === 1 && b.more === 0)).toBe(true);
    expect(batches.map(b => b.leadIds)).toEqual([['d'],['f'],['b'],['c'],['a'],['e']]);
    expect(batches[0].anchor).toBe('2026-10-15');
    expect(batches[0].customer).toBe(false);
  });
  it('a customer match on a duplicate row applies to that project', () => {
    const [b] = buildBatches([lead('a', 'x@gc.test', '2026-10-01', 'A SWPPP'), lead('b', 'x@gc.test', '2026-10-01', 'A SWPPP', true)]);
    expect(b.customer).toBe(true);
  });
  it('the same project from two platforms is named once', () => {
    const [b] = buildBatches([lead('a', 'x@gc.test', '2026-10-01', 'Wharton SWPPP'), lead('b', 'x@gc.test', '2026-10-01', 'Wharton SWPPP')]);
    expect(b.names).toEqual(['Wharton SWPPP']);
    expect(b.leadIds).toEqual(['a', 'b']);
  });
  it('different contacts get their own batch', () => {
    expect(buildBatches([lead('a', 'x@gc.test', '2026-10-01', 'A SWPPP'), lead('b', 'y@gc.test', '2026-10-01', 'B SWPPP')])).toHaveLength(2);
  });
});

describe('go-live review fixes (2026-11-03)', () => {
  const lead = (id, email, bidDate, shortName) => ({ leadId: id, email, bidDate, shortName, personId: 'p1' });
  it('keeps different full titles apart even if the display names match', () => {
    const a = lead('a', 'x@gc.test', '2026-10-05', 'Depot');
    expect(buildBatches([{ ...a, title: 'Depot Phase 1' }, { ...a, leadId: 'b', title: 'Depot Phase 2' }])).toHaveLength(2);
  });
  it('7. Email 2 only by bid + 56 days, Email 3 only by bid + 70 days; otherwise the bid ends', () => {
    const tz = 'America/Chicago';
    expect(followUpDeadline({ anchor: '2026-10-01', step: 'e2', tz }).toISOString()).toBe('2026-11-27T06:00:00.000Z'); // end of Nov 26 (bid + 56)
    expect(followUpDeadline({ anchor: '2026-10-01', step: 'e3', tz }).toISOString()).toBe('2026-12-11T06:00:00.000Z'); // end of Dec 10 (bid + 70)
    // Recent bid: Email 2 about 4 weeks after the bid.
    const fresh = planFollowUp({ anchor: '2026-10-20', after: 'e1', sentAt: new Date('2026-11-03T22:10:00Z'), tz });
    expect(fresh.step).toBe('e2');
    expect(fresh.skipped).toEqual([]);
    expect(+fresh.dueAt).toBeGreaterThanOrEqual(+new Date('2026-11-17T22:10:00Z'));
    // Bid 50 days ago: Email 2 would land at bid + 64, past bid + 56, so it is skipped; Email 3 (bid + 64) still fits.
    expect(planFollowUp({ anchor: '2026-09-14', after: 'e1', sentAt: new Date('2026-11-03T22:10:00Z'), tz })).toMatchObject({ step: 'e3', skipped: ['e2'] });
    // Bid 63 days ago: neither fits. Email 1 only.
    expect(planFollowUp({ anchor: '2026-09-01', after: 'e1', sentAt: new Date('2026-11-03T22:10:00Z'), tz })).toEqual({ step: null, dueAt: null, skipped: ['e2', 'e3'] });
    // After Email 2: Email 3 two weeks later only if that is still by bid + 70.
    expect(planFollowUp({ anchor: '2026-09-10', after: 'e2', sentAt: new Date('2026-11-10T13:00:00Z'), tz })).toMatchObject({ step: null, skipped: ['e3'] });
    expect(planFollowUp({ anchor: '2026-10-01', after: 'e2', sentAt: new Date('2026-10-29T13:00:00Z'), tz }).step).toBe('e3');
  });
  it('9. time zone: the company state, else the contact phone area code, else Central', () => {
    expect(recipientTimezone({ state: 'FL', phones: ['(213) 555-0100'] })).toMatchObject({ tz: 'America/New_York', source: 'state' });
    expect(recipientTimezone({ state: null, phones: ['(213) 555-0100'] })).toMatchObject({ tz: 'America/Los_Angeles', source: 'phone', state: 'CA' });
    expect(recipientTimezone({ state: '', phones: ['+1 602-555-0100'] }).tz).toBe('America/Phoenix');
    expect(recipientTimezone({ phones: ['17135550100'] }).tz).toBe('America/Chicago');
    expect(recipientTimezone({ phones: ['303.555.0100'] }).tz).toBe('America/Denver');
    expect(recipientTimezone({ phones: ['212 555 0100'] }).tz).toBe('America/New_York');
    // El Paso is Mountain time, East Tennessee Eastern.
    expect(recipientTimezone({ phones: ['915-555-0100'] }).tz).toBe('America/Denver');
    expect(recipientTimezone({ phones: ['865-555-0100'] }).tz).toBe('America/New_York');
    // Unknown, Canadian, short or garbage numbers: the next phone, then Central.
    expect(recipientTimezone({ phones: ['416-555-0100', 'n/a', '555-0100', '(404) 555-0100'] })).toMatchObject({ tz: 'America/New_York', areaCode: '404' });
    expect(recipientTimezone({ state: 'Ontario', phones: ['416-555-0100'] })).toEqual({ tz: 'America/Chicago', source: 'default' });
    expect(recipientTimezone()).toEqual({ tz: 'America/Chicago', source: 'default' });
    expect(areaCodeOf('(713) 555-0100 ext 12')).toBeNull();
    expect(areaCodeOf('1 (713) 555-0100')).toBe('713');
    expect(areaCodeState('512-555-0100')).toBe('TX');
  });
  it('5. the company for the one-email-a-day rule: the email domain, never a personal mail domain', () => {
    expect(companyDomain('Rodger@JamesConstruction.com ')).toBe('jamesconstruction.com');
    for (const free of ['bob@gmail.com', 'bob@yahoo.com', 'bob@outlook.com', 'bob@att.net', 'bob@icloud.com']) expect(companyDomain(free)).toBeNull();
    expect(companyDomain('not-an-email')).toBeNull();
  });
});
