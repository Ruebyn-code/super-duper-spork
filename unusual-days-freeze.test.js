const{test}=require('node:test'),assert=require('node:assert/strict');
const ex=require('./projection-exclusions'),{shift}=require('./stock-usage');
// Sunday amounts per week (oldest first); the other days stay constant.
function weeks(sundays){return sundays.map((amount,i)=>({weekStart:shift('2026-03-02',7*i),days:[1000,1000,1000,1000,1500,2000,amount]}));}
async function sources(records,week){const anchor=shift('2026-03-02',7*week),check=ex.classifier({records,readRevenue:async()=>[]}),picked=[];for(let n=1;n<=52&&picked.length<4;n++){const date=shift(anchor,6-7*n);if((await check.status(date,anchor)).used)picked.push(date);}return picked;}

test('a weekday that keeps swinging up and down never freezes its projection on the same old weeks',async()=>{
 const records=weeks([2000,2100,1900,2000,2050,3000,1500,2900,1400,2800,1500]),seen=[];
 for(let week=7;week<=11;week++)seen.push((await sources(records,week)).join());
 // A spike left out can repeat one week's sources, but the projection never sticks on the same days three weeks running.
 for(let i=2;i<seen.length;i++)assert(!(seen[i]===seen[i-1]&&seen[i-1]===seen[i-2]),'weeks '+(i+5)+'–'+(i+7)+' reused the same source days');
 assert((await sources(records,11)).includes(shift('2026-03-02',7*10+6)),'the latest normal Sunday is used');
});

test('one big event day is still left out and does not make the next normal day look unusual',async()=>{
 const records=weeks([2000,2100,1900,2000,2050,5000,2000,2100,2050,2000]),event=shift('2026-03-02',7*5+6),check=ex.classifier({records,readRevenue:async()=>[]});
 for(let week=6;week<=10;week++)assert(!(await sources(records,week)).includes(event));
 assert.equal(await check.flag(shift('2026-03-02',7*6+6)),null,'the normal Sunday after the event is not flagged');
 assert.equal((await check.status(event,shift('2026-03-02',7*8))).reason,'high');
});

test('one promotion spike plus one quiet day is not a swing: the spike stays out of later projections',async()=>{
 // Mondays: four normal October weeks, a $2,784 promotion Monday, then 9/16/23 Nov at $1,470/$962/$1,071.
 const mondays=[1100,1050,1200,1150,2784,1470,962,1071],records=mondays.map((amount,i)=>({weekStart:shift('2026-10-05',7*i),days:[amount,1000,1000,1000,1500,2000,2500]}));
 const check=ex.classifier({records,readRevenue:async()=>[]});
 assert.equal((await check.status('2026-11-02','2026-11-30')).used,false,'the promotion Monday is left out of the 30 Nov projection');
 const days=await ex.weekDays('/nonexistent',{companyId:'c'},{weekStart:'2026-11-02',today:'2026-11-30',readRevenue:async weeks=>records.filter(r=>weeks.includes(r.weekStart))});
 assert.equal(days.days[0].status,'left-out','the Daily sales chip agrees with the current projection');
});

test('a spike followed by one slightly busy week is not a new normal once sales are back to usual',async()=>{
 const mondays=[1100,1050,1200,1150,2784,1470,962,1071],records=mondays.map((amount,i)=>({weekStart:shift('2026-10-05',7*i),days:[amount,1000,1000,1000,1500,2000,2500]}));
 const check=ex.classifier({records,above:{type:'amount',cents:250},below:{type:'amount',cents:400},readRevenue:async()=>[]});
 assert.equal((await check.flag('2026-11-09'))?.kind,'high','9 Nov is also above usual by more than $250');
 assert.equal((await check.status('2026-11-02','2026-11-30')).used,false,'23 Nov is back below usual, so the spike is still left out');
 /* a real step up stays a new normal */
 const step=[1000,1000,1000,1000,1500,1500,1500,1500].map((amount,i)=>({weekStart:shift('2026-10-05',7*i),days:[amount,1000,1000,1000,1500,2000,2500]}));
 const up=ex.classifier({records:step,readRevenue:async()=>[]});
 assert.equal((await up.status('2026-11-02','2026-11-30')).used,true);
});

test('two low weeks in a row are a new normal and both are used, as long as the latest is still low',async()=>{
 // Fridays: four normal weeks around $3,588, then 20 Nov $2,826.50 and 27 Nov $2,500.57 with a 20% Below limit.
 const fridays=[358778,358778,358778,358778,282650,250057],records=fridays.map((amount,i)=>({weekStart:shift('2026-10-19',7*i),days:[1000,1000,1000,1000,amount,2000,2500]}));
 const check=ex.classifier({records,below:{type:'percent',percent:20},readRevenue:async()=>[]});
 assert.equal((await check.flag('2026-11-20'))?.kind,'low');assert.equal((await check.flag('2026-11-27'))?.kind,'low');
 for(const day of ['2026-11-20','2026-11-27']){const status=await check.status(day,'2026-11-30');assert.equal(status.used,true,day+' is used');assert.equal(status.reason,'new-normal');}
 // One low Friday on its own stays out.
 const single=ex.classifier({records:records.slice(0,5),below:{type:'percent',percent:20},readRevenue:async()=>[]});
 assert.equal((await single.status('2026-11-20','2026-11-23')).used,false);
});
