const{test}=require('node:test'),assert=require('node:assert/strict');
const ex=require('./projection-exclusions'),{shift}=require('./stock-usage');
// Sunday amounts per week (oldest first); the other days stay constant.
function weeks(sundays){return sundays.map((amount,i)=>({weekStart:shift('2026-03-02',7*i),days:[1000,1000,1000,1000,1500,2000,amount]}));}
async function sources(records,week){const anchor=shift('2026-03-02',7*week),check=ex.classifier({records,readRevenue:async()=>[]}),picked=[];for(let n=1;n<=52&&picked.length<4;n++){const date=shift(anchor,6-7*n);if((await check.status(date,anchor)).used)picked.push(date);}return picked;}

test('a weekday that keeps swinging up and down never freezes its projection on the same old weeks',async()=>{
 const records=weeks([2000,2100,1900,2000,2050,3000,1500,2900,1400,2800,1500]),seen=[];
 for(let week=7;week<=11;week++)seen.push((await sources(records,week)).join());
 for(let i=1;i<seen.length;i++)assert.notEqual(seen[i],seen[i-1],'week '+(i+7)+' reused the previous week’s source days');
 assert((await sources(records,11)).includes(shift('2026-03-02',7*10+6)),'the latest swinging Sunday is used');
});

test('one big event day is still left out and does not make the next normal day look unusual',async()=>{
 const records=weeks([2000,2100,1900,2000,2050,5000,2000,2100,2050,2000]),event=shift('2026-03-02',7*5+6),check=ex.classifier({records,readRevenue:async()=>[]});
 for(let week=6;week<=10;week++)assert(!(await sources(records,week)).includes(event));
 assert.equal(await check.flag(shift('2026-03-02',7*6+6)),null,'the normal Sunday after the event is not flagged');
 assert.equal((await check.status(event,shift('2026-03-02',7*8))).reason,'high');
});
