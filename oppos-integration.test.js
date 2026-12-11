const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createServer}=require('./server'),{saveAdmin}=require('./auth'),oppos=require('./oppos-integration');
const password='oppos-test-password-long';
// 11:00 Melbourne on Thursday 10 Dec 2026 (00:00 UTC).
async function fixture(t,now='2026-12-10T00:00:00Z'){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'opstack-oppos-'));await saveAdmin(dir,'Office',password);let time=Date.parse(now);
 const server=createServer(dir,{salesNow:()=>time,locationNow:()=>time,reportScheduler:false,stripeScheduler:false});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 t.after(async()=>{await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});});
 async function request(actor,url,method='GET',body,headers={}){const r=await fetch(base+url,{method,headers:{'Content-Type':'application/json',...actor?.headers,...headers},...(body!==undefined?{body:typeof body==='string'?body:JSON.stringify(body)}:{})});let data=null;try{data=await r.json();}catch{}return{status:r.status,data};}
 async function api(actor,url,method='GET',body){const r=await request(actor,url,method,body);assert(r.status>=200&&r.status<300,method+' '+url+' '+r.status+' '+JSON.stringify(r.data));return r.data;}
 async function login(username){const r=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});assert.equal(r.status,200);const actor={headers:{Cookie:r.headers.get('set-cookie').split(';')[0]}};actor.session=await api(actor,'/api/session');actor.headers['X-CSRF-Token']=actor.session.csrf;return actor;}
 const office=await login('Office'),a=office.session.locationId,b=(await api(office,'/api/locations','POST',{name:'Second store'})).id;
 const send=(key,body,headers={})=>request(null,oppos.ROUTE,'POST',body,{...(key===undefined?{}:{Authorization:'Bearer '+key}),...headers});
 return{dir,base,office,a,b,request,api,login,send,setTime:value=>{time=Date.parse(value);}};
}
const hours=(total,start=11)=>{const list=Array(24).fill(0);list[start]=total-Math.floor(total/2);list[start+1]=Math.floor(total/2);return list;};
const day=(date,total)=>({date,totalCents:total,hours:hours(total)});
const salesWeek=(app,actor,week)=>app.api(actor,'/api/sales?week='+week);
async function hourlyFile(app,location){try{return JSON.parse(await fs.readFile(path.join(app.dir,'hourly-sales',location+'.json'),'utf8'));}catch{return null;}}

