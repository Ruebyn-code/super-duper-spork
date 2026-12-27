const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const webPush=require('./web-push'),{createStore,deviceName}=require('./push-alerts'),{supportIdentity}=require('./platform-identity');
const folder=async t=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'opstack-push-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));return dir;};
/* A pretend browser: real keys, and the receiving half of RFC 8291 so tests read exactly what a phone would. */
function browser(name='phone'){
 const ecdh=crypto.createECDH('prime256v1');ecdh.generateKeys();const auth=crypto.randomBytes(16),hmac=(key,...parts)=>{const h=crypto.createHmac('sha256',key);parts.forEach(p=>h.update(p));return h.digest();},one=Buffer.from([1]);
 return{input:{endpoint:'https://fcm.googleapis.com/fcm/send/'+name,keys:{p256dh:ecdh.getPublicKey('base64url'),auth:auth.toString('base64url')}},
  read(body){const salt=body.subarray(0,16),length=body[20],sender=body.subarray(21,21+length),rest=body.subarray(21+length),secret=hmac(hmac(auth,ecdh.computeSecret(sender)),Buffer.from('WebPush: info\0'),ecdh.getPublicKey(),sender,one),key=hmac(salt,secret),cek=hmac(key,Buffer.from('Content-Encoding: aes128gcm\0'),one).subarray(0,16),nonce=hmac(key,Buffer.from('Content-Encoding: nonce\0'),one).subarray(0,12),d=crypto.createDecipheriv('aes-128-gcm',cek,nonce);d.setAuthTag(rest.subarray(-16));const text=Buffer.concat([d.update(rest.subarray(0,-16)),d.final()]);assert.equal(text.at(-1),2);return JSON.parse(text.subarray(0,-1));}};
}

