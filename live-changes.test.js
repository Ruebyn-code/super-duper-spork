const{test}=require('node:test'),assert=require('node:assert/strict');
const{fixture}=require('./test-support/roster-hourly-fixture.cjs'),live=require('./live-changes');

test('a save on one device shows up for the same company on another device, never for the device that saved it',async t=>{
 const a=await fixture({seed:false});t.after(()=>a.close());
 const phone=a.office,computer=await a.login('Office');
 assert.equal((await a.request(null,'/api/live-changes')).status,401);
 const start=await a.api(computer,'/api/live-changes');assert.equal(start.reset,true);
 const phoneStart=(await a.api(phone,'/api/live-changes')).seq;
 await a.api(phone,'/api/sales','GET');
 assert.deepEqual((await a.api(computer,'/api/live-changes?since='+start.seq)).changes,[],'reads never record changes');
 await a.api(phone,'/api/sales','PUT',{weekStart:'2026-10-19',revision:0,days:[12300,null,null,null,null,null,null]});
 const seen=await a.api(computer,'/api/live-changes?since='+start.seq);
 assert.equal(seen.changes.length,1);assert.deepEqual(seen.changes[0].topics,['sales']);assert.equal(seen.changes[0].locationId,a.location);
 assert.equal(Object.keys(seen.changes[0]).sort().join(),'locationId,seq,topics','only topic, location and sequence are shared');
 assert.deepEqual((await a.api(phone,'/api/live-changes?since='+phoneStart)).changes,[],'the device that saved already refreshed itself');
 /* a failed save is not announced */
 assert.equal((await a.request(phone,'/api/sales','PUT',{weekStart:'2026-10-19',revision:0,days:[1,null,null,null,null,null,null]})).status,409);
 assert.equal((await a.api(computer,'/api/live-changes?since='+seen.seq)).changes.length,0);
 /* another company never sees this company's changes */
 const company=await a.api(phone,'/api/companies','POST',{name:'Elsewhere',locationName:'Other store'});
 const elsewhere={'X-Location-Id':company.locationId},other=await a.api(computer,'/api/live-changes','GET',undefined,elsewhere);
 await a.api(phone,'/api/sales','PUT',{weekStart:'2026-10-19',revision:1,days:[12300,500,null,null,null,null,null]});
 assert.deepEqual((await a.api(computer,'/api/live-changes?since='+other.seq,'GET',undefined,elsewhere)).changes,[]);
 /* stale or impossible cursors reset without replaying anything */
 for(const cursor of ['-1','abc','999999'])assert.equal((await a.api(computer,'/api/live-changes?since='+cursor)).reset,true);
 assert.equal(a.calls(),0);
});

test('topics map saves to the refresh signals pages already listen for',()=>{
 assert.deepEqual(live.topics('/api/sales'),['sales']);
 assert.deepEqual(live.topics('/api/stock-transfers/abc/receive'),['transfers','usage']);
 assert.deepEqual(live.topics('/api/communications/threads/x/messages'),['messages','required-posts']);
 assert.deepEqual(live.topics('/api/locations/abc/supplier-delivery-days'),['supplier-deliveries','location-setup']);
 assert.deepEqual(live.topics('/api/login'),[]);
 const store=live.create({limit:2}),session={companyId:'c',locationId:'l',token:'phone'};
 for(let i=0;i<3;i++)store.record('POST','/api/sales',200,session);
 assert.equal(store.record('GET','/api/sales',200,session),null);assert.equal(store.record('POST','/api/sales',400,session),null);
 assert.equal(store.since(0,{companyId:'c',token:'computer'}).reset,true,'cursors older than the kept history reset');
 assert.equal(store.since(1,{companyId:'c',token:'computer'}).changes.length,2);
});

test('a company-wide unusual-day setting change reaches other devices at every location of the company',()=>{
 const store=live.create(),phone={companyId:'c',locationId:'store-a',token:'phone'},computer={companyId:'c',locationId:'store-b',token:'computer'};
 store.record('PUT','/api/sales/projection-settings',200,phone);store.record('PUT','/api/sales',200,phone);
 const seen=store.since(0,computer).changes;
 assert.deepEqual(seen.map(change=>[change.topics.join(),change.locationId]),[['sales',null],['sales','store-a']],'the setting has no location so every store refreshes; ordinary saves keep theirs');
});
