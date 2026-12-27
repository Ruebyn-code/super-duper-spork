const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createServer}=require('./server'),{saveAdmin}=require('./auth'),sessionStore=require('./session-store'),accountEmails=require('./account-email-settings'),passwordReset=require('./password-reset');
const password='a-long-session-password',DAY=86400000;
async function fixture(t,{email=true,origin=''}={}){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'opstack-sessions-'));await saveAdmin(dir,'Office',password);let now=Date.now(),server,base;const sent=[];
 async function start(){server=createServer(dir,{publicOrigin:origin,sessionNow:()=>now,invitationNow:()=>now,passwordNow:()=>now,errorOutput:()=>{},fetchImpl:async(url,options)=>{sent.push({url,...options,body:JSON.parse(options.body)});return new Response('{}',{status:200});}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+server.address().port;}
 const stop=()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);});await start();t.after(async()=>{await stop();await fs.rm(dir,{recursive:true,force:true});});
 if(email)await accountEmails.save(dir,{from:'accounts@example.com',apiKey:'re_test_key_for_reset',enabled:true,revision:0});
 const request=async(cookie,url,method='GET',body,headers={})=>{const r=await fetch(base+url,{method,redirect:'manual',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});const text=await r.text();let data;try{data=JSON.parse(text);}catch{data=text;}return{status:r.status,data,headers:r.headers};};
 async function login(username,secret=password,extra={}){const r=await request(null,'/api/login','POST',{username,password:secret,...extra});const set=r.headers.get('set-cookie')||'';return{...r,cookie:set.split(';')[0],set};}
 const session=cookie=>request(cookie,'/api/session').then(r=>r.data);
 return{dir,request,login,session,sent,get base(){return base;},get server(){return server;},restart:async()=>{await stop();await start();},advance:ms=>{now+=ms;},file:async name=>JSON.parse(await fs.readFile(path.join(dir,name),'utf8'))};
}
// Accounts made with a password keep no email, so the test adds one the way an accepted invitation would.
const account=async(app,cookie,{email,...input})=>{const s=await app.session(cookie);const r=await app.request(cookie,'/api/accounts','POST',{password,role:'user',locationId:s.locationId,...input},{'X-CSRF-Token':s.csrf});assert.equal(r.status,201,JSON.stringify(r.data));const file=path.join(app.dir,'accounts.json'),accounts=JSON.parse(await fs.readFile(file,'utf8'));accounts.find(a=>a.username===input.username).email=email;await fs.writeFile(file,JSON.stringify(accounts));return r.data;};

test('sign-ins, selected location and CSRF tokens survive a restart without the saved file being usable to sign in',async t=>{
 const app=await fixture(t),signedIn=await app.login('Office');assert.match(signedIn.set,/Max-Age=28800/);assert.match(signedIn.set,/HttpOnly; SameSite=Strict/);
 let session=await app.session(signedIn.cookie);const second=(await app.request(signedIn.cookie,'/api/locations','POST',{name:'Second shop'},{'X-CSRF-Token':session.csrf})).data;const id=second.location?.id||second.id;
 assert.equal((await app.request(signedIn.cookie,'/api/session/location','PUT',{locationId:id},{'X-CSRF-Token':session.csrf})).status,200);session=await app.session(signedIn.cookie);assert.equal(session.locationId,id);
 await app.restart();const after=await app.session(signedIn.cookie);assert.equal(after.username,'Office');assert.equal(after.locationId,id);assert.equal(after.csrf,session.csrf);
 const text=await fs.readFile(path.join(app.dir,'sessions.json'),'utf8'),token=signedIn.cookie.split('=')[1];assert(!text.includes(token));assert(!text.includes(session.csrf));assert.equal((await fs.stat(path.join(app.dir,'sessions.json'))).mode&0o777,0o600);
 for(const key of Object.keys(JSON.parse(text).sessions))assert.equal((await app.request('admin_session='+key,'/api/session')).data.username,undefined);
 assert.equal((await app.request(signedIn.cookie,'/api/logout','POST',{},{'X-CSRF-Token':after.csrf})).status,200);await app.restart();assert.equal((await app.session(signedIn.cookie)).username,undefined,'Signing out is remembered too');
});

