const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const hours=require('./public/location-hours-model'),planner=require('./public/ops-planner-model'),timing=require('./public/ops-step-timing');
const {createServer}=require('./server'),{saveAdmin}=require('./auth');
const week=Array.from({length:7},()=>({open:'09:00',close:'22:00'}));
// 2026-12-25 is a Friday; 02:00Z is 1 pm in Melbourne.
const christmas=Date.parse('2026-12-25T02:00:00Z');

test('closed dates validate, sort, default the last date and reject overlaps',()=>{
 assert.deepEqual(hours.closedDates(undefined),[]);
 assert.deepEqual(hours.closedDates([{from:'2026-12-31',note:'  NYE  '},{from:'2026-12-25',to:'2026-12-26',note:''}]),[{from:'2026-12-25',to:'2026-12-26'},{from:'2026-12-31',to:'2026-12-31',note:'NYE'}]);
 for(const bad of [[{from:'2026-02-30'}],[{from:'2026-12-26',to:'2026-12-25'}],[{from:'2026-01-01',to:'2026-05-01'}],[{from:'2026-12-25',extra:1}],[{from:'2026-12-25',note:'x'.repeat(81)}],[{from:'2026-12-24',to:'2026-12-26'},{from:'2026-12-26'}],Array(61).fill({from:'2026-12-25'})])assert.throws(()=>hours.closedDates(bad),{status:400});
 assert.deepEqual(hours.closedOn([{from:'2026-12-24',to:'2026-12-26'}],'2026-12-25'),{from:'2026-12-24',to:'2026-12-26'});
 assert.equal(hours.closedOn([{from:'2026-12-24',to:'2026-12-26'}],'2026-12-27'),null);
});

test('a closed date shows Closed and has no daily sales entry, other days unchanged',()=>{
 const closed=[{from:'2026-12-25',to:'2026-12-25',note:'Christmas Day'}];
 assert.equal(hours.status(week,christmas).state,'open');
 assert.deepEqual({state:hours.status(week,christmas,false,closed).state,note:hours.status(week,christmas,false,closed).closedNote},{state:'closed',note:'Christmas Day'});
 assert.equal(hours.status(hours.dated(week,closed),christmas).state,'closed');
 assert.equal(hours.status(week,christmas+86400000,false,closed).state,'open');
 assert.equal(hours.salesEntry(week,christmas,false,closed),null);
 assert.ok(hours.salesEntry(week,christmas));
 // An overnight shift from the day before keeps trading past midnight into a closed date.
 const late=Array.from({length:7},()=>({open:'18:00',close:'02:00'}));
 assert.equal(hours.status(late,Date.parse('2026-12-24T14:30:00Z'),false,closed).state,'open');
 assert.equal(JSON.stringify(hours.dated(week,closed)),JSON.stringify(week));
});

test('trading-hours checklists and timed sections treat closed dates as closed',()=>{
 const point=(anchor,offsetMinutes=0)=>({anchor,offsetMinutes}),plan={active:true,type:'recurring',dueAfterDays:0,tradingHours:{start:point('opening'),until:point('closing'),due:point('closing')},schedule:{kind:'daily',startDate:'2026-12-01'}};
 const open=planner.occurrence(plan,'2026-12-25',christmas,week);assert.ok(open);assert.equal(planner.availability(plan,open,christmas,week).allowed,true);
 const dated=hours.dated(week,[{from:'2026-12-25',to:'2026-12-25'}]),slot=planner.occurrence(plan,'2026-12-25',christmas,dated);
 assert.ok(!slot||planner.availability(plan,slot,christmas,dated).allowed===false);
 assert.ok(planner.occurrence(plan,'2026-12-26',Date.parse('2026-12-26T02:00:00Z'),dated));
 const steps=[{id:'s',type:'timed-section',startTime:'06:00',endTime:'08:00',tradingHours:{start:point('opening'),end:point('closing')}}];
 const [normal]=timing.resolveSteps(steps,week,'2026-12-25'),[shut]=timing.resolveSteps(steps,dated,'2026-12-25');
 assert.equal(normal.startTime,'09:00');assert.equal(shut.startTime,'06:00');assert.equal(shut.tradingFallback,true);
});

test('closed dates save through the location writer, show in status and keep through omitted writes',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'closed-dates-'));await saveAdmin(dir,'admin','test-admin-password');
 const server=createServer(dir,{locationNow:()=>christmas});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url='http://127.0.0.1:'+server.address().port;
 try{
  const login=await fetch(url+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'test-admin-password'})}),cookie=login.headers.get('set-cookie').split(';')[0],session=await(await fetch(url+'/api/session',{headers:{Cookie:cookie}})).json();
  const headers={Cookie:cookie,'Content-Type':'application/json','X-CSRF-Token':session.csrf},call=async(route,method='GET',body)=>{const response=await fetch(url+route,{method,headers,body:body&&JSON.stringify(body)});return{status:response.status,data:await response.json()};};
  const id=session.locationId,name=(await call('/api/locations')).data.find(item=>item.id===id).name;
  let saved=await call('/api/locations/'+id,'PUT',{name,tradingHours:week,closedDates:[{from:'2026-12-25',note:'Christmas Day'}]});
  assert.equal(saved.status,200);assert.deepEqual(saved.data.closedDates,[{from:'2026-12-25',to:'2026-12-25',note:'Christmas Day'}]);
  let listed=(await call('/api/locations')).data.find(item=>item.id===id);assert.equal(listed.tradingStatus.state,'closed');assert.equal(listed.closedDates.length,1);
  const status=(await call('/api/location-status')).data;assert.equal(status.tradingStatus.state,'closed');assert.equal(status.tradingStatus.closedNote,'Christmas Day');
  saved=await call('/api/locations/'+id,'PUT',{name,tradingHours:week});assert.equal(saved.data.closedDates.length,1,'older writers that omit closed dates keep them');
  assert.equal((await call('/api/locations/'+id,'PUT',{name,closedDates:[{from:'2026-12-26',to:'2026-12-25'}]})).status,400);
  saved=await call('/api/locations/'+id,'PUT',{name,closedDates:[]});assert.deepEqual(saved.data.closedDates,[]);
  listed=(await call('/api/locations')).data.find(item=>item.id===id);assert.equal(listed.tradingStatus.state,'open');
  assert.equal(JSON.parse(await fs.readFile(path.join(dir,'locations.json'),'utf8')).find(item=>item.id===id).closedDates,undefined);
 }finally{await new Promise(resolve=>server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});
