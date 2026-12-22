import { describe, expect, it } from 'vitest';
import { acreageCheck, acreageReview, describedCounty } from '../orderChecks.js';
import { projectListSummary } from '../projectListView.js';
import { queueReview } from '../orderIntake.js';
import { checkPlanVerification, verificationSnapshot } from '../planVerification.js';
import { mergePlanAnalysis, mergeProjectPatch, updateProject, withPlanAnalysis } from '../projectGenerationResults.js';

let scanId = 0;
const analysis = (value, confidence, method) => ({ _scan: `scan-${++scanId}`, estimatedDisturbedArea: { value, method }, evidence: confidence && { estimatedDisturbedArea: { confidence } } });
const scanned = (value, confidence, answer, more = {}) => ({
  id: 'p', status: 'Pending Review', plansUploaded: true, state: 'Texas', projectAddress: '1 Example Rd, Austin, TX 78701', county: 'Travis',
  landDisturbanceArea: value, specialRequirements: `Estimated Area Disturbed: ${answer}\nOther: none`, planAnalysisRaw: analysis(value, confidence), ...more,
});
const save = (p, patch) => mergeProjectPatch(p, patch, { ...verificationSnapshot(p), ...Object.fromEntries(Object.keys(patch).map(k => [k, p[k] ?? null])) });
const approve = p => save(p, { status: 'Approved for Generation' });
const confirm = p => save(p, { acreageConfirmed: acreageReview(p) });
const refused = p => { try { approve(p); } catch (e) { return e; } return null; };

describe('acreage check', () => {
  it('holds a rough estimate close to 1 or 5 acres', () => {
    for (const acres of [0.8, 1.2, 4, 4.85, 6]) expect(acreageCheck(scanned(acres, 'low', 'See Civil Drawings')).hold).toContain('rough estimate');
    for (const acres of [0.5, 2.5, 3.9, 6.1, 40]) expect(acreageCheck(scanned(acres, 'low', 'See Civil Drawings'))).toMatchObject({ estimated: true, hold: '' });
  });
  it('treats a missing or unknown confidence as rough unless a label was read', () => {
    const p = (...a) => ({ ...scanned(4.65, 'low', 'See Civil Drawings'), planAnalysisRaw: analysis(4.65, ...a) });
    for (const a of [[undefined, 'estimated_from_scale'], [undefined, 'calculated_from_dimensions'], [undefined, undefined], ['unsure', 'explicit_label']])
      expect(acreageCheck(p(...a)).hold).toContain('rough estimate');
    for (const a of [[undefined, 'explicit_label'], ['high', undefined], ['medium', 'calculated_from_dimensions']]) expect(acreageCheck(p(...a)).hold).toBe('');
  });
  it('holds a number outside the size the customer chose, at any confidence', () => {
    expect(acreageCheck(scanned(4.65, 'high', 'More than 5 Acres')).hold).toContain('chose "More than 5 Acres"');
    expect(acreageCheck(scanned(6.51, 'medium', '1 - 5 Acres')).hold).toContain('chose "1 - 5 Acres"');
    expect(acreageCheck(scanned(5, 'high', '1 - 5 Acres')).hold).toBe('');
    expect(acreageCheck(scanned(10.41, 'high', 'More than 5 Acres')).hold).toBe('');
  });
  it('holds an order on the other side of a filing line than its scan', () => {
    const p = more => ({ ...scanned(7, 'high', 'See Civil Drawings'), ...more });
    for (const landDisturbanceArea of [4.65, 0.5, 0]) expect(acreageCheck(p({ landDisturbanceArea })).hold).toContain('drawings scan found 7');
    expect(acreageCheck(p({ landDisturbanceArea: 12 })).hold).toBe('');
    for (const landDisturbanceArea of [null, undefined, ''])
      expect(acreageCheck(p({ landDisturbanceArea })).why).toBe('The order has no acreage number. The drawings scan found 7 acres.');
    for (const landDisturbanceArea of ['See Civil Drawings', '1 - 5 Acres'])
      expect(acreageCheck(p({ landDisturbanceArea }))).toMatchObject({ why: `The order says "${landDisturbanceArea}". The drawings scan found 7 acres.`, choices: [7] });
  });
  it('leaves an order without a scan alone', () => {
    for (const p of [{}, { landDisturbanceArea: 4.9 }, { landDisturbanceArea: 'See Civil Drawings', planAnalysisRaw: {} }, { landDisturbanceArea: null, planAnalysisRaw: analysis('N/A') }])
      expect(acreageCheck(p)).toMatchObject({ estimated: false, hold: '', open: false });
  });
  it('follows the words of the size answer at 1 and 5 acres', () => {
    const hold = (acres, answer) => acreageCheck(scanned(acres, 'high', answer)).hold;
    expect(hold(1, 'Less than 1 Acre')).toContain('chose');
    expect(hold(5, 'More than 5 Acres')).toContain('chose');
    for (const acres of [1, 5]) expect(hold(acres, '1 - 5 Acres')).toBe('');
  });
  it('does not take a negative number as an acreage', () => {
    expect(acreageCheck({ ...scanned(0.5, 'high', 'See Civil Drawings'), landDisturbanceArea: -1 }).hold).toContain('no acreage number');
  });
  it('holds when a rough scan is close to a line, whatever number the order has', () => {
    expect(acreageCheck({ ...scanned(4.85, 'low', 'See Civil Drawings'), landDisturbanceArea: 3 }).hold).toContain('4.85 acres is close to 5 acres');
  });
  it('ignores a size answer the form does not offer', () => {
    for (const answer of ['constructor', '__proto__', 'about 3'])
      expect(projectListSummary(scanned(2.5, 'high', answer)).queueReview).not.toContain('Confirm acreage');
  });
  it('shows in the queue', () => {
    expect(queueReview(scanned(4.85, 'low', '1 - 5 Acres'))).toContain('Confirm acreage');
    expect(queueReview(scanned(2.5, 'low', '1 - 5 Acres'))).not.toContain('Confirm acreage');
  });
});