test('keys: make, replace, remove; only a hash is stored; permissions and location access are enforced',async t=>{
 const app=await fixture(t);
 const empty=await app.api(app.office,'/api/locations/'+app.a+'/oppos');assert.equal(empty.connected,false);
 const made=await app.api(app.office,'/api/locations/'+app.a+'/oppos','POST',{});
 assert.match(made.key,/^opk\.default\.[A-Za-z0-9_-]{43}$/);assert(made.key.length>=32);
 assert.equal(made.status.connected,true);assert.equal(made.status.last4,made.key.slice(-4));assert.equal(made.status.createdBy.name,'Office');assert(made.status.createdAt);
 const shown=await app.api(app.office,'/api/locations/'+app.a+'/oppos');assert.equal(shown.last4,made.key.slice(-4));assert(!JSON.stringify(shown).includes(made.key),'the key is only shown once');
 const stored=await fs.readFile(path.join(app.dir,'oppos-keys.json'),'utf8');assert(!stored.includes(made.key.split('.')[2]),'the key itself is never stored');assert(stored.includes(oppos.hash(made.key)),'only its SHA-256 hash');
 assert.equal(((await fs.stat(path.join(app.dir,'oppos-keys.json'))).mode&0o777).toString(8),'600');
 assert.equal((await app.send(made.key,{days:[day('2026-12-09',1000)]})).status,200);
 // A new key replaces the old one straight away.
 const replaced=await app.api(app.office,'/api/locations/'+app.a+'/oppos','POST',{});assert.notEqual(replaced.key,made.key);
 assert.equal((await app.send(made.key,{days:[day('2026-12-09',1000)]})).status,401,'the replaced key stops working');
 assert.equal((await app.send(replaced.key,{days:[day('2026-12-09',1000)]})).status,200);
 // Removing it revokes it and keeps the last receive time.
 const removed=await app.api(app.office,'/api/locations/'+app.a+'/oppos','DELETE');assert.equal(removed.connected,false);assert(removed.lastReceivedAt);
 assert.equal((await app.send(replaced.key,{days:[day('2026-12-09',1000)]})).status,401,'a removed key is rejected');
 // CSRF is required for writes.
 assert.equal((await app.request({headers:{Cookie:app.office.headers.Cookie}},'/api/locations/'+app.a+'/oppos','POST',{})).status,403);
 // A store user with sales editing can manage their own store but not another one.
 await app.api(app.office,'/api/accounts','POST',{username:'Manager A',password,role:'user',companyId:'default',locationId:app.a});const manager=await app.login('Manager A');
 assert.equal((await app.request(manager,'/api/locations/'+app.a+'/oppos','POST',{})).status,201);
 assert.equal((await app.request(manager,'/api/locations/'+app.b+'/oppos')).status,404,'no access to the second store');
 assert.equal((await app.request(manager,'/api/locations/'+app.b+'/oppos','POST',{})).status,404);
 // Without sales editing permission the key can't be seen or changed.
 let roles=await app.api(app.office,'/api/permission-levels');roles=await app.api(app.office,'/api/permission-levels','POST',{revision:roles.revision,name:'Sales viewer only',level:20,scope:'company',permissions:['home.view','sales.view','locations.manage']});
 const role=roles.levels.find(level=>level.name==='Sales viewer only');await app.api(app.office,'/api/accounts','POST',{username:'Viewer',password,role:role.id,companyId:'default',locationId:app.a});const viewer=await app.login('Viewer');
 for(const method of ['GET','POST','DELETE'])assert.equal((await app.request(viewer,'/api/locations/'+app.a+'/oppos',method,method==='POST'?{}:undefined)).status,403,method);
});

test('sends save daily and hourly sales, replace earlier values, are idempotent and need no session or CSRF',async t=>{
 const app=await fixture(t),{key}=await app.api(app.office,'/api/locations/'+app.a+'/oppos','POST',{});
 // A hand-entered figure for Wednesday that OpPOS later overrides.
 await app.api(app.office,'/api/sales','PUT',{weekStart:'2026-12-07',days:[null,null,50000,null,null,null,null],revision:0});assert.equal((await salesWeek(app,app.office,'2026-12-07')).record.days[2],50000);
 const first=await app.send(key,{source:'OpPOS',store:'Main',days:[day('2026-12-09',184250),day('2026-12-10',96300)]});
 assert.equal(first.status,200,JSON.stringify(first.data));assert.deepEqual(first.data,{ok:true,days:2});
 let week=(await salesWeek(app,app.office,'2026-12-07')).record;assert.equal(week.days[2],184250,'OpPOS wins over the hand-entered figure');assert.equal(week.days[3],96300);assert.equal(week.recordedBy,undefined,'saved sales carry no OpPOS attribution');
 for(const file of [path.join(app.dir,'location-sales',app.a,'2026-12-07.json'),path.join(app.dir,'hourly-sales',app.a+'.json')])assert(!/oppos/i.test(await fs.readFile(file,'utf8')),file+' mentions OpPOS');
 let hourly=await hourlyFile(app,app.a);assert.deepEqual(hourly.days['2026-12-09'].hours,hours(184250));assert.deepEqual(hourly.days['2026-12-10'].hours,hours(96300));
 const report=await app.api(app.office,'/api/hourly-sales?date=2026-12-09');assert.deepEqual(report.actual.hours,hours(184250),'the Hourly sales page reads it');
 // Repeating the same send changes nothing.
 const revisions=[week.revision,hourly.revision],again=await app.send(key,{days:[day('2026-12-09',184250),day('2026-12-10',96300)]});assert.equal(again.status,200);
 week=(await salesWeek(app,app.office,'2026-12-07')).record;hourly=await hourlyFile(app,app.a);assert.deepEqual([week.revision,hourly.revision],revisions,'an identical send keeps both revisions');
 // A later send for the same day replaces it (never adds to it).
 const later={date:'2026-12-10',totalCents:120000,hours:hours(120000,13)};assert.equal((await app.send(key,{days:[later]})).status,200);
 week=(await salesWeek(app,app.office,'2026-12-07')).record;hourly=await hourlyFile(app,app.a);assert.equal(week.days[3],120000);assert.deepEqual(hourly.days['2026-12-10'].hours,later.hours);assert.equal(week.days[2],184250,'other days are untouched');
 // Calendar days are stored as sent (no trading-day conversion), and other locations are untouched.
 assert.equal(await hourlyFile(app,app.b),null);
 const status=await app.api(app.office,'/api/locations/'+app.a+'/oppos');assert(status.lastReceivedAt);assert.equal(status.lastReceivedDays,1);assert.equal(status.lastError,null);
 // No cookies, session or CSRF token were involved; a browser cookie doesn't help without the key.
 assert.equal((await app.request(app.office,oppos.ROUTE,'POST',{days:[day('2026-12-09',1)]})).status,401);
 // A 92-day backfill works.
 const backfill=Array.from({length:92},(_,i)=>{const date=new Date(Date.parse('2026-12-10T00:00:00Z')-i*86400000).toISOString().slice(0,10);return day(date,1000+i);});
 const filled=await app.send(key,{days:backfill});assert.equal(filled.status,200,JSON.stringify(filled.data));assert.equal(filled.data.days,92);
 assert.equal((await salesWeek(app,app.office,'2026-09-14')).record.days.filter(value=>value!==null).length,7);
});

