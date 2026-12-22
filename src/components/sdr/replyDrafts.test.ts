import {describe,expect,it} from 'vitest';
import {hasReplyText,loadReplyDrafts,replyDraftKey,saveReplyDrafts,type ReplyDraft} from './replyDrafts';

const draft=(patch:Partial<ReplyDraft>={}):ReplyDraft=>({mode:'reply',to:'pat@buyer.test',cc:'',bcc:'',subject:'Re: Site plan',body:'',showCc:false,showBcc:false,...patch});
const memory=()=>{const data=new Map<string,string>();return {getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>{data.set(key,value);},removeItem:(key:string)=>{data.delete(key);},data};};

describe('kept replies',()=>{
  it('counts a reply as written only once it has text, or a forward once it has a recipient',()=>{
    expect(hasReplyText(undefined)).toBe(false);expect(hasReplyText(draft())).toBe(false);expect(hasReplyText(draft({body:'  \n'}))).toBe(false);
    expect(hasReplyText(draft({body:'Thanks'}))).toBe(true);
    expect(hasReplyText(draft({mode:'forward',to:''}))).toBe(false);expect(hasReplyText(draft({mode:'forward',to:'sam@buyer.test'}))).toBe(true);
  });
  it('brings back written replies for the same person only, and drops empty ones',()=>{
    const store=memory();
    saveReplyDrafts('u1',{[replyDraftKey('Rep@Seller.test','t1')]:draft({body:'Half a sentence'}),'rep@seller.test:t2':draft()},store);
    expect(loadReplyDrafts('u1',store)).toEqual({'rep@seller.test:t1':draft({body:'Half a sentence'})});
    expect(loadReplyDrafts('u2',store)).toEqual({});
    saveReplyDrafts('u1',{},store);expect(store.data.size).toBe(0);
  });
  it('ignores damaged or blocked storage',()=>{
    const store=memory();store.setItem('sdr.replyDrafts.u1','{oops');expect(loadReplyDrafts('u1',store)).toEqual({});
    store.setItem('sdr.replyDrafts.u1','{"a":{"mode":"reply"},"b":null}');expect(loadReplyDrafts('u1',store)).toEqual({});
    const blocked={getItem:()=>{throw Error('blocked');},setItem:()=>{throw Error('blocked');},removeItem:()=>{throw Error('blocked');}};
    expect(loadReplyDrafts('u1',blocked)).toEqual({});expect(()=>saveReplyDrafts('u1',{a:draft({body:'x'})},blocked)).not.toThrow();
  });
});
