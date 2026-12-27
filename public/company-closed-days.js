// Company Closed days: one popup listing every store's closed dates as rows (dates, note and a tick for each store closed).
// Saving writes each ticked store's own Closed dates (Edit location → Trading hours). Opening never saves.
(()=>{
 const node=(tag,text,className)=>{const element=document.createElement(tag);if(text!==undefined)element.textContent=text;if(className)element.className=className;return element;};
 let dialog,state=null,busy=false,company=null;
 async function api(method,body){const session=await window.appAccess?.initialSession?.();const response=await fetch('/api/locations/closed-days'+(company?.id?'?companyId='+encodeURIComponent(company.id):''),{method,headers:{'Content-Type':'application/json','X-CSRF-Token':session?.csrf||'',...(window.appLocationId?{'X-Location-Id':window.appLocationId}:{})},body:body===undefined?undefined:JSON.stringify(body)});const result=await response.json().catch(()=>({}));if(!response.ok){const error=Error(result.error||'Closed days could not be loaded.');error.status=response.status;throw error;}return result;}
 function build(){
  dialog=node('dialog',undefined,'closed-days-dialog');dialog.setAttribute('aria-labelledby','closed-days-title');
  const head=node('div',undefined,'closed-days-head'),title=node('h2','Closed days'),close=node('button','×','closed-days-close');title.id='closed-days-title';close.type='button';close.setAttribute('aria-label','Close');close.onclick=()=>attemptClose();head.append(title,close);
  const help=node('p','Choose the days a store is closed and tick each store. Saving fills in each store’s Closed dates under Edit location → Trading hours, and closed days are projected as $0 sales.','closed-days-help');
  const rows=node('div',undefined,'closed-days-rows'),empty=node('p','No closed days yet.','closed-days-empty'),add=node('button','+ Add closed day','closed-days-add');add.type='button';
  const foot=node('div',undefined,'closed-days-foot'),status=node('p','','closed-days-status'),cancel=node('button','Cancel'),save=node('button','Save closed days','submit');status.setAttribute('role','status');status.setAttribute('aria-live','polite');cancel.type='button';save.type='button';foot.append(status,cancel,save);
  const body=node('div',undefined,'closed-days-body');body.append(help,rows,empty,add);dialog.append(head,body,foot);document.body.append(dialog);
  Object.assign(dialog,{rowsHost:rows,emptyNote:empty,addButton:add,statusNote:status,saveButton:save});
  add.onclick=()=>{const row=addRow({locationIds:[]});row.querySelector('input').focus();refresh();};
  cancel.onclick=()=>attemptClose();save.onclick=()=>submit();
  dialog.addEventListener('cancel',event=>{event.preventDefault();attemptClose();});
  dialog.addEventListener('click',event=>{if(event.target===dialog)attemptClose();});
  dialog.addEventListener('input',()=>{dialog.dirty=true;});dialog.addEventListener('change',()=>{dialog.dirty=true;});
 }
 function refresh(){dialog.emptyNote.hidden=Boolean(dialog.rowsHost.children.length);dialog.addButton.disabled=busy||dialog.rowsHost.children.length>=200;for(const control of dialog.querySelectorAll('input,.closed-days-remove,.closed-days-foot button'))control.disabled=busy||(!state&&control!==dialog.querySelector('.closed-days-foot button'));}
 function addRow(entry){
  const row=node('fieldset',undefined,'closed-days-row'),dates=node('div',undefined,'closed-days-dates'),field=(text,input)=>{const label=node('label',text);label.append(input);return label;},from=node('input'),to=node('input'),note=node('input'),remove=node('button','×','closed-days-remove');
  from.type=to.type='date';from.required=true;from.value=entry.from||'';to.value=entry.to&&entry.to!==entry.from?entry.to:'';note.maxLength=80;note.value=entry.note||'';note.placeholder='e.g. Christmas Day';remove.type='button';remove.setAttribute('aria-label','Remove this closed day');
  from.onchange=()=>{to.min=from.value;};to.min=from.value;
  remove.onclick=()=>{row.remove();dialog.dirty=true;refresh();};
  dates.append(field('From',from),field('To (optional)',to),field('Note',note),remove);
  const stores=node('div',undefined,'closed-days-stores'),legend=node('span','Closed stores','closed-days-stores-label'),all=node('button','All','closed-days-all');all.type='button';stores.append(legend);
  const boxes=state.locations.map(location=>{const label=node('label',undefined,'closed-days-store'),box=node('input');box.type='checkbox';box.value=location.id;box.checked=entry.locationIds.includes(location.id);label.append(box,document.createTextNode(location.name));stores.append(label);return box;});
  all.onclick=()=>{const on=!boxes.every(box=>box.checked);for(const box of boxes)box.checked=on;dialog.dirty=true;};if(boxes.length>1)stores.append(all);
  row.append(dates,stores);
  row._read=()=>({from:from.value,...(to.value?{to:to.value}:{}),...(note.value.trim()?{note:note.value.trim()}:{}),locationIds:boxes.filter(box=>box.checked).map(box=>box.value)});
  row._check=()=>{if(!from.value){from.focus();return 'Choose the first date for each closed day, or remove it.';}if(to.value&&to.value<from.value){to.focus();return 'A closed day must end on or after it starts.';}if(!boxes.some(box=>box.checked)){(boxes[0]||from).focus();return 'Tick at least one store for each closed day.';}return '';};
  dialog.rowsHost.append(row);return row;
 }
 function render(){dialog.rowsHost.replaceChildren();for(const entry of state.entries)addRow(entry);dialog.dirty=false;refresh();}
 async function load(){busy=true;state=null;dialog.rowsHost.replaceChildren();refresh();dialog.statusNote.textContent='Loading closed days…';try{state=await api('GET');busy=false;render();dialog.statusNote.textContent=state.locations.length?'':'There are no stores you can manage in this company.';}catch(error){busy=false;refresh();dialog.statusNote.textContent=error.message;}}
 function attemptClose(){if(busy)return;if(dialog.dirty&&!confirm('Close without saving your closed days?'))return;dialog.close();dialog.opener?.focus?.();}
 async function submit(){
  if(busy||!state)return;const rows=[...dialog.rowsHost.children];for(const row of rows){const problem=row._check();if(problem){dialog.statusNote.textContent=problem;return;}}
  busy=true;refresh();dialog.statusNote.textContent='Saving closed days…';
  try{state=await api('PUT',{entries:rows.map(row=>row._read()),revision:state.revision});busy=false;render();dialog.statusNote.textContent='Closed days saved to each store.';}
  catch(error){busy=false;refresh();dialog.statusNote.textContent=error.message;}
 }
 window.companyClosedDays={open(options={}){if(busy&&dialog?.open)return;if(!dialog)build();company=options.companyId?{id:options.companyId,name:options.companyName||''}:null;dialog.querySelector('#closed-days-title').textContent=company?.name?'Closed days · '+company.name:'Closed days';dialog.opener=document.activeElement;if(!dialog.open)dialog.showModal();load();}};
})();
