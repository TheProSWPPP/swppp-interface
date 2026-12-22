import {useEffect,useRef} from 'react';

// Windows can open on top of each other (a note over a lead). Only the top one listens to the keyboard.
const open:symbol[]=[];
const reachable='a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';

/** Escape closes, Tab stays inside, and focus goes back to where it was. Put the ref on the window itself. */
export function useWindowKeys<T extends HTMLElement>(onClose:()=>void,active=true){
  const box=useRef<T>(null);
  const close=useRef(onClose);
  useEffect(()=>{close.current=onClose;});
  useEffect(()=>{
    if(!active)return;
    const me=Symbol();open.push(me);
    const before=document.activeElement as HTMLElement|null;
    if(!box.current?.contains(before))box.current?.focus({preventScroll:true});
    const onKey=(event:KeyboardEvent)=>{
      if(open[open.length-1]!==me||event.defaultPrevented)return;
      if(event.key==='Escape'){event.preventDefault();close.current();return;}
      if(event.key!=='Tab'||!box.current)return;
      const items=[...box.current.querySelectorAll<HTMLElement>(reachable)].filter(item=>item.getClientRects().length>0);
      const first=items[0],last=items[items.length-1],now=document.activeElement;
      if(!first){event.preventDefault();return;}
      if(!box.current.contains(now)||(event.shiftKey?now===first||now===box.current:now===last)){event.preventDefault();(event.shiftKey?last:first).focus();}
    };
    document.addEventListener('keydown',onKey);
    return()=>{document.removeEventListener('keydown',onKey);open.splice(open.indexOf(me),1);if(before?.isConnected)before.focus({preventScroll:true});};
  },[active]);
  return box;
}
