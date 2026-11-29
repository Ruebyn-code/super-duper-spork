const{test}=require('node:test'),assert=require('node:assert/strict');
const{fixture}=require('./test-support/roster-hourly-fixture.cjs');
test('Daily sales shows which saved days each projection is worked out from, without writing anything',async t=>{
 const a=await fixture({seed:true});t.after(()=>a.close());
 const result=await a.api(a.office,'/api/sales'),projection=result.dailyProjection;
 assert.equal(projection.sources.length,7);
 for(const [index,source] of projection.sources.entries()){
  assert.equal(source.dates.length,4);
  const values=source.dates.map(day=>day.salesCents);
  if(values.every(Number.isSafeInteger))assert.equal(projection.days[index],Math.round(values.reduce((a,b)=>a+b,0)/4),'the projection is the average of the listed days');
  for(const day of source.dates)assert.equal(new Date(day.date+'T12:00:00Z').getUTCDay(),new Date(projection.weekStart+'T12:00:00Z').getUTCDay()===1?(index+1)%7:-1,'each source is the same weekday');
 }
 assert(projection.sources[0].dates.every(day=>day.date<projection.weekStart),'sources come only from before the week');
 assert.equal(a.calls(),0);
});
