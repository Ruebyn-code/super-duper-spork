// Supplier holiday closures in Suppliers & stock → each supplier's edit panel. Closed periods (for example
// 23 Dec – 10 Jan) apply to every store or to the stores you tick; no deliveries are expected while closed and
// Ordering warns staff to order enough to last until deliveries resume. Saved with its own Save closures button
// (PUT /api/suppliers/:id/closures, revision-checked); nothing saves while editing.
window.createSupplierClosures=({supplier,stores,api,canEdit=true})=>{
 const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 const form=node('form',undefined,'supplier-closures-editor'),rows=node('div',undefined,'supplier-closures-rows'),add=node('button','Add closed period'),save=node('button','Save closures'),status=node('p','','small');
 form.dataset.adminViews='suppliers';add.type='button';save.type='submit';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 form.append(node('h3','Holiday closures'),node('p','Dates this supplier is closed, such as a Christmas break, and which stores it affects. No deliveries are expected while closed, order deadlines inside the break move to the day before, and Ordering reminds those stores to order enough to last until deliveries resume.','small feature-instruction'),rows);
 if(canEdit)form.append(node('div',undefined,'supplier-closures-actions'));
 let revision=supplier.closuresRevision||0;const entries=[];
 const known=new Set(stores.map(store=>store.id));
 function storeName(id){return stores.find(store=>store.id===id)?.name||'';}
 function addRow(value={from:'',to:'',note:'',allLocations:true}){
  if(entries.length>=30)return;
  const entry=node('fieldset',undefined,'supplier-closure'),from=node('input'),to=node('input'),note=node('input'),all=node('input'),storeBox=node('div',undefined,'supplier-closure-stores'),remove=node('button','Remove');
  const id=value.id||(crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random().toString(16).slice(2,10)),hidden=(value.locationIds||[]).filter(store=>!known.has(store));
  for(const [input,label] of [[from,'closed from'],[to,'closed until']]){input.type='date';input.required=true;input.min='2000-01-01';input.max='2099-12-31';input.setAttribute('aria-label',supplier.name+' '+label);}
  from.value=value.from||'';to.value=value.to||'';note.type='text';note.maxLength=80;note.placeholder='e.g. Christmas break';note.value=value.note||'';
  all.type='checkbox';all.checked=value.allLocations!==false&&!value.locationIds?.length;
  const allLabel=node('label',undefined,'supplier-closure-all');allLabel.append(all,node('span','All stores'));
  const ticks=stores.map(store=>{const label=node('label',undefined,'supplier-closure-store'),box=node('input'),name=node('span',store.name);name.dataset.userText='';box.type='checkbox';box.value=store.id;box.checked=Boolean(value.locationIds?.includes(store.id));label.append(box,name);storeBox.append(label);return box;});
  const check=()=>{to.setCustomValidity(from.value&&to.value&&to.value<from.value?'The end date must be on or after the start date.':from.value&&to.value&&supplierDeliveryDays.closureDays({from:from.value,to:to.value})>92?'A closed period can be up to 92 days.':'');storeBox.hidden=all.checked;ticks[0]?.setCustomValidity(!all.checked&&!ticks.some(box=>box.checked)&&!hidden.length?'Choose All stores or at least one store.':'');};
  from.oninput=to.oninput=all.onchange=check;for(const box of ticks)box.onchange=check;
  const field=(title,input)=>{const label=node('label',title);label.append(input);return label;};
  remove.type='button';remove.setAttribute('aria-label','Remove closed period for '+supplier.name);
  const item={id,from,to,note,all,ticks,hidden};remove.onclick=()=>{entries.splice(entries.indexOf(item),1);entry.remove();add.disabled=entries.length>=30;};
  const dates=node('div',undefined,'supplier-closure-dates');dates.append(field('From',from),field('To',to),field('Note',note));if(canEdit)dates.append(remove);
  if(hidden.length)storeBox.append(node('p',hidden.length+(hidden.length===1?' archived store stays selected.':' archived stores stay selected.'),'small'));
  entry.append(node('legend','Closed period'),dates,allLabel,storeBox);rows.append(entry);entries.push(item);check();add.disabled=entries.length>=30;
  for(const control of entry.querySelectorAll('input'))control.disabled=!canEdit;
  return entry;
 }
 function render(list){rows.replaceChildren();entries.length=0;for(const value of list||[])addRow(value);if(!list?.length)rows.append(node('p','No closed periods yet.','small supplier-closures-empty'));}
 function read(){return entries.map(item=>({id:item.id,from:item.from.value,to:item.to.value,note:item.note.value.trim()||null,...(item.all.checked?{allLocations:true}:{locationIds:[...item.ticks.filter(box=>box.checked).map(box=>box.value),...item.hidden]})}));}
 add.onclick=()=>{rows.querySelector('.supplier-closures-empty')?.remove();const entry=addRow();entry?.querySelector('input')?.focus();};
 form.onsubmit=async event=>{event.preventDefault();if(!form.reportValidity())return;const controls=[...form.querySelectorAll('input,button')];for(const control of controls)control.disabled=true;status.textContent='Saving…';
  try{const result=await api('/api/suppliers/'+supplier.id+'/closures','PUT',{revision,closures:read()});revision=result.revision;supplier.closures=result.closures;supplier.closuresRevision=result.revision;render(result.closures);status.textContent=result.closures.length?'Closures saved. Ordering will warn the chosen stores before each break.':'Closures saved.';}
  catch(error){status.textContent=error.message;}finally{for(const control of controls)control.disabled=false;add.disabled=entries.length>=30;}};
 if(canEdit)form.querySelector('.supplier-closures-actions').append(add,save,status);else form.append(status);
 render(supplier.closures);
 return form;
};
