import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect,it } from 'vitest';
import SdrWorkspace from './SdrWorkspace';
import OutreachHealth from './OutreachHealth';
const user={id:'u',username:'admin',display_name:'Admin User',email:'rep-a@example.test',role:'admin' as const};
const base={user,lane:'cold' as const,active:'dashboard',onLaneChange:()=>{},onNavigate:()=>{},onSignOut:()=>{},children:'Workspace content'};
it('preserves every cold workspace destination and makes the active route accessible',()=>{
 const html=renderToStaticMarkup(createElement(SdrWorkspace,base));
 for(const label of ['Dashboard','Leads','Queue','Priority','Inbox','Follow-ups','Mailboxes','Templates','Permits','Team','Switch user','Open navigation']) expect(html).toContain(label);
 expect(html).toContain('aria-current="page"');
});
it('keeps Team admin-only, exposes scoped Follow-ups to staff and retains nurture destinations',()=>{
 const rep=renderToStaticMarkup(createElement(SdrWorkspace,{...base,user:{...user,role:'sdr'}}));
 expect(rep).not.toContain('>Team<');
 expect(rep).toContain('>Follow-ups<');
 const nurture=renderToStaticMarkup(createElement(SdrWorkspace,{...base,lane:'nurture',active:'campaigns'}));
 for(const label of ['Campaigns','Lists','Contacts','Automations']) expect(nurture).toContain(label);
});
it('does not present unknown runtime health as healthy before the request completes',()=>{
 const html=renderToStaticMarkup(createElement(OutreachHealth));
 expect(html).toContain('Checking the latest runs');
 expect(html).not.toContain('Up to date');
});
it('hides a switched-off feature tab and keeps the Follow-ups separator',()=>{
 const html=renderToStaticMarkup(createElement(SdrWorkspace,{...base,hidden:['linkedin']}));
 expect(html).not.toContain('>LinkedIn<');expect(html).toContain('>Follow-ups<');
 expect(html).toMatch(/sdr-nav-separated"><button[^>]*>.*?Follow-ups/);
 expect(renderToStaticMarkup(createElement(SdrWorkspace,base))).toContain('>LinkedIn<');
});
