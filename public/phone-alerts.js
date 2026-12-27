/* Phone alerts for this browser (docs/phone-alerts.md): the switch, alert types and other devices shown in Notification
   settings, plus keeping this device's registration current. Nothing is asked for or registered until someone turns it on.
   Browser storage only remembers that this account chose alerts here. */
window.createPhoneAlerts=({request,open,changed,word})=>{
 const node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
 const supported='serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window,apple=/iPad|iPhone|iPod/.test(navigator.userAgent)||/Macintosh/.test(navigator.userAgent)&&navigator.maxTouchPoints>1,handheld=apple||/Android/.test(navigator.userAgent);
 let allowed=false,userId='',state=null,device=null,busy=false,note='',synced='';
 const key=()=>'opstack-phone-alerts-'+userId,chosen=()=>{try{return localStorage.getItem(key())==='on';}catch{return false;}},remember=on=>{try{if(on)localStorage.setItem(key(),'on');else localStorage.removeItem(key());}catch{}};
 const existing=async()=>{const registration=await navigator.serviceWorker.getRegistration('/');return registration?registration.pushManager.getSubscription():null;};
 const bytes=value=>Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0)),same=(a,b)=>a&&a.byteLength===b.length&&new Uint8Array(a).every((value,index)=>value===b[index]);
 async function connect(){
  if(!state)state=await request('/push');
  await navigator.serviceWorker.register('/push-worker.js',{scope:'/'});const registration=await navigator.serviceWorker.ready,publicKey=bytes(state.publicKey);let subscription=await registration.pushManager.getSubscription();
  if(subscription&&!same(subscription.options.applicationServerKey,publicKey)){await subscription.unsubscribe();subscription=null;}
  subscription||=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicKey});
  state=await request('/push','POST',{endpoint:subscription.endpoint,keys:subscription.toJSON().keys});device=state.devices.find(item=>item.current)||null;
 }
 async function disconnect(){const subscription=await existing();if(!subscription)return;const result=await request('/push/release','POST',{endpoint:subscription.endpoint});if(result.devices)state=result;await subscription.unsubscribe();}
 /* Once per page load: refresh this device's registration, or end one left on by someone else who used this browser. */
 async function sync(id,personal){
  // Shared kiosks and Opstack support never get a person's alerts.
  if(!id||synced===id)return;allowed=personal===true;if(!supported)return;synced=id;userId=id;device=null;state=null;
  try{if(allowed&&chosen()&&Notification.permission==='granted')await connect();else await disconnect();}catch(error){if(error.status===428||!error.status)synced='';}
  changed();
 }
 const on=()=>Boolean(device&&Notification.permission==='granted'&&chosen());
 async function run(action,success){if(busy)return;busy=true;note=word('Saving…');changed();try{await action();note=success||'';}catch(error){note=error.message;}finally{busy=false;changed();}}
 function turn(value){
  if(!value)return run(async()=>{await disconnect();remember(false);device=null;},word('Alerts are off on this device.'));
  // The permission question has to be the first thing after the tap.
  const asked=Notification.permission==='granted'?Promise.resolve('granted'):Notification.requestPermission();
  return run(async()=>{if(await asked!=='granted')throw Error(word('Alerts weren’t allowed, so they stay off.'));remember(true);try{await connect();}catch(error){remember(false);throw error.status?error:Error(word('This browser couldn’t turn alerts on. Check its notification settings and try again.'));}},word('Alerts are on for this device.'));
 }
 function render(categories){
  if(!allowed)return null;
  const section=node('section','app-notify-phone'),title=word(handheld?'Alerts on this phone':'Alerts on this computer');section.setAttribute('aria-label',title);
  if(!supported){
   if(!handheld)return null;const text=node('div','app-notify-phone-help');text.append(node('strong',undefined,title),node('small',undefined,word(apple?'Add OpStack to your Home Screen first, open it from there, then turn alerts on here.':'This browser can’t show alerts. Open OpStack in Chrome to turn them on.')));
   if(apple&&window.appInstall&&!window.appInstall.installed()){const how=node('button','app-notify-phone-button',word('Show me how'));how.type='button';how.onclick=()=>window.appInstall.open(how);text.append(how);}section.append(text);return section;
  }
  const denied=Notification.permission==='denied',label=node('label','app-notify-pref'),box=node('input'),text=node('span');box.type='checkbox';box.checked=on();box.disabled=busy||denied;box.id='app-phone-alerts';box.setAttribute('role','switch');
  text.append(node('strong',undefined,title),node('small',undefined,word(denied?'Alerts are blocked for OpStack in this device’s notification settings.':'Get alerts even when OpStack is closed.')));label.append(box,text);box.onchange=()=>turn(box.checked);section.append(label);
  if(on()&&state){
   const types=node('fieldset','app-notify-phone-types'),legend=node('legend',undefined,word('Alert me about'));types.append(legend);
   for(const category of categories.filter(category=>!category.muted)){const row=node('label'),input=node('input');input.type='checkbox';input.checked=state.types.includes(category.id);input.disabled=busy;input.dataset.alertType=category.id;row.append(input,node('span',undefined,word(category.name)));
    input.onchange=()=>{const next=state.types.filter(id=>id!==category.id);if(input.checked)next.push(category.id);return run(async()=>{state=await request('/push/types','PUT',{types:next});},word('Alert types saved.'));};types.append(row);}
   section.append(types,node('p','app-notify-settings-note',word('From 10 pm to 7 am only messages and early shifts come through. Everything else waits until 7 am. Signing out stops alerts on this device.')));
   const test=node('button','app-notify-phone-button',word('Send a test alert'));test.type='button';test.disabled=busy;test.onclick=()=>run(async()=>{const subscription=await existing();await request('/push/test','POST',{endpoint:subscription?.endpoint});},word('Test alert sent. It should appear in a few seconds.'));section.append(test);
   const others=state.devices.filter(item=>item.id!==device.id);if(others.length){const list=node('ul','app-notify-phone-devices');list.setAttribute('aria-label',word('Your other devices with alerts on'));for(const item of others){const row=node('li'),remove=node('button','app-notify-link',word('Remove'));remove.type='button';remove.disabled=busy;remove.setAttribute('aria-label',word('Stop alerts on {device}',{device:item.name}));remove.onclick=()=>run(async()=>{state=await request('/push/release','POST',{id:item.id});},word('Alerts stopped on that device.'));row.append(node('span',undefined,word('Also on: {device}',{device:item.name})),remove);list.append(row);}section.append(list);}
  }
  const message=node('p','app-notify-phone-status',note);message.setAttribute('role','status');section.append(message);return section;
 }
 if(supported)navigator.serviceWorker.addEventListener('message',event=>{if(event.data?.type==='opstack-open'&&/^\/(?!\/)/.test(event.data.href))open(event.data.href);});
 return{sync,render,on};
};
