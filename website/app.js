'use strict';
const one = selector => document.querySelector(selector);
const all = selector => Array.from(document.querySelectorAll(selector));
const announce = text => {one('#live').textContent = text;};

const steps = all('.steps details');
const scenes = all('.scene');
function select(index) {
  steps.forEach((step,i)=>{ if (step.open !== (i===index)) step.open = i===index; });
  scenes.forEach((scene,i)=>{ scene.hidden = i !== index; });
}
steps.forEach((step,i)=>{
  step.addEventListener('toggle',()=>{
    if (step.open) select(i);
  });
  // Let the open heading collapse normally. Opening a different step swaps illustrations.
  step.querySelector('summary').addEventListener('click',event=>{
    if (step.open) return;
    event.preventDefault();
    select(i);
    if (step.getBoundingClientRect().top<0) step.scrollIntoView({block:'start'});
  });
});
const copy = one('.copy');
let timer;
copy.addEventListener('click',async()=>{
  const field = one('.address code');
  try {
    await navigator.clipboard.writeText(field.textContent);
    copy.querySelector('span').textContent='Copied';
    copy.querySelector('use').setAttribute('href','#check');
    announce('Chrome extensions address copied.');
    clearTimeout(timer);
    timer=setTimeout(()=>{
      copy.querySelector('span').textContent='Copy';
      copy.querySelector('use').setAttribute('href','#copy');
    },2300);
  } catch {
    window.getSelection().selectAllChildren(field);
    copy.querySelector('span').textContent='Ctrl+C / ⌘C';
    announce('Address selected. Press Control C or Command C to copy it.');
  }
});

const dialog=one('#demo');
if (typeof dialog.showModal==='function') {
  dialog.append(one('#how'));
  one('.close').hidden=false;
  all('.how-link').forEach(a=>a.addEventListener('click',event=>{
    event.preventDefault();
    dialog.showModal();
    dialog.scrollTop=0;
  }));
  one('.close').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close()});
}
all('.choices button').forEach(choice=>choice.addEventListener('click',()=>{
  all('.choices button').forEach(b=>b.setAttribute('aria-pressed',String(b===choice)));
  one('#followup').textContent='Please update the Goa itinerary for '+choice.dataset.choice+'. Keep my other requirements and adjust the route and travel times.';
}));

const link=one('[data-download]');
const expected='acdc1cb02235bd0532269923d75a9b5007b7da46ea10b6de28c39262d45f280d';
const error=one('.download-error');
function showSetup(){
  select(0);
  const notice=one('#receipt');
  notice.hidden=false;
  if(location.hash!=='#setup') history.pushState(null,'','#setup');
  notice.focus({preventScroll:true});
  one('#setup').scrollIntoView({block:'start'});
}
link.addEventListener('click',async event=>{
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button!==0) return;
  if (location.protocol==='file:' || !window.fetch || !window.crypto?.subtle) {
    setTimeout(showSetup,150);
    return;
  }
  event.preventDefault();
  if(link.hasAttribute('aria-busy'))return;
  link.setAttribute('aria-busy','true');
  const label=link.querySelector('span');
  const original=label.textContent;
  label.textContent='Preparing ZIP…';
  announce(label.textContent);
  error.hidden=true;
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),20000);
  let ready=false;
  try{
    const response=await fetch(link.href,{signal:controller.signal,cache:'no-cache'});
    if(!response.ok) throw new Error('fetch');
    const bytes=await response.arrayBuffer();
    const sum=await crypto.subtle.digest('SHA-256',bytes);
    const digest=Array.from(new Uint8Array(sum),b=>b.toString(16).padStart(2,'0')).join('');
    if(digest!==expected)throw new Error('integrity');
    const url=URL.createObjectURL(new Blob([bytes],{type:'application/zip'}));
    const a=document.createElement('a');
    a.href=url;
    a.download=link.download;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
    ready=true;
  }catch(e){
    const invalid=e.message==='integrity';
    error.querySelector('span').textContent= invalid
      ? 'The file didn’t match the Parakh release. Refresh this page and try again.'
      : 'We couldn’t prepare the ZIP. Try the download link below.';
    error.querySelector('a').hidden=invalid;
    error.hidden=false;
  }finally{
    clearTimeout(timeout);
    link.removeAttribute('aria-busy');
    label.textContent=original;
    announce('');
  }
  if(ready)showSetup();
});
error.querySelector('a').addEventListener('click',()=>setTimeout(showSetup,150));