test('an ordinary sign-in ends after 8 hours; keep me signed in lasts while it is used, up to 180 days',async t=>{
 const app=await fixture(t),plain=await app.login('Office'),kept=await app.login('Office',password,{remember:true});assert.match(kept.set,/Max-Age=15552000/);
 const odd=await app.login('Office',password,{remember:'yes'});assert.match(odd.set,/Max-Age=28800/,'Only an explicit choice keeps someone signed in');
 app.advance(8*3600000+1);assert.equal((await app.session(plain.cookie)).username,undefined);assert.equal((await app.session(kept.cookie)).username,'Office');
 for(let i=0;i<8;i++){app.advance(20*DAY);assert.equal((await app.session(kept.cookie)).username,'Office');}
 await app.restart();app.advance(19*DAY);assert.equal((await app.session(kept.cookie)).username,'Office');app.advance(2*DAY);assert.equal((await app.session(kept.cookie)).username,undefined,'180 days is the limit');
 const idle=await app.login('Office',password,{remember:true});app.advance(30*DAY+1);assert.equal((await app.session(idle.cookie)).username,undefined,'30 days without use ends it');
});

test('changing an account still signs it out everywhere, and a damaged session file only means signing in again',async t=>{
 const app=await fixture(t),office=await app.login('Office'),created=await account(app,office.cookie,{username:'Alex',email:'alex@example.com'});const alex=await app.login('Alex',password,{remember:true});assert.equal(alex.status,200);
 const s=await app.session(office.cookie);assert.equal((await app.request(office.cookie,'/api/accounts/'+(created.account?.id||created.id),'PUT',{username:'Alex',email:'alex@example.com',role:'user',locationId:s.locationId,password:'another-long-password'},{'X-CSRF-Token':s.csrf})).status,200);
 await app.restart();assert.equal((await app.session(alex.cookie)).username,undefined);
 await fs.writeFile(path.join(app.dir,'sessions.json'),'{broken');await app.restart();assert.equal((await app.session(office.cookie)).username,undefined);assert.equal((await app.login('Office')).status,200);
});

test('session storage keeps volatile kiosk sessions out of the file and bounds sign-ins per account',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'opstack-session-store-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const file=path.join(dir,'sessions.json'),store=sessionStore.createStore(file);
 const kiosk=await store.create({id:'a',version:'1'},{volatile:true}),first=await store.create({id:'a',version:'1'});await store.settled();assert.equal(Object.keys(JSON.parse(await fs.readFile(file,'utf8')).sessions).length,1);
 for(let i=0;i<31;i++)await store.create({id:'a',version:'1'});assert.equal(await store.get(first.token),null);assert(await store.get(kiosk.token));assert.equal(Object.keys(JSON.parse(await fs.readFile(file,'utf8')).sessions).length,30);
 const broken=[],blocked=sessionStore.createStore(path.join(file,'impossible','sessions.json'),{onError:error=>broken.push(error)}),made=await blocked.create({id:'b',version:'1'});assert(await blocked.get(made.token),'A failed write never stops someone signing in');assert(broken.length);
});

test('a forgotten password gives the same answer for everyone and emails a single-use link',async t=>{
 const app=await fixture(t),office=await app.login('Office');await account(app,office.cookie,{username:'Alex',email:'alex@example.com'});const alex=await app.login('Alex',password,{remember:true}),origin={Origin:app.base};
 const known=await app.request(null,'/api/password-reset/request','POST',{email:' Alex@Example.com '},origin),unknown=await app.request(null,'/api/password-reset/request','POST',{email:'nobody@example.com'},origin);
 assert.deepEqual([known.status,known.data],[200,unknown.data]);assert.equal(unknown.status,200);await app.server.passwordResetsSent();assert.equal(app.sent.length,1);const mail=app.sent[0];assert.deepEqual(mail.body.to,['alex@example.com']);assert.equal(mail.body.from,'accounts@example.com');assert.match(mail.headers['Idempotency-Key'],/^opstack-password-reset-/);
 const link=new URL(mail.body.text.match(/http\S+/)[0]),token=new URLSearchParams(link.hash.slice(1)).get('token');assert.equal(link.pathname,'/reset-password');assert.equal(link.origin,app.base);assert.equal(link.searchParams.has('token'),false);
 const stored=await fs.readFile(path.join(app.dir,'accounts.json'),'utf8');assert(!stored.includes(token));assert(stored.includes(passwordReset.digest(token)));
 const page=await app.request(null,link.pathname+link.search);assert.equal(page.status,200);assert.equal(page.headers.get('referrer-policy'),'no-referrer');assert.equal(page.headers.get('x-frame-options'),'DENY');assert.equal(page.headers.get('cache-control'),'no-store');
 const cookie=page.headers.getSetCookie().map(value=>value.split(';')[0]).join('; '),inspect=await app.request(cookie,'/api/password-reset/inspect','POST',{token},origin);assert.deepEqual(inspect.data,{username:'Alex',email:'alex@example.com'});
 const next='completely new passphrase';for(const [body,match] of [[{token,password:'short',confirmPassword:'short'},/15/],[{token,password:next,confirmPassword:next+'x'},/match/],[{token,password:next,confirmPassword:next,role:'admin'},/Invalid/],[{token:'0'.repeat(64),password:next,confirmPassword:next},/expired/]]){const r=await app.request(cookie,'/api/password-reset/complete','POST',body,origin);assert.equal(r.status,400);assert.match(r.data.error,match);}
 assert.equal((await app.request(cookie,'/api/password-reset/complete','POST',{token,password:next,confirmPassword:next},origin)).status,200);
 assert.equal((await app.session(alex.cookie)).username,undefined,'Every existing sign-in ends');assert.equal((await app.login('Alex')).status,401);assert.equal((await app.login('alex@example.com',next)).status,200);
 const again=await app.request(cookie,'/api/password-reset/complete','POST',{token,password:next,confirmPassword:next},origin);assert.equal(again.status,400);assert.match(again.data.error,/already used/);
 assert.equal((await app.session(office.cookie)).username,'Office','Nobody else is affected');
});

