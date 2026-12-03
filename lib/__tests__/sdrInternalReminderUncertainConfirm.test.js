import {describe, expect, it} from 'vitest';
import {createInternalReminderNotifier, reminderEmail} from '../sdrInternalReplyReminders.js';

// Invented fixtures only. Gmail replaces our custom Message-ID on sent copies, so an
// uncertain send must be confirmed from what Gmail keeps: recipient, subject and body.
const RECIPIENT = 'reminder-owner@proswppp.com';
const SENDER = 'reminders-test@proswppp.co';
const CREATED = new Date('2026-12-02T15:00:00Z');
const notice = (over = {}) => ({id: 'n1', task_id: '12', step: 'owner', recipient: RECIPIENT,
  message_id: '<internal-reminder-abc@proswppp.co>', created_at: CREATED, ...over});
const sentCopy = (over = {}) => {
  const email = reminderEmail({task: {id: over.taskId || 12, subject: 'Call back the buyer'}, step: over.step || 'owner'});
  return {id: over.id || 'gm-1', to: RECIPIENT, subject: email.subject, body: email.bodyText,
    messageId: '<CAgmailRewritten123@mail.gmail.com>', lastOutbound: true,
    receivedAt: new Date(+CREATED + 90_000).toISOString(), ...over};
};
function fakeGmail(messages) {
  const queries = [];
  return {queries, gmail: {
    sendMail: async () => { throw Error('no email may be sent in tests'); },
    listThreadPage: async (_token, {query}) => { queries.push(query); return {threads: messages.length ? [{id: 't1'}] : []}; },
    getThread: async (_token, id) => ({id, messages}),
  }};
}
const check = (messages, n = notice()) => {
  const f = fakeGmail(messages);
  return createInternalReminderNotifier({gmail: f.gmail, getToken: async () => 'token', sender: SENDER})
    .check(n).then(result => ({result, queries: f.queries}));
};

describe('confirming an uncertain internal reminder', () => {
  it('finds the sent copy even though Gmail rewrote the Message-ID', async () => {
    const {result, queries} = await check([sentCopy()]);
    expect(result).toEqual({id: 'gm-1'});
    expect(queries[0]).toContain('in:sent');
    expect(queries[0]).toContain(`to:${RECIPIENT}`);
    expect(queries[0]).not.toContain('rfc822msgid');
    expect(queries[0]).toMatch(/after:\d+ before:\d+/);
  });

  it('does not confirm a sent reminder for a different task', async () => {
    expect((await check([sentCopy({taskId: 123})])).result).toBeNull();
  });

  it('does not confirm when the step subject differs', async () => {
    expect((await check([sentCopy({subject:'Please check: Old owner reminder'})])).result).toEqual({id:'gm-1'});
    expect((await check([sentCopy()], notice({step: 'escalation'}))).result).toBeNull();
    expect((await check([sentCopy({subject: 'Still open: Call back the buyer',body: 'https://proswpppllc.pipedrive.com/activities/12'})], notice({step: 'escalation'}))).result).toEqual({id: 'gm-1'});
  });

  it('ignores received mail, other recipients and copies outside the send window', async () => {
    expect((await check([sentCopy({lastOutbound: false})])).result).toBeNull();
    expect((await check([sentCopy({to: 'someone-else@proswppp.com'})])).result).toBeNull();
    expect((await check([sentCopy({receivedAt: new Date(+CREATED - 3_600_000).toISOString()})])).result).toBeNull();
    expect((await check([sentCopy({receivedAt: new Date(+CREATED + 6 * 3_600_000).toISOString()})])).result).toBeNull();
  });

  it('stays unconfirmed when two sent copies match, so nothing is resent or guessed', async () => {
    expect((await check([sentCopy({id: 'gm-1'}), sentCopy({id: 'gm-2'})])).result).toBeNull();
  });

  it('stays unconfirmed when the Sent folder has nothing', async () => {
    expect((await check([])).result).toBeNull();
  });
});
