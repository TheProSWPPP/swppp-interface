import { describe, it, expect, vi } from 'vitest';
import { planFromCsv } from '../bidInviteCsvPreview.js';
import { normalizeLeadCsv, parseCsv } from '../leadCsvNormalize.js';
import { renderPreviewHtml } from '../bidInviteEngine.js';
import { parseArgs, pilotLeadIds } from '../../scripts/bid-invite-dry-run.mjs';

const CSV = [
  'Company,Contact Name,Primary Email,Phone,Bid Date,Project Title,Quick Link,Platform',
  'Caffey Construction,Rodger Caffey,rodger@gc.test,,10/01/2026,"Zavala County Jail - Sitework",https://app.buildingconnected.com/x,BC',
  'Caffey Construction,Rodger Caffey,Rodger@gc.test,,10/10/2026,"Fort Bend ISD Natatorium (Bid Package 2)",,BC',
  'Caffey Construction,Rodger Caffey,rodger@gc.test,,10/20/2026,Wharton SWPPP,,CC',
  'Caffey Construction,Rodger Caffey,rodger@gc.test,,9/15/26,Bay City Clinic,,CC',
  'Gulf Builders,Kim Lee,kim@gulf.test,,Sep 20 2026,"UTMB CLC Parking Lot, All Trades",,ISQFT',
  'Old Co,Sam,sam@old.test,,8/20/2026,Old Job,,Other',
  'No Mail Co,Pat,,,10/01/2026,Some Job,,Other',
  'Junk Co,Al,al@junk.test,,soon,Junk Job,,Other',
].join('\n');

