const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createStore}=require('./prep-list'),meat=require('./prep-meat');
const chicken=(extra={})=>({requestId:crypto.randomUUID(),name:'Chicken gyros',unit:'kg',basis:'sales',amount:1,salesPer:150,morningPercent:50,active:true,...extra});
test('rod plans split the day total and take yesterday\'s leftover off the afternoon rod',()=>{
 const sales={basis:'sales',amount:1,salesPer:150,morningPercent:50};
 const total=meat.dayTotal(sales,420000);assert.equal(total,28);
 assert.deepEqual(meat.plan(sales,total,null),{total:28,morning:14,afternoonShare:14,afternoon:14,leftoverTaken:0});
 assert.deepEqual(meat.plan(sales,total,3),{total:28,morning:14,afternoonShare:14,afternoon:11,leftoverTaken:3});
 assert.equal(meat.plan(sales,total,20).afternoon,0,'a big leftover never makes the rod negative');
 assert.equal(meat.plan(sales,total,20).leftoverTaken,14);
 assert.deepEqual(meat.plan(sales,null,3),{total:null,morning:null,afternoonShare:null,afternoon:null,leftoverTaken:0},'no projection means unknown plans');
 assert.deepEqual(meat.plan({morningPercent:60,roundTo:0.5},31.818,null),{total:31.818,morning:19.5,afternoonShare:13,afternoon:13,leftoverTaken:0},'split 60/40 and rounded up to 0.5');
 // One meat budget shared by the percent meats: 21% of $3,500 = $735.
 const lamb={id:'lamb',basis:'percent',costCents:2310},chick={id:'chicken',basis:'percent',costCents:1200};
 const alone=meat.percentTotals([lamb],350000,21);assert.equal(alone.budgetCents,73500);assert.equal(Math.round(alone.totals.lamb*1000)/1000,31.818,'lamb alone: $735 ÷ $23.10 = 31.818 kg');
 const both=meat.percentTotals([lamb,chick,{id:'beef',basis:'sales'}],350000,21);
 assert.equal(Math.round(both.totals.lamb*1000)/1000,20.94);assert.equal(Math.round(both.totals.chicken*1000)/1000,20.94,'equal kg of each: $735 ÷ ($23.10 + $12.00)');assert(!Object.hasOwn(both.totals,'beef'),'amount-per-sales meats stay separate');
 const split=meat.percentTotals([{...lamb,share:40},{...chick,share:60}],350000,21),spend=split.totals.lamb*23.10+split.totals.chicken*12;
 assert.equal(Math.round(spend*100)/100,735,'the shared kg always spend exactly the budget');assert.equal(Math.round(split.totals.chicken/split.totals.lamb*1000)/1000,1.5,'60/40 by weight');
 assert.deepEqual(meat.percentTotals([lamb],350000,null),{missing:'percent'});assert.deepEqual(meat.percentTotals([lamb,{id:'x',basis:'percent'}],350000,21),{missing:'cost'},'one meat without a cost makes them all unknown');assert.deepEqual(meat.percentTotals([lamb],null,21),{missing:'projection'});
 for(const bad of [{name:''},{amount:0},{amount:1.2345},{salesPer:0},{basis:'percent'},{basis:'percent',costCents:0},{basis:'percent',costCents:23.1},{basis:'percent',costCents:2310,share:0},{basis:'percent',costCents:2310,share:101},{basis:'percent',costCents:2310,share:2.5},{morningPercent:101},{morningPercent:12.5},{roundTo:0},{basis:'weekly'}])assert.throws(()=>meat.details(chicken(bad)),/meat|amount|projected sales|percent|cost|share|morning|Round/i);
 assert.equal(meat.details(chicken({morningPercent:undefined})).morningPercent,50,'the rods split evenly by default');
});
test('staff record each rod and the leftover; managers set up meats; sales figures stay with sales viewers',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'opstack-prep-meat-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 let days=[420000,null,250000,0,310050,500000,600000];const ownProjection={'2026-10-12':[100000,100000,100000,100000,100000,100000,100000]};
 const store=createStore(dir,{now:()=>Date.parse('2026-10-19T01:00:00Z'),projection:async(actor,weekStart)=>({weekStart,days:ownProjection[weekStart]||days})});
 const base={id:'manager-1',username:'Manager',companyId:'default',locationId:'store-1'},manager={...base,permissions:['prep.view','prep.manage','sales.view']},staff={...base,id:'staff-1',username:'Staff',permissions:['prep.view']};
 const input=chicken(),[first,again]=await Promise.all([store.meat.create(manager,input),store.meat.create(manager,input)]);assert.equal(first.id,again.id,'retries create one meat');
 await assert.rejects(store.meat.create(manager,{...input,name:'Other'}),{status:409});
 await assert.rejects(store.meat.create(staff,chicken()),{status:403},'staff cannot set up meats');
 const pork=await store.meat.create(manager,chicken({name:'Pork gyros',basis:'percent',costCents:2310,amount:undefined,salesPer:undefined,morningPercent:60,roundTo:0.5}));
 // Yesterday's close: 3 kg of chicken left over, entered after midnight.
 const yesterday=await store.meat.setLeftover(staff,{date:'2026-10-18',itemId:first.id,quantity:3,revision:0});assert.equal(yesterday.quantity,3);assert.equal(yesterday.by.name,'Staff');
 let list=await store.meat.list(staff);assert.equal(list.date,'2026-10-19');assert(list.canEdit);assert.equal(list.canManage,false);assert(!Object.hasOwn(list,'items'));assert(!Object.hasOwn(list,'projectedSalesCents'));
 let row=list.rows.find(entry=>entry.id===first.id);
 assert.equal(row.total,28);assert.equal(row.morning.planned,14);assert.equal(row.afternoon.planned,11);assert.equal(row.afternoon.leftoverTaken,3);assert.equal(row.previousLeftover,3);
 for(const key of ['basis','amount','salesPer','costCents'])assert(!Object.hasOwn(row,key),'staff without sales viewing see amounts, not the sales ratio');
 let managed=await store.meat.list(manager);assert.equal(managed.projectedSalesCents,420000);assert.equal(managed.meatPercent,null);assert.equal(managed.items.length,2);
 assert.equal(managed.rows.find(entry=>entry.id===pork.id).totalMissing,'percent','percent meats wait for the meat budget');
 await assert.rejects(store.meat.setSettings(staff,{percent:21,revision:0}),{status:403},'staff cannot set the meat budget');
 for(const bad of [0,101,21.0001,'21'])await assert.rejects(store.meat.setSettings(manager,{percent:bad,revision:0}),/meat budget/);
 const saved=await store.meat.setSettings(manager,{percent:21,revision:0});assert.deepEqual(saved,{meatPercent:21,settingsRevision:1});
 await assert.rejects(store.meat.setSettings(manager,{percent:25,revision:0}),{status:409},'stale budget changes are rejected');
 managed=await store.meat.list(manager);const porkRow=managed.rows.find(entry=>entry.id===pork.id);assert.equal(managed.meatPercent,21);assert.equal(managed.meatBudgetCents,88200);
 assert.equal(porkRow.costCents,2310);assert.equal(porkRow.total,38.182,'21% of $4,200 is $882, at $23.10/kg is 38.182 kg');assert.equal(porkRow.morning.planned,23);
 for(const key of ['costCents','share'])assert(!Object.hasOwn(list.rows.find(entry=>entry.id===pork.id),key),'staff do not see the cost');
 assert(!Object.hasOwn(await store.meat.list(staff),'meatPercent'),'staff do not see the meat budget');
 // Adding lamb to the budget spreads the same $882 across both by their costs (equal kg each).
 const lamb=await store.meat.create(manager,chicken({name:'Lamb gyros',basis:'percent',costCents:2310,amount:undefined,salesPer:undefined}));
 managed=await store.meat.list(manager);assert.equal(managed.rows.find(entry=>entry.id===pork.id).total,19.091);assert.equal(managed.rows.find(entry=>entry.id===lamb.id).total,19.091);
 await store.meat.remove(manager,lamb.id,{revision:1});
 // The morning rod came out at 14.6 kg rather than 14.
 const rod=await store.meat.setRod(staff,{date:'2026-10-19',itemId:first.id,rod:'morning',quantity:14.6,revision:0});assert.equal(rod.made,14.6);assert.equal(rod.planned,14);
 assert.equal((await store.meat.setRod(staff,{date:'2026-10-19',itemId:first.id,rod:'morning',quantity:14.6,revision:0})).revision,1,'repeating the same amount is harmless');
 await assert.rejects(store.meat.setRod(manager,{date:'2026-10-19',itemId:first.id,rod:'morning',quantity:15,revision:0}),{status:409},'stale changes are rejected');
 await assert.rejects(store.meat.setRod(staff,{date:'2026-10-17',itemId:first.id,rod:'morning',quantity:15,revision:0}),{status:409},'only today and yesterday can be entered');
 await assert.rejects(store.meat.setRod(staff,{date:'2026-10-19',itemId:first.id,rod:'evening',quantity:15,revision:0}),/morning or afternoon/);
 await assert.rejects(store.meat.setRod(staff,{date:'2026-10-19',itemId:first.id,rod:'afternoon',quantity:-1,revision:0}),/from 0/);
 // A later projection change moves the plan of rods not yet made, never one already recorded.
 days=[480000,...days.slice(1)];list=await store.meat.list(staff);row=list.rows.find(entry=>entry.id===first.id);
 assert.equal(row.morning.planned,14,'the made rod keeps the plan it was made against');assert.equal(row.morning.difference,0.6);assert.equal(row.afternoon.planned,13,'the afternoon rod follows the new projection less the leftover');assert.equal(row.made,14.6);
 // Close: 2.5 kg left over today comes off tomorrow's afternoon rod (tomorrow has no projection yet, so it is unknown).
 await store.meat.setLeftover(staff,{date:'2026-10-19',itemId:first.id,quantity:2.5,revision:0});
 const tomorrow=(await store.meat.list(staff,{date:'2026-10-20'})).rows.find(entry=>entry.id===first.id);assert.equal(tomorrow.previousLeftover,2.5);assert.equal(tomorrow.total,null);assert.equal(tomorrow.totalReason,'No sales projection for this day yet.');
 assert.equal((await store.meat.list(staff,{date:'2026-10-20'})).canEdit,false,'future days are read-only');
 const wednesday=(await store.meat.list(staff,{date:'2026-10-21'})).rows.find(entry=>entry.id===first.id);assert.equal(wednesday.previousLeftover,null);assert.equal(wednesday.afternoon.planned,round(250000/100/150/2));
 // Deleting a meat keeps today's records on the list from their snapshots.
 const current=(await store.meat.list(manager)).items.find(entry=>entry.id===first.id);await store.meat.remove(manager,first.id,{revision:current.revision});
 const kept=(await store.meat.list(manager)).rows.find(entry=>entry.id===first.id);assert(kept.removed);assert.equal(kept.name,'Chicken gyros');assert.equal(kept.morning.made,14.6);assert.equal(kept.leftover.quantity,2.5);
 await assert.rejects(store.meat.list({...staff,permissions:[]}),{status:403});
 await assert.rejects(store.meat.list({...staff,disabledFeatures:['prep']}),{status:403});
});
function round(value){return Math.ceil(Math.round(value*1000)-1e-9)/1000;}
