import {describe, expect, it} from 'vitest';
import {isStaffNote} from '../sdrInternalReplyReminderClient.js';

const note = '4 opens recorded for outreach to buyer@example.org. Opens do not identify who opened or confirm interest; review the conversation and existing restrictions before following up.\nOpen in interface: https://example.org/#/sdr?lead=1234-abcd';

describe('older automatic Pipedrive outreach notes', () => {
  it('recognizes the entire generated note with or without a named recipient', () => {
    expect(isStaffNote(note)).toBe(false);
    expect(isStaffNote(note.replace('buyer@example.org', 'the recipient').replace('\n', '<br>'))).toBe(false);
  });

  it('preserves actual staff follow-up alongside or quoting a system note', () => {
    expect(isStaffNote(note + '\nPhoned the estimator.')).toBe(true);
    expect(isStaffNote('Checked the bid. ' + note)).toBe(true);
    expect(isStaffNote('4 opens recorded for outreach to buyer@example.org. I called today.')).toBe(true);
  });
});