test('reset links expire, stop when the account changes, and are limited per account',async t=>{
 const app=await fixture(t),office=await app.login('Office');await account(app,office.cookie,{username:'Alex',email:'alex@example.com'});const origin={Origin:app.base};
 const ask=async()=>{const r=await app.request(null,'/api/password-reset/request','POST',{email:'alex@example.com'},origin);await app.server.passwordResetsSent();return r;},token=()=>new URLSearchParams(new URL(app.sent.at(-1).body.text.match(/http\S+/)[0]).hash.slice(1)).get('token'),inspect=value=>app.request(null,'/api/password-reset/inspect','POST',{token:value},origin);
 await ask();const first=token();assert.equal((await inspect(first)).status,200);await ask();const second=token();assert.equal((await inspect(first)).status,400,'A newer link replaces the older one');assert.equal((await inspect(second)).status,200);
 app.advance(3600001);assert.equal((await inspect(second)).status,400);
 for(let i=0;i<5;i++)assert.equal((await ask()).status,200);assert.equal(app.sent.length,5,'At most three emails an hour for one account, without saying so');
});

test('reset requests need this site, a working sender and a personal device',async t=>{
 const app=await fixture(t,{email:false}),origin={Origin:app.base};const off=await app.request(null,'/api/password-reset/request','POST',{email:'office@example.com'},origin);assert.equal(off.status,503);assert.match(off.data.error,/manager/);
 const ready=await fixture(t),own={Origin:ready.base};assert.equal((await ready.request(null,'/api/password-reset/request','POST',{email:'office@example.com'},{Origin:'https://elsewhere.example'})).status,403);assert.equal((await ready.request(null,'/api/password-reset/request','POST',{email:'not-an-email'},own)).status,400);assert.equal((await ready.request('opstack_kiosk='+'a'.repeat(64),'/api/password-reset/request','POST',{email:'office@example.com'},own)).status,403);assert.equal((await ready.request(null,'/api/password-reset/request')).status,405);
 let limited=0;for(let i=0;i<62;i++)if((await ready.request(null,'/api/password-reset/request','POST',{email:'person'+i+'@example.com'},own)).status===429)limited++;assert(limited>0);
 const login=await ready.request(null,'/login');assert.match(login.data,/Keep me signed in/);assert.match(login.data,/href="\/reset-password"/);
});

test('someone who hasn’t accepted their invitation gets no reset link',async t=>{
 const app=await fixture(t);const office=await app.login('Office');await account(app,office.cookie,{username:'Alex',email:'alex@example.com'});
 const accounts=await app.file('accounts.json');accounts.push({...accounts.find(a=>a.username==='Alex'),id:'00000000-0000-4000-8000-000000000001',username:'Waiting',email:'waiting@example.com',hash:'',invitation:{id:'x'}});await fs.writeFile(path.join(app.dir,'accounts.json'),JSON.stringify(accounts));
 for(const email of ['alex@example.com','waiting@example.com'])await app.request(null,'/api/password-reset/request','POST',{email},{Origin:app.base});await app.server.passwordResetsSent();assert.equal(app.sent.length,1);
});
