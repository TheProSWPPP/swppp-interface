import {describe,it,expect} from 'vitest';
import {leadInboxLink,threadInboxLink} from '../sdrLeadLink.js';
describe('reply links',()=>{
  it('opens the exact conversation when no project is matched',()=>{
    expect(threadInboxLink('https://app.test',{threadId:'t-1',mailbox:'rep@example.test'})).toBe('https://app.test/#/sdr?tab=inbox&thread=t-1&mailbox=rep%40example.test');
  });
  it('falls back to the inbox when the thread is unknown',()=>{
    expect(threadInboxLink('https://app.test',{threadId:'t-1'})).toBe('https://app.test/#/sdr?tab=inbox');
    expect(threadInboxLink('https://app.test',null)).toBe('https://app.test/#/sdr?tab=inbox');
  });
  it('links a renamed mailbox through its connected account',()=>{
    expect(threadInboxLink('https://app.test',{threadId:'t-1',mailbox:'mf@proswppp.co'})).toBe('https://app.test/#/sdr?tab=inbox&thread=t-1&mailbox=admin%40proswppp.co');
  });
  it('keeps matched project links unchanged',()=>{
    expect(leadInboxLink('https://app.test','lead-a',{threadId:'t-1',mailbox:'rep@example.test'})).toBe('https://app.test/#/sdr?inboxLead=lead-a&thread=t-1&mailbox=rep%40example.test');
  });
});
