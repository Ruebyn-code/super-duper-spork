const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const errorLog=require('./error-log'),{createServer}=require('./server'),{saveAdmin}=require('./auth'),platformStore=require('./opstack-store'),accountEmails=require('./account-email-settings');
const folder=async t=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'opstack-errors-'));t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:3}));return dir;};
const password='a-long-error-password';

test('errors are grouped by cause, keep one reference and never store private details',async t=>{
 const dir=await folder(t),printed=[];let now=Date.parse('2026-10-20T00:00:00Z');const log=errorLog.createStore(dir,{now:()=>now,log:text=>printed.push(text)});
 const broken=()=>Object.assign(Error('Could not save jo.citizen@example.com with key re_abcdefgh12345678 and '+'ab'.repeat(20)),{code:'ENOSPC'});
 const refs=[1,2,3].map(()=>log.record(broken(),{method:'PUT',path:'/api/sales/3f2a9c1b-0000-4000-8000-123456789012?token=secret',networkId:'default'}));await log.flush();
 assert.equal(new Set(refs).size,1);assert.match(refs[0],/^[A-Z2-9]{6}$/);assert.equal(printed.length,1,'A repeating error prints once a minute');
 const list=await log.list();assert.equal(list.errors.length,1);assert.equal(list.errors[0].count,3);assert.equal(list.errors[0].where,'PUT /api/sales/:id');assert.deepEqual(list.errors[0].networks,{default:3});
 const text=await fs.readFile(path.join(dir,'opstack','error-log.json'),'utf8');for(const secret of ['jo.citizen','re_abcdefgh','secret','abababab','123456789012'])assert(!text.includes(secret)&&!printed.join().includes(secret),secret);assert.equal((await fs.stat(path.join(dir,'opstack','error-log.json'))).mode&0o777,0o600);
 let parse;try{JSON.parse('Jo Citizen 0400 000 000');}catch(error){parse=error;}assert(!errorLog.clean(parse.message).includes('Citizen'));
 assert.equal(log.record(Object.assign(Error('aborted'),{code:'ECONNRESET'}),{method:'GET',path:'/home'}),null,'A dropped connection is not an error');
 assert.equal(errorLog.createStore(dir,{log:()=>{}}).record(Error('x'),{}).length,6,'Recording works before the file has loaded');
});

test('fixing a group hides it until it happens again, and old fixed groups are removed',async t=>{
 const dir=await folder(t);let now=Date.parse('2026-10-20T00:00:00Z');const log=errorLog.createStore(dir,{now:()=>now,log:()=>{}}),fails=()=>log.record(Error('Boom'),{method:'GET',path:'/api/home'});
 fails();await log.flush();const id=(await log.list()).errors[0].id;let state=await log.resolve({username:'Owner'},id);assert.equal(state.errors[0].status,'resolved');assert.equal(state.errors[0].resolvedBy,'Owner');
 now+=86400000;fails();await log.flush();state=await log.list();assert.equal(state.errors.length,1);assert.equal(state.errors[0].status,'open');assert.equal(state.errors[0].count,1);
 await log.resolve({username:'Owner'},id);now+=31*86400000;assert.equal((await log.list()).errors.length,0);await assert.rejects(log.resolve({username:'Owner'},id),{status:404});
 for(let i=0;i<230;i++)log.record(Error('Different '+i),{source:'Job '+i});await log.flush();assert.equal((await log.list()).errors.length,200);
});

