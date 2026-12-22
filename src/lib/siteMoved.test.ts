import {expect,it} from 'vitest';
import {siteMoved} from './siteMoved';
it('keeps the county for a small correction and drops it when the site moves',()=>{
 const site:[number,number]=[32.354961,-93.713799];
 expect(siteMoved(site,site)).toBe(false);
 expect(siteMoved(site,[32.3585,-93.7170])).toBe(false);
 expect(siteMoved(site,[32.3660,-93.7138])).toBe(true);
 expect(siteMoved(site,[32.5160,-93.7321])).toBe(true);
});
it('measures east to west by real distance, not by degrees',()=>{
 expect(siteMoved([64.8,-147.7],[64.8,-147.685])).toBe(false);
 expect(siteMoved([26,-98],[26,-97.985])).toBe(true);
});
