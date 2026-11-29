/* Cross-device live updates (parent shell only). Pages already refresh when another tab in this browser saves
   something, through localStorage "…-updated" keys. Those never leave the device, so this script asks the server for
   saves made elsewhere (GET /api/live-changes, topic + location only) and writes the same keys, which every open page
   in this tab and other tabs already listens to. Read-only: it never saves app data, and it pauses while the tab is hidden. */
(()=>{
 if(window.top!==window||window.liveSync)return;
 const INTERVAL=10000;let cursor=null,timer=null,busy=false,stopped=false;
 const companyId=()=>window.appCompanyId||'';
 function keys(topic,locationId){
  /* No location means a company-wide change: refresh this device's own location. */
  locationId=locationId||window.appLocationId||'';
  const scope='location-'+(locationId||''),company=companyId(),place=company+'-'+(locationId||'');
  switch(topic){
   case 'sales':return['souvlaki-sales-updated-'+scope];
   case 'hourly-sales':return['opstack-hourly-sales-'+scope];
   case 'weekly-report':return['souvlaki-weekly-report-updated-'+scope];
   case 'operating-expenses':return['souvlaki-operating-expenses-updated-'+scope];
   case 'invoices':return['souvlaki-invoices-updated-'+scope];
   case 'stock-prices':return['opstack-stock-prices-updated-'+company];
   case 'usage':return['souvlaki-usage-updated-'+scope];
   case 'order-delivery':return['opstack-order-delivery-updated-'+place];
   case 'supplier-deliveries':return['opstack-supplier-deliveries-updated-'+place];
   case 'transfers':return['opstack-transfers-updated'];
   case 'messages':return['souvlaki-messages-updated'];
   case 'required-posts':return['souvlaki-required-posts-updated'];
   case 'clock':return['opstack-clock-updated'];
   case 'roster':return['opstack-roster-updated'];
   case 'learning':return['opstack-learning-updated'];
   case 'checklists':return['opstack-ops-updated'];
   case 'location-setup':return['opstack-location-setup-changed'];
   default:return[];
  }
 }
 function signal(key,value){
  let first=true;
  try{first=localStorage.getItem(key)!==value;if(first)localStorage.setItem(key,value);}catch{}
  /* localStorage events reach every other page (including this tab's content frame); the shell needs its own copy.
     Another tab that already relayed the same change leaves the value equal, so nothing fires twice. */
  if(first)try{window.dispatchEvent(new StorageEvent('storage',{key,newValue:value}));}catch{}
 }
 async function poll(){
  if(busy||stopped||document.hidden)return;busy=true;
  try{
   const response=await fetch('/api/live-changes'+(cursor===null?'':'?since='+cursor),{cache:'no-store',credentials:'same-origin'});
   if(response.status===401){stopped=true;return;}
   if(!response.ok)return;
   const data=await response.json();
   if(!data.reset)for(const change of data.changes||[])for(const topic of change.topics||[])for(const key of keys(topic,change.locationId))signal(key,'live-'+change.seq);
   cursor=Number.isSafeInteger(data.seq)?data.seq:cursor;
   if(data.changes?.length)window.dispatchEvent(new CustomEvent('live-changes',{detail:{changes:data.changes}}));
  }catch{}finally{busy=false;}
 }
 function schedule(){clearInterval(timer);timer=setInterval(poll,INTERVAL);}
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){stopped=false;poll();}});
 window.addEventListener('focus',()=>{stopped=false;poll();});
 window.addEventListener('online',()=>poll());
 window.liveSync={poll,keys};
 poll();schedule();
})();
