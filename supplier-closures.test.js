const {test}=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./test-support/ai-assistance-fixture.cjs'),model=require('./public/supplier-delivery-days-model'),calendar=require('./delivery-calendar'),time=require('./delivery-time');
const schedule={supplierId:'s',days:['mon','thu'],leadDays:2,cutoffTime:'14:00',deliveryTime:'07:00',closures:[{from:'2026-12-23',to:'2027-01-10',note:'Christmas break'}]};

test('closed periods validate, sort and are kept by older writers that omit them',()=>{
 assert.deepEqual(model.normalize([{...schedule,closures:[{from:'2027-02-01',to:'2027-02-02'},{from:'2026-12-23',to:'2027-01-10',note:'  Christmas break '}]}])[0].closures,[{from:'2026-12-23',to:'2027-01-10',note:'Christmas break'},{from:'2027-02-01',to:'2027-02-02'}]);
 for(const closures of [[{from:'2026-12-23',to:'2026-12-01'}],[{from:'2026-01-01',to:'2026-06-01'}],[{from:'2026-12-23',to:'2027-01-10'},{from:'2027-01-05',to:'2027-01-20'}],[{from:'2026-12-23',to:'2027-01-10',note:'x'.repeat(81)}],Array(21).fill({from:'2026-01-01',to:'2026-01-01'}),'soon'])assert.throws(()=>model.normalize([{supplierId:'s',days:[],closures}]),JSON.stringify(closures).slice(0,40));
 assert.deepEqual(model.normalize([{supplierId:'s',days:[],closures:[{from:'2026-12-23',to:'2026-12-23'}]}]),[{supplierId:'s',days:[],closures:[{from:'2026-12-23',to:'2026-12-23'}]}],'a closure alone keeps the schedule');
});

test('no deliveries are expected while a supplier is closed and the last order before the break covers until deliveries resume',()=>{
 /* ordering for the last delivery before the break: the following delivery is the first one after it, so coverage spans the break */
 const before=calendar.plan(schedule,{now:Date.parse('2026-12-17T03:00:00Z')});
 assert.equal(before.next.date,'2026-12-21');assert.equal(before.following.date,'2027-01-11','the next delivery after Mon 21 Dec is Mon 11 Jan');
 assert.deepEqual(before.closure,{from:'2026-12-23',to:'2027-01-10',note:'Christmas break',lastBefore:'2026-12-21',resumes:'2027-01-11'});
 assert.equal(model.closureText(before,'2026-12-17'),'Closed Wed, 23 Dec – Sun, 10 Jan (Christmas break). Order enough for the Mon, 21 Dec delivery to last until Mon, 11 Jan.');
 /* an order deadline that falls inside the break moves to the day before it starts */
 const after=calendar.plan(schedule,{now:Date.parse('2026-12-21T03:00:00Z')});
 assert.equal(after.next.date,'2027-01-11');assert.equal(time.parts(Date.parse(after.next.orderBy),'Australia/Melbourne').date,'2026-12-22');
 /* during the break */
 const during=calendar.plan(schedule,{now:Date.parse('2027-01-02T03:00:00Z')});
 assert.equal(model.closureText(during,'2027-01-02'),'Closed until Sun, 10 Jan (Christmas break). Deliveries resume Mon, 11 Jan.');
 /* far ahead the closure is not mentioned yet; afterwards it is gone */
 assert.equal(calendar.plan(schedule,{now:Date.parse('2026-10-01T03:00:00Z')}).closure,undefined);
 assert.equal(calendar.plan(schedule,{now:Date.parse('2027-01-20T03:00:00Z')}).closure,undefined);
 /* an explicit one-off extra delivery inside the break still counts; a public holiday move never lands inside it */
 assert.equal(calendar.plan({...schedule,exceptions:[{date:'2026-12-31',delivery:true}]},{now:Date.parse('2026-12-21T03:00:00Z')}).next.date,'2026-12-31');
 const moved=calendar.plan({...schedule,holidayRule:'after',closures:[{from:'2026-12-25',to:'2027-01-03'}]},{now:Date.parse('2026-12-22T03:00:00Z'),holidayDates:new Set(['2026-12-24'])});
 assert.equal(moved.next.date,'2027-01-04','the Thu 24 Dec holiday delivery cannot move into the closure, so the next is Mon 4 Jan');
});

