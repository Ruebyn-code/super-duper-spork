// Prep list → Meat rods (prep-meat.js on the server). For the date the prep list shows, each meat gets its day total
// from projected sales split into a morning and an afternoon rod. Staff enter what each rod actually came to (when it
// isn't exactly the plan) and the amount left over at close; yesterday's leftover comes off today's afternoon rod.
// Amounts save when a field is left or Enter is pressed. Managers add and edit meats in a popup. Reads never write.
(()=>{
 const slot=document.querySelector('.prep-meat-slot');if(!slot)return;
 const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;};
 const word=(text,values={})=>typeof interfaceLabel==='function'?interfaceLabel(text,values):text.replace(/\{(\w+)\}/g,(_,key)=>values[key]??'');
 const ui=(tag,text,cls,values)=>{const node=el(tag,word(text,values),cls);window.appWording?.label(node,text,values);return node;};
 const data=(tag,text,cls)=>{const node=el(tag,text,cls);node.dataset.userText='';return node;};
 const amount=value=>Number(value).toLocaleString('en-AU',{maximumFractionDigits:3});
 const money=cents=>(cents/100).toLocaleString('en-AU',{style:'currency',currency:'AUD',maximumFractionDigits:cents%100?2:0});
 const time=value=>new Intl.DateTimeFormat('en-AU',{hour:'numeric',minute:'2-digit',timeZone:'Australia/Melbourne'}).format(new Date(value));
 const signed=value=>(value>0?'+':value<0?'−':'±')+amount(Math.abs(value));
 let actor=null,state=null,date=null,generation=0,saving=new Set();
 async function api(route='',method='GET',body){const response=await fetch('/api/prep-list/meat'+route,{method,cache:'no-store',headers:{'Content-Type':'application/json','X-CSRF-Token':actor?.csrf||'',...(window.appLocationId?{'X-Location-Id':window.appLocationId}:{})},body:body===undefined?undefined:JSON.stringify(body)});const value=await response.json().catch(()=>({}));if(!response.ok){if(response.status===428)window.appRequiredReading?.check?.();throw Object.assign(Error(value.error||word('Unable to load meat rods.')),{status:response.status});}return value;}
 const section=el('section',undefined,'prep-meat'),head=el('div',undefined,'prep-meat-head'),title=ui('h3','Meat rods'),manage=ui('button','Manage meats','prep-meat-manage'),status=el('p','','prep-meat-status'),cards=el('div',undefined,'prep-meat-cards'),summary=el('p','','prep-meat-summary');
 manage.type='button';status.setAttribute('role','status');head.append(title,manage);section.append(head,summary,cards,status);slot.append(section);section.hidden=true;
 async function load(){
  if(!actor||!date)return;const version=++generation;
  try{const value=await api('?date='+encodeURIComponent(date));if(version!==generation||saving.size)return;state=value;render();}
  catch(error){if(version===generation){state=null;section.hidden=true;}}
 }
 // Inputs: blank means "as planned / not entered"; saving happens on change (leave the field or press Enter).
 function field(value,label,save,{disabled,placeholder}={}){
  const input=el('input');input.type='number';input.min='0';input.step='0.001';input.inputMode='decimal';input.className='prep-meat-input';input.value=value===null?'':String(value);input.dataset.saved=input.value;input.placeholder=placeholder||'';input.disabled=disabled;input.setAttribute('aria-label',label);
  input.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();input.blur();}};
  input.onchange=async()=>{const text=input.value.trim();if(text===input.dataset.saved)return;const quantity=text===''?null:Number(text);
   if(quantity!==null&&(!Number.isFinite(quantity)||quantity<0)){status.textContent=word('Enter an amount from 0, or leave it blank.');input.value=input.dataset.saved;return;}
   const key=label;saving.add(key);input.disabled=true;status.textContent=word('Saving…');
   try{await save(quantity);status.textContent=word('Saved.');}catch(error){status.textContent=error.message;}finally{saving.delete(key);await load();}};
  return input;
 }
 function render(){
  if(!state)return;section.hidden=!state.rows.length&&!state.canManage;manage.hidden=!state.canManage;
  summary.textContent=!state.rows.length?word('No meats set up yet. Add them with Manage meats.'):Number.isSafeInteger(state.projectedSalesCents)?word('Based on {sales} projected sales.',{sales:money(state.projectedSalesCents)})+(Number.isSafeInteger(state.meatBudgetCents)?' '+word('Meat budget {percent}% = {budget}, shared by the meat budget meats by their cost.',{percent:amount(state.meatPercent),budget:money(state.meatBudgetCents)}):''):'';summary.hidden=!summary.textContent;
  // Keep a half-typed amount and the focused field when another save redraws the cards.
  const drafts=new Map([...cards.querySelectorAll('input[data-meat-key]')].filter(input=>input.value!==input.dataset.saved).map(input=>[input.dataset.meatKey,input.value])),focused=document.activeElement?.dataset?.meatKey;
  cards.replaceChildren(...state.rows.map(card));
  for(const input of cards.querySelectorAll('input[data-meat-key]')){if(drafts.has(input.dataset.meatKey)&&!input.disabled)input.value=drafts.get(input.dataset.meatKey);if(input.dataset.meatKey===focused&&!input.disabled)input.focus({preventScroll:true});}
 }
 function card(row){
  const unit=row.unit||'kg',box=el('article',undefined,'prep-meat-card'+(row.removed?' is-removed':'')),top=el('div',undefined,'prep-meat-card-head'),name=data('h4',row.name),total=el('span','','prep-meat-total');
  total.textContent=row.total===null?(row.removed?word('Removed'):row.totalMissing==='cost'?word('Cost per unit needed'):row.totalMissing==='percent'?word('Meat budget % needed'):word('No projection yet')):word('{amount} {unit} today',{amount:amount(row.total),unit});if(row.totalReason)total.title=word(row.totalReason);
  top.append(name,total);box.append(top);
  if(row.basis){const basis=row.basis==='percent'?word('Part of the {percent}% meat budget · {cost} per {unit}',{percent:state.meatPercent===null||state.meatPercent===undefined?'—':amount(state.meatPercent),cost:money(row.costCents),unit})+(row.share?' · '+word('{share} share of the kg',{share:row.share+'%'}):''):word('{amount} {unit} per {sales} projected sales',{amount:amount(row.amount),unit,sales:money(row.salesPer*100)});box.append(el('p',basis+' · '+word('{morning}% morning / {afternoon}% afternoon',{morning:row.morningPercent,afternoon:100-row.morningPercent}),'prep-meat-basis'));}
  const rods=el('div',undefined,'prep-meat-rods');
  for(const key of ['morning','afternoon']){
   const rod=row[key],line=el('div',undefined,'prep-meat-rod'),label=ui('strong',key==='morning'?'Morning rod':'Afternoon rod'),plan=el('span','','prep-meat-plan');
   plan.textContent=rod.planned===null?word('Plan unknown'):word('Plan {amount} {unit}',{amount:amount(rod.planned),unit});
   const note=el('small','','prep-meat-note');
   if(key==='afternoon'&&rod.leftoverTaken>0&&rod.made===null)note.textContent=word('{share} {unit} less {left} {unit} left over yesterday',{share:amount(rod.share),left:amount(rod.leftoverTaken),unit});
   else if(key==='afternoon'&&row.previousLeftover===null&&row.total!==null&&rod.made===null)note.textContent=word('No leftover entered yesterday');
   const madeLabel=el('label',undefined,'prep-meat-made'),input=field(rod.made,word('{name} {rod} made',{name:row.name,rod:key==='morning'?word('morning rod'):word('afternoon rod')}),quantity=>api('/rod','POST',{date:state.date,itemId:row.id,rod:key,quantity,revision:rod.revision}),{disabled:!state.canEdit,placeholder:rod.planned===null?'':amount(rod.planned)});
   input.dataset.meatKey=row.id+':'+key;madeLabel.append(ui('span','Made'),input,data('span',unit,'prep-meat-unit'));
   const result=el('span','','prep-meat-diff');
   if(rod.made!==null&&rod.difference!==null){result.textContent=rod.difference?word(rod.difference>0?'{amount} {unit} over plan':'{amount} {unit} under plan',{amount:signed(rod.difference),unit}):word('As planned');result.classList.add(rod.difference>0?'is-over':rod.difference<0?'is-under':'is-even');}
   if(rod.made!==null&&rod.by)result.title=word('Entered by {name} at {time}',{name:rod.by.name||'',time:time(rod.at)});
   line.append(label,plan,madeLabel,result,note);rods.append(line);
  }
  const close=el('div',undefined,'prep-meat-leftover'),closeLabel=el('label',undefined,'prep-meat-made'),left=field(row.leftover.quantity,word('{name} left over at close',{name:row.name}),quantity=>api('/leftover','POST',{date:state.date,itemId:row.id,quantity,revision:row.leftover.revision}),{disabled:!state.canEdit});
  left.dataset.meatKey=row.id+':leftover';closeLabel.append(ui('span','Left over at close'),left,data('span',unit,'prep-meat-unit'));
  close.append(closeLabel,ui('small','Comes off tomorrow’s afternoon rod.','prep-meat-note'));
  if(row.leftover.quantity!==null&&row.leftover.by)close.title=word('Entered by {name} at {time}',{name:row.leftover.by.name||'',time:time(row.leftover.at)});
  box.append(rods,close);
  if(row.made!==null&&row.total!==null)box.append(el('p',word('Made {made} of {total} {unit} today',{made:amount(row.made),total:amount(row.total),unit}),'prep-meat-basis'));
  return box;
 }
 // Manage meats popup: list on the left, editor on the right (stacked on phones). Opening it never saves.
 const dialog=el('dialog',undefined,'prep-dialog prep-meat-dialog');dialog.setAttribute('aria-labelledby','prep-meat-dialog-title');dialog.dataset.layoutUi='';document.body.append(dialog);
 const form=el('form'),dialogHead=el('header',undefined,'prep-dialog-head'),dialogTitle=ui('h2','Meats'),closeButton=el('button','×','prep-close');dialogTitle.id='prep-meat-dialog-title';closeButton.type='button';closeButton.setAttribute('aria-label',word('Close meats'));dialogHead.append(dialogTitle,closeButton);
 const body=el('div',undefined,'prep-dialog-body prep-meat-dialog-body'),itemList=el('div',undefined,'prep-meat-list'),editor=el('div',undefined,'prep-meat-editor'),foot=el('footer',undefined,'prep-dialog-foot'),formStatus=el('p','','prep-form-status');formStatus.setAttribute('role','status');
 const input=(labelText,type,extra={})=>{const label=el('label',undefined,'prep-meat-field'),control=type==='select'?el('select'):el('input');if(type!=='select')control.type=type;Object.assign(control,extra);label.append(ui('span',labelText),control);return{label,control};};
 const nameField=input('Meat name','text',{maxLength:80,required:true}),unitField=input('Unit','text',{maxLength:20,placeholder:'kg'}),basisField=input('Work out the day total from','select');
 basisField.control.append(new Option(word('An amount per projected sales'),'sales'),new Option(word('The meat budget (% of projected sales)'),'percent'));
 const amountField=input('Amount','number',{min:'0.001',step:'0.001'}),salesField=input('Per projected sales ($)','number',{min:'1',step:'1'}),shareField=input('Share of the kg (%, optional)','number',{min:'1',max:'100',step:'1',placeholder:'Equal'}),costField=input('Cost per unit ($)','number',{min:'0.01',step:'0.01'}),morningField=input('Morning rod share (%)','number',{min:'0',max:'100',step:'1'}),roundField=input('Round each rod up to (optional)','number',{min:'0.001',step:'0.001'}),notesField=input('Notes','text',{maxLength:300});
 const activeLabel=el('label',undefined,'prep-meat-active'),active=el('input');active.type='checkbox';active.setAttribute('role','switch');activeLabel.append(active,ui('span','Active'));
 const example=el('p','','prep-meat-example'),save=ui('button','Save meat','prep-save'),remove=ui('button','Delete','prep-delete'),add=ui('button','+ Add meat','prep-add');save.type='submit';remove.type='button';add.type='button';
 editor.append(nameField.label,unitField.label,basisField.label,amountField.label,salesField.label,costField.label,shareField.label,morningField.label,roundField.label,notesField.label,activeLabel,example);
 // The store's meat budget: one percent of projected sales shared by every budget meat. Saves only on its own button.
 const budgetBox=el('div',undefined,'prep-meat-budget'),budgetLabel=el('label',undefined,'prep-meat-field'),budgetField=el('input'),budgetSave=ui('button','Save budget','prep-meat-budget-save'),budgetStatus=el('small','','prep-meat-note');
 budgetField.type='number';budgetField.min='0.001';budgetField.max='100';budgetField.step='0.001';budgetField.placeholder='21';budgetSave.type='button';budgetStatus.setAttribute('role','status');
 budgetLabel.append(ui('span','Meat budget (%)'),budgetField);budgetBox.append(budgetLabel,budgetSave,ui('small','Percent of projected sales spent on meat, shared by every meat set to the meat budget by their cost.','prep-meat-note'),budgetStatus);
 budgetField.addEventListener('input',()=>sync());
 budgetSave.onclick=async()=>{if(busy)return;const text=budgetField.value.trim(),percent=text===''?null:Number(text);busy=true;budgetSave.disabled=true;budgetStatus.textContent=word('Saving…');
  try{await api('/settings','PUT',{percent,revision:state?.settingsRevision||0});await load();budgetStatus.textContent=word('Saved.');}catch(error){budgetStatus.textContent=error.message;if(error.status===409)await load();}finally{busy=false;budgetSave.disabled=false;}};
 foot.append(formStatus,remove,save);body.append(el('div',undefined,'prep-meat-list-wrap'),editor);body.firstChild.append(budgetBox,add,itemList);form.append(dialogHead,body,foot);dialog.append(form);
 let editing=null,requestId=null,busy=false;
 const sync=()=>{const percent=basisField.control.value==='percent';amountField.label.hidden=salesField.label.hidden=percent;shareField.label.hidden=costField.label.hidden=!percent;
  const unit=unitField.control.value.trim()||'kg',morning=Number(morningField.control.value||50);
  const budget=Number(budgetField.value)||21,cost=Number(costField.control.value||23.10);
  example.textContent=percent?word('Example: a {percent}% meat budget on $3,500 projected sales is {spend} to spend on all budget meats. On its own at {cost} per {unit} this meat would get {total} {unit}; with others the budget is shared by cost (equal kg unless shares are set). {morning}% goes on the morning rod.',{percent:amount(budget),spend:money(Math.round(3500*budget)),cost:money(Math.round(cost*100)),unit,total:amount(Math.round(3500*budget/100/cost*1000)/1000),morning}):word('Example: {amount} {unit} per ${sales} with $4,000 projected sales is {total} {unit}; {morning}% goes on the morning rod.',{amount:amountField.control.value||'1',unit,sales:salesField.control.value||'150',total:amount(Number(amountField.control.value||1)*4000/Number(salesField.control.value||150)),morning});};
 for(const control of [basisField.control,amountField.control,salesField.control,shareField.control,costField.control,morningField.control,unitField.control]){control.addEventListener('input',sync);control.addEventListener('change',sync);}
 function fill(meat){editing=meat;requestId=meat?null:crypto.randomUUID();nameField.control.value=meat?.name||'';unitField.control.value=meat?.unit||'kg';basisField.control.value=meat?.basis||'sales';amountField.control.value=meat?.amount??'';salesField.control.value=meat?.salesPer??'';shareField.control.value=meat?.share??'';costField.control.value=Number.isSafeInteger(meat?.costCents)?(meat.costCents/100).toFixed(2):'';morningField.control.value=meat?.morningPercent??50;roundField.control.value=meat?.roundTo??'';notesField.control.value=meat?.notes||'';active.checked=meat?meat.active!==false:true;remove.hidden=!meat;formStatus.textContent='';sync();renderList();}
 function renderList(){itemList.replaceChildren(...(state?.items||[]).map(meat=>{const button=el('button',undefined,'prep-meat-list-item');button.type='button';button.setAttribute('aria-pressed',String(editing?.id===meat.id));button.append(data('strong',meat.name),el('small',meat.active===false?word('Inactive'):meat.basis==='percent'?word('Meat budget · {cost}/{unit}',{cost:money(meat.costCents||0),unit:meat.unit||'kg'})+(meat.share?' · '+meat.share+'%':''):word('{amount} {unit} per {sales}',{amount:amount(meat.amount),unit:meat.unit||'kg',sales:money(meat.salesPer*100)})));button.onclick=()=>fill(meat);return button;}));if(!state?.items?.length)itemList.append(ui('p','No meats yet.','prep-meat-note'));}
 const setBusy=value=>{busy=value;for(const control of form.querySelectorAll('input,select,button'))if(control!==closeButton)control.disabled=value;};
 form.onsubmit=async event=>{event.preventDefault();if(busy)return;const percent=basisField.control.value==='percent',number=control=>control.value.trim()===''?null:Number(control.value);
  const value={name:nameField.control.value,unit:unitField.control.value,basis:basisField.control.value,...(percent?{share:number(shareField.control),costCents:costField.control.value.trim()===''?null:Math.round(Number(costField.control.value)*100)}:{amount:number(amountField.control),salesPer:number(salesField.control)}),morningPercent:number(morningField.control)??50,roundTo:number(roundField.control),notes:notesField.control.value,active:active.checked};
  setBusy(true);formStatus.textContent=word('Saving…');
  try{const saved=editing?await api('/items/'+editing.id,'PUT',{...value,revision:editing.revision}):await api('/items','POST',{...value,requestId});await load();setBusy(false);fill((state?.items||[]).find(meat=>meat.id===saved.id)||null);formStatus.textContent=word('Saved.');}
  catch(error){setBusy(false);formStatus.textContent=error.message;}};
 remove.onclick=async()=>{if(!editing||busy)return;if(!confirm(word('Delete {name}? Past rods and leftovers stay in history.',{name:editing.name})))return;setBusy(true);try{await api('/items/'+editing.id,'DELETE',{revision:editing.revision});await load();setBusy(false);fill(null);formStatus.textContent=word('Deleted.');}catch(error){setBusy(false);formStatus.textContent=error.message;}};
 add.onclick=()=>fill(null);closeButton.onclick=()=>{if(!busy)dialog.close();};dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
 manage.onclick=()=>{budgetField.value=state?.meatPercent??'';budgetStatus.textContent='';fill(null);dialog.showModal();nameField.control.focus();};
 document.addEventListener('prep-list-loaded',event=>{const next=event.detail?.date;if(!next)return;if(event.detail.quiet&&(saving.size||dialog.open||slot.contains(document.activeElement)))return;date=next;load();});
 (async()=>{try{actor=await window.appAccess.initialSession();if(date)load();}catch{}})();
})();
