/* OpPOS integration (docs/oppos-integration.md). Each location may have one OpPOS key: OpPOS posts that store's calendar-day
   gross sales (daily totals and 24 hourly amounts, integer cents, Australia/Melbourne) to POST /api/integrations/oppos/sales
   with `Authorization: Bearer <key>`. Every send REPLACES the days it names, so repeats change nothing.
   Keys look like `opk.<networkId>.<43 random base64url characters>`: the network part lets the platform router pick the
   right network; only a SHA-256 hash of the whole key is stored (oppos-keys.json, 0600) and compared timing-safely.
   A key can only ever write its own location's daily sales (sales.js) and hourly sales (hourly-sales.js). Never log keys. */
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const sales=require('./sales'),hourlySales=require('./hourly-sales'),time=require('./public/rostering-model');
const ROUTE='/api/integrations/oppos/sales',FILE='oppos-keys.json',MAX_DAYS=92,BODY_LIMIT=200*1024;
const KEY_PATTERN=/^opk\.([-a-zA-Z0-9]{1,100})\.([A-Za-z0-9_-]{43})$/;
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const hash=key=>crypto.createHash('sha256').update(String(key)).digest('hex');
const KEY_PROBLEM='The OpPOS key is missing, wrong or no longer active. Make a new key in OpStack (Locations › Edit location › OpPOS) and paste it into OpPOS.';
/* Sliding one-minute counters: rate limits for each key and each IP address. */
function limiter({max,windowMs=60000,now=Date.now}){
 const hits=new Map();
 return{take(key){const at=now(),list=(hits.get(key)||[]).filter(time=>time>at-windowMs);if(list.length>=max){hits.set(key,list);return false;}list.push(at);hits.set(key,list);if(hits.size>5000)for(const [name,times] of hits)if(!times.some(time=>time>at-windowMs))hits.delete(name);return true;}};
}
/* The network a presented key belongs to (used by the platform router), or null. Never says whether it exists. */
function networkOf(header){const key=bearer(header);return key?.match(KEY_PATTERN)?.[1]||null;}
function bearer(header){const match=String(header||'').match(/^Bearer\s+(\S+)\s*$/i);return match?match[1]:null;}
const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value&&value>='2000-01-01';
const money=cents=>'$'+(cents/100).toLocaleString('en-AU',{minimumFractionDigits:2,maximumFractionDigits:2});
/* Validates an OpPOS sales body. Returns [{date,totalCents,hours}] sorted by date; throws 400 with a plain-English message. */
function validate(input,{today}){
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Send the sales as a JSON object with a "days" list.');
 if(input.source!==undefined&&typeof input.source!=='string')fail('"source" must be text, such as "OpPOS".');
 if(input.store!==undefined&&(typeof input.store!=='string'||input.store.length>200))fail('"store" must be the store name as text (up to 200 characters).');
 if(!Array.isArray(input.days)||!input.days.length)fail('Send at least one day in "days".');
 if(input.days.length>MAX_DAYS)fail('Send at most '+MAX_DAYS+' days at once. This send has '+input.days.length+'.');
 const seen=new Set(),days=[];
 input.days.forEach((day,index)=>{
  const where='Day '+(index+1)+(typeof day?.date==='string'&&day.date.length<=20?' ('+day.date+')':'');
  if(!day||typeof day!=='object'||Array.isArray(day))fail(where+' must be an object with "date", "totalCents" and "hours".');
  if(!validDate(day.date))fail(where+': "date" must be a real date written as YYYY-MM-DD.');
  if(day.date>today)fail(where+' is in the future. Only send days up to today ('+today+', Melbourne time).');
  if(seen.has(day.date))fail(day.date+' is in this send more than once. Send each date only once.');seen.add(day.date);
  if(!Array.isArray(day.hours)||day.hours.length!==24)fail(where+': "hours" must have exactly 24 amounts (midnight to 11 pm), in cents.');
  if(day.hours.some(value=>!Number.isSafeInteger(value)||value<0))fail(where+': every hourly amount must be a whole number of cents, 0 or more.');
  if(!Number.isSafeInteger(day.totalCents)||day.totalCents<0)fail(where+': "totalCents" must be a whole number of cents, 0 or more.');
  if(day.totalCents>sales.maximumDailyCents)fail(where+': the total is more than OpStack allows for one day ('+money(sales.maximumDailyCents)+').');
  const sum=day.hours.reduce((total,value)=>total+value,0);
  if(sum!==day.totalCents)fail(where+': the hourly amounts add up to '+money(sum)+' but "totalCents" is '+money(day.totalCents)+'. They must match.');
  days.push({date:day.date,totalCents:day.totalCents,hours:[...day.hours]});
 });
 return days.sort((a,b)=>a.date.localeCompare(b.date));
}
function createStore(dataDir,{networkId='default',now=Date.now,salesStore,hourlyStore,locations,featureOff=async()=>false,onChange=()=>{}}={}){
 const file=path.join(dataDir,FILE);let queue=Promise.resolve();
 const perKey=limiter({max:60,now}),perIp=limiter({max:600,now}),failures=limiter({max:30,now});
 async function read(){try{const data=JSON.parse(await fs.readFile(file,'utf8'));return{revision:Number.isSafeInteger(data.revision)?data.revision:0,locations:data.locations&&typeof data.locations==='object'?data.locations:{}};}catch(error){if(error.code==='ENOENT')return{revision:0,locations:{}};throw error;}}
 function mutate(change){const task=queue.then(async()=>{const data=await read(),result=await change(data);if(result?.skip)return result.value;data.revision++;await fs.mkdir(path.dirname(file),{recursive:true});const temporary=file+'.'+crypto.randomUUID()+'.tmp';try{await fs.writeFile(temporary,JSON.stringify(data,null,2),{mode:0o600});await fs.rename(temporary,file);}finally{await fs.rm(temporary,{force:true});}return result?.value;});queue=task.catch(()=>{});return task;}
 const view=(entry)=>({connected:Boolean(entry?.keyHash),last4:entry?.keyHash?entry.last4:null,createdAt:entry?.keyHash?entry.createdAt:null,createdBy:entry?.keyHash?entry.createdBy||null:null,lastReceivedAt:entry?.lastReceivedAt||null,lastReceivedDays:entry?.lastReceivedDays??null,lastErrorAt:entry?.lastErrorAt||null,lastError:entry?.lastError||null,revision:entry?.revision||0});
 async function status(location){const entry=(await read()).locations[location.id];return view(entry?.companyId===(location.companyId||'default')?entry:null);}
 /* Make (or replace) the location's key. The old key stops working as soon as this saves. The key is returned once. */
 async function issue(actor,location){
  const secret=crypto.randomBytes(32).toString('base64url'),key='opk.'+networkId+'.'+secret;
  const saved=await mutate(data=>{const previous=data.locations[location.id]?.companyId===(location.companyId||'default')?data.locations[location.id]:{};const entry={...previous,companyId:location.companyId||'default',keyHash:hash(key),last4:secret.slice(-4),createdAt:new Date(now()).toISOString(),createdBy:{id:actor.id,name:String(actor.username||'').slice(0,120)},revision:(previous.revision||0)+1};data.locations[location.id]=entry;return{value:entry};});
  return{key,status:view(saved)};
 }
 async function remove(location){return view(await mutate(data=>{const entry=data.locations[location.id];if(!entry?.keyHash||entry.companyId!==(location.companyId||'default'))return{skip:true,value:entry?.companyId===(location.companyId||'default')?entry:null};const{keyHash,last4,createdAt,createdBy,...rest}=entry;data.locations[location.id]={...rest,revision:(entry.revision||0)+1};return{value:data.locations[location.id]};}));}
 /* The location a presented key belongs to, compared timing-safely against every stored hash. */
 async function authenticate(key){
  if(!key||!KEY_PATTERN.test(key)||key.match(KEY_PATTERN)[1]!==networkId)return null;
  const presented=Buffer.from(hash(key),'hex');let found=null;
  for(const [locationId,entry] of Object.entries((await read()).locations)){if(typeof entry?.keyHash!=='string'||entry.keyHash.length!==64)continue;if(crypto.timingSafeEqual(presented,Buffer.from(entry.keyHash,'hex'))&&!found)found={locationId,companyId:entry.companyId};}
  return found;
 }
 const note=(locationId,changes)=>mutate(data=>{const entry=data.locations[locationId];if(!entry)return{skip:true};Object.assign(entry,changes);return{};}).catch(()=>{});
 /* Handle one OpPOS request (headers already parsed). Returns the response body; throws with a status for errors. */
 async function receive({authorization,ip,input}){
  if(!perIp.take('ip:'+ip))fail('Too many requests from this address. Wait a minute and try again.',429);
  const key=bearer(authorization);
  const match=key&&await authenticate(key);
  if(!match){if(!failures.take('fail:'+ip))fail('Too many requests with a wrong key. Wait a minute and try again.',429);fail(KEY_PROBLEM,401);}
  if(!perKey.take('key:'+hash(key)))fail('Too many sends with this key. Wait a minute and try again.',429);
  const location=await locations(match.locationId);
  if(!location||(location.companyId||'default')!==match.companyId)fail(KEY_PROBLEM,401);
  if(location.archived)fail('This store is archived in OpStack, so its sales can\'t be saved. Restore the location or remove the key.',403);
  if(await featureOff('sales'))fail('Sales are switched off for this OpStack network.',403);
  let days;
  try{days=validate(await input(),{today:time.today(now())});}
  catch(error){if(error.status===400)await note(location.id,{lastErrorAt:new Date(now()).toISOString(),lastError:String(error.message).slice(0,300)});throw error;}
  const actor={id:'oppos',username:'OpPOS',source:'OpPOS',locationId:location.id,locationName:location.name,companyId:location.companyId||'default',legacyAccountIds:location.legacyAccountIds||[]};
  const daily=await salesStore.replaceDays(dataDir,actor,days.map(day=>({date:day.date,amountCents:day.totalCents})));
  const hourly=await hourlyStore.replaceDays(actor,days.map(day=>({date:day.date,hours:day.hours})),{source:'OpPOS'});
  if(daily.changed)onChange('/api/sales',actor);if(hourly.changed)onChange('/api/hourly-sales',actor);
  await note(location.id,{lastReceivedAt:new Date(now()).toISOString(),lastReceivedDays:days.length,lastErrorAt:null,lastError:null});
  return{ok:true,days:days.length};
 }
 return{status,issue,remove,authenticate,receive,read};
}
module.exports={KEY_PROBLEM,ROUTE,BODY_LIMIT,MAX_DAYS,KEY_PATTERN,createStore,validate,networkOf,bearer,limiter,hash};