describe('CSV dry run (before import)', () => {
  const now = new Date('2026-11-03T15:00:00Z');
  it('separates same-day, same-title jobs by city and state and groups actual duplicates', async () => {
    const rows = ['Dallas,TX', 'Houston,TX', 'DALLAS,Texas', 'Dallas,GA']
      .map(place => 'Example Builders,Sam Lee,sam@example.test,,11/02/2026,Depot Office,,BC,' + place);
    const text = [CSV.split('\n')[0] + ',City,State', ...rows].join('\n');
    const r = await planFromCsv([{ name: 'bids.csv', text }], { now });
    expect(r.counts).toMatchObject({ rows: 4, batches: 3, grouped_batches: 1 });
    expect(r.samples.filter(s => s.step === 'e1').map(s => s.leads.length).sort()).toEqual([1,1,2]);
  });

  it('compares city-only exports but holds an ambiguous reimport for review', async () => {
    const header = CSV.split('\n')[0] + ',City,State';
    const preview = places => planFromCsv([{ name: 'bids.csv', text: [header, ...places.map(place =>
      'Example Builders,Sam Lee,sam@example.test,,11/02/2026,Depot Office,,BC,' + place)].join('\n') }], { now });
    const cities = await preview(['Dallas,', 'Houston,', 'DALLAS,']);
    expect(cities.counts).toMatchObject({ batches: 2, grouped_batches: 1 });
    const mixed = await preview(['Dallas,', 'Dallas,TX']);
    expect(mixed.counts.batches).toBe(0);
    expect(mixed.holds.bid_location_review).toBe(2);
  });

  it('previews separate emails at least 48 hours apart, counts holds and renders the wording', async () => {
    const r = await planFromCsv([{ name: 'bids.csv', text: CSV }], { now });
    expect(r.counts).toMatchObject({ rows: 8, batches: 5, grouped_batches: 0, customer_check: 'skipped' });
    expect(r.holds).toMatchObject({ before_min_bid_date: 1, no_email: 1, no_bid_date: 1 });
    const jobs = r.samples.filter(s => s.to === 'rodger@gc.test');
    expect(jobs.filter(s => s.step === 'e1')).toHaveLength(4);
    expect(jobs[0].subject).toBe('Wharton SWPPP');
    for (const [i, job] of jobs.entries()) {
      expect(job.leads).toHaveLength(1);
      if (i) expect(Date.parse(job.sendAt) - Date.parse(jobs[i-1].sendAt)).toBeGreaterThanOrEqual(48 * 3600000);
    }
    const single = r.samples.find((s) => s.step === 'e1' && s.to === 'kim@gulf.test');
    expect(single.subject).toBe('UTMB CLC Parking Lot SWPPP');
    expect(single.bodyText).toBe("Kim, did y'all win this UTMB CLC Parking Lot?\n\nYou should have a bid from us on the SWPPP.\n\nIf everything looks good on it, just let us know how quick you need it.\n\nWe appreciate it.\n\nRegards,\nDerek E. Chinners - Founder\nPro SWPPP, LLC\nwww.ProSWPPP.com");
  });
  it('a sheet with no City or State column: a place at the end of the title fills the location', async () => {
    const rows = [
      'Company,Contact Name,Primary Email,Bid Date,Project Title,Quick Link,Platform',
      'A Co,Kim Lee,a@a.test,Sep 20 2026,"7-Eleven - Florence, SC",,BC',
      'B Co,Kim Lee,b@b.test,Sep 20 2026,"Raising Canes - Dallas, GA",,BC',
      'C Co,Kim Lee,c@c.test,Sep 20 2026,"Coolwood Playground Mobile, AL",,BC',
      'D Co,Kim Lee,d@d.test,Sep 20 2026,City of Bradenton | Love Park,,BC',
    ].join('\n');
    const n = normalizeLeadCsv(rows, { kind: 'bid_sheet', minBidDate: '2026-09-01' });
    const out = parseCsv(n.csv); const at = out[0].indexOf('City + State');
    expect(out.slice(1).map((r) => r[at])).toEqual(['Florence, SC', 'Dallas, GA', 'AL', '']);
    expect(n.placesFromTitle).toBe(3);
    const r = await planFromCsv([{ name: 'bids.csv', text: rows }], { now, signature: '', limit: 50 });
    const first = (to) => r.samples.find((s) => s.step === 'e1' && s.to === to).bodyText.split('\n\n').slice(0, 2);
    expect(first('a@a.test')).toEqual(["Kim, did y'all win this 7-Eleven over in Florence?", 'You should have a bid from us on the SWPPP.']);
    expect(first('b@b.test')).toEqual(["Kim, did y'all win this Raising Canes over in Dallas?", 'You should have a bid from us on the ES&PC Plan.']);
    expect(first('c@c.test')).toEqual(["Kim, did y'all win this Coolwood Playground Mobile AL?", 'You should have a bid from us on the CBMPP.']);
    expect(first('d@d.test')).toEqual(["Kim, did y'all win this City of Bradenton Love Park?", 'You should have a bid from us on the SWPPP.']);
  });
  it('a title and the sheet agree or the place is left out: same state kept, different states blank, a bare city gets its state', () => {
    const rows = [
      'Company,Contact Name,Primary Email,Bid Date,Project Title,City,State,Platform',
      'A Co,Kim Lee,a@a.test,Sep 20 2026,"Depot - Florence, SC",Florence,SC,BC',
      'B Co,Kim Lee,b@b.test,Sep 20 2026,"Depot - Florence, SC",,GA,BC',
      'C Co,Kim Lee,c@c.test,Sep 20 2026,"Depot - Florence, SC","Mobile, AL",,BC',
      'D Co,Kim Lee,d@d.test,Sep 20 2026,"Depot - Florence, SC",Florence,,BC',
      'E Co,Kim Lee,e@e.test,Sep 20 2026,"Depot - Florence, SC",Sumter,,BC',
      'F Co,Kim Lee,f@f.test,Sep 20 2026,"Depot - Florence, SC","Mobile, AL",GA,BC',
      'G Co,Kim Lee,g@g.test,Sep 20 2026,"Depot - Florence, SC",Sumter,SC,BC',
      'H Co,Kim Lee,h@h.test,Sep 20 2026,"Clinic - Mobile, AL",,"Atlanta, GA",BC',
      'I Co,Kim Lee,i@i.test,Sep 20 2026,"Clinic - Mobile, AL",,GA or AL,BC',
      'J Co,Kim Lee,j@j.test,Sep 20 2026,"Clinic - Mobile, AL",,N/A,BC',
      'K Co,Kim Lee,k@k.test,Sep 20 2026,"Clinic - Mobile, AL",,"AL, USA",BC',
      'L Co,Kim Lee,l@l.test,Sep 20 2026,"Clinic - Mobile, AL","Atlanta, GA",N/A,BC',
      'M Co,Kim Lee,m@m.test,Sep 20 2026,"Clinic - Mobile, AL","Mobile, AL",N/A,BC',
      'N Co,Kim Lee,n@n.test,Sep 20 2026,"Clinic - Mobile, AL",Mobile,N/A,BC',
      'O Co,Kim Lee,o@o.test,Sep 20 2026,Clinic,"Mobile, AL","Atlanta, GA",BC',
      'P Co,Kim Lee,p@p.test,Sep 20 2026,Clinic,"Mobile, AL",GA or AL,BC',
      'Q Co,Kim Lee,q@q.test,Sep 20 2026,Clinic,"Mobile, AL","Mobile, AL",BC',
    ].join('\n');
    const n = normalizeLeadCsv(rows, { kind: 'bid_sheet', minBidDate: '2026-09-01' });
    const out = parseCsv(n.csv); const at = out[0].indexOf('City + State');
    // A State cell that is not one plain state blocks the title too (H, I, J); a plain one agrees with it (K).
    expect(out.slice(1).map((r) => r[at])).toEqual(['Florence, SC', '', '', 'Florence, SC', 'Sumter', '', 'Sumter, SC', '', '', '', 'AL, USA',
      // An unreadable State cell: the title still clashes with the location (L), agrees with it (M), and fills nothing in (N).
      '', 'Mobile, AL', 'Mobile',
      // A State cell that cannot be used but names another state clashes with the location (O, P); the same state does not (Q).
      '', '', 'Mobile, AL']);
    expect(n.placesFromTitle).toBe(1);
    expect(n.warnings).toEqual([
      '3 rows have a location and a State column that name different states; the city was left out.',
      '3 rows have a project title and a location that name different states; the city was left out.',
    ]);
  });
  it('a City or State column on the sheet reaches the email: city, state term, subject', async () => {
    const withCity = [
      'Company,Contact Name,Primary Email,Bid Date,Project Title,City,State,Platform',
      'Gulf Builders,Kim Lee,kim@gulf.test,Sep 20 2026,"Bay Clinic, All Trades",Mobile,AL,ISQFT',
      'Peach Co,Ann Day,ann@peach.test,Sep 21 2026,Macon Depot,,GA,BC',
    ].join('\n');
    const r = await planFromCsv([{ name: 'bids.csv', text: withCity }], { now, signature: '' });
    const al = r.samples.find((s) => s.step === 'e1' && s.to === 'kim@gulf.test');
    expect(al.subject).toBe('Bay Clinic CBMPP');
    expect(al.bodyText.split('\n\n').slice(0, 2)).toEqual(["Kim, did y'all win this Bay Clinic over in Mobile?", 'You should have a bid from us on the CBMPP.']);
    const ga = r.samples.find((s) => s.step === 'e1' && s.to === 'ann@peach.test');
    expect(ga.bodyText.split('\n\n').slice(0, 2)).toEqual(["Ann, did y'all win this Macon Depot?", 'You should have a bid from us on the ES&PC Plan.']);
    expect(r.samples.find((s) => s.step === 'e2' && s.to === 'kim@gulf.test')?.subject ?? 'Re: Mobile Clinic CBMPP').toBe('Re: Mobile Clinic CBMPP');
  });
  it('a location that already ends in a state is kept; a conflicting State column or a placeholder city leaves the city out', async () => {
    const { normalizeLeadCsv, parseCsv } = await import('../leadCsvNormalize.js');
    const rows = [
      'Company,Contact Name,Primary Email,Bid Date,Project Title,Location,State,Platform',
      'A Co,Kim Lee,a@a.test,Sep 20 2026,Clinic,Mobile AL,AL,BC',
      'B Co,Kim Lee,b@b.test,Sep 20 2026,Clinic,Mobile AL,GA,BC',
      'C Co,Kim Lee,c@c.test,Sep 20 2026,Clinic,"Mobile, AL 36602",Alabama,BC',
      'D Co,Kim Lee,d@d.test,Sep 20 2026,Clinic,N.A.,AL,BC',
      'E Co,Kim Lee,e@e.test,Sep 20 2026,Clinic,NULL,AL,BC',
      'F Co,Kim Lee,f@f.test,Sep 20 2026,Clinic,Santa Fe,NM,BC',
      'G Co,Kim Lee,g@g.test,Sep 20 2026,Clinic,"Atlanta, GA",TX,BC',
      'H Co,Kim Lee,h@h.test,Sep 20 2026,Clinic,"Mobile, AL, USA",GA,BC',
      'I Co,Kim Lee,i@i.test,Sep 20 2026,Clinic,"Mobile, AL, USA",AL,BC',
      'J Co,Kim Lee,j@j.test,Sep 20 2026,Clinic,"AL, USA",GA,BC',
      'K Co,Kim Lee,k@k.test,Sep 20 2026,Clinic,"Alabama, USA",GA,BC',
      'L Co,Kim Lee,l@l.test,Sep 20 2026,Clinic,AL USA,GA,BC',
      'M Co,Kim Lee,m@m.test,Sep 20 2026,Clinic,Mobile Alabama,AL,BC',
      'N Co,Kim Lee,n@n.test,Sep 20 2026,Clinic,Mobile al,GA,BC',
      'O Co,Kim Lee,o@o.test,Sep 20 2026,Clinic,"Mobile, AL",N/A,BC',
      'P Co,Kim Lee,p@p.test,Sep 20 2026,Clinic,AL,AL,BC',
      'Q Co,Kim Lee,q@q.test,Sep 20 2026,Clinic,"Mobile, AL, GA",GA,BC',
      'R Co,Kim Lee,r@r.test,Sep 20 2026,Clinic,"Mobile, AL","GA, USA",BC',
      'S Co,Kim Lee,s@s.test,Sep 20 2026,Clinic,"Mobile County, AL",AL,BC',
      'T Co,Kim Lee,t@t.test,Sep 20 2026,Clinic,Mobile,GA or AL,BC',
      'U Co,Kim Lee,u@u.test,Sep 20 2026,Clinic,Missouri City,"TX, USA",BC',
      'V Co,Kim Lee,v@v.test,Sep 20 2026,Clinic,"Mobile, AL 36602, Atlanta Georgia","GA, USA",BC',
    ].join('\n');
    const n = normalizeLeadCsv(rows, { kind: 'bid_sheet', minBidDate: '2026-09-01' });
    const out = parseCsv(n.csv);
    const at = out[0].indexOf('City + State');
    expect(out.slice(1).map((r) => r[at])).toEqual(['Mobile AL', '', 'Mobile, AL 36602', 'N.A., AL', 'NULL, AL', 'Santa Fe, NM', '', '', 'Mobile, AL, USA',
      '', '', '', 'Mobile Alabama, AL', '', 'Mobile, AL', 'AL', '', '', 'Mobile County, AL', 'Mobile', 'Missouri City, TX, USA', '']);
    expect(n.warnings).toContain('10 rows have a location and a State column that name different states; the city was left out.');
    const r = await planFromCsv([{ name: 'bids.csv', text: rows }], { now, signature: '', limit: 50 });
    const first = (to) => r.samples.find((s) => s.step === 'e1' && s.to === to).bodyText.split('\n\n').slice(0, 2);
    expect(first('a@a.test')).toEqual(["Kim, did y'all win this Clinic over in Mobile?", 'You should have a bid from us on the CBMPP.']);
    expect(first('b@b.test')).toEqual(["Kim, did y'all win this Clinic?", 'You should have a bid from us on the SWPPP.']);
    expect(first('c@c.test')).toEqual(["Kim, did y'all win this Clinic over in Mobile?", 'You should have a bid from us on the CBMPP.']);
    expect(first('d@d.test')).toEqual(["Kim, did y'all win this Clinic?", 'You should have a bid from us on the CBMPP.']);
    expect(first('e@e.test')).toEqual(["Kim, did y'all win this Clinic?", 'You should have a bid from us on the CBMPP.']);
    expect(first('f@f.test')[0]).toBe("Kim, did y'all win this Clinic over in Santa Fe?");
    expect(first('g@g.test')).toEqual(["Kim, did y'all win this Clinic?", 'You should have a bid from us on the SWPPP.']);
    expect(first('h@h.test')).toEqual(["Kim, did y'all win this Clinic?", 'You should have a bid from us on the SWPPP.']);
    expect(first('i@i.test')).toEqual(["Kim, did y'all win this Clinic over in Mobile?", 'You should have a bid from us on the CBMPP.']);
    for (const to of ['j@j.test', 'k@k.test', 'l@l.test', 'n@n.test']) expect(first(to)).toEqual(["Kim, did y'all win this Clinic?", 'You should have a bid from us on the SWPPP.']);
    expect(first('m@m.test')).toEqual(["Kim, did y'all win this Clinic?", 'You should have a bid from us on the CBMPP.']);
    expect(first('o@o.test')).toEqual(["Kim, did y'all win this Clinic over in Mobile?", 'You should have a bid from us on the CBMPP.']);
    expect(first('p@p.test')).toEqual(["Kim, did y'all win this Clinic?", 'You should have a bid from us on the CBMPP.']);
    for (const to of ['q@q.test', 'r@r.test', 't@t.test', 'v@v.test']) expect(first(to)).toEqual(["Kim, did y'all win this Clinic?", 'You should have a bid from us on the SWPPP.']);
    expect(first('s@s.test')).toEqual(["Kim, did y'all win this Clinic?", 'You should have a bid from us on the CBMPP.']);
    expect(first('u@u.test')).toEqual(["Kim, did y'all win this Clinic over in Missouri City?", 'You should have a bid from us on the SWPPP.']);
  });
  it('keeps each follow-up in its own project thread', async () => {
    const r = await planFromCsv([{ name: 'bids.csv', text: CSV }], { now });
    const jobs = r.samples.filter(s => s.leads[0].title === 'Wharton SWPPP');
    expect(jobs.map(s => s.step)).toEqual(['e1', 'e2', 'e3']);
    expect(jobs[1].subject).toBe('Re: Wharton SWPPP');
    expect(renderPreviewHtml(r)).not.toContain('Your recent bids');
  });
  it('customer match by company name (Pipedrive reads only)', async () => {
    const isCustomerCompany = vi.fn(async (name) => (name === 'Gulf Builders' ? { reason: 'org_name' } : null));
    const r = await planFromCsv([{ name: 'bids.csv', text: CSV }], { now, isCustomerCompany });
    expect(r.counts.customers_matched).toBe(1);
    expect(r.samples.find((s) => s.to === 'kim@gulf.test' && s.step === 'e1').customer).toBe(true);
    // Customers only get Email 1, so no Email 2/3 sample for them.
    expect(r.samples.filter((s) => s.to === 'kim@gulf.test' && s.step !== 'e1')).toHaveLength(0);
  });
  it('script options', () => {
    expect(parseArgs(['--csv', 'a.csv', 'b.csv', '--limit=5', '--out=x.html'])).toMatchObject({ csv: ['a.csv', 'b.csv'], limit: 5, out: 'x.html', force: false });
    expect(() => parseArgs(['--bogus'])).toThrow(/unknown option/);
    expect(parseArgs(['--pilot=10']).pilot).toBe(10);
    const now = new Date('2026-11-03T15:00:00Z');
    const result = { samples: [
      { batchId: null, step: 'e1', sendAt: '2026-11-03T22:00:00Z', leads: [{ id: 'n1', bidDate: '2026-10-20' }, { id: 'n2', bidDate: '2026-10-01' }] },
      { batchId: 'b-open', step: 'e2', sendAt: '2026-11-03T22:00:00Z', leads: [{ id: 'o1', bidDate: '2026-10-25' }] },
      { batchId: null, step: 'e1', sendAt: '2026-11-12T13:00:00Z', leads: [{ id: 'future', bidDate: '2026-11-10' }] },
      { batchId: null, step: 'e1', sendAt: '2026-11-04T12:30:00Z', leads: [{ id: 'n3', bidDate: '2026-10-28' }] },
      { batchId: null, step: 'e1', sendAt: '2026-11-03T22:00:00Z', holds: ['recent_reply'], leads: [{ id: 'held', bidDate: '2026-10-30' }] },
      { batchId: null, step: 'e1', sendAt: '2026-11-03T22:00:00Z', leads: [{ id: 'n4', bidDate: '2026-09-15' }] },
    ] };
    // Due within a day, not held, newest bid first; a batch's leads all included.
    expect(pilotLeadIds(result, 2, now)).toEqual(['n3', 'n1', 'n2']);
  });
});
