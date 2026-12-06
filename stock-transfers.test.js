const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const effects=require('./stock-transfer-effects'),usage=require('./stock-usage'),par=require('./par-levels'),sales=require('./sales'),weekly=require('./weekly-sales-reports'),overview=require('./weekly-sales-overview'),reporting=require('./reporting'),details=require('./reporting-details'),weeklyModel=require('./public/weekly-sales-report'),permissionModel=require('./permissions'),levels=require('./permission-levels');
const {createServer}=require('./server'),{saveAdmin}=require('./auth');
const source={id:'manager',username:'Manager',locationId:'source',companyId:'default',locationName:'Source',companyName:'Company A'},target={...source,locationId:'target',companyId:'other',locationName:'Target',companyName:'Company B'};
const product={id:'rice',name:'Rice',unitAmount:'1 kg',stockCountGroup:'dry',supplierId:'supplier'},receiving={...product,id:'rice-bag',unitAmount:'2 kg'},now=new Date('2026-10-20T01:00:00Z');
function transfer(extra={}){return {id:crypto.randomUUID(),status:'received',from:{id:'source',name:'Source',companyId:'default',companyName:'Company A'},to:{id:'target',name:'Target',companyId:'other',companyName:'Company B'},createdAt:'2026-10-10T00:00:00Z',receivedAt:'2026-10-11T00:00:00Z',moveCosts:true,items:[{source:product,target:receiving,quantity:4,targetQuantity:2,unitCostCents:650,totalCents:2600}],...extra};}
const count=(id,locationId,countDate,quantity,productId='rice',createdAt=countDate+'T00:00:00Z')=>({id,locationId,countDate,createdAt,items:[{id:productId,quantity}]});
const saved=weekStart=>({weekStart,revision:0,breakdown:{...weeklyModel.blank(),tillSales:Array(7).fill(10000),uberEats:Array(7).fill(0),doorDash:Array(7).fill(0)},labourCents:0,operatingExpensesCents:0,roCents:0});