describe('acreage approval on the server', () => {
  const held = scanned(4.65, 'low', 'More than 5 Acres');
  const pool = row => ({ connect: async () => ({ release() {}, query: async (sql, v) => {
    if (sql.startsWith('SELECT')) return { rows: [{ data: structuredClone(row.data), archived: false }] };
    if (sql.startsWith('UPDATE')) row.data = JSON.parse(JSON.stringify(v[2]));
    return { rows: [] };
  } }) });
  it('refuses approval with the reason and the latest order, then accepts it once confirmed', () => {
    expect(refused(held)).toMatchObject({ status: 409, code: 'acreage_check_hold', conflicts: ['landDisturbanceArea'], project: { id: 'p' } });
    const saved = confirm(held);
    expect(saved.plansUploaded).toBe(true);
    expect(approve(saved).status).toBe('Approved for Generation');
    expect(save({ ...held, isIndustrial: true }, { status: 'Manual Processing' }).status).toBe('Manual Processing');
    expect(save({ ...held, status: 'Approved for Generation' }, { status: 'Generated' }).status).toBe('Generated');
  });
  it('stays held after another scan, whatever that scan finds', async () => {
    for (const next of [analysis(7, 'high'), analysis(4.2, 'high'), analysis(null), {}]) {
      const row = { data: held };
      await mergePlanAnalysis(pool(row), 'p', next);
      expect(refused(row.data)?.code).toBe('acreage_check_hold');
      await expect(updateProject(pool(row), 'p', { status: 'Approved for Generation' }, { expectedValues: verificationSnapshot(row.data) })).rejects.toThrow(/before approving/);
    }
  });
  it('asks again when a later scan disagrees with a confirmed number', async () => {
    const row = { data: confirm(held) };
    expect(refused(row.data)).toBeNull();
    // A replacement PDF can give the same number.
    await mergePlanAnalysis(pool(row), 'p', analysis(4.65, 'low'));
    expect(refused(row.data)?.code).toBe('acreage_check_hold');
    row.data = confirm(row.data);
    await mergePlanAnalysis(pool(row), 'p', analysis(7, 'high'));
    expect(refused(row.data)?.code).toBe('acreage_check_hold');
    await mergePlanAnalysis(pool(row), 'p', analysis(4.65, 'low'));
    expect(refused(row.data)?.code).toBe('acreage_check_hold');
    expect(save(row.data, { phone: '1' }).acreageConfirmed).toBeNull();
    expect(refused(confirm(row.data))).toBeNull();
  });
  it('keeps a rough estimate open after a confident scan, without a size answer from the customer', async () => {
    for (const [first, second] of [[4.65, 3], [4.65, 4.65], [4.85, 2]]) {
      const row = { data: scanned(first, 'low', 'See Civil Drawings') };
      await mergePlanAnalysis(pool(row), 'p', analysis(second, 'high'));
      await mergePlanAnalysis(pool(row), 'p', analysis(second, 'high'));
      expect(refused(row.data)?.code).toBe('acreage_check_hold');
      expect(refused(confirm(row.data))).toBeNull();
    }
  });
  it('causes no conflict on an open page when another tab saved after a new scan', () => {
    const page = withPlanAnalysis(confirm(held), analysis(7, 'high'));
    const now = save(page, { phone: '1' });
    expect(now.acreageConfirmed).toBeNull();
    const patch = (fields) => mergeProjectPatch(now, fields, Object.fromEntries(Object.keys(fields).map(k => [k, page[k] ?? null])));
    expect(patch({ landDisturbanceArea: 6, acreageConfirmed: null }).landDisturbanceArea).toBe(6);
    const confirmed = patch({ acreageConfirmed: acreageReview(page) });
    expect(refused(confirmed)).toBeNull();
    // A newer valid confirmation still wins over an old page.
    expect(() => mergeProjectPatch(confirmed, { acreageConfirmed: null }, { acreageConfirmed: page.acreageConfirmed })).toThrow(/changed since you opened/);
  });
  it('refuses a confirmation given for older drawings or an older scan', () => {
    const tab = acreageReview(held);
    for (const now of [{ ...held, civilDrawingsLink: 'https://example.invalid/b.pdf' }, withPlanAnalysis(held, analysis(7, 'high'))])
      expect(() => mergeProjectPatch(now, { acreageConfirmed: tab }, { acreageConfirmed: null })).toThrow(/Check the acreage again before approving/);
  });
  it('keeps the customer answer when the notes are edited, and does not accept a cleared number', () => {
    const p = { ...held, planAnalysisRaw: analysis(4.65, 'high') };
    for (const notes of ['', 'Call first', 'Estimated Area Disturbed: 1 - 5 Acres']) {
      const once = save(p, { specialRequirements: notes });
      expect(refused(once)?.message).toContain('More than 5 Acres');
      expect(refused(save(once, { specialRequirements: 'Other' }))?.message).toContain('More than 5 Acres');
    }
    expect(refused(save(p, { landDisturbanceArea: null }))?.message).toContain('no acreage number');
  });
  it('drops a confirmation when the acreage or the drawings change', () => {
    const saved = confirm(held);
    const back = save(save(saved, { landDisturbanceArea: 8 }), { landDisturbanceArea: 4.65 });
    expect(refused(back)?.code).toBe('acreage_check_hold');
    const redrawn = save(saved, { civilDrawingsLink: 'https://example.invalid/new.pdf' });
    expect(redrawn.acreageConfirmed).toBeNull();
    expect(save(saved, { phone: '1' }).acreageConfirmed).toEqual({ scan: held.planAnalysisRaw._scan, acres: 4.65, drawings: '' });
  });
  it('accepts only a confirmation of the current acreage and scan', () => {
    const scan = held.planAnalysisRaw._scan;
    for (const value of [true, 4.65, '4.65', [4.65, 4.65], {}, { scan, acres: '4.65', drawings: '' }, { scan: 'other', acres: 4.65, drawings: '' }, { scan, acres: 8, drawings: '' }, { scan: [scan], acres: 4.65, drawings: '' }, { scan, acres: 4.65 }, { acres: 4.65 }])
      expect(() => save(held, { acreageConfirmed: value })).toThrow(/Check the acreage again before approving/);
    expect(save(held, { landDisturbanceArea: 8, acreageConfirmed: { scan, acres: 8, drawings: '', extra: 1 } }).acreageConfirmed).toEqual({ scan, acres: 8, drawings: '' });
    expect(() => save({ ...held, planAnalysisRaw: undefined }, { acreageConfirmed: { scan: '', acres: 4.65, drawings: '' } })).toThrow(/Check the acreage again/);
    expect(mergeProjectPatch(held, { acreageScans: [], acreageAnswer: 'x', planAnalysisRaw: {} })).toEqual(held);
  });
  it('refuses an approval that was reviewed with another acreage', () => {
    const p = scanned(7, 'high', 'See Civil Drawings'), changed = { ...p, landDisturbanceArea: 9 };
    expect(() => mergeProjectPatch(changed, { status: 'Approved for Generation' }, verificationSnapshot(p))).toThrow(/Plan verification changed/);
    expect(approve(changed).status).toBe('Approved for Generation');
  });
});

