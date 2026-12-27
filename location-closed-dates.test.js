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

test('projections forecast closed dates as $0 and leave past closed dates out of the averages',async()=>{
 const projections=require('./holiday-projections'),{shift}=require('./stock-usage');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'closed-projection-'));
 try{
  await fs.writeFile(path.join(dir,'locations.json'),JSON.stringify([{id:'store',companyId:'co',name:'Store',closedDates:[{from:'2026-12-28',to:'2026-12-28'},{from:'2027-01-06',to:'2027-01-06',note:'Stocktake'}]}]));
  const session={locationId:'store',companyId:'co'},anchor='2027-01-04';
  // Eight weeks of $1,000 days, except the closed Monday 28 December that took $0.
  const record=start=>({weekStart:start,days:Array.from({length:7},(_,i)=>shift(start,i)==='2026-12-28'?0:100000)});
  const readRevenue=async starts=>starts.map(record),records=[1,2,3,4].map(n=>record(shift(anchor,-7*n)));
  const daily=Array.from({length:7},(_,i)=>({date:shift(anchor,i),amountCents:i===0?75000:100000}));
  const base={dailyProjections:daily,projectedSalesCents:675000,budgetPercent:30,budgetCents:202500,spentCents:0,remainingCents:202500};
  const normal=await projections.normalForecast(dir,session,base,{anchor,records,readRevenue});
  assert.equal(normal.dailyProjections[0].amountCents,100000);
  assert.ok(!normal.dailyProjections[0].normalSourceDates.includes('2026-12-28'));
  assert.equal(normal.dailyProjections[0].unusualDates,undefined);
  const changes=await projections.adjustments(dir,session,{weekStarts:[anchor],anchor,asOf:anchor,readRevenue});
  assert.deepEqual(changes['2027-01-06'],{name:'Stocktake',status:'adjusted',amountCents:0,closed:true});
  const result=projections.apply(normal,changes);
  assert.equal(result.dailyProjections[2].amountCents,0);
  assert.equal(result.projectedSalesCents,600000);
  assert.equal(result.budgetCents,180000);
  // Other locations and companies are not affected.
  assert.deepEqual(await projections.adjustments(dir,{locationId:'store',companyId:'other'},{weekStarts:[anchor],anchor,asOf:anchor,readRevenue}),{});
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('company Closed days show every store’s closed dates and save them into each ticked store',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'company-closed-'));await saveAdmin(dir,'admin','test-admin-password');
 const server=createServer(dir,{locationNow:()=>christmas});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url='http://127.0.0.1:'+server.address().port;
 try{
  const login=await fetch(url+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'test-admin-password'})}),cookie=login.headers.get('set-cookie').split(';')[0],session=await(await fetch(url+'/api/session',{headers:{Cookie:cookie}})).json();
  const headers={Cookie:cookie,'Content-Type':'application/json','X-CSRF-Token':session.csrf},call=async(route,method='GET',body,extra={})=>{const response=await fetch(url+route,{method,headers:{...headers,...extra},body:body&&JSON.stringify(body)});return{status:response.status,data:await response.json()};};
  const first=session.locationId,created=await call('/api/locations','POST',{name:'Second store'});assert.equal(created.status,201);const second=created.data.id;
  const firstName=(await call('/api/locations')).data.find(item=>item.id===first).name;
  await call('/api/locations/'+first,'PUT',{name:firstName,closedDates:[{from:'2026-12-31',note:'NYE'}]});
  let view=await call('/api/locations/closed-days');assert.equal(view.status,200);
  assert.deepEqual(view.data.locations.map(item=>item.id).sort(),[first,second].sort());
  assert.deepEqual(view.data.entries,[{from:'2026-12-31',to:'2026-12-31',note:'NYE',locationIds:[first]}]);
  // Saving fills each ticked store's own closed dates; unticking removes it from that store.
  let saved=await call('/api/locations/closed-days','PUT',{revision:view.data.revision,entries:[{from:'2026-12-25',to:'2026-12-26',note:'Christmas',locationIds:[first,second]},{from:'2026-12-31',note:'NYE',locationIds:[second]}]});
  assert.equal(saved.status,200);
  const stored=JSON.parse(await fs.readFile(path.join(dir,'locations.json'),'utf8'));
  assert.deepEqual(stored.find(item=>item.id===first).closedDates,[{from:'2026-12-25',to:'2026-12-26',note:'Christmas'}]);
  assert.deepEqual(stored.find(item=>item.id===second).closedDates,[{from:'2026-12-25',to:'2026-12-26',note:'Christmas'},{from:'2026-12-31',to:'2026-12-31',note:'NYE'}]);
  assert.equal((await call('/api/locations')).data.find(item=>item.id===second).tradingStatus.state,'closed');
  // A stale screen, overlaps, unknown stores and a missing CSRF token are refused without writing.
  assert.equal((await call('/api/locations/closed-days','PUT',{revision:view.data.revision,entries:[]})).status,409);
  const revision=saved.data.revision;
  const overlap=await call('/api/locations/closed-days','PUT',{revision,entries:[{from:'2026-12-25',to:'2026-12-27',locationIds:[second]},{from:'2026-12-27',locationIds:[second]}]});
  assert.equal(overlap.status,400);assert.match(overlap.data.error,/Second store/);
  assert.equal((await call('/api/locations/closed-days','PUT',{revision,entries:[{from:'2026-12-25',locationIds:['elsewhere']}]})).status,403);
  assert.equal((await call('/api/locations/closed-days','PUT',{revision,entries:[{from:'2026-12-25',locationIds:[]}]})).status,400);
  assert.equal((await call('/api/locations/closed-days','PUT',{revision,entries:[]},{'X-CSRF-Token':'wrong'})).status,403);
  saved=await call('/api/locations/closed-days','PUT',{revision,entries:[]});assert.deepEqual(saved.data.entries,[]);
  assert.ok(JSON.parse(await fs.readFile(path.join(dir,'locations.json'),'utf8')).every(item=>item.closedDates===undefined));
 }finally{await new Promise(resolve=>server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});

