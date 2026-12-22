import {describe,expect,it} from 'vitest';
import {readSdrPlace,sdrPlaceHash,isSdrLink} from './sdrTabs';

describe('the open SDR screen in the address',()=>{
  it('round-trips a screen in either lane',()=>{
    expect(readSdrPlace(sdrPlaceHash('queue'),false)).toEqual({lane:'cold',tab:'queue'});
    expect(readSdrPlace(sdrPlaceHash('lists'),false)).toEqual({lane:'nurture',tab:'lists'});
  });
  it('ignores a missing or unknown screen, other pages, and Team for a rep',()=>{
    for(const hash of ['','#/sdr','#/sdr?tab=','#/sdr?tab=nope','#/sales?tab=queue','#project-1?tab=queue'])expect(readSdrPlace(hash,true)).toBeNull();
    expect(readSdrPlace('#/sdr?tab=team',false)).toBeNull();
    expect(readSdrPlace('#/sdr?tab=team',true)).toEqual({lane:'cold',tab:'team'});
  });
  it('knows a link from an email or Pipedrive',()=>{
    for(const hash of ['#/sdr?lead=1','#/sdr?inboxLead=1','#/sdr?tab=inbox&thread=a&mailbox=b','#/sdr?tab=inbox&connected=x'])expect(isSdrLink(hash)).toBe(true);
    expect(isSdrLink('#/sdr?tab=inbox')).toBe(false);expect(isSdrLink('#/sdr')).toBe(false);
  });
});