describe('county in the project description', () => {
  const at = (county, projectDescription) => describedCounty({ county, projectDescription });
  it('names a different county', () => {
    expect(at('Potter', 'Paving in Randall County, Texas.')).toBe('Randall');
    expect(at('Dallas County', 'Site work. Located in Denton County')).toBe('Denton');
    expect(queueReview(scanned(2.5, 'high', '1 - 5 Acres', { projectDescription: 'Work in Hays County.' }))).toContain('Check county');
  });
  it('accepts the same county in another spelling', () => {
    expect(at('Doña Ana', 'Work in Dona Ana County, New Mexico')).toBe('');
    expect(at('Dona Ana', 'Work in Doña Ana County, New Mexico')).toBe('');
    expect(at('St. Tammany', 'Work in Saint Tammany Parish')).toBe('');
    expect(at('Travis County', 'Roads in Hays County and Travis County')).toBe('');
  });
  it('tells similar names apart and reads capitals', () => {
    expect(at('Smith', 'Work in Deaf Smith County.')).toBe('Deaf Smith');
    expect(at('Deaf Smith', 'Work in Smith County.')).toBe('Smith');
    expect(at('Deaf Smith', 'Located In Deaf Smith County.')).toBe('');
    expect(at('Harris', 'WORK IN FORT BEND COUNTY')).toBe('FORT BEND');
    expect(at('Fort Bend', 'WORK IN FORT BEND COUNTY')).toBe('');
    expect(at('Ford', 'Work in Hartford County')).toBe('Hartford');
    expect(at('Randall', 'Paving Randall County roads')).toBe('');
  });
  it('compares whole names, also when "county" is in small letters', () => {
    expect(at('Harris', 'Work in Fort Bend county.')).toBe('Fort Bend');
    expect(at('Carroll', 'Work in East Carroll Parish.')).toBe('East Carroll');
    expect(at('East Carroll', 'Work in East Carroll parish.')).toBe('');
    expect(at('St. John the Baptist', 'Work in Saint John the Baptist Parish')).toBe('');
    expect(at('DeSoto', 'Work in De Soto Parish')).toBe('');
    expect(at('Travis', 'Site in Austin, Travis County')).toBe('');
    expect(at('Travis', 'Work in North Travis County')).toBe('');
    for (const road of ['Main county road', 'Main County Road 17', 'Main County Line']) expect(at('Hays', 'Entrance from ' + road)).toBe('');
    for (const name of ['Sterling', 'Loving', 'King']) expect(at('Harris', `Work in ${name} County`)).toBe(name);
    expect(at('Harris', 'Work in St. John the Baptist Parish')).toBe('St. John the Baptist');
  });
  it('stays quiet without a county on either side', () => {
    for (const [c, d] of [['', 'Work in Hays County'], [undefined, 'Hays County'], ['Hays', undefined], ['Hays', 'New county road'], ['Hays', '']]) expect(at(c, d)).toBe('');
  });
});