test('messages are encrypted exactly as the Web Push standard describes',()=>{
 // RFC 8291, section 5.
 const body=webPush.encrypt('When I grow up, I want to be a watermelon',{p256dh:'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',auth:'BTBZMqHH6r4Tts7J_aSIgg'},{privateKey:Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw','base64url'),salt:Buffer.from('DGv6ra1nlYgDCS1FRnbzlw','base64url')});
 assert.equal(body.toString('base64url'),'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('the server identifies itself with one saved key and only contacts known push services',async t=>{
 const dir=await folder(t),file=path.join(dir,'opstack','push-keys.json'),calls=[];let status=201;const make=()=>webPush.createSender({file,subject:'https://app.example.com',fetchImpl:async(url,options)=>{calls.push({url,options});return new Response('',{status});}}),sender=make(),phone=browser(),device=webPush.subscription(phone.input);
 assert.equal(await sender.send(device,{title:'Hi'}),'sent');const {options}=calls[0],[,token,key]=options.headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/),[head,claims,signature]=token.split('.'),point=Buffer.from(key,'base64url');
 assert(crypto.verify('sha256',Buffer.from(head+'.'+claims),{key:crypto.createPublicKey({key:{kty:'EC',crv:'P-256',x:point.subarray(1,33).toString('base64url'),y:point.subarray(33).toString('base64url')},format:'jwk'}),dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64url')));
 const claim=JSON.parse(Buffer.from(claims,'base64url'));assert.equal(claim.aud,'https://fcm.googleapis.com');assert.equal(claim.sub,'https://app.example.com');assert(claim.exp*1000-Date.now()<24*3600000);assert.equal(options.redirect,'error');assert.deepEqual(phone.read(options.body),{title:'Hi'});
 assert.equal(await make().publicKey(),key,'The key survives a restart');assert.equal((await fs.stat(file)).mode&0o777,0o600);
 status=410;assert.equal(await sender.send(device,{title:'Hi'}),'gone');status=500;assert.equal(await sender.send(device,{title:'Hi'}),'failed');
 for(const endpoint of ['http://fcm.googleapis.com/x','https://fcm.googleapis.com:8443/x','https://fcm.googleapis.com.evil.example/x','https://169.254.169.254/latest','https://localhost/x','https://user:pass@fcm.googleapis.com/x','https://notify.windows.com.example/x','',null])assert.throws(()=>webPush.subscription({...phone.input,endpoint}),{status:400},String(endpoint));
 for(const endpoint of ['https://web.push.apple.com/abc','https://updates.push.services.mozilla.com/wpush/v2/x','https://wns2-pn1p.notify.windows.com/w/?token=x'])assert(webPush.subscription({...phone.input,endpoint}));
 for(const keys of [undefined,{p256dh:'x',auth:'y'},{...phone.input.keys,p256dh:Buffer.concat([Buffer.from([4]),Buffer.alloc(64,7)]).toString('base64url')}])assert.throws(()=>webPush.subscription({...phone.input,keys}),{status:400});
});

async function fixture(t,{at='2026-10-20T01:00:00Z'}={}){
 const dir=await folder(t),errors=[],sent=[];let now=Date.parse(at),status='sent',items=[],accounts=[{id:'alex',credentialKey:'k1',locationId:'l1'},{id:'sam',credentialKey:'k2',locationId:'l1'}],muted=[],due=false,failed=[],places=1,reads=0;
 const sender={publicKey:async()=>'key',send:async(device,message,options)=>{sent.push({to:device.endpoint.split('/').at(-1),...message,...options});return typeof status==='function'?status(device):status;}};
 const make=()=>createStore(dir,{now:()=>now,sender,onError:error=>errors.push(error),delay:5,sources:{accounts:async()=>accounts,muted:async()=>muted,readingDue:async()=>due,places:async account=>Array.from({length:places},(_,i)=>({id:account.id,companyId:'c1',locationId:'l'+(i+1),locationName:'Store '+(i+1)})),collect:async(actor,{categories})=>{reads++;return{items:items.filter(i=>categories.includes(i.category)&&(!i.for||i.for===actor.id)&&(!i.location||i.location===actor.locationId)).map(i=>({unread:true,perLocation:Boolean(i.location),href:'/home',...i})),failed:categories.filter(c=>failed.includes(c)),checked:categories.filter(c=>!failed.includes(c))};}}});
 const store=make();return{dir,store,make,errors,sent,reads:()=>reads,take:()=>sent.splice(0),set:values=>{if('items'in values)items=values.items;if('muted'in values)muted=values.muted;if('due'in values)due=values.due;if('status'in values)status=values.status;if('failed'in values)failed=values.failed;if('places'in values)places=values.places;if('accounts'in values)accounts=values.accounts;if('now'in values)now=Date.parse(values.now);},file:async()=>JSON.parse(await fs.readFile(path.join(dir,'push-subscriptions.json'),'utf8'))};
}
const alex={id:'alex',token:'t-alex'},sam={id:'sam',token:'t-sam'},chat=(n,extra={})=>({id:'chat:thread:'+n,category:'messages',title:'New message from Sam',detail:'',...extra});

test('turning alerts on stays quiet about what is already waiting, then alerts once for each new thing',async t=>{
 const f=await fixture(t);f.set({items:[chat(1),{id:'course:1',category:'training',title:'Training assigned: Knives'}]});const state=await f.store.add(alex,browser('one').input,{agent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)'});
 assert.equal(state.devices[0].name,'iPhone');assert.equal(state.devices[0].current,true);assert.deepEqual(state.types,['messages','posts','training','agreements','roster','leave']);assert.equal(f.sent.length,0);assert(!JSON.stringify(state).includes('fcm.googleapis'),'Device addresses are never sent back');
 f.set({items:[chat(1),chat(2)]});assert.equal((await f.store.tick()).sent,1);assert.deepEqual(f.take().map(m=>[m.to,m.title,m.tag,m.urgent]),[['one','New message from Sam','chat:thread',true]]);assert.equal((await f.store.tick()).sent,0);
 const restarted=f.make();assert.equal((await restarted.tick()).sent,0,'A restart never repeats an alert');f.set({items:[chat(3,{unread:false})]});await restarted.tick();assert.equal(f.sent.length,0,'Something already read in the bell is not alerted');
 assert.equal((await fs.stat(path.join(f.dir,'push-subscriptions.json'))).mode&0o777,0o600);assert(!(await fs.readFile(path.join(f.dir,'push-subscriptions.json'),'utf8')).includes('t-alex'));assert.deepEqual(f.errors,[]);
});

test('a burst becomes one summary, and a failed send is never repeated',async t=>{
 const f=await fixture(t);await f.store.add(alex,browser('one').input);f.set({status:'failed',items:[1,2,3,4,5].map(n=>({id:'course:'+n,category:'training',title:'Training '+n,priority:n===5?'high':'normal'}))});
 await f.store.tick();const [summary,...more]=f.take();assert.equal(more.length,0);assert.equal(summary.title,'5 new notifications');assert.match(summary.body,/^Training 5\n/);assert.equal(summary.href,'/home');f.set({status:'sent'});await f.store.tick();assert.equal(f.sent.length,0);
});

test('only chosen, unmuted types are sent and switching one on starts fresh',async t=>{
 const f=await fixture(t);await f.store.add(alex,browser('one').input);const equipment={id:'equipment-problem:1',category:'equipment',title:'Problem reported: Fryer'};f.set({items:[equipment]});await f.store.tick();assert.equal(f.sent.length,0,'Equipment is off by default');
 await f.store.choose(alex,{types:['equipment','messages']});assert.equal(f.sent.length,0,'Old items stay quiet when a type is switched on');f.set({items:[equipment,{...equipment,id:'equipment-problem:2'},{id:'course:9',category:'training',title:'Off'}]});await f.store.tick();assert.deepEqual(f.take().map(m=>m.tag),['equipment-problem:2']);
 f.set({muted:['messages'],items:[chat(1)]});await f.store.tick();assert.equal(f.sent.length,0);f.set({muted:[]});await f.store.tick();assert.equal(f.sent.length,0,'Unmuting does not send what was missed');f.set({items:[chat(2)]});await f.store.tick();assert.equal(f.take().length,1);
 await assert.rejects(f.store.choose(alex,{types:['payroll']}),{status:400});await assert.rejects(f.store.choose(sam,{types:[]}),{status:409});
});

test('overnight alerts wait until 7 am except messages, and an early shift arrives an hour before',async t=>{
 // 20 October 2026 is daylight saving time in Melbourne (UTC+11).
 const f=await fixture(t,{at:'2026-10-20T10:59:00Z'});await f.store.add(alex,browser('one').input);const leave={id:'leave:1:approved',category:'leave',title:'Leave request approved'},shift=(id,start,date='2026-10-21')=>({id:'shift:'+id,category:'roster',title:'You’re working today, '+start,shift:{date,start}});
 f.set({now:'2026-10-20T11:00:00Z',items:[leave,chat(1)]});await f.store.tick();assert.deepEqual(f.take().map(m=>m.tag),['chat:thread'],'10 pm');f.set({now:'2026-10-20T19:29:00Z',items:[leave,shift('early','07:30'),shift('later','11:00')]});await f.store.tick();assert.equal(f.sent.length,0,'6:29 am');
 f.set({now:'2026-10-20T19:30:00Z'});await f.store.tick();const early=f.take();assert.deepEqual(early.map(m=>[m.tag,m.ttl]),[['shift:early',4*3600]],'6:30 am, an hour before a 7:30 start');
 f.set({now:'2026-10-20T20:00:00Z'});await f.store.tick();assert.deepEqual(f.take().map(m=>m.tag).sort(),['leave:1:approved','shift:later'],'7 am');
 f.set({now:'2026-10-21T02:00:00Z',items:[shift('started','12:30')]});await f.store.tick();assert.equal(f.sent.length,0,'A shift that has already started is not announced');
});

test('roster alerts follow the person’s own shifts, not every republish',async t=>{
 const f=await fixture(t),week=(key,published)=>({id:'roster:l1:2026-10-19:'+published,category:'roster',track:'l1:2026-10-19',key,title:'Roster published for the week of Mon, 19 Oct'}),none={...week('none','none'),title:'You have no shifts now for the week of Mon, 19 Oct'};await f.store.add(alex,browser('one').input);
 f.set({items:[none]});await f.store.tick();assert.equal(f.sent.length,0,'Someone never rostered hears nothing');f.set({items:[week('a',1)]});await f.store.tick();assert.match(f.take()[0].title,/^Roster published for/);
 f.set({items:[week('a',2)]});await f.store.tick();assert.equal(f.sent.length,0,'Republishing with the same shifts is quiet');f.set({items:[week('b',3)]});await f.store.tick();assert.match(f.take()[0].title,/^Your shifts changed for the week/);
 f.set({items:[none]});await f.store.tick();assert.match(f.take()[0].title,/^You have no shifts now/);await f.store.tick();assert.equal(f.sent.length,0);f.set({items:[week('b',4)]});await f.store.tick();assert.match(f.take()[0].title,/^You have new shifts for the week/);
});

test('required reading comes first and a source that fails is not treated as empty',async t=>{
 const f=await fixture(t);await f.store.add(alex,browser('one').input);f.set({due:true,items:[chat(1),{id:'post:1',category:'posts',title:'Required post: Allergens',priority:'high'}]});await f.store.tick();assert.deepEqual(f.take().map(m=>m.tag),['post:1']);f.set({due:false});await f.store.tick();assert.deepEqual(f.take().map(m=>m.tag),['chat:thread'],'The rest follows once it is read');
 const g=await fixture(t);g.set({failed:['training']});await g.store.add(alex,browser('one').input);g.set({failed:[],items:[{id:'course:1',category:'training',title:'Old course'}]});await g.store.tick();assert.equal(g.sent.length,0,'A type that could not be read at first still starts quietly');
});

test('one browser alerts one person, and signing out, a new password or a removed account ends it',async t=>{
 const f=await fixture(t),shared=browser('shared');await f.store.add(alex,shared.input);await f.store.add(alex,browser('own').input);await f.store.add(sam,shared.input);f.set({items:[chat(1)]});await f.store.tick();assert.deepEqual(f.take().map(m=>m.to).sort(),['own','shared']);assert.equal((await f.store.status(alex)).devices.length,1);
 await f.store.signedOut('t-sam');assert.equal((await f.store.status(sam)).devices.length,0);f.set({accounts:[{id:'alex',credentialKey:'changed',locationId:'l1'},{id:'sam',credentialKey:'k2'}],items:[chat(2)]});await f.store.tick();assert.equal(f.sent.length,0);assert.equal((await f.file()).users.alex,undefined);
 await f.store.add(alex,shared.input);await f.store.release(sam,{endpoint:shared.input.endpoint});assert.equal((await f.store.status(alex)).devices.length,0,'Anyone using the browser can stop alerts on it');
 await f.store.add(alex,shared.input);f.set({status:'gone',items:[chat(3)]});await f.store.tick();assert.equal((await f.store.status(alex)).devices.length,0,'A browser that ended alerts is removed');
 for(let i=0;i<12;i++)await f.store.add(alex,browser('d'+i).input);assert.equal((await f.store.status(alex)).devices.length,10);f.set({now:'2027-02-01T01:00:00Z'});await f.store.tick();assert.equal((await f.store.status(alex)).devices.length,0,'Unused devices end after 90 days');
});

test('kiosks and support never receive alerts, and test alerts only reach the asking device',async t=>{
 const f=await fixture(t),phone=browser('one').input;for(const actor of [{...alex,kiosk:true},{...alex,[supportIdentity]:{}}])for(const action of [()=>f.store.add(actor,phone),()=>f.store.status(actor),()=>f.store.test(actor,phone)])await assert.rejects(action(),{status:403});
 await f.store.add(alex,phone);await f.store.add(alex,browser('two').input);await assert.rejects(f.store.test(sam,phone),{status:409});assert.deepEqual(await f.store.test(alex,phone),{sent:true});assert.deepEqual(f.take().map(m=>m.to),['one']);await assert.rejects(f.store.test(alex,phone),{status:429});
 assert.equal(deviceName('Mozilla/5.0 (Linux; Android 15) Mobile Safari'),'Android phone');assert.equal(deviceName(''),'This browser');
});

test('saves trigger one settled check for the matching types; reads, clocking and typing do not',async t=>{
 const f=await fixture(t);f.store.changed('POST','/api/communications/threads/1/messages',201);await new Promise(resolve=>setTimeout(resolve,30));await f.store.settled();assert.equal(f.reads(),0,'Nobody is listening');
 await f.store.add(alex,browser('one').input);const before=f.reads();for(const [method,url,status] of [['GET','/api/communications',200],['POST','/api/rostering/clock',200],['POST','/api/communications/threads/1/typing',200],['POST','/api/communications/threads/1/read',200],['POST','/api/communications/threads/1/messages',400],['PUT','/api/sales',200]])f.store.changed(method,url,status);await new Promise(resolve=>setTimeout(resolve,30));await f.store.settled();assert.equal(f.reads(),before);
 f.set({items:[chat(1),{id:'course:1',category:'training',title:'Later'}]});for(let i=0;i<5;i++)f.store.changed('POST','/api/communications/threads/1/messages',201);await new Promise(resolve=>setTimeout(resolve,40));await f.store.settled();assert.equal(f.reads(),before+1);assert.deepEqual(f.take().map(m=>m.tag),['chat:thread']);
 f.set({places:2,items:[{id:'equipment-problem:1',category:'equipment',title:'Problem',detail:'Leaking',location:'l2'}]});await f.store.choose(alex,{types:['equipment']});f.set({items:[{id:'equipment-problem:2',category:'equipment',title:'Problem',detail:'Leaking',location:'l2'}]});await f.store.tick();assert.equal(f.take()[0].body,'Leaking · Store 2');
});

test('real messages, required posts and rosters reach a staff phone through the normal app, showing only what they may see',async t=>{
 const {createServer}=require('./server'),{saveAdmin}=require('./auth'),password='a-long-alert-password',dir=await folder(t);await saveAdmin(dir,'Office',password);let now=Date.parse('2026-10-19T01:00:00Z');const sent=[],phone=browser('staff'),errors=[];
 const server=createServer(dir,{pushDelay:5,errorOutput:text=>errors.push(text),rosteringNow:()=>now,communicationsNow:()=>now,fetchImpl:async(url,options)=>{sent.push(phone.read(options.body));return new Response('',{status:201});}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));const base='http://127.0.0.1:'+server.address().port;
 const request=async(actor,url,method='GET',body)=>{const r=await fetch(base+url,{method,headers:{'Content-Type':'application/json',...actor?.headers},...(body?{body:JSON.stringify(body)}:{})});return{status:r.status,data:await r.json()};},ok=async(...args)=>{const r=await request(...args);assert(r.status<300,args[1]+' '+JSON.stringify(r.data));return r.data;};
 const login=async username=>{const r=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})}),actor={headers:{Cookie:r.headers.get('set-cookie').split(';')[0]}};actor.session=await ok(actor,'/api/session');actor.headers['X-CSRF-Token']=actor.session.csrf;return actor;};
 const office=await login('Office'),record=await ok(office,'/api/accounts','POST',{username:'Staff',password,phoneNumber:'0400000123',role:'user',locationId:office.session.locationId}),staff=await login('Staff'),settle=async()=>{await new Promise(resolve=>setTimeout(resolve,40));await server.runPhoneAlerts();return sent.splice(0);};
 assert.equal((await request({headers:{...staff.headers,'X-CSRF-Token':'x'}},'/api/notifications/push','POST',phone.input)).status,403);assert.equal((await request(null,'/api/notifications/push')).status,401);
 const state=await ok(staff,'/api/notifications/push','POST',phone.input);assert.match(state.publicKey,/^[A-Za-z0-9_-]{87}$/);assert.deepEqual(await settle(),[]);
 const thread=await ok(office,'/api/communications/threads','POST',{kind:'direct',members:[record.id]}),threadId=thread.id||thread.thread.id;await ok(office,'/api/communications/threads/'+threadId+'/messages','POST',{body:'The private wording of a message',requestId:crypto.randomUUID()});
 const [message,...rest]=await settle();assert.equal(rest.length,0);assert.equal(message.title,'New message from Office');assert.equal(message.href,'/communications#chat-'+threadId);assert(!JSON.stringify(message).includes('private wording'));
 let week=await ok(office,'/api/rostering/shifts','POST',{weekStart:'2026-10-19',revision:0,date:'2026-10-21',start:'09:00',end:'17:00',overnight:false,breakMinutes:30,position:'Kitchen',userId:record.id});assert.deepEqual(await settle(),[],'A draft roster is never mentioned');
 await ok(office,'/api/rostering/publish','POST',{weekStart:'2026-10-19',revision:week.revision});const [roster]=await settle();assert.match(roster.title,/^Roster published for the week of/);assert.match(roster.body,/1 shift · First: Wed/);assert.equal(roster.href,'/rostering?week=2026-10-19');assert(!/\$|cost|rate/i.test(JSON.stringify(roster)));
 const board=await ok(office,'/api/rostering/dashboard?week=2026-10-19');now+=60000;await ok(office,'/api/rostering/publish','POST',{weekStart:'2026-10-19',revision:board.roster.revision});assert.deepEqual(await settle(),[],'Publishing the same shifts again is quiet');
 await ok(office,'/api/communications/posts','POST',{title:'Allergen update',body:'Read this.',scope:'company',requireRead:true});const [post]=await settle();assert.equal(post.title,'Required post: Allergen update');
 assert.equal((await request(office,'/api/notifications/push')).data.devices.length,0);assert.deepEqual(errors,[]);
 await ok(staff,'/api/logout','POST',{});await ok(office,'/api/communications/threads/'+threadId+'/messages','POST',{body:'After sign-out',requestId:crypto.randomUUID()});assert.deepEqual(await settle(),[]);
});