test('keys are rejected when missing, wrong or for another network, and can only write their own location',async t=>{
 const app=await fixture(t),{key:keyA}=await app.api(app.office,'/api/locations/'+app.a+'/oppos','POST',{}),{key:keyB}=await app.api(app.office,'/api/locations/'+app.b+'/oppos','POST',{});
 const body={days:[day('2026-12-09',5000)]};
 for(const bad of [undefined,'','not-a-key','opk.default.'+'A'.repeat(43),'opk.other-network.'+keyA.split('.')[2],keyA+'x']){const r=await app.send(bad,body);assert.equal(r.status,401,String(bad));assert.match(r.data.error,/key/i);}
 assert.equal((await app.send(undefined,body,{Authorization:'Basic '+keyA})).status,401);
 assert.equal((await app.request(null,oppos.ROUTE,'GET',undefined,{Authorization:'Bearer '+keyA})).status,405);
 assert.equal((await app.request(null,'/api/integrations/oppos/other','POST',body,{Authorization:'Bearer '+keyA})).status>=400,true);
 assert.equal((await app.send(keyB,{days:[day('2026-12-08',777)]})).status,200);
 const weekA=(await salesWeek(app,app.office,'2026-12-07')).record;assert.equal(weekA.days[1],null,'key B never writes location A');
 assert.equal(await hourlyFile(app,app.a),null);assert.deepEqual((await hourlyFile(app,app.b)).days['2026-12-08'].hours,hours(777));
});