test('Closed days open for another company from Admin → Companies and stay within that company',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'company-closed-other-'));await saveAdmin(dir,'admin','test-admin-password');
 const server=createServer(dir,{locationNow:()=>christmas});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url='http://127.0.0.1:'+server.address().port;
 try{
  const login=await fetch(url+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'test-admin-password'})}),cookie=login.headers.get('set-cookie').split(';')[0],session=await(await fetch(url+'/api/session',{headers:{Cookie:cookie}})).json();
  const headers={Cookie:cookie,'Content-Type':'application/json','X-CSRF-Token':session.csrf},call=async(route,method='GET',body)=>{const response=await fetch(url+route,{method,headers,body:body&&JSON.stringify(body)});return{status:response.status,data:await response.json()};};
  await call('/api/companies','POST',{name:'First company'});const company=await call('/api/companies','POST',{name:'Second company'});assert.ok([200,201].includes(company.status),JSON.stringify(company.data));const companyId=company.data.id;
  const store=await call('/api/locations','POST',{name:'Other store',companyId});assert.equal(store.status,201,JSON.stringify(store.data));
  const view=await call('/api/locations/closed-days?companyId='+companyId);assert.equal(view.status,200);
  assert.ok(view.data.locations.some(item=>item.name==='Other store'));
  assert.ok(!view.data.locations.some(item=>item.id===session.locationId),'the current company’s stores are not mixed in');
  const saved=await call('/api/locations/closed-days?companyId='+companyId,'PUT',{revision:view.data.revision,entries:[{from:'2026-12-25',locationIds:[store.data.id]}]});assert.equal(saved.status,200,JSON.stringify(saved.data));
  const stored=JSON.parse(await fs.readFile(path.join(dir,'locations.json'),'utf8'));
  assert.deepEqual(stored.find(item=>item.id===store.data.id).closedDates,[{from:'2026-12-25',to:'2026-12-25'}]);
  assert.equal(stored.find(item=>item.id===session.locationId).closedDates,undefined);
  // A store from the current company cannot be ticked through another company's list.
  assert.equal((await call('/api/locations/closed-days?companyId='+companyId,'PUT',{revision:saved.data.revision,entries:[{from:'2026-12-25',locationIds:[session.locationId]}]})).status,403);
  assert.equal((await call('/api/locations/closed-days?companyId=missing-company')).status,404);
 }finally{await new Promise(resolve=>server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});

test('a closed date has no projected sales in the weekly projection, budgets, rosters and hourly forecast',async()=>{
 const sales=require('./sales'),hourlySales=require('./hourly-sales');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'closed-weekly-'));
 try{
  const session={locationId:'s1',companyId:'co',id:'u'};
  await fs.writeFile(path.join(dir,'locations.json'),JSON.stringify([{id:'s1',companyId:'co',name:'Store',closedDates:[{from:'2027-01-06',to:'2027-01-06',note:'Stocktake'},{from:'2027-01-14',to:'2027-01-14'}]}]));
  const store=sales.createStore();
  for(const weekStart of ['2026-12-07','2026-12-14','2026-12-21','2026-12-28'])await store.save(dir,session,{weekStart,days:Array(7).fill(100000),revision:0});
  const now=new Date('2027-01-05T02:00:00Z'),report=await store.report(dir,session,undefined,{now});
  assert.deepEqual(report.projection.dailyProjections.map(day=>day.amountCents),[100000,100000,0,100000,100000,100000,100000]);
  assert.equal(report.projection.projectedSalesCents,600000);
  assert.equal(report.projection.budgetCents,Math.round(600000*report.projection.budgetPercent/100));
  assert.equal(report.projection.salesOutlook.forecastSalesCents,600000);
  assert.equal(report.orderingProjection.projectedSalesCents,600000);
  const roster=await sales.rosterProjection(dir,session,'2027-01-11',{now});
  assert.deepEqual(roster.daily.map(day=>day.salesCents),[100000,100000,100000,0,100000,100000,100000]);
  assert.equal(roster.projectedSalesCents,600000);
  const hourly=hourlySales.forecast({days:{}},'2027-01-14',roster);
  assert.deepEqual({total:hourly.projectedSalesCents,method:hourly.method,reason:hourly.reason,sum:hourly.hours.reduce((a,b)=>a+b,0)},{total:0,method:'closed',reason:null,sum:0});
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