test('owners get one batched email, at most every 15 minutes, and an uncertain send is never repeated',async t=>{
 const dir=await folder(t);let now=Date.parse('2026-10-20T00:00:00Z');const log=errorLog.createStore(dir,{now:()=>now,log:()=>{}}),sent=[];let ready=true;const again=name=>log.record(Error(name),{source:name});const send=async items=>{sent.push(items);throw Error('Lost response');};send.ready=async()=>ready;
 again('One');again('Two');await log.flush();ready=false;assert.deepEqual(await log.tick(send),{sent:false},'Nothing is claimed until a sender is ready');ready=true;await assert.rejects(log.tick(send));assert.equal(sent[0].length,2);assert.deepEqual(await log.tick(send),{sent:false});
 again('Three');await log.flush();assert.deepEqual(await log.tick(send),{sent:false});now+=15*60000;await assert.rejects(log.tick(send));assert.deepEqual(sent[1].map(i=>i.where),['Three']);
 again('One');await log.flush();now+=15*60000;assert.deepEqual(await log.tick(send),{sent:false},'A known open error is not repeated');now+=25*3600000;again('One');await log.flush();await assert.rejects(log.tick(send));assert.equal(sent.length,3,'It is mentioned again after a day');
 const settings=await log.list();await assert.rejects(log.settings({email:false,revision:9}),{status:409});await log.settings({email:false,revision:settings.revision});log.record(Error('Four'),{source:'D'});await log.flush();now+=3600000;assert.deepEqual(await log.tick(send),{sent:false});
 let request;const result=await errorLog.email({owners:['owner@example.com'],errors:[{ref:'ABC234',name:'Error',message:'<b>x</b>',where:'GET /api/home',count:2,firstAt:new Date(now).toISOString(),lastAt:new Date(now).toISOString(),networks:['default']}],id:'1',origin:'https://app.example.com',env:{apiKey:'re_test',from:'a@example.com'},networkName:()=>'Main network',fetchImpl:async(url,options)=>{request=JSON.parse(options.body);return new Response('{}');}});assert.equal(result.delivery,'sent');assert.deepEqual(request.to,['owner@example.com']);assert.match(request.html,/&lt;b&gt;x/);assert.match(request.text,/Main network/);assert.match(request.text,/https:\/\/app\.example\.com\/opstack#errors/);
});

test('an unexpected failure gives people a reference and only Opstack owners can review it',async t=>{
 const dir=await folder(t);await saveAdmin(dir,'Office',password);const store=platformStore.createStore(dir);await store.initialOwner({username:'Owner',email:'owner@example.com',password});const sent=[],server=createServer(dir,{errorOutput:()=>{},fetchImpl:async(url,options)=>{sent.push(JSON.parse(options.body));return new Response('{}');}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));const base='http://127.0.0.1:'+server.address().port;
 const request=async(actor,url,method='GET',body)=>{const r=await fetch(base+url,{method,redirect:'manual',headers:{'Content-Type':'application/json',Origin:base,...actor},...(body?{body:JSON.stringify(body)}:{})});return{status:r.status,data:await r.json(),cookie:r.headers.getSetCookie().map(value=>value.split(';')[0]).filter(value=>!value.endsWith('=')).join('; ')};};
 const signIn=await request({},'/api/login','POST',{username:'Office',password}),office={Cookie:signIn.cookie};office['X-CSRF-Token']=(await request(office,'/api/session')).data.csrf;
 await fs.writeFile(path.join(dir,'equipment.json'),'{"private note');await fs.mkdir(path.join(dir,'equipment'),{recursive:true});
 const loc=(await request(office,'/api/session')).data.locationId;let failed;for(const [file,url] of [['notification-state.json','/api/notifications']]){await fs.writeFile(path.join(dir,file),'{"private note');failed=await request(office,url);}assert(loc);
 assert.equal(failed.status,500);assert.match(failed.data.error,/^Unable to load this\. Please try again\. \(Reference [A-Z2-9]{6}\)$/);assert(!failed.data.error.includes('private'));
 const known=await request(office,'/api/not-a-real-page');assert(known.status<500);await server.errors.flush();
 assert.equal((await request(office,'/api/opstack/errors')).status,401);const consoleLogin=await request({},'/api/opstack/login','POST',{email:'owner@example.com',password});assert.equal(consoleLogin.status,200,JSON.stringify(consoleLogin.data));const owner={Cookie:consoleLogin.cookie};owner['X-CSRF-Token']=(await request(owner,'/api/opstack/session')).data.csrf;
 let state=(await request(owner,'/api/opstack/errors')).data;assert.equal(state.errors.length,1);assert.equal(state.errors[0].ref,failed.data.reference);assert.equal(state.errors[0].where,'GET /api/notifications');assert.equal(state.emailReady,false);assert(!JSON.stringify(state).includes('private note'));
 assert.deepEqual(await server.runErrorEmails(),{sent:false});await accountEmails.save(dir,{from:'accounts@example.com',apiKey:'re_test_key_for_errors',enabled:true,revision:0});assert.equal((await server.runErrorEmails()).delivery,'sent');assert.deepEqual(sent[0].to,['owner@example.com']);
 assert.equal((await request({...owner,'X-CSRF-Token':'wrong'},'/api/opstack/errors/settings','PUT',{email:false,revision:0})).status,403);assert.equal((await request(owner,'/api/opstack/errors/settings','PUT',{email:false,revision:0})).data.settings.email,false);
 state=(await request(owner,'/api/opstack/errors/'+state.errors[0].id+'/resolve','POST',{})).data;assert.equal(state.errors[0].status,'resolved');
});

test('a crash is saved before the process stops, keeping what was already recorded',async t=>{
 const {execFile}=require('node:child_process'),dir=await fs.mkdtemp(path.join(os.tmpdir(),'opstack-crash-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const {createStore}=require('./error-log'),first=createStore(dir,{log:()=>{}});first.record(Error('Earlier problem'),{source:'Scheduled reports'});await first.flush();
 const code="const store=require('./error-log').createStore(process.argv[1],{log:()=>{}});process.on('uncaughtExceptionMonitor',error=>store.crash(error));setTimeout(()=>Promise.reject(Error('Unhandled for jo@example.com')),1);setTimeout(()=>console.log('still running'),500);";
 const result=await new Promise(resolve=>execFile(process.execPath,['-e',code,dir],{cwd:__dirname},(error,stdout)=>resolve({code:error?.code,stdout})));assert.equal(result.code,1,'The process still stops');assert.equal(result.stdout,'');
 const saved=(await createStore(dir,{log:()=>{}}).list()).errors;assert.deepEqual(saved.map(item=>item.where).sort(),['Scheduled reports','Server crash']);const crash=saved.find(item=>item.where==='Server crash');assert.equal(crash.count,1);assert.equal(crash.emailPending,true);assert(!JSON.stringify(crash).includes('jo@example.com'));
});