describe('plan sign-off after generation', () => {
  const current = { status: 'Approved for Generation', plansUploaded: true, county: '', folderLink: '', state: 'Texas' };
  const finish = (patch, from = current, expected = { status: from.status, ...Object.fromEntries(Object.keys(patch).map(k => [k, from[k]])) }) =>
    checkPlanVerification(from, { ...from, status: 'Generated', ...patch }, expected).plansUploaded;
  it('stays when the run records its folder and fills a blank county', () => {
    expect(finish({ folderLink: 'https://example.invalid/f', county: 'Denton County' })).toBe(true);
    expect(finish({ county: 'Denton County' })).toBe(true);
    expect(finish({ folderLink: 'https://example.invalid/f' })).toBe(true);
    expect(finish({ county: 'Denton County' }, { ...current, county: ' ' })).toBe(true);
    for (const county of [true, 5, ['Denton'], '-', 'Unknown', 'N/A', ' tbd ']) expect(finish({ county })).toBe(false);
  });
  it('is still cleared when a county, folder or site field already on the order changes', () => {
    expect(finish({ county: 'Denton County' }, { ...current, county: 'Dallas' })).toBe(false);
    expect(finish({ folderLink: 'https://example.invalid/new' }, { ...current, folderLink: 'https://example.invalid/old' })).toBe(false);
    expect(finish({ county: 'Denton County', state: 'Oklahoma' })).toBe(false);
    expect(finish({ county: 'Denton County' }, current, undefined)).toBe(true);
    expect(finish({ county: 'Denton County' }, current, null)).toBe(false);
    expect(finish({ county: 'Denton County' }, current, { status: 'Approved for Generation' })).toBe(false);
    expect(checkPlanVerification({ ...current, status: 'Pending Review' }, { ...current, status: 'Pending Review', county: 'Denton' }).plansUploaded).toBe(false);
  });
});
