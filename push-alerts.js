/* Phone and browser alerts that arrive while OpStack is closed (docs/phone-alerts.md). Each person turns them on per device.
   Alerts come from the same permission-checked notification feed as the bell, re-read for that person when something changes,
   so an alert can never show more than they could open. What has already been alerted is saved before sending; a failed send
   is never repeated, and the bell always keeps the full list. */
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const model=require('./public/notification-model'),clock=require('./public/ops-planner-model'),webPush=require('./web-push'),{topics}=require('./live-changes'),{isSupport}=require('./platform-identity');
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const defaults=model.categories.filter(c=>c.phone).map(c=>c.id),all=model.categories.map(c=>c.id);
const MAX_DEVICES=10,MAX_PLACES=30,DAY=86400000,QUIET_FROM='22:00',QUIET_UNTIL='07:00',SETTLE=8000,BUNDLE=3;
// Which alert types a save on another screen can create. Everything else is picked up by the regular check.
const CHANGED={messages:['messages','posts'],'required-posts':['messages','posts'],learning:['training'],roster:['roster','leave','timesheets'],checklists:['checklists','checklist-alerts'],transfers:['transfers']};
// Frequent saves that never create an alert: clocking, reading, typing, pins and personal chat settings.
const IGNORED=/^\/api\/(rostering\/clock|communications\/.*\/(read|snooze|typing|settings|customise|pin|reactions)(\?|$))/;
const hash=value=>crypto.createHash('sha256').update(String(value)).digest('hex');
function deviceName(agent){agent=String(agent||'');return/iPhone/.test(agent)?'iPhone':/iPad/.test(agent)?'iPad':/Android/.test(agent)?(/Mobile/.test(agent)?'Android phone':'Android tablet'):/Windows/.test(agent)?'Windows computer':/Macintosh/.test(agent)?'Mac':/CrOS/.test(agent)?'Chromebook':'This browser';}
function createStore(dir,{sources,sender,now=Date.now,onError=()=>{},delay=SETTLE}){
 const file=path.join(dir,'push-subscriptions.json');let data=null,loading,writing=Promise.resolve(),queued=null,timer=null,dirty=new Set(),chain=Promise.resolve(),closed=false;const tests=new Map();
 function load(){return loading||=(async()=>{try{const saved=JSON.parse(await fs.readFile(file,'utf8'));if(!saved||typeof saved.users!=='object')throw Error('Invalid phone alert storage.');data=saved;}catch(error){if(error.code!=='ENOENT'){loading=undefined;throw error;}data={users:{}};}})();}
 async function write(){const temp=file+'.'+crypto.randomUUID()+'.tmp';await fs.mkdir(dir,{recursive:true});try{await fs.writeFile(temp,JSON.stringify(data),{mode:0o600});await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true});}}
 function save(){if(queued)return queued;const task=writing.then(()=>{queued=null;return write();});queued=task;writing=task.catch(()=>{});return task;}
 const chosen=user=>user.types||defaults;
 // Without a device nothing is tracked, so turning alerts back on later starts fresh instead of sending old news.
 function drop(user,match){const before=user.devices.length;user.devices=user.devices.filter(device=>!match(device));if(!user.devices.length)user.ready=[];return before!==user.devices.length;}
 function guard(actor){if(!actor?.id)fail('Sign-in required.',401);if(actor.kiosk)fail('Turn alerts on from your own phone or computer, not a kiosk.',403);if(isSupport(actor))fail('Opstack support accounts can’t receive a network’s alerts.',403);}
 async function view(actor,current){const user=data.users[actor.id];return{publicKey:await sender.publicKey(),types:(user?chosen(user):defaults),devices:(user?.devices||[]).map(({id,name,addedAt})=>({id,name,addedAt,current:id===current})),quiet:{from:QUIET_FROM,until:QUIET_UNTIL}};}
 async function status(actor){guard(actor);await load();return view(actor);}
 async function add(actor,input,{agent}={}){
  guard(actor);const details=webPush.subscription(input);await load();
  const account=(await sources.accounts()).find(account=>account.id===actor.id);if(!account)fail('Sign-in required.',401);
  let changed=false,user=data.users[actor.id];if(!user||user.key!==account.credentialKey){user=data.users[actor.id]={key:account.credentialKey,devices:[],types:user?.types||null,seen:{},roster:{},ready:[]};changed=true;}
  // One browser alerts one person: whoever turned it on last.
  for(const [id,other] of Object.entries(data.users))if(id!==actor.id&&drop(other,device=>device.endpoint===details.endpoint))changed=true;
  const at=now(),session=hash(actor.token||'');let device=user.devices.find(device=>device.endpoint===details.endpoint);
  if(!device){device={id:crypto.randomUUID(),...details,name:deviceName(agent),addedAt:new Date(at).toISOString(),seenAt:at,session};user.devices.push(device);if(user.devices.length>MAX_DEVICES)user.devices.splice(0,user.devices.length-MAX_DEVICES);changed=true;}
  else if(device.session!==session||device.p256dh!==details.p256dh||device.auth!==details.auth||at-device.seenAt>DAY){Object.assign(device,details,{session,seenAt:at});changed=true;}
  if(changed)await save();if(chosen(user).some(type=>!user.ready.includes(type)))await check(actor.id).catch(onError);
  return view(actor,device.id);
 }
 // Anyone signed in to a browser can stop alerts on that same browser, including ones left on by the last person.
 async function release(actor,input){if(!actor?.id)fail('Sign-in required.',401);await load();let changed=false;if(typeof input?.endpoint==='string'){for(const user of Object.values(data.users))if(drop(user,device=>device.endpoint===input.endpoint))changed=true;}else if(typeof input?.id==='string'&&data.users[actor.id])changed=drop(data.users[actor.id],device=>device.id===input.id);else fail('Choose a device.');if(changed)await save();return actor.kiosk||isSupport(actor)?{released:true}:view(actor);}
 async function choose(actor,input){
  guard(actor);if(!Array.isArray(input?.types)||input.types.length>all.length||input.types.some(type=>!all.includes(type)))fail('Choose valid alert types.');await load();const user=data.users[actor.id];if(!user?.devices.length)fail('Turn alerts on for a device first.',409);
  user.types=all.filter(type=>input.types.includes(type));user.ready=user.ready.filter(type=>user.types.includes(type));await save();await check(actor.id).catch(onError);return view(actor,user.devices.find(device=>device.session===hash(actor.token||''))?.id);
 }
 async function test(actor,input){
  guard(actor);await load();const device=data.users[actor.id]?.devices.find(device=>device.endpoint===input?.endpoint);if(!device)fail('Turn alerts on for this device first.',409);
  if(now()-(tests.get(actor.id)||-Infinity)<10000)fail('A test alert was just sent. Wait a few seconds before sending another.',429);tests.set(actor.id,now());
  const result=await sender.send(device,{title:'Alerts are working',body:'New messages, rosters and other alerts will arrive like this.',href:'/home',tag:'test'},{ttl:120,urgent:true});if(result==='gone'){drop(data.users[actor.id],other=>other.id===device.id);await save();}
  if(result!=='sent')fail(result==='gone'?'This browser stopped accepting alerts. Turn them off and on again.':'The test alert couldn’t be sent. Try again shortly.',502);return{sent:true};
 }
 // Signing out stops alerts on that device until the person signs in there again.
 async function signedOut(token){await load();const session=hash(token);let changed=false;for(const user of Object.values(data.users))if(drop(user,device=>device.session===session))changed=true;if(changed)await save();}
 // Rosters, leave and training wait for the morning; messages arrive straight away, and an early shift an hour before it starts.
 function timing(item,at){
  const local=clock.local(at),time=local.slice(11,16),quiet=time>=QUIET_FROM||time<QUIET_UNTIL;
  if(item.shift){const start=Date.parse(clock.deadline(item.shift.date,item.shift.start));if(!Number.isFinite(start)||at>=start)return'late';if(at>=start-3600000)return'now';}
  return quiet&&item.category!=='messages'?'wait':'now';
 }
 async function check(userId,only){
  await load();let user=data.users[userId];if(!user?.devices.length)return 0;
  const account=(await sources.accounts()).find(account=>account.id===userId);
  // A removed account or a new password ends every saved device.
  if(!account||account.credentialKey!==user.key){delete data.users[userId];await save();return 0;}
  if(drop(user,device=>now()-device.seenAt>90*DAY))await save();if(!user.devices.length)return 0;
  const places=(await sources.places(account)).slice(0,MAX_PLACES);if(!places.length)return 0;
  const muted=await sources.muted(places[0]),active=chosen(user).filter(type=>!muted.includes(type)),blocked=await sources.readingDue(places[0]);
  // Required reading comes first, exactly as it does in the app; everything else follows once it is read.
  const categories=active.filter(type=>(!only||only.has(type))&&(!blocked||type==='posts')),found=new Map(),checked=new Set(),failed=new Set(),companies=new Set();
  if(categories.length)for(const place of places){const first=!companies.has(place.companyId);companies.add(place.companyId);const result=await sources.collect(place,{categories,first});for(const id of result.checked)checked.add(id);for(const id of result.failed)failed.add(id);for(const item of result.items)if(!found.has(item.id))found.set(item.id,{...item,place:places.length>1&&item.perLocation?place.locationName:''});}
  // Everything from here to the save happens in one step, so overlapping checks can never send the same alert twice.
  if(data.users[userId]!==user)return 0;const at=now(),stamp=new Date(at).toISOString(),ready=new Set(user.ready),sending=[];let changed=false;
  for(const item of found.values()){
   const known=item.track?user.roster[item.track]===item.key:Boolean(user.seen[item.id]);if(known)continue;
   const before=item.track?user.roster[item.track]:undefined;if(item.key==='none'&&(!before||before==='none'))continue;
   const mark=()=>{if(item.track)user.roster[item.track]=item.key;else user.seen[item.id]=stamp;changed=true;},when=timing(item,at);
   if(!ready.has(item.category)||!item.unread||when==='late'){mark();continue;}if(when==='wait')continue;
   mark();sending.push(item.track&&before&&item.key!=='none'?{...item,title:item.title.replace(/^Roster published/,before==='none'?'You have new shifts':'Your shifts changed')}:item);
  }
  const next=[...new Set([...user.ready.filter(type=>active.includes(type)),...[...checked].filter(type=>!failed.has(type))])].sort();if(next.join()!==[...user.ready].sort().join()){user.ready=next;changed=true;}
  if(changed){prune(user,at);await save();}if(!sending.length)return 0;
  sending.sort((a,b)=>Number(b.priority==='high')-Number(a.priority==='high')||String(b.at||'').localeCompare(String(a.at||'')));
  const messages=sending.length>BUNDLE?[{title:sending.length+' new notifications',body:sending.slice(0,3).map(item=>item.title).join('\n'),href:'/home',tag:'summary',urgent:sending.some(item=>item.priority==='high'),ttl:DAY/1000}]:sending.map(item=>({title:item.title,body:[item.detail,item.place&&!String(item.detail||'').includes(item.place)?item.place:''].filter(Boolean).join(' · '),href:item.href,tag:item.id.startsWith('chat:')?item.id.split(':').slice(0,2).join(':'):item.track?'roster:'+item.track:item.id,urgent:item.category==='messages'||item.priority==='high'||Boolean(item.shift),ttl:item.shift?4*3600:DAY/1000}));
  let gone=false;for(const {urgent,ttl,...message} of messages)await Promise.all(user.devices.map(async device=>{const result=await sender.send(device,{...message,title:message.title.slice(0,160),body:message.body.slice(0,400)},{ttl,urgent});if(result==='gone'||result==='failed'&&(device.failures=(device.failures||0)+1)>=20){drop(user,other=>other.id===device.id);gone=true;}else if(result==='sent'&&device.failures){delete device.failures;gone=true;}}));
  if(gone)await save();return messages.length;
 }
 function prune(user,at){
  const cutoff=new Date(at-90*DAY).toISOString(),entries=Object.entries(user.seen).filter(([,when])=>when>=cutoff);user.seen=Object.fromEntries(entries.length>2000?entries.sort((a,b)=>b[1].localeCompare(a[1])).slice(0,2000):entries);
  const oldest=clock.shift(clock.local(at).slice(0,10),-14);for(const track of Object.keys(user.roster))if(track.slice(-10)<oldest)delete user.roster[track];
 }
 function run(only){const task=chain.then(async()=>{if(closed)return{sent:0};await load();let sent=0;for(const id of Object.keys(data.users)){if(closed)break;try{sent+=await check(id,only);}catch(error){onError(error);}}return{sent};});chain=task.catch(()=>{});return task;}
 const listening=()=>data?Object.values(data.users).some(user=>user.devices.length):true;
 /* Called after a successful save. Waits a few seconds so a burst of changes, or a message read straight away, sends less. */
 function changed(method,url,status){
  if(closed||['GET','HEAD','OPTIONS'].includes(method)||!(status>=200&&status<300)||IGNORED.test(String(url))||!listening())return;const types=topics(url).flatMap(topic=>CHANGED[topic]||[]);if(!types.length)return;
  for(const type of types)dirty.add(type);if(timer)return;timer=setTimeout(()=>{timer=null;const only=dirty;dirty=new Set();run(only).catch(onError);},delay);timer.unref?.();
 }
 function stop(){closed=true;clearTimeout(timer);}
 return{status,add,release,choose,test,signedOut,changed,tick:()=>run(),stop,settled:()=>chain};
}
async function route({req,url,session,store,body,json}){
 if(url!=='/api/notifications/push'&&!url.startsWith('/api/notifications/push/'))return false;if(!session)fail('Sign-in required.',401);if(req.method!=='GET'&&req.headers['x-csrf-token']!==session.csrf)fail('Invalid session token. Sign in again.',403);
 if(url==='/api/notifications/push'&&req.method==='GET'){json(200,await store.status(session));return true;}
 if(url==='/api/notifications/push'&&req.method==='POST'){json(200,await store.add(session,await body(req,6000),{agent:req.headers['user-agent']}));return true;}
 if(url==='/api/notifications/push/release'&&req.method==='POST'){json(200,await store.release(session,await body(req,6000)));return true;}
 if(url==='/api/notifications/push/types'&&req.method==='PUT'){json(200,await store.choose(session,await body(req,4000)));return true;}
 if(url==='/api/notifications/push/test'&&req.method==='POST'){json(200,await store.test(session,await body(req,6000)));return true;}
 fail('Notification endpoint not found.',404);
}
module.exports={createStore,route,deviceName,defaults};
