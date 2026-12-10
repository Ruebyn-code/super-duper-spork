// Location settings → OpPOS: make, replace or remove the location's OpPOS key and show its connection status.
// The key is only ever shown once, straight after it is made (docs/oppos-integration.md).
(()=>{
 const ADDRESS='https://opstack.up.railway.app';
 const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined){e.textContent=text;window.appWording?.label(e,text);}if(cls)e.className=cls;return e;};
 const when=value=>{if(!value)return'';const date=new Date(value);return Number.isNaN(date.getTime())?'':date.toLocaleString('en-AU',{timeZone:'Australia/Melbourne',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'});};
 function create({record,host,api,isBusy=()=>false}){
  let status=null,loading=null,working=false;
  host.classList.add('location-oppos');
  const heading=node('h3','OpPOS'),intro=node('p','OpPOS sends this store’s sales every few minutes. Each store has its own key, and a key can only send sales for this store.','small location-oppos-intro');
  const facts=node('dl','', 'location-oppos-facts'),reveal=node('div',undefined,'location-oppos-reveal'),actions=node('div',undefined,'location-oppos-actions'),message=node('p','','small location-oppos-message');
  const make=node('button','Make key'),remove=node('button','Remove key','location-oppos-remove');make.type=remove.type='button';message.setAttribute('role','status');message.setAttribute('aria-live','polite');reveal.hidden=true;
  actions.append(make,remove);host.append(heading,intro,facts,reveal,actions,message);
  const row=(label,value)=>{const dt=node('dt',label),dd=node('dd',value||'—');facts.append(dt,dd);};
  function draw(){
   facts.replaceChildren();
   if(!status){row('Status',loading?'Loading…':'Not loaded');make.hidden=remove.hidden=true;return;}
   row('Status',status.connected?'Connected — key ending '+status.last4:'No key');
   if(status.connected)row('Key made',[when(status.createdAt),status.createdBy?.name&&'by '+status.createdBy.name].filter(Boolean).join(' '));
   row('Last sales received',status.lastReceivedAt?when(status.lastReceivedAt)+(status.lastReceivedDays?' · '+status.lastReceivedDays+(status.lastReceivedDays===1?' day':' days'):''):'Nothing yet');
   if(status.lastError){row('Last problem',when(status.lastErrorAt)+' — '+status.lastError);facts.lastElementChild.classList.add('location-oppos-error');}
   make.hidden=false;remove.hidden=!status.connected;make.textContent=status.connected?'Make new key':'Make key';
   setBusy(isBusy());
  }
  function setBusy(value){make.disabled=remove.disabled=Boolean(value)||working||!status;}
  function showKey(key){
   reveal.replaceChildren();reveal.hidden=false;
   const label=node('label','New OpPOS key — copy it now, it won’t be shown again'),field=node('input'),copy=node('button','Copy'),steps=node('p','','small');
   field.readOnly=true;field.value=key;field.spellcheck=false;field.autocomplete='off';field.className='location-oppos-key';copy.type='button';
   steps.textContent='In OpPOS open Central Management › Shop setup › OpStack, paste this key and use the address '+ADDRESS+'.';
   copy.addEventListener('click',async()=>{let done=false;try{await navigator.clipboard.writeText(key);done=true;}catch{field.focus();field.select();try{done=document.execCommand('copy');}catch{}}copy.textContent=done?'Copied':'Select and copy';});
   field.addEventListener('focus',()=>field.select());
   const line=node('div',undefined,'location-oppos-key-row');line.append(field,copy);label.append(line);reveal.append(label,steps);
  }
  async function run(task,done){if(working||isBusy())return;working=true;setBusy(true);message.textContent='';try{await task();if(done)message.textContent=done;}catch(error){message.textContent=error.message||'That didn’t work. Try again.';}finally{working=false;draw();}}
  make.addEventListener('click',()=>{
   if(status?.connected&&!confirm('Make a new OpPOS key? The current key stops working straight away, so OpPOS needs the new one.'))return;
   run(async()=>{const result=await api('/api/locations/'+encodeURIComponent(record.id)+'/oppos','POST',{});status=result.status;showKey(result.key);},'Key made. Copy it into OpPOS now.');
  });
  remove.addEventListener('click',()=>{
   if(!confirm('Remove the OpPOS key? OpPOS stops sending sales for this store until you make a new key.'))return;
   run(async()=>{status=await api('/api/locations/'+encodeURIComponent(record.id)+'/oppos','DELETE');reveal.hidden=true;reveal.replaceChildren();},'Key removed.');
  });
  draw();
  return{
   open(){if(loading)return loading;loading=(async()=>{draw();try{status=await api('/api/locations/'+encodeURIComponent(record.id)+'/oppos','GET');message.textContent='';}catch(error){message.textContent=error.message||'Unable to load OpPOS.';}finally{loading=null;draw();}})();return loading;},
   setBusy
  };
 }
 window.createLocationOppos=create;
})();