test('transfer prices remain snapshots; unknown prices, removed receiving items and conflicting receipt/cancellation cannot partially apply',async()=>{
 const dir=await fs.mkdtemp('/tmp/stock-transfer-conflicts-');try{
  const actors={source:{...source,permissions:permissionModel.transferKeys},target:{...target,id:'receiver',permissions:permissionModel.transferKeys}},catalogues={default:{products:[{...product,price:null}],suppliers:[]},other:{products:[{...receiving,price:9999}],suppliers:[]}};
  let stamp=Date.parse('2026-10-13T01:00:00Z');const store=require('./stock-transfers').createStore(dir,{context:async(actor,id)=>actors[id],catalogues:{read:async id=>catalogues[id]},now:()=>stamp}),input={requestId:crypto.randomUUID(),destinationLocationId:'target',moveCosts:true,notes:'',items:[{sourceProductId:'rice',targetProductId:'rice-bag',quantity:.125,targetQuantity:.5}]};
  await assert.rejects(store.create(actors.source,input),error=>error.status===400&&/needs a stock price/.test(error.message));assert.deepEqual(await effects.read(dir),[]);
  const quantities=await store.create(actors.source,{...input,moveCosts:false});assert.equal(quantities.totalCents,0);assert.equal(quantities.items[0].quantity,.125);
  catalogues.default.products[0].price=650;const priced=await store.create(actors.source,{...input,requestId:crypto.randomUUID()});assert.equal(priced.totalCents,81);catalogues.default.products[0].price=9999;
  const before=await fs.readFile(path.join(dir,'stock-transfers.json'),'utf8'),receivingProduct=catalogues.other.products.pop();await assert.rejects(store.change(actors.target,priced.id,'receive',{revision:1,requestId:crypto.randomUUID()}),error=>error.status===409);assert.equal(await fs.readFile(path.join(dir,'stock-transfers.json'),'utf8'),before);catalogues.other.products.push(receivingProduct);
  stamp+=60000;const results=await Promise.allSettled([store.change(actors.target,priced.id,'receive',{revision:1,requestId:crypto.randomUUID()}),store.change(actors.source,priced.id,'cancel',{revision:1,requestId:crypto.randomUUID()})]);assert.equal(results.filter(result=>result.status==='fulfilled').length,1);assert.equal(results.find(result=>result.status==='rejected').reason.status,409);
  const records=await effects.read(dir),received=records.find(record=>record.id===priced.id);assert.equal(received.totalCents,81);assert.equal(received.items[0].unitCostCents,650);assert.equal(effects.costs(records,actors.source).totalCents+effects.costs(records,actors.target).totalCents,0);assert.equal(effects.movements(records,actors.source).length,received.status==='received'?1:0);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('only confirmed transfers affect stock; source and destination retain their own units, dates and quantities',()=>{
 const record=transfer(),records=[record,record,transfer({status:'sent'}),transfer({status:'cancelled'})],before=JSON.stringify(records),sourceMoves=effects.movements(records,source),targetMoves=effects.movements(records,target);
 assert.equal(sourceMoves.length,1);assert.equal(targetMoves.length,1);assert.equal(sourceMoves[0].quantity,-4);assert.equal(targetMoves[0].quantity,2);assert.equal(sourceMoves[0].createdAt,record.createdAt);assert.equal(targetMoves[0].createdAt,record.receivedAt);assert.equal(sourceMoves[0].product.id,'rice');assert.equal(targetMoves[0].product.id,'rice-bag');assert.deepEqual(effects.movements(records,{locationId:'hidden'}),[]);assert.equal(JSON.stringify(records),before);
 const counts=[count('source-open','source','2026-10-04',10),count('source-close','source','2026-10-11',6),count('target-open','target','2026-10-11',0,'rice-bag'),count('target-close','target','2026-10-18',2,'rice-bag')];
 const from=usage.derive(counts,[],[product],source,['2026-10-04'],par.defaultTimeZone,records)[0].items[0],to=usage.derive(counts,[],[receiving],target,['2026-10-11'],par.defaultTimeZone,records)[0].items[0];
 assert.equal(from.quantity,0);assert.equal(from.transferredOut,4);assert.equal(from.transferredIn,0);assert.equal(to.quantity,0);assert.equal(to.transferredIn,2);assert.equal(to.transferredOut,0);
 assert.equal(usage.derive(counts,[],[product],source,['2026-10-04'],par.defaultTimeZone,[{...record,status:'sent'}])[0].items[0].quantity,4);
});

test('recommendations account for movements after the latest count without modifying or counting a snapshot twice',()=>{
 const record=transfer(),counts=[count('before','source','2026-10-09',10,'rice','2026-10-09T01:00:00Z')],levels={rice:{level:12}},before=JSON.stringify(counts);
 let result=usage.orderingSuggestions(counts,[product],source,levels,[record]);assert.equal(result.items.rice.stockCount,10);assert.equal(result.items.rice.availableStock,6);assert.equal(result.items.rice.transferAdjustment,-4);assert.equal(result.items.rice.recommended,6);assert.equal(JSON.stringify(counts),before);
 counts.push(count('after','source','2026-10-12',6));result=usage.orderingSuggestions(counts,[product],source,levels,[record]);assert.equal(result.items.rice.stockCount,6);assert.equal(result.items.rice.transferAdjustment,undefined);assert.equal(result.items.rice.recommended,6);
 const to=usage.orderingSuggestions([count('before','target','2026-10-10',0,'rice-bag')],[receiving],target,{'rice-bag':{level:5}},[record]);assert.equal(to.items['rice-bag'].availableStock,2);assert.equal(to.items['rice-bag'].recommended,3);
 assert.equal(usage.orderingSuggestions([], [product],source,levels,[record]).items.rice.stockCount,null);
});

test('quantities-only mode never moves cost; confirmed cost mode uses matching signed value and Sunday allocation once',()=>{
 const record=transfer();assert.equal(effects.costs([record,record],source).totalCents,-2600);assert.equal(effects.costs([record],target).totalCents,2600);assert.equal(effects.costs([record],source,{weeks:new Set(['2026-10-05'])}).totalCents,0);assert.equal(effects.costs([record],source,{weeks:new Set(['2026-10-12'])}).totalCents,-2600);
 assert.equal(effects.costs([{...record,moveCosts:false}],source).totalCents,0);assert.equal(effects.movements([{...record,moveCosts:false}],source)[0].quantity,-4);assert.equal(effects.costs([{...record,status:'sent'}],source).totalCents,0);
 const unknownPriceOrder={id:'pending',locationId:'source',status:'requested',total:0,createdAt:'2026-10-13T01:00:00Z',items:[{id:'rice',quantity:1,price:null}]};assert.equal(sales.calculate([], [unknownPriceOrder],source,{now:new Date('2026-10-13T02:00:00Z'),transfers:[record]}).spentCents,-2600);
 assert.deepEqual(weeklyModel.profit(10000,{stockOrdersCents:0,stockTransferCents:-2600,labourCents:0,operatingExpensesCents:0}),{amountCents:12600,state:'profit',reason:null});assert.equal(weeklyModel.profit(10000,{stockOrdersCents:0,stockTransferCents:NaN,labourCents:0,operatingExpensesCents:0}).reason,'costs');
});

test('financial reports, budget, Home averages and quarter overview reconcile transfers while placed-order totals stay intact',async()=>{
 const dir=await fs.mkdtemp('/tmp/stock-transfer-finance-');try{
  const store=weekly.createStore(),transfers=[transfer()],orders=[{id:'purchase',createdAt:'2026-10-12T01:00:00Z',status:'requested',locationId:'source',total:2600,items:[{id:'rice',quantity:4,price:650}]}],records=[{weekStart:'2026-10-12',locationId:'source',days:Array(7).fill(10000)}];
  for(const actor of [source,target])await store.save(dir,actor,saved('2026-10-12'));
  const purchaseInvoice=await require('./test-support/invoice-fixture.cjs').save(dir,source,'2026-10-12',2600);
  const from=await store.report(dir,source,'2026-10-12',{orders,transfers,now}),to=await store.report(dir,target,'2026-10-12',{orders,transfers,now});assert.equal(from.weeklyOrders.totalCents,2600);assert.equal(from.stockCosts.totalCents,0);assert.equal(from.profit.amountCents,70000);assert.equal(to.stockCosts.totalCents,2600);assert.equal(to.profit.amountCents,67400);assert.equal(from.stockCosts.totalCents+to.stockCosts.totalCents,2600);assert.equal(to.weeklyOrders.orderCount,0);
  const home=sales.homeTotals(records,orders,source,{now,transfers});assert.equal(home.placedOrdersCents,2600);assert.equal(home.quarterPlacedOrdersCents,2600);assert.equal(home.quarterStockCostCents,0);assert.equal(home.averages.weeklyCostCents,0);assert.equal(home.expensePercent,0);
  const budget=sales.calculate([],orders,source,{now:new Date('2026-10-13T01:00:00Z'),transfers});assert.equal(budget.spentCents,0);assert.equal(budget.transferCostCents,-2600);assert.equal(budget.orderCount,1);
  const selected={start:'2026-10-12',end:'2026-10-18'},catalogue={products:[product],suppliers:[{id:'supplier',name:'Supplier'}]},report=reporting.calculate(records,orders,[],catalogue,source,selected,{now,transfers});assert.equal(report.summary.orderCostCents,0);assert.equal(report.summary.orderCount,1);assert.equal(report.suppliers.reduce((sum,row)=>sum+row.orderCostCents,0),0);
  const detailed=await details.build(dir,source,report.period,{orders,transfers,catalogue,store,now});assert.equal(detailed.finance[0].costOfGoodsCents,0);assert.equal(detailed.finance[0].profitCents,70000);assert.equal(detailed.transfers[0].totalCents,-2600);assert.equal(detailed.financialTransfers[0].totalCents,-2600);assert.equal(detailed.transfers[0].costDate,'2026-10-12');
  const result=await overview.build(dir,source,{quarter:'2026-Q4'},{orders,transfers,store,now});assert.equal(result.rows.find(row=>row.weekStart==='2026-10-12').costOfGoodsPercent,0);assert.equal(result.rows.find(row=>row.weekStart==='2026-10-12').profitCents,70000);
  await require('./invoices').remove(dir,source,purchaseInvoice.id,purchaseInvoice.revision);const negative=await store.report(dir,source,'2026-10-12',{transfers,now});assert.equal(negative.stockCosts.totalCents,-2600);assert.equal(negative.profit.amountCents,72600);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('transfer grants migrate historical defaults without changing customised roles or allowing permission escalation',async()=>{
 assert.equal(permissionModel.can({role:'user'},'transfers.view'),false);for(const role of ['franchisee','admin'])for(const key of permissionModel.transferKeys)assert.equal(permissionModel.can({role},key),true);assert.equal(permissionModel.dependencies['transfers.receive'],'transfers.view');
 const dir=await fs.mkdtemp('/tmp/stock-transfer-permissions-');try{const previous=structuredClone(permissionModel.defaults);for(const role of previous)role.permissions=role.permissions.filter(key=>!permissionModel.transferKeys.includes(key));previous.push({id:'custom',scope:'default',name:'Custom',level:50,permissions:['home.view','orders.view']});await fs.writeFile(path.join(dir,'permission-levels.json'),JSON.stringify({revision:4,communicationsVersion:1,knowledgeVersion:1,rosteringVersion:1,awardsVersion:1,leaveVersion:1,levels:previous}));const store=levels.createStore(dir),data=await store.read();assert.equal(data.transfersVersion,1);assert.equal(data.revision,4);assert.ok(data.levels.find(role=>role.id==='franchisee').permissions.includes('transfers.send'));assert.deepEqual(data.levels.find(role=>role.id==='custom').permissions,['home.view','orders.view']);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('transfer APIs enforce location/company permissions, receipt confirmation, validation, cancellation, idempotency and restart persistence',async()=>{
 const dir=await fs.mkdtemp('/tmp/stock-transfer-api-');await saveAdmin(dir,'Office','test-office-password');let server,url,time=Date.parse('2026-10-10T01:00:00Z'),sending=0;
 async function start(){server=createServer(dir,{transfersNow:()=>time,fetchImpl:()=>{sending++;throw Error('Unexpected supplier sending');}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));url='http://127.0.0.1:'+server.address().port;}
 async function request(actor,route,method='GET',input,locationId,extra={}){const response=await fetch(url+route,{method,redirect:'manual',headers:{'Content-Type':'application/json',...(actor?{Cookie:actor.cookie,'X-CSRF-Token':actor.session?.csrf||''}:{}),...(locationId?{'X-Location-Id':locationId}:{}),...extra},body:input===undefined?undefined:JSON.stringify(input)});return {status:response.status,data:response.headers.get('content-type')?.includes('json')?await response.json():await response.text(),response};}
 async function login(username,password='test-member-password'){const result=await request(null,'/api/login','POST',{username,password});assert.equal(result.status,200);const actor={cookie:result.response.headers.get('set-cookie').split(';')[0]};actor.session=(await request(actor,'/api/session')).data;return actor;}
 try{await start();let office=await login('Office','test-office-password');const a=office.session.locationId,b=(await request(office,'/api/locations','POST',{name:'Second store'})).data,c=(await request(office,'/api/companies','POST',{name:'Other company',locationName:'Other store'})).data,hidden=(await request(office,'/api/locations','POST',{name:'Hidden store'})).data;
  const supplier=(await request(office,'/api/suppliers','POST',{name:'Other supplier'},c.locationId)).data,targetProduct=(await request(office,'/api/products','POST',{name:'Other paper',supplierId:supplier.id,unitAmount:'2 boxes',price:9999},c.locationId)).data;
  for(const [username,role,ids] of [['Franchisee','franchisee',[a,b.id,c.locationId]],['Receiver','franchisee',[b.id]],['Staff','user',[a]],['Limited','franchisee',[a]]])assert.equal((await request(office,'/api/accounts','POST',{username,password:'test-member-password',role,locationIds:ids})).status,201);
  let franchisee=await login('Franchisee'),receiver=await login('Receiver'),staff=await login('Staff'),limited=await login('Limited');assert.equal((await request(null,'/api/stock-transfers')).status,401);assert.equal((await request(staff,'/api/stock-transfers')).status,403);assert.equal((await request(null,'/stock-transfers')).response.headers.get('location'),'/login');assert.equal((await request(staff,'/stock-transfers')).response.headers.get('location'),'/home');assert.equal((await request(franchisee,'/stock-transfers')).status,200);
  const options=(await request(franchisee,'/api/stock-transfers/options')).data;assert.ok(options.locations.some(location=>location.id===c.locationId));assert.ok(!options.locations.some(location=>location.id===hidden.id));assert.equal((await request(limited,'/api/stock-transfers/destination?location='+b.id)).status,403);
  const input={requestId:crypto.randomUUID(),destinationLocationId:b.id,moveCosts:true,notes:'Handle carefully',items:[{sourceProductId:'paper',targetProductId:'paper',quantity:2,targetQuantity:2}]};
  assert.equal((await request(franchisee,'/api/stock-transfers','POST',input,a,{'X-CSRF-Token':''})).status,403);assert.equal((await request(limited,'/api/stock-transfers','POST',input)).status,403);
  for(const invalid of [{...input,destinationLocationId:a},{...input,moveCosts:'true'},{...input,items:[]},{...input,items:[...input.items,...input.items]},{...input,items:[{...input.items[0],quantity:0}]},{...input,items:[{...input.items[0],quantity:.0001}]},{...input,items:[{...input.items[0],targetProductId:'pens'}]},{...input,items:[{...input.items[0],targetQuantity:3}]}])assert.equal((await request(franchisee,'/api/stock-transfers','POST',invalid)).status,400);
  const sent=await request(franchisee,'/api/stock-transfers','POST',input);assert.equal(sent.status,201);assert.equal(sent.data.status,'sent');assert.equal(sent.data.totalCents,1300);assert.equal(sent.data.from.id,a);assert.equal(sent.data.to.id,b.id);assert.equal((await request(franchisee,'/api/stock-transfers','POST',input)).data.id,sent.data.id);assert.equal((await request(franchisee,'/api/stock-transfers','POST',{...input,notes:'Different'})).status,409);
  assert.equal((await request(franchisee,'/api/weekly-sales-reports?week=2026-10-05')).data.stockCosts.totalCents,0);assert.equal((await request(receiver,'/api/stock-transfers')).data[0].canReceive,true);assert.equal((await request(limited,'/api/stock-transfers')).data[0].canCancel,true,'Sending location managers can cancel outgoing stock');
  const confirm={revision:1,requestId:crypto.randomUUID()};assert.equal((await request(franchisee,'/api/stock-transfers/'+sent.data.id+'/receive','POST',confirm)).status,403);assert.equal((await request(staff,'/api/stock-transfers/'+sent.data.id+'/receive','POST',confirm,b.id)).status,403);
  time=Date.parse('2026-10-11T01:00:00Z');const results=await Promise.all([request(receiver,'/api/stock-transfers/'+sent.data.id+'/receive','POST',confirm),request(receiver,'/api/stock-transfers/'+sent.data.id+'/receive','POST',confirm)]);assert.deepEqual(results.map(result=>result.status),[200,200]);assert.equal(results[0].data.receivedBy.id,receiver.session.id);assert.equal((await request(receiver,'/api/stock-transfers/'+sent.data.id+'/receive','POST',{...confirm,requestId:crypto.randomUUID()})).status,409);
  /* Costs go by the transfer date (sent Saturday 10 Oct → week of 5 Oct), not the Sunday it was received. */assert.equal((await request(franchisee,'/api/weekly-sales-reports?week=2026-10-05')).data.stockCosts.totalCents,-1300);assert.equal((await request(receiver,'/api/weekly-sales-reports?week=2026-10-05')).data.stockCosts.totalCents,1300);for(const who of [franchisee,receiver])assert.equal((await request(who,'/api/weekly-sales-reports?week=2026-10-12')).data.stockCosts.totalCents,0,'the receipt week gets nothing');assert.equal((await request(receiver,'/api/stock-transfers/'+sent.data.id+'/cancel','POST',{revision:2,requestId:crypto.randomUUID()})).status,403);
  const cross={...input,requestId:crypto.randomUUID(),destinationLocationId:c.locationId,moveCosts:false,items:[{sourceProductId:'paper',targetProductId:targetProduct.id,quantity:4,targetQuantity:2}]},crossSent=(await request(franchisee,'/api/stock-transfers','POST',cross)).data;assert.equal(crossSent.to.companyName,'Other company');assert.equal(crossSent.items[0].target.unitAmount,'2 boxes');assert.equal(crossSent.totalCents,0);assert.equal((await request(franchisee,'/api/stock-transfers/'+crossSent.id+'/receive','POST',{revision:1,requestId:crypto.randomUUID()},c.locationId)).status,200);assert.equal((await request(franchisee,'/api/weekly-sales-reports?week=2026-10-12','GET',undefined,c.locationId)).data.stockCosts.totalCents,0);
  const cancelled=(await request(franchisee,'/api/stock-transfers','POST',{...input,requestId:crypto.randomUUID()})).data,cancel={revision:1,requestId:crypto.randomUUID()};assert.equal((await request(franchisee,'/api/stock-transfers/'+cancelled.id+'/cancel','POST',cancel)).status,200);assert.equal((await request(franchisee,'/api/stock-transfers/'+cancelled.id+'/cancel','POST',cancel)).status,200);assert.equal((await request(receiver,'/api/stock-transfers/'+cancelled.id+'/receive','POST',confirm)).status,409);
  assert.equal((await request(franchisee,'/api/stock-transfers/destination?location='+hidden.id)).status,403);assert.equal((await request(franchisee,'/api/stock-transfers','GET',undefined,hidden.id)).status,403);assert.equal((await request(franchisee,'/api/stock-transfers')).data.length,3);assert.equal((await request(receiver,'/api/stock-transfers')).data.length,2);
  const original=await fs.readFile(path.join(dir,'stock-transfers.json'),'utf8');await new Promise(resolve=>server.close(resolve));await start();receiver=await login('Receiver');assert.equal((await request(receiver,'/api/stock-transfers')).data.find(row=>row.id===sent.data.id).status,'received');assert.equal((await request(receiver,'/api/weekly-sales-reports?week=2026-10-05')).data.stockCosts.totalCents,1300);assert.equal(await fs.readFile(path.join(dir,'stock-transfers.json'),'utf8'),original);assert.equal(sending,0);
 }finally{if(server?.listening)await new Promise(resolve=>server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});

test('transfer dates default to today, may be backdated up to 60 days and then move both locations’ stock and cost on that date',async()=>{
 const dir=await fs.mkdtemp('/tmp/stock-transfer-dates-');try{
  const actors={source:{...source,permissions:permissionModel.transferKeys},target:{...target,id:'receiver',permissions:permissionModel.transferKeys}},catalogues={default:{products:[{...product,price:650}],suppliers:[]},other:{products:[{...receiving,price:900}],suppliers:[]}};
  const stamp=Date.parse('2026-10-20T01:00:00Z');const store=require('./stock-transfers').createStore(dir,{context:async(actor,id)=>actors[id],catalogues:{read:async id=>catalogues[id]},now:()=>stamp});
  const input=extra=>({requestId:crypto.randomUUID(),destinationLocationId:'target',moveCosts:true,notes:'',items:[{sourceProductId:'rice',targetProductId:'rice-bag',quantity:4,targetQuantity:2}],...extra});
  const today=await store.create(actors.source,input());assert.equal(today.transferDate,'2026-10-20');
  for(const transferDate of ['2026-10-21','2026-08-20','2026-02-30','20/10/2026'])await assert.rejects(store.create(actors.source,input({transferDate})),error=>error.status===400);
  const past=await store.create(actors.source,input({transferDate:'2026-10-14'}));assert.equal(past.transferDate,'2026-10-14');
  const repeat=input({transferDate:'2026-10-13'});await store.create(actors.source,repeat);await assert.rejects(store.create(actors.source,{...repeat,transferDate:'2026-10-12'}),error=>error.status===409);
  await store.change(actors.target,past.id,'receive',{revision:1,requestId:crypto.randomUUID()});await store.change(actors.target,today.id,'receive',{revision:1,requestId:crypto.randomUUID()});
  const records=await effects.read(dir),midday='2026-10-14T01:00:00.000Z';
  const sent=effects.movements(records,actors.source),received=effects.movements(records,actors.target);
  assert.equal(sent.find(row=>row.transferId===past.id).createdAt,midday);assert.equal(received.find(row=>row.transferId===past.id).createdAt,midday);
  assert.equal(sent.find(row=>row.transferId===today.id).createdAt,today.createdAt);assert.equal(received.find(row=>row.transferId===today.id).createdAt,records.find(row=>row.id===today.id).receivedAt);
  const costs=effects.costLines(records,actors.target);assert.equal(costs.find(row=>row.transferId===past.id).costDate,'2026-10-14');assert.equal(costs.find(row=>row.transferId===today.id).costDate,'2026-10-20');
  // Legacy records without a transfer date keep their sending/receiving times.
  assert.equal(effects.movements([transfer()],actors.source)[0].createdAt,'2026-10-10T00:00:00Z');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('transfers awaiting receipt can be edited at the sending location; received transfers only change their date; edits are audited and revision-checked',async()=>{
 const dir=await fs.mkdtemp('/tmp/stock-transfer-edits-');try{
  const actors={source:{...source,permissions:permissionModel.transferKeys},target:{...target,id:'receiver',permissions:permissionModel.transferKeys}},catalogues={default:{products:[{...product,price:650},{...product,id:'oil',name:'Oil',price:1200}],suppliers:[]},other:{products:[{...receiving,price:900},{...receiving,id:'oil-tin',name:'Oil tin'}],suppliers:[]}};
  let stamp=Date.parse('2026-10-20T01:00:00Z');const store=require('./stock-transfers').createStore(dir,{context:async(actor,id)=>actors[id],catalogues:{read:async id=>catalogues[id]},now:()=>stamp});
  const sent=await store.create(actors.source,{requestId:crypto.randomUUID(),destinationLocationId:'target',moveCosts:true,notes:'',items:[{sourceProductId:'rice',targetProductId:'rice-bag',quantity:4,targetQuantity:2}]});
  assert.equal(sent.canEdit,true);
  await assert.rejects(store.edit(actors.target,sent.id,{revision:1,requestId:crypto.randomUUID(),transferDate:'2026-10-19'}),error=>error.status===403);
  await assert.rejects(store.edit(actors.source,sent.id,{revision:9,requestId:crypto.randomUUID(),notes:'x'}),error=>error.status===409);
  await assert.rejects(store.edit(actors.source,sent.id,{revision:1,requestId:crypto.randomUUID(),transferDate:'2026-10-21'}),error=>error.status===400);
  const request=crypto.randomUUID(),change={revision:1,requestId:request,transferDate:'2026-10-18',notes:' Fixed ',items:[{sourceProductId:'rice',targetProductId:'rice-bag',quantity:6,targetQuantity:3},{sourceProductId:'oil',targetProductId:'oil-tin',quantity:1,targetQuantity:1}]};
  const edited=await store.edit(actors.source,sent.id,change);
  assert.equal(edited.revision,2);assert.equal(edited.transferDate,'2026-10-18');assert.equal(edited.notes,'Fixed');assert.equal(edited.items.length,2);assert.equal(edited.totalCents,650*6+1200);assert.equal(edited.edited.count,1);assert.equal(edited.edits,undefined);
  assert.equal((await store.edit(actors.source,sent.id,change)).revision,2,'a repeated edit applies once');
  await assert.rejects(store.edit(actors.source,sent.id,{revision:2,requestId:crypto.randomUUID(),transferDate:'2026-10-18'}),error=>/Nothing changed/.test(error.message));
  await assert.rejects(store.change(actors.target,sent.id,'receive',{revision:1,requestId:crypto.randomUUID()}),error=>error.status===409,'a stale receive screen cannot confirm an edited transfer');
  const received=await store.change(actors.target,sent.id,'receive',{revision:2,requestId:crypto.randomUUID()});
  assert.equal(received.canEdit,false);
  await assert.rejects(store.edit(actors.source,sent.id,{revision:3,requestId:crypto.randomUUID(),notes:'Late note'}),error=>error.status===409);
  const redated=await store.edit(actors.target,sent.id,{revision:3,requestId:crypto.randomUUID(),transferDate:'2026-10-20'});
  assert.equal(redated.transferDate,'2026-10-20');assert.equal(redated.items.length,2);assert.equal(redated.edited.count,2);
  const saved=(await effects.read(dir))[0];assert.equal(saved.edits.length,2);assert.equal(saved.edits[0].before.transferDate,'2026-10-20');assert.equal(saved.edits[0].after.items[0].quantity,6);
  // Same-day date keeps the sending/receiving times; a different date moves both sides to midday on that date.
  assert.equal(effects.movements([saved],actors.source)[0].createdAt,saved.createdAt);
  const back=await store.edit(actors.source,sent.id,{revision:4,requestId:crypto.randomUUID(),transferDate:'2026-10-15'});assert.equal(back.transferDate,'2026-10-15');
  assert.equal(effects.movements(await effects.read(dir),actors.target)[0].createdAt,'2026-10-15T01:00:00.000Z');
  const cancelled=await store.create(actors.source,{requestId:crypto.randomUUID(),destinationLocationId:'target',moveCosts:false,notes:'',items:[{sourceProductId:'rice',targetProductId:'rice-bag',quantity:1,targetQuantity:1}]});
  await store.change(actors.source,cancelled.id,'cancel',{revision:1,requestId:crypto.randomUUID()});
  await assert.rejects(store.edit(actors.source,cancelled.id,{revision:2,requestId:crypto.randomUUID(),transferDate:'2026-10-19'}),error=>error.status===409);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('the transfer date is the date everything goes by, not the day the transfer is received or corrected',()=>{
 const effects=require('./stock-transfer-effects'),session={locationId:'to'};
 const item={source:{id:'a',name:'Pita'},target:{id:'b',name:'Pita'},quantity:2,targetQuantity:2,totalCents:1300};
 const base={id:'t1',status:'received',from:{id:'from',name:'From'},to:{id:'to',name:'To'},items:[item],moveCosts:true};
 // Sent and dated Friday 9 Oct, received Tuesday 13 Oct: the receiver's stock and cost count on Friday.
 const same={...base,transferDate:'2026-10-09',createdAt:'2026-10-09T03:00:00Z',receivedAt:'2026-10-13T03:00:00Z'};
 assert.equal(effects.movements([same],session)[0].createdAt,'2026-10-09T03:00:00.000Z','same-day transfers keep their recorded time');
 assert.equal(effects.movements([same],{locationId:'from'})[0].createdAt,'2026-10-09T03:00:00.000Z');
 assert.equal(effects.costs([same],session).lines[0].costWeekStart,'2026-10-05','cost lands in the transfer date week, not the receipt week');
 // A date corrected after receipt to an earlier day moves both sides to midday on that day.
 const corrected={...same,transferDate:'2026-10-02'};const moved=effects.movements([corrected],session)[0].createdAt;
 assert.equal(effects.melbourneDay(moved),'2026-10-02');assert.equal(effects.costs([corrected],session).lines[0].costWeekStart,'2026-09-28');
 // Legacy records without a transfer date keep the old rule.
 const legacy={...same,transferDate:undefined};assert.equal(effects.movements([legacy],session)[0].createdAt,legacy.receivedAt);assert.equal(effects.movements([legacy],{locationId:'from'})[0].createdAt,legacy.createdAt);
});