test('closed periods save through the location delivery settings and reach Ordering as a plan warning',async t=>{
 const app=await fixture({fetchImpl:()=>{throw Error('Unexpected provider call');}});t.after(()=>app.close());await app.api(app.office,'/api/catalogue');
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Australia/Melbourne'}).format(new Date()),day=n=>time.shift(today,n),url='/api/locations/'+app.location+'/supplier-delivery-days',companyId=app.office.session.companyId;
 const closures=[{from:day(10),to:day(24),note:'Christmas break'}],days=['mon','tue','wed','thu','fri','sat','sun'];
 const saved=await app.api(app.office,url,'PUT',{companyId,locationId:app.location,revision:0,schedules:[{supplierId:'office',days,leadDays:1,cutoffTime:'14:00',deliveryTime:'07:00',closures}]});
 assert.deepEqual(saved.schedules[0].closures,closures);
 /* an older writer that omits closures keeps them */
 const older=await app.api(app.office,url,'PUT',{companyId,locationId:app.location,revision:1,schedules:[{supplierId:'office',days:['mon','thu'],leadDays:1,cutoffTime:'14:00',deliveryTime:'07:00'}]});
 assert.deepEqual(older.schedules[0].closures,closures);
 const plan=(await app.api(app.staff,'/api/catalogue')).suppliers.find(s=>s.id==='office').deliveryPlan;
 assert.equal(plan.closure.from,day(10));assert.equal(plan.closure.to,day(24));assert(plan.closure.resumes>day(24));assert(plan.closure.lastBefore<day(10));
 assert.match(model.closureText(plan,today),/^Closed .+ \(Christmas break\)\. Order enough for the .+ delivery to last until .+\.$/);
 assert.equal((await app.request(app.office,url,'PUT',{companyId,locationId:app.location,revision:2,schedules:[{supplierId:'office',days,closures:[{from:day(5),to:day(2)}]}]})).status,400);
 assert.equal(app.calls.length,0);
});

test('supplier closures apply to all stores or only the chosen ones',()=>{
 const list=model.normalizeSupplierClosures([{id:'b',from:'2026-12-23',to:'2027-01-10',note:' Christmas ',locationIds:['south','north']},{id:'a',from:'2026-04-03',to:'2026-04-06',allLocations:true}],['north','south']);
 assert.deepEqual(list,[{id:'a',from:'2026-04-03',to:'2026-04-06',allLocations:true},{id:'b',from:'2026-12-23',to:'2027-01-10',note:'Christmas',locationIds:['north','south']}]);
 for(const bad of [[{id:'x',from:'2026-12-23',to:'2027-01-10',locationIds:[]}],[{id:'x',from:'2026-12-23',to:'2027-01-10',locationIds:['elsewhere']}],[{id:'x',from:'2026-12-23',to:'2026-12-01',allLocations:true}],[{id:'x',from:'2026-01-01',to:'2026-06-01',allLocations:true}],[{id:'x',from:'2026-12-23',to:'2026-12-24',allLocations:true},{id:'x',from:'2026-12-25',to:'2026-12-26',allLocations:true}],[{from:'2026-12-23',to:'2026-12-24',allLocations:true}]])assert.throws(()=>model.normalizeSupplierClosures(bad,['north','south']),JSON.stringify(bad).slice(0,50));
 const suppliers=[{id:'s',closures:list},{id:'other',closures:[{id:'c',from:'2026-12-24',to:'2026-12-26',locationIds:['north']}]}];
 const south=model.withSupplierClosures([{supplierId:'s',days:['mon'],closures:[{from:'2026-08-01',to:'2026-08-02'}]}],suppliers,'south');
 assert.deepEqual(south,[{supplierId:'s',days:['mon'],closures:[{from:'2026-04-03',to:'2026-04-06'},{from:'2026-08-01',to:'2026-08-02'},{from:'2026-12-23',to:'2027-01-10',note:'Christmas'}]}],'store closures and supplier closures for this store combine; other suppliers’ store-only closures stay out');
 assert.deepEqual(model.withSupplierClosures([],suppliers,'north').map(row=>[row.supplierId,row.closures.length]),[['s',2],['other',1]],'suppliers without a store schedule still get their closures');
});

test('supplier closures save from the supplier settings and reach only the chosen stores’ Ordering',async t=>{
 const app=await fixture({fetchImpl:()=>{throw Error('Unexpected provider call');}});t.after(()=>app.close());await app.api(app.office,'/api/catalogue');
 const south=await app.api(app.office,'/api/locations','POST',{name:'Delivery South'}),today=new Intl.DateTimeFormat('en-CA',{timeZone:'Australia/Melbourne'}).format(new Date()),day=n=>time.shift(today,n);
 const url='/api/suppliers/office/closures',closure={id:'christmas',from:day(10),to:day(24),note:'Christmas break',locationIds:[south.id]};
 assert.equal((await app.request(app.staff,url,'PUT',{revision:0,closures:[closure]})).status,403,'supplier management is required');
 assert.equal((await app.request(app.office,url,'PUT',{revision:0,closures:[closure]},{'X-CSRF-Token':'wrong'})).status,403);
 assert.equal((await app.request(app.office,url,'PUT',{revision:0,closures:[{...closure,locationIds:['not-a-store']}]})).status,400);
 const saved=await app.api(app.office,url,'PUT',{revision:0,closures:[closure]});assert.equal(saved.revision,1);assert.deepEqual(saved.closures,[closure]);
 assert.equal((await app.request(app.office,url,'PUT',{revision:0,closures:[]})).status,409,'stale screens cannot overwrite closures');
 const plan=headers=>app.api(app.office,'/api/catalogue','GET',undefined,headers).then(result=>result.suppliers.find(s=>s.id==='office').deliveryPlan);
 assert.equal((await plan({'X-Location-Id':south.id})).closure.note,'Christmas break','the chosen store is warned');
 assert.equal((await plan())?.closure,undefined,'other stores are not');
 await app.api(app.office,url,'PUT',{revision:1,closures:[{...closure,locationIds:undefined,allLocations:true}]});
 assert.equal((await plan()).closure.from,day(10),'All stores reaches every store');
 assert.equal(app.calls.length,0);
});
