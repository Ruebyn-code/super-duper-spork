/* Sign-ins that survive a restart or deploy (docs/sign-in-sessions.md). The browser cookie holds the only copy of the session
   token: this private file keeps its SHA-256 hash with the account, version, expiry and selected location, so the file cannot
   be used to sign in. The CSRF token is derived from the session token and never stored. Kiosk staff sessions (`volatile`)
   stay in memory only. A session is still checked against the current account version on every request. */
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const hash=token=>crypto.createHash('sha256').update('opstack-session:'+token).digest('hex');
const csrf=token=>crypto.createHash('sha256').update('opstack-csrf:'+token).digest('hex');
const HOUR=3600000,DAY=24*HOUR;
// A normal sign-in lasts 8 hours. "Keep me signed in" lasts until 30 days without use, and never past 180 days.
const NORMAL=8*HOUR,IDLE=30*DAY,LONGEST=180*DAY;
const MAX_PER_ACCOUNT=30,saved=['id','version','expires','createdAt','remember','activeLocationId','companyLocations','locations'];
function createStore(file,{now=Date.now,onError=()=>{}}={}){
 const entries=new Map();let loading,writing=Promise.resolve(),queued=null;
 function load(){return loading||=(async()=>{
  let data;try{data=JSON.parse(await fs.readFile(file,'utf8'));}catch(error){if(error.code!=='ENOENT')onError(error);return;} // An unreadable file only means signing in again.
  for(const [key,entry] of Object.entries(data?.sessions||{}))if(!entries.has(key)&&/^[a-f0-9]{64}$/.test(key)&&typeof entry?.id==='string'&&Number.isFinite(entry.expires)&&entry.expires>now())entries.set(key,entry);
 })();}
 async function write(){
  const at=now(),sessions={};for(const [key,entry] of entries){if(entry.expires<=at){entries.delete(key);continue;}if(!entry.volatile)sessions[key]=Object.fromEntries(saved.filter(name=>entry[name]!==undefined).map(name=>[name,entry[name]]));}
  const temp=file+'.'+crypto.randomUUID()+'.tmp';await fs.mkdir(path.dirname(file),{recursive:true});
  try{await fs.writeFile(temp,JSON.stringify({sessions}),{mode:0o600});await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true});}
 }
 // One write runs at a time and at most one waits, so bursts of sign-ins never pile up. A failed write never blocks signing in.
 function save(){if(queued)return queued;const task=writing.then(()=>{queued=null;return write();}).catch(onError);queued=task;writing=task;return task;}
 async function create(entry,{remember=false,volatile=false}={}){
  await load();const token=crypto.randomBytes(32).toString('hex'),at=now(),record={...entry,createdAt:at,expires:at+(remember?IDLE:NORMAL),...(remember?{remember:true}:{}),...(volatile?{volatile:true}:{})};
  const own=[...entries].filter(([,other])=>other.id===record.id&&!other.volatile).sort((a,b)=>a[1].expires-b[1].expires);for(const [key] of own.slice(0,Math.max(0,own.length-MAX_PER_ACCOUNT+1)))entries.delete(key);
  entries.set(hash(token),record);if(!volatile)await save();return{token,entry:record,csrf:csrf(token),maxAge:remember?LONGEST/1000:NORMAL/1000};
 }
 async function get(token){
  if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))return null;await load();const key=hash(token),entry=entries.get(key),at=now();if(!entry)return null;
  if(entry.expires<=at){entries.delete(key);if(!entry.volatile)save();return null;}
  // Use extends a kept sign-in at most once a day, so ordinary requests do not write.
  if(entry.remember){const next=Math.min(at+IDLE,entry.createdAt+LONGEST);if(next-entry.expires>=DAY){entry.expires=next;save();}}
  return entry;
 }
 const has=token=>entries.has(hash(String(token)));
 function remove(token){const key=hash(String(token)),entry=entries.get(key);if(!entries.delete(key))return false;if(!entry.volatile)save();return true;}
 return{create,get,has,remove,save,csrf,settled:()=>writing};
}
module.exports={createStore,csrf,NORMAL,IDLE,LONGEST};
