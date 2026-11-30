const{test}=require('node:test'),assert=require('node:assert/strict');
const{fixture}=require('./test-support/roster-hourly-fixture.cjs'),ex=require('./projection-exclusions'),{shift}=require('./stock-usage');
function weeks(sundays){return sundays.map((amount,i)=>({weekStart:shift('2026-03-02',7*i),days:[1000,1000,1000,1000,1500,2000,amount]}));}
const sunday=i=>shift('2026-03-02',7*i+6);

test('above and below limits are separate, and each can be a percentage or a dollar amount',async()=>{
 const records=weeks([200000,200000,200000,200000,250000,160000]),make=(above,below)=>ex.classifier({records,above,below,readRevenue:async()=>[]});
 // usual is $2,000; week 4 is +$500 (+25%), week 5 is -$400 (-20%)
 let check=make({type:'percent',percent:30},{type:'percent',percent:30});assert.equal(await check.flag(sunday(4)),null);assert.equal(await check.flag(sunday(5)),null);
 check=make({type:'percent',percent:20},{type:'percent',percent:30});assert.equal((await check.flag(sunday(4))).kind,'high','a tighter above limit flags the high day only');assert.equal(await check.flag(sunday(5)),null);
 check=make({type:'percent',percent:50},{type:'percent',percent:15});assert.equal(await check.flag(sunday(4)),null);assert.equal((await check.flag(sunday(5))).kind,'low','a tighter below limit flags the low day only');
 check=make({type:'amount',cents:40000},{type:'amount',cents:50000});const high=await check.flag(sunday(4));assert.equal(high.kind,'high');assert.equal(high.changeCents,50000,'$500 above is more than a $400 limit');assert.equal(await check.flag(sunday(5)),null,'$400 below is not more than a $500 limit');
 check=make({type:'amount',cents:60000},{type:'percent',percent:10});assert.equal(await check.flag(sunday(4)),null);assert.equal((await check.flag(sunday(5))).kind,'low','sides can mix % and $');
});

test('limits save per company with validation, older single-percentage writers still work, and Daily sales receives them',async t=>{
 const f=await fixture({seed:false});t.after(()=>f.close());
 const read=await f.api(f.office,'/api/sales/projection-settings');assert.deepEqual([read.above,read.below],[{type:'percent',percent:30},{type:'percent',percent:30}]);
 for(const bad of [{above:{type:'percent',percent:5},below:{type:'percent',percent:30}},{above:{type:'percent',percent:30},below:{type:'percent',percent:150}},{above:{type:'amount',cents:50},below:{type:'percent',percent:30}},{above:{type:'amount',cents:20000000},below:{type:'percent',percent:30}},{above:{type:'other'},below:{type:'percent',percent:30}}])assert.equal((await f.request(f.office,'/api/sales/projection-settings','PUT',{...bad,revision:0})).status,400,JSON.stringify(bad));
 const saved=await f.api(f.office,'/api/sales/projection-settings','PUT',{above:{type:'percent',percent:200},below:{type:'amount',cents:75000},revision:0});
 assert.deepEqual([saved.above,saved.below],[{type:'percent',percent:200},{type:'amount',cents:75000}]);assert.equal(saved.revision,1);
 assert.equal((await f.request(f.office,'/api/sales/projection-settings','PUT',{above:{type:'percent',percent:40},below:{type:'percent',percent:40},revision:0})).status,409);
 const sales=await f.api(f.office,'/api/sales');assert.deepEqual(sales.projectionDays.below,{type:'amount',cents:75000});
 const legacy=await f.api(f.office,'/api/sales/projection-settings','PUT',{unusualPercent:45,revision:1});assert.deepEqual([legacy.above,legacy.below,legacy.unusualPercent],[{type:'percent',percent:45},{type:'percent',percent:45},45]);
 assert.equal(f.calls(),0);
});

test('a day is judged against its own projected sales, the same figure the Daily sales badge compares with',async t=>{
 const f=await fixture({seed:false});t.after(()=>f.close());
 const mondays=[100000,104000,98000,102000,101000,99000,300000];
 for(const [i,amount] of mondays.entries()){const weekStart=shift('2026-08-31',7*i),current=await f.api(f.office,'/api/sales?week='+weekStart);await f.api(f.office,'/api/sales','PUT',{weekStart,revision:current.record?.revision??0,days:[amount,90000,90000,90000,120000,150000,140000]});}
 const spike=await f.api(f.office,'/api/sales?week=2026-10-12'),mark=spike.projectionDays.days[0];
 assert.equal(mark.status,'left-out');assert.equal(mark.reason,'high');
 assert.equal(mark.usualCents,spike.dailyProjection.days[0],'usual is the day\'s own projection');
 assert.equal(mark.usualCents,Math.round((102000+101000+99000+98000)/4),'the average of the four previous normal Mondays');
 /* the next week's projection leaves the spike out and uses the next older normal Monday */
 const next=await f.api(f.office,'/api/sales?week=2026-10-19');
 assert.equal(next.dailyProjection.days[0],Math.round((99000+101000+102000+98000)/4));
 assert.equal(f.calls(),0);
});