test('bad input is refused with 400 and a plain-English message, and recorded as the last error',async t=>{
 const app=await fixture(t),{key}=await app.api(app.office,'/api/locations/'+app.a+'/oppos','POST',{});
 const cases=[
  [{},/days/],[{days:[]},/at least one day/],[{days:Array.from({length:93},(_,i)=>day('2026-0'+(1+Math.floor(i/28))+'-'+String(1+i%28).padStart(2,'0'),1))},/at most 92/],
  [{days:[day('2026-02-30',100)]},/real date/],[{days:[day('10/12/2026',100)]},/real date/],[{days:[day('2026-12-11',100)]},/future/],
  [{days:[day('2026-12-09',100),day('2026-12-09',100)]},/more than once/],
  [{days:[{date:'2026-12-09',totalCents:100,hours:Array(23).fill(0)}]},/exactly 24/],[{days:[{date:'2026-12-09',totalCents:100,hours:[...Array(23).fill(0),-1]}]},/0 or more/],[{days:[{date:'2026-12-09',totalCents:100,hours:[...Array(23).fill(0),1.5]}]},/whole number/],
  [{days:[{date:'2026-12-09',totalCents:101,hours:hours(100)}]},/add up to \$1\.00 but "totalCents" is \$1\.01/],[{days:[{date:'2026-12-09',totalCents:-5,hours:Array(24).fill(0)}]},/totalCents/],
  [{days:[{date:'2026-12-09',totalCents:1000000001,hours:hours(1000000001)}]},/more than OpStack allows/]
 ];
 for(const [body,message] of cases){const r=await app.send(key,body);assert.equal(r.status,400,JSON.stringify(body).slice(0,80));assert.match(r.data.error,message);}
 assert.equal((await app.send(key,'{not json')).status,400);
 assert.equal((await app.send(key,JSON.stringify({days:[day('2026-12-09',1)]}),{'Content-Type':'text/plain'})).status,400);
 const huge=JSON.stringify({days:[day('2026-12-09',1)],padding:'x'.repeat(210*1024)});const big=await app.send(key,huge);assert.equal(big.status,400);assert.match(big.data.error,/too large/);
 const status=await app.api(app.office,'/api/locations/'+app.a+'/oppos');assert(status.lastErrorAt);assert.match(status.lastError,/too large|JSON/);
 assert.equal((await salesWeek(app,app.office,'2026-12-07')).record.revision,0,'nothing was saved');
 // Today in Melbourne is allowed even when it is still yesterday in UTC terms.
 app.setTime('2026-12-09T14:00:00Z');assert.equal((await app.send(key,{days:[day('2026-12-10',100)]})).status,200);
});

test('each key is limited to 60 sends a minute',async t=>{
 const app=await fixture(t),{key}=await app.api(app.office,'/api/locations/'+app.a+'/oppos','POST',{}),body={days:[day('2026-12-09',100)]};
 for(let i=0;i<60;i++)assert.equal((await app.send(key,body)).status,200);
 const limited=await app.send(key,body);assert.equal(limited.status,429);assert.match(limited.data.error,/minute/);
 app.setTime('2026-12-10T00:01:01Z');assert.equal((await app.send(key,body)).status,200,'the limit resets after a minute');
 // Repeated wrong keys from one address are slowed down too.
 let last;for(let i=0;i<31;i++)last=await app.send('opk.default.'+'B'.repeat(43),body);assert.equal(last.status,429);
});

test('validation helper matches the OpPOS contract',()=>{
 assert.deepEqual(oppos.validate({days:[day('2026-12-10',96300),day('2026-12-09',184250)]},{today:'2026-12-10'}).map(d=>d.date),['2026-12-09','2026-12-10']);
 assert.equal(oppos.networkOf('Bearer opk.net-1.'+'a'.repeat(43)),'net-1');assert.equal(oppos.networkOf('Bearer nope'),null);
});

test('the Home daily sales card shows the figure OpPOS sent before its entry window opens',async t=>{
 const app=await fixture(t),{key}=await app.api(app.office,'/api/locations/'+app.a+'/oppos','POST',{});
 await app.api(app.office,'/api/locations/'+app.a,'PUT',{name:app.office.session.locationName||'Main',tradingHours:Array.from({length:7},()=>({open:'10am',close:'9pm'}))});
 let card=(await app.api(app.office,'/api/home-daily-sales')).entry;assert.equal(card.available,false,'11 am is before the window');assert.equal(card.amountCents,null);
 assert.equal((await app.send(key,{days:[day('2026-12-10',45600)]})).status,200);
 card=(await app.api(app.office,'/api/home-daily-sales')).entry;assert.equal(card.tradingDate,'2026-12-10');assert.equal(card.available,false);assert.equal(card.amountCents,45600);
});
