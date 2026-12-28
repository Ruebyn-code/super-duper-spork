// Shared date selector (display only): a label, a square calendar button that opens the browser's date picker, and
// Previous / Next / Today (or This week) buttons, like Sales → Daily sales. Every date or date-range selector that
// chooses what a page shows uses it:
//  <input type="date" data-date-nav="day|week">                       one date (week = Monday-starting weeks)
//  <input type="date" data-date-nav="range" data-date-nav-to="toId">  a From/To range; steps move the whole range
//  data-date-nav-submit       also submits the input's form after a step (filters that load on Apply)
//  data-date-nav-steps-only   keep the page's own calendar control and only add the step buttons after it
// The page's own input stays in the page (visually hidden under the calendar button), so its existing handlers,
// drafts and saves run unchanged: steps set the value and fire the ordinary input/change events.
// dateNav.adopt({...}) restyles an existing hand-built bar (Rostering, Checklists) without changing its buttons.
(()=>{
 if(window.dateNav)return;
 const zone='Australia/Melbourne',ICON='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18M8 14h2M14 14h2M8 17h2"/></svg>';
 const valid=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;
 const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const shift=(value,days)=>new Date(Date.parse(value+'T12:00:00Z')+days*86400000).toISOString().slice(0,10);
 const monday=value=>shift(value,-((new Date(value+'T12:00:00Z').getUTCDay()+6)%7));
 const weekStart=(value,input)=>input?.dataset.dateNavWeek==='sunday'?shift(value,-new Date(value+'T12:00:00Z').getUTCDay()):monday(value);
 const span=(a,b)=>Math.round((Date.parse(b+'T12:00:00Z')-Date.parse(a+'T12:00:00Z'))/86400000);
 const text=value=>valid(value)?new Intl.DateTimeFormat('en-AU',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(value+'T12:00:00Z')):'';
 const word=value=>value;
 // Marks fixed interface wording so App edit / company wording overrides can rename it.
 const mark=(element,key)=>{try{window.appWording?.label?.(element,key);}catch{}return element;};
 const node=(tag,cls,content)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(content!==undefined)n.textContent=content;return n;};
 function clamp(input,value){if(input.min&&value<input.min)return input.min;if(input.max&&value>input.max)return input.max;return value;}
 function set(input,value){if(!input||input.disabled||input.value===value)return false;input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));return true;}
 // Opens the browser's own picker; older browsers without showPicker briefly show the field instead.
 function openPicker(input,button){try{if(typeof input.showPicker==='function'){input.showPicker();return;}}catch{}input.classList.add('date-nav-input-open');input.focus();const close=()=>{input.classList.remove('date-nav-input-open');input.removeEventListener('blur',close);button?.focus();};input.addEventListener('blur',close);}
 function labelText(input){const label=input.labels?.[0];if(label){const clone=label.cloneNode(true);clone.querySelectorAll('input,select,textarea,button').forEach(n=>n.remove());const t=clone.textContent.replace(/\s+/g,' ').trim();if(t)return t;}return input.getAttribute('aria-label')||input.title||'Date';}
 // One calendar button around an input: the input sits invisibly under it so the picker opens in the right place.
 function field(input,{showValue=true,emptyText='Any date'}={}){
  const wrap=node('span','date-nav-field'),button=node('button','date-nav-calendar'),value=node('span','date-nav-value');button.type='button';button.innerHTML=ICON;value.dataset.userText='';if(showValue)button.append(value);
  const caption=labelText(input);if(!input.getAttribute('aria-label'))input.setAttribute('aria-label',caption);
  const update=()=>{value.textContent=valid(input.value)?text(input.value):word(emptyText);button.setAttribute('aria-label',word('Choose')+' '+caption+(valid(input.value)?': '+text(input.value):''));button.title=button.getAttribute('aria-label');button.disabled=input.disabled;};
  button.onclick=()=>openPicker(input,button);input.addEventListener('change',update);input.addEventListener('input',update);
  input.classList.add('date-nav-input');input.tabIndex=-1;wrap.append(button,input);update();
  // Pages that set the value in script (loads, resets) don't fire events; keep the shown date in step.
  const descriptor=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');try{Object.defineProperty(input,'value',{configurable:true,get(){return descriptor.get.call(this);},set(v){descriptor.set.call(this,v);update();}});}catch{}
  input.form?.addEventListener('reset',()=>setTimeout(update));
  return{wrap,update};
 }
 // Step text keeps its arrow in its own span so tight bars can show just the arrow (the word stays for screen readers via aria-label).
 function stepText(label){const box=node('span','date-nav-step-text'),m=/^(←\s*)?(.*?)(\s*→)?$/.exec(label);if(m[1])box.append(node('span','date-nav-arrow',m[1].trim()),' ');box.append(mark(node('span','date-nav-word',m[2]),m[2]));if(m[3])box.append(' ',node('span','date-nav-arrow',m[3].trim()));box.querySelectorAll('.date-nav-arrow').forEach(a=>a.setAttribute('aria-hidden','true'));return box;}
 function stepButton(textValue,cls,action){const b=node('button','date-nav-step '+cls);b.type='button';b.append(stepText(textValue));b.setAttribute('aria-label',word(textValue));b.onclick=action;return b;}
 function steps(mode,{previous,next,current}){
  const unit=mode==='day'?'day':mode==='week'?'week':'period';
  const box=node('span','date-nav-steps');
  box.append(stepButton(unit==='day'?'← Previous day':unit==='week'?'← Previous week':'← Previous period','date-nav-previous',previous),stepButton(unit==='day'?'Next day →':unit==='week'?'Next week →':'Next period →','date-nav-next',next),stepButton(unit==='day'?'Today':'This week','date-nav-current',current));
  return box;
 }
 function submit(input){if(input.dataset.dateNavSubmit===undefined)return;const form=input.form;if(form&&form.reportValidity?.()!==false)form.requestSubmit?form.requestSubmit():form.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));}
 function enhance(input){
  if(!input||input.dataset.dateNavReady)return;const mode=input.dataset.dateNav;if(!['day','week','range'].includes(mode))return;input.dataset.dateNavReady='1';
  const to=mode==='range'?document.getElementById(input.dataset.dateNavTo):null;if(mode==='range'&&!to)return;
  const group=node('div','date-nav'),stepOnly=input.dataset.dateNavStepsOnly!==undefined;group.dataset.mode=mode;group.setAttribute('role','group');group.setAttribute('aria-label',labelText(input));
  const move=(dir)=>{
   if(mode==='range'){const from=valid(input.value)?input.value:monday(today()),end=valid(to.value)?to.value:shift(from,6),length=Math.max(1,span(from,end)+1);const a=shift(from,dir*length),b=shift(end,dir*length);set(input,clamp(input,a));set(to,clamp(to,b));submit(input);return;}
   const base=valid(input.value)?input.value:today();set(input,clamp(input,shift(mode==='week'?weekStart(base,input):base,dir*(mode==='week'?7:1))));submit(input);
  };
  const current=()=>{if(mode==='range'){const a=monday(today());set(input,clamp(input,a));set(to,clamp(to,shift(a,6)));submit(input);return;}set(input,clamp(input,mode==='week'?weekStart(today(),input):today()));submit(input);};
  const stepBox=steps(mode,{previous:()=>move(-1),next:()=>move(1),current});
  // A page's own Today button (which may know the trading day) replaces the built-in one.
  const own=input.dataset.dateNavCurrent&&document.getElementById(input.dataset.dateNavCurrent);if(own){own.hidden=false;own.classList.add('date-nav-step','date-nav-current');stepBox.querySelector('.date-nav-current').replaceWith(own);}
  if(stepOnly){const host=(to||input).closest('.date-control')||to||input;host.after(stepBox);host.parentElement?.classList.add('date-nav-host');return;}
  // Put the group where the input's label (or the input) was; labels move inside so wording/App edit IDs stay.
  const anchor=input.labels?.[0]&&input.labels[0].contains(input)?input.labels[0]:input;anchor.before(group);
  const addField=(target,emptyText)=>{const label=target.labels?.[0];const caption=node('span','date-nav-label',labelText(target));if(label){label.classList.add('date-nav-label');if(label.contains(target)){label.replaceChildren(...[...label.childNodes].filter(n=>n!==target&&!(n.nodeType===1&&n.matches('input,select,textarea'))));}if(!target.id)target.id='date-nav-'+Math.random().toString(36).slice(2,10);label.htmlFor=target.id;group.append(label);}else group.append(caption);group.append(field(target,{emptyText}).wrap);};
  addField(input,mode==='range'?'Start':'Choose date');if(to){const toAnchor=to.labels?.[0]&&to.labels[0].contains(to)?to.labels[0]:null;addField(to,'End');if(toAnchor&&!toAnchor.isConnected)toAnchor.remove();}
  group.append(stepBox);
 }
 // Restyle an existing hand-built bar into the same order and look; its own buttons and handlers are kept.
 // Optional fit: when the bar can't hold everything on one line, add each class in turn until it does
 // (e.g. Previous/Next shorten to arrows). Measured, so it follows the company's fonts and wording.
 function fitBar(group,classes){
  if(!classes?.length||typeof ResizeObserver!=='function')return;let busy=false;
  const fit=()=>{if(busy)return;busy=true;group.classList.remove(...classes);for(const cls of classes){if(group.scrollWidth<=group.clientWidth+1)break;group.classList.add(cls);}busy=false;};
  // Its own controls are watched too: choosing Day adds a day picker without changing the bar's width.
  const sizes=new ResizeObserver(()=>requestAnimationFrame(fit));sizes.observe(group);for(const child of group.children)sizes.observe(child);document.fonts?.ready?.then(fit);fit();
 }
 function adopt({group,calendar,previous,next,current,previousText,nextText,fit}){
  if(!group||group.dataset.dateNavAdopted)return;group.dataset.dateNavAdopted='1';group.classList.add('date-nav','date-nav-adopted');
  calendar?.classList.add('date-nav-calendar');
  for(const [button,label,cls] of [[previous,previousText,'date-nav-previous'],[next,nextText,'date-nav-next'],[current,null,'date-nav-current']]){if(!button)continue;button.classList.add('date-nav-step',cls);if(label&&!button.querySelector('.date-nav-step-text')){button.querySelectorAll('svg').forEach(svg=>svg.remove());if(/^[‹›<>]$/.test(button.textContent.trim()))button.textContent='';button.append(stepText(label));}}
  const box=node('span','date-nav-steps');for(const button of [previous,next,current])if(button)box.append(button);const anchor=calendar?.closest('.date-control')||calendar;if(anchor)anchor.after(box);else group.prepend(box);fitBar(group,fit);
 }
 function scan(root=document){root.querySelectorAll?.('input[data-date-nav]:not([data-date-nav-ready])').forEach(enhance);}
 window.dateNav={enhance,adopt,scan,today,shift,monday};
 const start=()=>{scan();new MutationObserver(records=>{for(const r of records)for(const n of r.addedNodes)if(n.nodeType===1)(n.matches?.('input[data-date-nav]')?enhance(n):scan(n));}).observe(document.body,{childList:true,subtree:true});};
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
