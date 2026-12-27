/* Unexpected server errors (docs/error-log.md). Anything without a deliberate HTTP status is recorded here, grouped by cause,
   printed once to the server log and emailed to the Opstack owners in batches. Only the method, route shape, network and a
   cleaned message/stack are kept: never request bodies, query strings, cookies, names or record contents. Recording never
   throws, so a full disk or bad file cannot turn one failure into another. */
const fs=require('node:fs/promises'),fsSync=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const MAX_GROUPS=200,RESOLVED_DAYS=30,EMAIL_GAP=15*60000,REMIND=24*3600000,LOG_GAP=60000,HOME=__dirname+path.sep;
// Letters and digits that are hard to confuse when someone reads a reference out loud.
const reference=()=>Array.from(crypto.randomBytes(6),byte=>'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[byte%31]).join('');
function clean(value,max=300){
 return String(value??'').replace(/(Unexpected .{0,40}?),?\s*(?:\.{3})?".*$/s,'$1 (contents hidden)').replace(/[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/g,'(email)').replace(/\b(?:re|sk|rk|pk|whsec|opk)[_.-][\w.-]{8,}/g,'(key)').replace(/\bBearer\s+\S+/gi,'Bearer (key)').replace(/\b[a-f0-9]{32,}\b/gi,'(id)').replace(/[\x00-\x08\x0b-\x1f]/g,' ').slice(0,max);
}
// The shape of the address only: record IDs, dates and codes become :id.
const route=value=>('/'+String(value||'').split(/[?#]/)[0].split('/').filter(Boolean).slice(0,8).map(part=>/^[a-z][a-z.-]{0,40}$/i.test(part)&&!/^[a-f-]{8,}$/i.test(part)?part:':id').join('/')).slice(0,160);
// A phone losing signal part-way through a request is ordinary and never recorded.
const disconnected=error=>['ECONNRESET','EPIPE','ERR_STREAM_PREMATURE_CLOSE','ERR_STREAM_DESTROYED','ERR_STREAM_WRITE_AFTER_END','ABORT_ERR'].includes(error?.code)||error?.message==='aborted';
function stack(error){return String(error?.stack||'').split('\n').filter(line=>/^\s+at /.test(line)).map(line=>line.trim().replaceAll(HOME,'').replaceAll('file://','')).filter(line=>!/node:internal/.test(line)).slice(0,8).map(line=>line.slice(0,200));}
function createStore(root,{now=Date.now,log=console.error}={}){
 const file=path.join(root,'opstack','error-log.json');let data=null,loading,writing=Promise.resolve(),queued=null;
 const printed=new Map(),issued=new Map(),stamp=at=>new Date(at).toISOString();
 const blank=()=>({revision:0,settings:{email:true},lastEmailAt:null,errors:[]});
 function load(){return loading||=(async()=>{try{const value=JSON.parse(await fs.readFile(file,'utf8'));data=Array.isArray(value?.errors)?{...blank(),...value}:blank();}catch{data=blank();}return data;})();}
 async function write(){const temp=file+'.'+crypto.randomUUID()+'.tmp';await fs.mkdir(path.dirname(file),{recursive:true});try{await fs.writeFile(temp,JSON.stringify(data),{mode:0o600});await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true});}}
 function save(){if(queued)return queued;const task=writing.then(()=>{queued=null;return write();});queued=task;writing=task.catch(()=>{});return task;}
 function trim(at){
  data.errors=data.errors.filter(item=>item.status!=='resolved'||at-Date.parse(item.lastAt)<RESOLVED_DAYS*86400000).sort((a,b)=>b.lastAt.localeCompare(a.lastAt));
  // Under pressure, drop resolved groups before anything still open.
  while(data.errors.length>MAX_GROUPS){const index=data.errors.findLastIndex(item=>item.status==='resolved');data.errors.splice(index>=0?index:data.errors.length-1,1);}
 }
 function describe(error,context={}){
  const name=clean(error?.name||'Error',60),code=error?.code?clean(error.code,60):'',frames=stack(error),where=context.source?clean(context.source,80):String(context.method||'GET').slice(0,8)+' '+route(context.path);
  return{name,code,message:clean(error?.message||error||'Unknown error'),where,stack:frames,fingerprint:crypto.createHash('sha256').update([name,code,where,frames[0]||clean(error?.message)].join('|')).digest('hex').slice(0,32)};
 }
 function print(detail,ref,context,at){if(at-(printed.get(detail.fingerprint)||-Infinity)<LOG_GAP)return;if(printed.size>500)printed.clear();printed.set(detail.fingerprint,at);try{log('[error '+ref+'] '+detail.where+(context.networkId?' (network '+context.networkId+')':'')+' '+detail.name+(detail.code?' '+detail.code:'')+': '+detail.message+(detail.stack.length?'\n    '+detail.stack.join('\n    '):''));}catch{}}
 /* Returns the reference straight away so the person can quote it; storing happens in the background. */
 function record(error,context={}){
  if(disconnected(error))return null;
  const at=now(),detail=describe(error,context),known=data?.errors.find(item=>item.fingerprint===detail.fingerprint),ref=known?.ref||issued.get(detail.fingerprint)||reference();if(issued.size>500)issued.clear();issued.set(detail.fingerprint,ref);
  print(detail,ref,context,at);
  const apply=()=>{
   let item=data.errors.find(item=>item.fingerprint===detail.fingerprint);
   if(!item){item={id:crypto.randomUUID(),ref,fingerprint:detail.fingerprint,firstAt:stamp(at),count:0,networks:{},status:'open',alert:true};data.errors.push(item);}
   else if(item.status==='resolved'){item.status='open';item.alert=true;item.count=0;item.firstAt=stamp(at);item.networks={};delete item.resolvedAt;delete item.resolvedBy;}
   else if(item.emailedAt&&at-Date.parse(item.emailedAt)>=REMIND)item.alert=true;
   Object.assign(item,{name:detail.name,code:detail.code,message:detail.message,where:detail.where,stack:detail.stack,lastAt:stamp(at),count:item.count+1});
   if(context.networkId&&(item.networks[context.networkId]||Object.keys(item.networks).length<20))item.networks[context.networkId]=(item.networks[context.networkId]||0)+1;
   trim(at);return save();
  };
  (data?Promise.resolve().then(apply):load().then(apply)).catch(problem=>{try{log('The error log could not be saved: '+clean(problem?.message));}catch{}});
  return ref;
 }
 // Used when the whole process is about to stop, so it writes before the crash continues.
 function crash(error){try{const ref=record(error,{source:'Server crash'});if(!data)try{data={...blank(),...JSON.parse(fsSync.readFileSync(file,'utf8'))};}catch{data=blank();}
   const detail=describe(error,{source:'Server crash'}),at=stamp(now());let item=data.errors.find(item=>item.fingerprint===detail.fingerprint);if(!item){item={id:crypto.randomUUID(),ref,fingerprint:detail.fingerprint,firstAt:at,count:0,networks:{}};data.errors.push(item);}
   Object.assign(item,{name:detail.name,code:detail.code,message:detail.message,where:detail.where,stack:detail.stack,lastAt:at,count:item.count+1,status:'open',alert:true});
   fsSync.mkdirSync(path.dirname(file),{recursive:true});const temp=file+'.crash.tmp';fsSync.writeFileSync(temp,JSON.stringify(data),{mode:0o600});fsSync.renameSync(temp,file);}catch{}}
 async function list(){await load();trim(now());return{settings:{...data.settings},revision:data.revision,lastEmailAt:data.lastEmailAt,errors:data.errors.map(({fingerprint,alert,...item})=>({...item,emailPending:Boolean(alert&&item.status==='open')}))};}
 async function resolve(actor,id){await load();const item=data.errors.find(item=>item.id===id);if(!item)fail('This error is no longer in the list.',404);if(item.status!=='resolved'){Object.assign(item,{status:'resolved',alert:false,resolvedAt:stamp(now()),resolvedBy:actor.username});await save();}return list();}
 async function settings(input){await load();if(!input||typeof input.email!=='boolean')fail('Choose whether owners are emailed about new errors.');if(input.revision!==data.revision)fail('Error settings changed. Reload before saving.',409);data.settings={email:input.email};data.revision++;await save();return list();}
 /* Called every minute. New causes are batched into one email at most every 15 minutes. The claim is saved before sending, so
    an uncertain send is never repeated; an open cause that keeps happening is mentioned again after a day. */
 async function tick(send){
  await load();const at=now(),waiting=data.errors.filter(item=>item.alert&&item.status==='open');
  if(!waiting.length||!data.settings.email||data.lastEmailAt&&at-Date.parse(data.lastEmailAt)<EMAIL_GAP)return{sent:false};
  if(!await send.ready())return{sent:false};
  for(const item of waiting){item.alert=false;item.emailedAt=stamp(at);}data.lastEmailAt=stamp(at);await save();
  const result=await send(waiting.map(({ref,name,message,where,count,firstAt,lastAt,networks})=>({ref,name,message,where,count,firstAt,lastAt,networks:Object.keys(networks)})),crypto.randomUUID());
  return{sent:true,...result};
 }
 void load(); // Known references are ready before the first request.
 return{record,crash,list,resolve,settings,tick,flush:async()=>{await load();await Promise.resolve();await writing;}};
}
const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
/* One email to every active owner through the shared account sender. */
async function email({owners,errors,id,origin,env,fetchImpl=fetch,networkName=value=>value}){
 const when=value=>new Intl.DateTimeFormat('en-AU',{dateStyle:'medium',timeStyle:'short',timeZone:'Australia/Melbourne'}).format(new Date(value)),shown=errors.slice(0,10),subject=errors.length===1?'OpStack error: '+errors[0].where:'OpStack: '+errors.length+' new errors',link=origin+'/opstack#errors';
 const lines=shown.map(item=>({title:item.where,detail:item.name+': '+item.message,meta:'Ref '+item.ref+' · '+item.count+(item.count===1?' time':' times')+' · Last '+when(item.lastAt)+(item.networks.length?' · '+item.networks.map(networkName).join(', '):'')}));
 const more=errors.length>shown.length?'…and '+(errors.length-shown.length)+' more.':'';
 const text='Something unexpected went wrong in OpStack.\n\n'+lines.map(line=>line.title+'\n'+line.detail+'\n'+line.meta).join('\n\n')+(more?'\n\n'+more:'')+'\n\nReview errors:\n'+link+'\n\nYou can turn these emails off in the Opstack console under Errors.';
 const html='<div style="font:15px/1.6 Arial,sans-serif;color:#182b3a;max-width:600px;margin:auto;padding:24px"><h1 style="font-size:22px">Something unexpected went wrong</h1>'+lines.map(line=>'<div style="border:1px solid #d9e2ea;border-radius:10px;padding:12px 14px;margin:10px 0"><strong>'+escape(line.title)+'</strong><div>'+escape(line.detail)+'</div><div style="font-size:13px;color:#627383">'+escape(line.meta)+'</div></div>').join('')+(more?'<p>'+escape(more)+'</p>':'')+'<p><a href="'+escape(link)+'" style="display:inline-block;background:#0d74c0;color:white;padding:11px 18px;border-radius:9px;text-decoration:none">Review errors</a></p><p style="font-size:13px;color:#627383">You can turn these emails off in the Opstack console under Errors.</p></div>';
 try{const response=await fetchImpl('https://api.resend.com/emails',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.apiKey,'Idempotency-Key':'opstack-errors-'+id},body:JSON.stringify({from:env.from,to:owners.slice(0,50),subject:subject.slice(0,200),text,html}),signal:AbortSignal.timeout(15000),redirect:'error'});return{delivery:response.ok?'sent':'failed'};}catch{return{delivery:'unconfirmed'};}
}
module.exports={createStore,email,clean,route,disconnected};
