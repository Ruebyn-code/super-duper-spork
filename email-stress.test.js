// Stress test: many locations placing orders at the same moment, each sending supplier emails and an order
// confirmation through its own saved sender. Uses a fake Resend (nothing is ever sent) with random latency and
// some rejections/timeouts. Bigger runs: EMAIL_STRESS_LOCATIONS=30 EMAIL_STRESS_ORDERS=10 node --test email-stress.test.js
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs/promises'),path=require('node:path');
const {fixture}=require('./test-support/ai-assistance-fixture.cjs');
const LOCATIONS=Number(process.env.EMAIL_STRESS_LOCATIONS)||8,ORDERS=Number(process.env.EMAIL_STRESS_ORDERS)||4,SUPPLIERS=3;
const isConfirmation=options=>String(options.headers?.['Idempotency-Key']||'').startsWith('order-confirmation-');

test(`${LOCATIONS} locations × ${ORDERS} simultaneous orders send every email once, from the right store, without mixing keys`,{timeout:180000},async()=>{
 // Fake email service: 5–60 ms latency, ~8% rejected (HTTP 503), ~4% never answer (network error). Every call is recorded.
 let seed=7;const random=()=>(seed=(seed*16807)%2147483647)/2147483647;
 const sent=[],a=await fixture({fetchImpl:async(url,options)=>{
  assert.equal(url,'https://api.resend.com/emails','only the fixed email endpoint is contacted');
  sent.push({url,options,body:JSON.parse(options.body)});await new Promise(r=>setTimeout(r,5+Math.floor(random()*55)));
  const roll=random();if(roll<0.04)throw Error('socket hang up');return{ok:roll>=0.12,status:roll>=0.12?200:503};
 }});
 try{
  const stores=[];
  for(let i=0;i<LOCATIONS;i++){
   const place=i===0?{id:a.location,name:'Office'}:await a.api(a.office,'/api/locations','POST',{name:'Stress store '+i});
   const email=`store${i}@example.test`,key=`fake-key-store-${i}`;
   await a.api(a.office,'/api/locations/'+place.id+'/email','PUT',{ORDER_FROM_EMAIL:email,RESEND_API_KEY:key,DELIVERY_EMAIL_ENABLED:true});
   stores.push({id:place.id,name:place.name||('Stress store '+i),email,key,headers:{'X-Location-Id':place.id}});
  }
  const products=[];
  for(let s=0;s<SUPPLIERS;s++){
   const supplier=await a.api(a.office,'/api/suppliers','POST',{name:'Email supplier '+s});
   await a.api(a.office,'/api/suppliers/'+supplier.id,'PUT',{delivery:{method:'email',contact:`supplier${s}@example.test`}});
   products.push({supplier,item:await a.api(a.office,'/api/products','POST',{name:'Stress item '+s,supplierId:supplier.id,price:10+s})});
  }
  // Every order from every store is posted at the same moment.
  const jobs=stores.flatMap(store=>Array.from({length:ORDERS},(_,n)=>({store,input:{requestId:crypto.randomUUID(),items:products.map((p,s)=>({id:p.item.id,quantity:1+((n+s)%3)})),notes:'Stress order '+n+' for '+store.name}})));
  const started=Date.now();
  const results=await Promise.all(jobs.map(async job=>({job,response:await a.request(a.office,'/api/orders','POST',job.input,job.store.headers)})));
  const elapsed=Date.now()-started;
  // Every order is saved, even when its emails fail.
  for(const {response}of results)assert.equal(response.status,201,JSON.stringify(response.data));
  const orders=results.map(({job,response})=>({...job,order:response.data}));
  assert.equal(new Set(orders.map(o=>o.order.id)).size,jobs.length,'one saved order per request');
  const numbers=orders.map(o=>o.order.orderNumber||o.order.number).filter(Boolean);
  assert.equal(new Set(numbers).size,numbers.length,'order numbers are never reused, even when reserved at the same moment');
  // Exactly one call per supplier per order, plus one confirmation per order.
  const supplierCalls=sent.filter(c=>!isConfirmation(c.options)),receipts=sent.filter(c=>isConfirmation(c.options));
  assert.equal(supplierCalls.length,jobs.length*SUPPLIERS,'each supplier is emailed once per order');
  assert.equal(receipts.length,jobs.length,'each order sends one confirmation');
  // Every email used its own store's sender and key; idempotency keys are unique.
  const byKey=new Map(stores.map(s=>[s.key,s])),byEmail=new Map(stores.map(s=>[s.email,s]));
  for(const call of sent){
   const store=byKey.get(call.options.headers.Authorization.replace('Bearer ',''));assert(store,'a known store key');assert.equal(call.body.from,store.email,'sent from the same store whose key it used');
   if(isConfirmation(call.options))assert.deepEqual(call.body.to,[store.email],'confirmations go only to the ordering store');
  }
  const idempotency=sent.map(c=>c.options.headers['Idempotency-Key']);assert.equal(new Set(idempotency).size,sent.length,'no two emails share an idempotency key');
  for(const {store,order}of orders){
   const mine=receipts.filter(c=>c.body.to[0]===store.email&&c.body.text.includes(order.orderNumber||order.id));
   assert.equal(mine.length,1,'the confirmation for '+store.name+' mentions its own order');
   assert.equal(order.delivery.length,SUPPLIERS);
   for(const row of order.delivery)assert(['submitted','failed','unconfirmed'].includes(row.status),row.status);
   assert(['submitted','failed','unconfirmed'].includes(order.confirmation.status));
  }
  for(const call of supplierCalls){const store=byEmail.get(call.body.from);assert(store);assert(String(call.body.subject).includes(store.name)||String(call.body.text).includes(store.name),'supplier emails name the ordering store')}
  // Saved files match what was returned.
  for(const {order}of orders.slice(0,10)){const saved=JSON.parse(await fs.readFile(path.join(a.dir,order.id+'.json'),'utf8'));assert.deepEqual(saved.confirmation,order.confirmation);assert.deepEqual(saved.delivery.map(d=>d.status),order.delivery.map(d=>d.status));}
  // Retrying every request at once (as a flaky connection would) sends nothing more.
  const before=sent.length,retries=await Promise.all(jobs.map(job=>a.request(a.office,'/api/orders','POST',job.input,job.store.headers)));
  for(const [i,r]of retries.entries()){assert(r.status===200||r.status===201,String(r.status));assert.equal(r.data.id,orders[i].order.id,'a retry returns the same order');}
  assert.equal(sent.length,before,'retries never send again, including after failures and timeouts');
  const statuses=[...supplierCalls,...receipts].length,failed=orders.flatMap(o=>o.order.delivery).filter(d=>d.status!=='submitted').length+orders.filter(o=>o.order.confirmation.status!=='submitted').length;
  console.log(`# email stress: ${stores.length} locations, ${jobs.length} orders, ${statuses} emails (${failed} failed/unconfirmed by the fake service) in ${elapsed} ms; ${jobs.length} retries sent 0 more`);
 }finally{await a.close();}
});
