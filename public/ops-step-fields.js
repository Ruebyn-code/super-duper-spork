window.createOpsStepFields=({ui,data,field,input,choices,onChange,upload,status,uploading})=>{
 const model=opsStepModel,el=(tag,cls)=>{const node=document.createElement(tag);if(cls)node.className=cls;return node;};
 const button=(key,action)=>{const node=ui('button',key);node.type='button';node.onclick=action;return node;};
 function render(step,answer,{readonly,run}){
  const host=el('div','ops-step-control');let read,inspect=()=>answer;
  const accessible=node=>{node.id='ops-answer-'+step.id;node.setAttribute('aria-label',step.title);node.disabled=readonly;return node;};
  if(step.type==='number'){
   const control=accessible(input('text')),wrap=el('div','ops-number-entry');let value=answer??null,invalid=false;control.inputMode=step.format==='integer'?'numeric':'decimal';control.placeholder=model.formatNumber(step,0);
   function parse(){const raw=control.value.trim().replace(/,/g,'').replace(/^[\u2212\u2013\u2014\uFE63\uFF0D]/,'-');invalid=raw!==''&&!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw);value=raw===''?null:invalid?null:Number(raw);if(value!==null&&!model.validNumber(step,value))invalid=true;control.setAttribute('aria-invalid',String(invalid));}
   function format(){if(!invalid)control.value=model.formatNumber(step,value);}
   control.onfocus=()=>{if(!invalid)control.value=value===null?'':String(value);};control.oninput=()=>{parse();onChange();};control.onblur=format;format();wrap.append(control);
   // Phone number keypads have no minus key, so steps that allow negatives (e.g. freezer temperatures) get a ± button.
   if(!readonly&&(step.min==null||step.min<0)){const sign=el('button','ops-number-sign');sign.type='button';sign.textContent='±';const name=window.interfaceLabel?interfaceLabel('Switch between plus and minus'):'Switch between plus and minus';sign.setAttribute('aria-label',name+': '+step.title);sign.title=name;sign.onmousedown=event=>event.preventDefault();sign.onclick=()=>{const focused=document.activeElement===control;if(value!==null&&!invalid){value=-value||0;control.value=String(value);parse();if(!focused)format();}else{const raw=control.value.trim();control.value=raw.startsWith('-')?raw.slice(1):'-'+raw;parse();control.focus();}onChange();};wrap.append(sign);wrap.classList.add('has-sign');}
   host.append(wrap);
   const limits=[];if(step.min!=null)limits.push('Min '+model.formatNumber(step,step.min));if(step.max!=null)limits.push('Max '+model.formatNumber(step,step.max));if(limits.length)host.append(data('p',limits.join(' · '),'ops-help'));
   inspect=()=>invalid?NaN:value;read=({focus=false}={})=>{if(invalid){if(focus)control.focus();throw Error('Enter a number matching the format and limits for '+step.title+'.');}return value;};
  }
  if(step.type==='datetime'){
   const control=accessible(input(step.dateMode==='date'?'date':step.dateMode==='time'?'time':'datetime-local',answer));host.append(control);if(step.dateMode==='datetime')host.append(ui('p','Dates and times use Australia/Melbourne.','ops-help'));read=()=>control.value||null;inspect=read;
  }
  if(step.type==='selection'||step.type==='buttons'){
   const values=Array.isArray(answer)?answer:answer?[answer]:[],available=step.type==='buttons'?(step.options||[]).map(value=>({value,label:value})):(run.selectionOptions?.[step.id]||[]).map(option=>({...option})),saved=run.selectionLabels?.[step.id]||{};
   for(const value of values)if(!available.some(option=>option.value===value)&&saved[value])available.push({value,label:saved[value]});
   const style=model.buttonStyle(step);
   if(style){
    // Button steps: one tap picks an answer (tap it again to clear). Passing/failing answers colour green/red when a pass rule is set.
    const group=el('div','ops-button-set ops-button-set-'+(style.startsWith('rating-')?'rating':style==='satisfaction'?'satisfaction':'choices')),name='ops-buttons-'+step.id+'-'+Math.random().toString(36).slice(2),radios=[],faces=['😞','🙁','😐','🙂','😄'],passing=step.passRule?.options;
    group.setAttribute('role','radiogroup');group.setAttribute('aria-label',step.title);group.id='ops-answer-'+step.id;if(style.startsWith('rating-'))group.style.setProperty('--ops-button-count',String(Math.min(available.length,10)));
    for(const [index,option] of available.entries()){
     const choice=el('label','ops-button-choice'),radio=input('radio'),text=data('span',option.label,'ops-button-label');radio.name=name;radio.value=option.value;radio.checked=values.includes(option.value);radio.disabled=readonly;
     if(passing)choice.classList.add(passing.includes(option.value)?'is-pass':'is-fail');
     if(style==='satisfaction'&&available.length===5){const face=el('span','ops-button-face');face.textContent=faces[index];face.setAttribute('aria-hidden','true');choice.append(radio,face,text);}else choice.append(radio,text);
     let was=false;radio.addEventListener('pointerdown',()=>{was=radio.checked;});radio.addEventListener('keydown',event=>{if(event.key===' ')was=radio.checked;});
     radio.addEventListener('click',()=>{if(was&&!step.required){radio.checked=false;}was=false;onChange();});radio.addEventListener('change',onChange);
     radios.push(radio);group.append(choice);
    }
    host.append(group);if(!available.length)host.append(ui('p','No choices have been added to this step.','ops-help'));
    read=()=>radios.find(radio=>radio.checked)?.value||null;inspect=read;
   }else{
   if(readonly){const pills=el('div','ops-options');for(const value of values)pills.append(data('span',saved[value]||available.find(option=>option.value===value)?.label||value,'ops-badge'));host.append(pills);}
   else{const control=accessible(el('select'));control.multiple=step.multiple;choices(control,[...(!step.multiple?[['','Choose an option']]:[]),...available.map(option=>[option.value,option.label])],step.multiple?'':answer||'');if(step.multiple)for(const option of control.options)option.selected=values.includes(option.value);host.append(control);if(!available.length)host.append(ui('p','No selections are available for this location.','ops-help'));control.onchange=onChange;read=()=>step.multiple?[...control.selectedOptions].map(option=>option.value):control.value||null;inspect=read;}
   }
  }
  if(['media','file'].includes(step.type)){
   let ids=Array.isArray(answer)?[...answer]:[];const files=el('div','ops-submissions');host.append(files);
   function list(){files.replaceChildren();for(const id of ids){const asset=run.resources?.[id];if(!asset)continue;const row=el('div','ops-submission');if(asset.mime.startsWith('image/')){const image=el('img','ops-photo');image.src=asset.url;image.alt=asset.name;row.append(image);}else if(asset.mime.startsWith('video/')){const video=el('video','ops-video');video.controls=true;video.playsInline=true;video.preload='metadata';video.src=asset.url;row.append(video);}const link=data('a',asset.name,'ops-file-link');link.href=asset.url;link.target='_blank';link.rel='noopener';row.append(link,data('small',(asset.size/1000000).toFixed(2)+' MB'));if(!readonly)row.append(button('Remove file',()=>{ids=ids.filter(value=>value!==id);list();uploading(0,step.id);onChange();}));files.append(row);}}
   list();if(!readonly){const control=accessible(input('file'));control.multiple=step.maxFiles>1;const photos='.png,.jpg,.jpeg,.gif,.webp',videos='.mp4,.webm,.mov';control.accept=step.type==='file'?photos+','+videos+',.pdf,.txt,.csv,.docx,.xlsx,.pptx,.zip,.mp3,.m4a,.wav,.ogg':step.mediaKind==='photo'?photos:step.mediaKind==='video'?videos:photos+','+videos;
    const accept=async selected=>{if(!selected.length)return;if(ids.length+selected.length>step.maxFiles){uploading(0,step.id,true);status('This step allows up to '+step.maxFiles+' files.',true);control.value='';return;}if(selected.some(file=>file.size>(/\.(mp4|webm|mov)$/i.test(file.name)?25000000:10000000))){uploading(0,step.id,true);status('Files can be up to 10 MB; videos up to 25 MB.',true);control.value='';return;}
     let failed=false;control.disabled=true;for(const camera of cameraButtons)camera.disabled=true;files.inert=true;uploading(1,step.id);status('Uploading files…');try{for(const file of selected){const asset=await upload(step.id,file);run.resources||={};run.resources[asset.id]=asset;ids.push(asset.id);onChange();}status('Files uploaded. Saving automatically…');}catch(error){failed=true;status(error.message,true);}finally{list();control.disabled=false;for(const camera of cameraButtons)camera.disabled=false;files.inert=false;control.value='';uploading(-1,step.id,failed);}
    };
    const cameraButtons=[];
    if(step.type==='media'&&window.cameraCapture){
     // Photo / video steps are camera-only: take the picture or record the clip now, no file uploads.
     const row=el('div','ops-camera-actions');
     for(const kind of ['photo','video']){if(step.mediaKind&&step.mediaKind!=='both'&&step.mediaKind!==kind)continue;const take=button(kind==='photo'?'Take photo':'Record video',async()=>{if(ids.length>=step.maxFiles){status('This step allows up to '+step.maxFiles+' files.',true);return;}const file=await window.cameraCapture[kind]({parent:take.closest('dialog')||document.body});if(file)await accept([file]);});take.classList.add('ops-camera-button');take.dataset.camera=kind;take.innerHTML=(kind==='photo'?'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13" r="3.5"/></svg>':'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3"/></svg>');take.append(ui('span',kind==='photo'?'Take photo':'Record video'));cameraButtons.push(take);row.append(take);}
     if(!window.cameraCapture.available())row.append(ui('p','Open this checklist on a phone or tablet with a camera to add photos or videos.','ops-help'));
     host.append(row,ui('p','Use the camera to capture photos (and videos up to 60 seconds).','ops-help'));
    }else{control.onchange=()=>accept([...control.files]);host.append(control,ui('p','Files up to 10 MB; videos up to 25 MB.','ops-help'));}}
   read=()=>ids;inspect=read;
  }
  if(step.type==='signature'){
   const saved=answer&&typeof answer==='object'?answer:null,name=accessible(input('text',saved?.name??answer??'',500));let assetId=saved?.assetId||null,ink=false,pen=false,inkVersion=0,mode=step.signatureMode==='drawn'||assetId?'drawn':'typed';host.append(field('Signer name',name));name.oninput=onChange;
   const tools=el('div','ops-signature-tools'),drawing=el('div','ops-signature-drawing'),canvas=el('canvas','ops-signature-canvas'),image=el('img','ops-signature-image');canvas.width=1000;canvas.height=260;canvas.setAttribute('aria-label','Draw your signature');image.alt='Saved signature';const context=canvas.getContext('2d');context.lineWidth=3;context.lineCap='round';context.strokeStyle='#172c3c';
   function display(){drawing.hidden=mode!=='drawn';canvas.hidden=Boolean(assetId);image.hidden=!assetId;if(assetId)image.src=run.resources?.[assetId]?.url||'/api/ops-management/media/'+assetId;}
   if(!readonly){if(step.signatureMode==='either'){const typed=button('Type name',()=>{mode='typed';display();onChange();}),draw=button('Draw signature',()=>{mode='drawn';display();onChange();});tools.append(typed,draw);}const clear=button('Clear signature',()=>{inkVersion++;assetId=null;ink=false;context.clearRect(0,0,canvas.width,canvas.height);display();onChange();});drawing.append(clear);}
   const point=event=>{const rect=canvas.getBoundingClientRect();return{x:(event.clientX-rect.left)*canvas.width/rect.width,y:(event.clientY-rect.top)*canvas.height/rect.height};};
   canvas.onpointerdown=event=>{if(readonly||event.button!==0)return;event.preventDefault();name.blur();pen=true;inkVersion++;canvas.setPointerCapture(event.pointerId);const{x,y}=point(event);context.beginPath();context.moveTo(x,y);context.lineTo(x+.1,y+.1);context.stroke();ink=true;onChange();};canvas.onpointermove=event=>{if(!pen)return;inkVersion++;const{x,y}=point(event);context.lineTo(x,y);context.stroke();};canvas.onpointerup=canvas.onpointercancel=()=>{if(pen){pen=false;onChange();}};drawing.prepend(canvas,image);host.append(tools,drawing);display();
   if(readonly){tools.hidden=true;canvas.hidden=true;name.disabled=true;}
   inspect=()=>mode==='typed'?name.value.trim()||null:assetId?{name:name.value,assetId}:ink?{name:name.value,drawn:true}:null;
   read=async()=>{if(mode==='typed')return name.value.trim()||null;if(pen)throw Error('Finish drawing your signature to save automatically.');if((ink||assetId)&&!name.value.trim())throw Error('Add the signer name to save the signature.');if(!ink&&!assetId){if(name.value.trim())throw Error('Draw or clear the signature to save automatically.');return null;}const signer=name.value;if(ink){const version=inkVersion,blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));if(!blob)throw Error('Unable to save the signature.');const asset=await upload(step.id,new File([blob],'signature.png',{type:'image/png'}));run.resources||={};run.resources[asset.id]=asset;if(version===inkVersion&&mode==='drawn'){assetId=asset.id;ink=false;display();}return{name:signer,assetId:asset.id};}return{name:signer,assetId};};
  }
  // Prep list (Prep & labels → Prep list): the store's prep items for the run's date (optionally one station) with a tick
  // box each. Ticks save straight to the prep list (the same records as the Prep list page); the step's answer becomes
  // "done" once every shown item is ticked off, which the server checks again. Previews only describe it.
  if(step.type==='prep-list'){
   const box=el('div','ops-prep-items'),note=el('p','ops-help'),label=key=>window.interfaceLabel?interfaceLabel(key):key;host.append(box);
   const amount=value=>Number(value).toLocaleString('en-AU',{maximumFractionDigits:3}),station=String(step.prepStation||'').trim().toLocaleLowerCase();
   let rows=null,prep=null,session=null;const live=Boolean(run?.id&&run?.locationId&&run?.workDate);
   inspect=()=>rows===null?(answer??null):rows.every(row=>row.done)?'done':null;read=()=>inspect();
   if(!live){box.append(ui('p','When this checklist runs, the store’s prep list for that day shows here with a tick box for each item.','ops-help'));}
   else{
    async function call(route,method='GET',body){session??=await window.appAccess?.initialSession?.().catch(()=>null);const response=await fetch('/api/prep-list'+route,{method,cache:'no-store',headers:{'Content-Type':'application/json','X-Location-Id':run.locationId,'X-CSRF-Token':session?.csrf||''},body:body===undefined?undefined:JSON.stringify(body)});const value=await response.json().catch(()=>({}));if(!response.ok)throw Object.assign(Error(value.error||label('Unable to load the prep list.')),{status:response.status});return value;}
    function draw(){
     const focused=document.activeElement?.dataset?.prepKey;
     box.replaceChildren(...rows.map(row=>{const line=el('label','ops-prep-item'+(row.done?' is-done':'')),tick=input('checkbox'),name=data('span',row.name,'ops-prep-name'),detail=[];
      const todo=row.toPrep??row.amount;if(todo!==null&&todo!==undefined)detail.push(amount(todo)+(row.unit?' '+row.unit:''));if(row.station&&!station)detail.push(row.station);
      tick.checked=row.done;tick.disabled=readonly||!prep.canTick;tick.dataset.prepKey=row.id;tick.setAttribute('aria-label',row.name);
      tick.onchange=async()=>{tick.disabled=true;note.textContent=label('Saving…');try{await call('/tick','POST',{date:prep.date,itemId:row.id,done:tick.checked,revision:row.tickRevision});note.textContent=label('Saved.');}catch(error){note.textContent=error.message;}await load();};
      line.append(tick,name,data('span',detail.join(' · '),'ops-prep-detail'));return line;}));
     if(!rows.length)box.append(ui('p',station?'No prep items for this station on this day.':'No prep items on this day.','ops-help'));
     if(!prep.canTick&&!readonly)box.append(ui('p','Prep items can only be ticked off on the day.','ops-help'));
     box.append(note);
     if(focused){const again=box.querySelector('[data-prep-key="'+focused+'"]');if(again&&!again.disabled)again.focus({preventScroll:true});}
    }
    async function load(){try{prep=await call('?date='+encodeURIComponent(run.workDate));rows=prep.rows.filter(row=>!row.removed&&(!station||String(row.station||'').trim().toLocaleLowerCase()===station));draw();if(!readonly)onChange();}catch(error){box.replaceChildren(data('p',error.message,'ops-help'));}}
    box.append(ui('p','Loading prep list…','ops-help'));load();
   }
  }
  // Meat rods (Prep list → Meat rods): the store's meats for the run's date with boxes for what each rod came to and/or the
  // leftover at close. Amounts save straight to the meat rods records (the same ones as the Prep list); the step's answer
  // becomes "done" once every amount it asks for is entered, which the server checks again. Previews only describe it.
  if(step.type==='meat-rods'){
   const keys={all:['morning','afternoon','leftover'],morning:['morning'],afternoon:['afternoon'],leftover:['leftover']}[step.meatPart||'all']||['morning','afternoon','leftover'];
   const box=el('div','ops-meat-rods'),note=el('p','ops-help'),label=key=>window.interfaceLabel?interfaceLabel(key):key;host.append(box);
   const amount=value=>Number(value).toLocaleString('en-AU',{maximumFractionDigits:3});
   let rows=null,meat=null,session=null;const live=Boolean(run?.id&&run?.locationId&&run?.workDate);
   const complete=()=>Array.isArray(rows)&&rows.every(row=>keys.every(key=>key==='leftover'?row.leftover.quantity!==null:row[key].made!==null));
   inspect=()=>rows===null?(answer??null):complete()?'done':null;read=()=>inspect();
   if(!live){box.append(ui('p','When this checklist runs, the store’s meat rods for that day show here with a box for each amount to enter.','ops-help'));}
   else{
    async function call(route,method='GET',body){session??=await window.appAccess?.initialSession?.().catch(()=>null);const response=await fetch('/api/prep-list/meat'+route,{method,cache:'no-store',headers:{'Content-Type':'application/json','X-Location-Id':run.locationId,'X-CSRF-Token':session?.csrf||''},body:body===undefined?undefined:JSON.stringify(body)});const value=await response.json().catch(()=>({}));if(!response.ok)throw Object.assign(Error(value.error||label('Unable to load the meat rods.')),{status:response.status});return value;}
    const entry=(row,key)=>{const wrap=el('label','ops-meat-entry'),control=input('number'),unit=row.unit||'kg',saved=key==='leftover'?row.leftover.quantity:row[key].made,plan=key==='leftover'?null:row[key].planned;
     control.min='0';control.step='0.001';control.inputMode='decimal';control.value=saved===null?'':String(saved);control.dataset.saved=control.value;control.placeholder=plan===null||plan===undefined?'':amount(plan);control.disabled=readonly||!meat.canEdit;
     control.setAttribute('aria-label',row.name+' '+(key==='leftover'?label('left over at close'):key==='morning'?label('morning rod made'):label('afternoon rod made')));
     control.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();control.blur();}};
     control.onchange=async()=>{const raw=control.value.trim();if(raw===control.dataset.saved)return;const quantity=raw===''?null:Number(raw);if(quantity!==null&&(!Number.isFinite(quantity)||quantity<0)){note.textContent=label('Enter an amount from 0, or leave it blank.');control.value=control.dataset.saved;return;}
      control.disabled=true;note.textContent=label('Saving…');
      try{await call(key==='leftover'?'/leftover':'/rod','POST',key==='leftover'?{date:run.workDate,itemId:row.id,quantity,revision:row.leftover.revision}:{date:run.workDate,itemId:row.id,rod:key,quantity,revision:row[key].revision});note.textContent=label('Saved.');}
      catch(error){note.textContent=error.message;}
      await load();};
     const caption=key==='leftover'?label('Left over at close'):(key==='morning'?label('Morning rod'):label('Afternoon rod'))+(plan===null||plan===undefined?'':' · '+label('plan')+' '+amount(plan)+' '+unit);
     wrap.append(data('span',caption,'ops-meat-caption'),control,data('span',unit,'ops-meat-unit'));return wrap;};
    function draw(){
     const focused=document.activeElement?.dataset?.meatKey;
     box.replaceChildren(...rows.map(row=>{const card=el('div','ops-meat-card'),head=el('div','ops-meat-head');head.append(data('strong',row.name),data('span',row.total===null?label('No plan yet'):amount(row.total)+' '+(row.unit||'kg'),'ops-meat-total'));card.append(head);
      for(const key of keys){const node=entry(row,key);node.querySelector('input').dataset.meatKey=row.id+':'+key;card.append(node);}return card;}));
     if(!rows.length)box.append(ui('p','No meat rods are set up for this store yet.','ops-help'));
     if(!meat.canEdit&&!readonly)box.append(ui('p','Meat rods can only be entered for today or yesterday.','ops-help'));
     box.append(note);
     if(focused){const again=box.querySelector('[data-meat-key="'+focused+'"]');if(again&&!again.disabled)again.focus({preventScroll:true});}
    }
    async function load(){try{meat=await call('?date='+encodeURIComponent(run.workDate));rows=meat.rows.filter(row=>!row.removed);draw();if(!readonly)onChange();}catch(error){box.replaceChildren(data('p',error.message,'ops-help'));}}
    box.append(ui('p','Loading meat rods…','ops-help'));load();
   }
  }
  return{host,read,inspect};
 }
 return{render};
};
