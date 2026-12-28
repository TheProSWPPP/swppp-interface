import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyReplyIntent } from '../inboxReplyWatch.js';
import { classifyPipedriveReply } from '../sdrPipedriveReplyIntake.js';

const ask = 'We are pursuing the West Park project. Project bids electronically January 14th at 3:00 PM. Please have proposals to me by EOD January 13th to allow time for processing.';
const message = { from: 'Chris <chris@builder.test>', subject: 'Park improvements RFP', body: ask };
function modelAnswer(label) {
  vi.stubEnv('GEMINI_API_KEY', 'fixture');
  vi.stubGlobal('fetch', async () => Response.json({ candidates: [{ content: { parts: [
    { text: JSON.stringify({ label, worth: false, reason: 'Administrative notice' }) }
  ] } }] }));
}
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe('bid requests in human replies', () => {
  it.each([ask, 'Please send us your pricing by Friday for the West Park project.',
    'Can you get your bid to me by noon tomorrow?'])('keeps a direct request visible when filed as a blast (%s)', async body => {
    modelAnswer('no_action');
    expect(await classifyReplyIntent({ ...message, body })).toMatchObject({ worth: true, label: 'interested' });
  });
  it('also keeps a direct request from the synced mailbox', async () => {
    modelAnswer('no_action');
    const result = await classifyPipedriveReply({ from_address: message.from }, { subject: message.subject, body: '<p>' + ask + '</p>' });
    expect(result).toMatchObject({ kind: 'human', label: 'interested', worth: true });
  });
  it('ignores an old request duplicated in a flattened inbox preview', async () => {
    modelAnswer('no_action');
    const result = await classifyPipedriveReply({ from_address: message.from }, {
      subject: message.subject, snippet: 'Thanks. ' + ask, body: '<p>Thanks.</p><blockquote>' + ask + '</blockquote>'
    });
    expect(result).toMatchObject({ kind: 'human', label: 'no_action', worth: false });
  });
  it.each(['Thanks.','The bid date has changed. Download addendum 3 and review the plan holders list.',
    'Please submit all proposals through the portal by January 13.',
    'No thanks.\nOn Tuesday, Pat wrote:\n' + ask,
    'Thanks.\n> ' + ask, 'No, thanks. From: Pat <p@builder.test> Sent: January 1 ' + ask,
    'Please do not send us your pricing by Friday.', 'Bid cancelled. Do not quote. ' + ask
  ])('keeps notices, declines, and quoted requests quiet (%s)', async body => {
    modelAnswer('no_action');
    expect(await classifyReplyIntent({ ...message, body })).toMatchObject({ worth: false, label: 'no_action' });
  });
  it.each(['unsubscribe', 'in_house', 'not_interested'])('never overrides %s', async label => {
    modelAnswer(label);
    expect(await classifyReplyIntent(message)).toMatchObject({ worth: false, label });
  });
  it('keeps automatic responses out before classifying the request', async () => {
    modelAnswer('no_action');
    const result = await classifyPipedriveReply({ from_address: message.from }, { subject: 'Automatic reply: Park RFP', body: ask });
    expect(result.kind).toBe('auto');
  });
});
