// Prep list → Meat rods. Each location keeps its own meats (for example Pork or Chicken gyros). A meat's daily total
// comes from that day's projected sales — an amount per projected sales dollars, or a percent of projected sales —
// and is split into a morning and an afternoon rod. Staff record what each rod actually came to (when it isn't exactly
// the plan) and how much was left over at close; yesterday's leftover comes off today's afternoon rod.
// Viewing/recording follows `prep.view`, managing meats `prep.manage`, always at the selected location. Reads never write.
const crypto=require('node:crypto'),path=require('node:path');
const {can}=require('./permissions');
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const validDate=value=>typeof value==='string'&&/^\d{4}-\d\d-\d\d$/.test(value)&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;
const shift=(date,days)=>new Date(Date.parse(date+'T12:00:00Z')+days*86400000).toISOString().slice(0,10);
const weekday=date=>(new Date(date+'T12:00:00Z').getUTCDay()+6)%7+1;
const fingerprint=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const thousandths=value=>typeof value==='number'&&Number.isFinite(value)&&Math.round(value*1000)===value*1000;
const round3=value=>Math.round(value*1000)/1000;
const text=(value,max,label,required=false)=>{if(value===undefined||value===null)value='';if(typeof value!=='string'||value.length>max)fail(label+' may contain up to '+max+' characters.');value=value.trim();if(required&&!value)fail('Enter the '+label.toLowerCase()+'.');return value;};
const RODS=['morning','afternoon'];
// Validated meat settings. basis 'sales': `amount` per `salesPer` whole dollars of projected sales; basis 'percent':
// `percent` % of the projected sales dollars spent on this meat, divided by its cost per unit (`costCents`), so
// 21 % of $3,500 at $23.10/kg → $735 ÷ $23.10 = 31.818 kg. `morningPercent` of the day's total
// goes on the morning rod and the rest on the afternoon rod; `roundTo` optionally rounds each rod up.
function details(input){
 if(!input||typeof input!=='object')fail('Enter the meat details.');
 const name=text(input.name,80,'Meat name',true),basis=input.basis==='percent'?'percent':input.basis==='sales'||input.basis===undefined?'sales':fail('Choose an amount per projected sales or a percent of projected sales.');
 let amount=null,salesPer=null,percent=null,costCents=null;
 if(basis==='sales'){
  if(!thousandths(input.amount)||input.amount<=0||input.amount>100000)fail('Enter an amount above 0 with up to three decimal places.');amount=input.amount;
  if(!Number.isSafeInteger(input.salesPer)||input.salesPer<1||input.salesPer>1000000)fail('Enter the projected sales amount (whole dollars from $1 to $1,000,000).');salesPer=input.salesPer;
 }else{if(!thousandths(input.percent)||input.percent<=0||input.percent>100)fail('Enter a percent of projected sales above 0 and up to 100, with up to three decimal places.');percent=input.percent;
  if(!Number.isSafeInteger(input.costCents)||input.costCents<1||input.costCents>10000000)fail('Enter the meat\'s cost per unit (from $0.01 to $100,000).');costCents=input.costCents;}
 const morningPercent=input.morningPercent===undefined||input.morningPercent===null?50:input.morningPercent;
 if(!Number.isInteger(morningPercent)||morningPercent<0||morningPercent>100)fail('Enter the morning rod share as a whole percent from 0 to 100.');
 let roundTo=null;if(input.roundTo!==undefined&&input.roundTo!==null&&input.roundTo!==''){if(!thousandths(input.roundTo)||input.roundTo<=0||input.roundTo>1000)fail('Round each rod up to a number above 0 with up to three decimal places, or leave it blank.');roundTo=input.roundTo;}
 return{name,unit:text(input.unit,20,'Unit')||'kg',basis,...(basis==='sales'?{amount,salesPer}:{percent,costCents}),morningPercent,...(roundTo?{roundTo}:{}),notes:text(input.notes,300,'Notes'),active:input.active!==false};
}
const roundUp=(value,step)=>{if(value<=0)return 0;const unit=Math.round((step||0.001)*1000),steps=Math.ceil(Math.round(value*1000)/unit-1e-9);return round3(steps*unit/1000);};
// The day's total before rounding; unknown projections stay unknown.
function dayTotal(meat,projectedCents){
 if(!Number.isSafeInteger(projectedCents)||projectedCents<0)return null;
 if(meat.basis==='percent')return Number.isSafeInteger(meat.costCents)&&meat.costCents>0?projectedCents*meat.percent/100/meat.costCents:null;
 return meat.amount*projectedCents/(meat.salesPer*100);
}
// Plans for both rods. The morning rod is its share of the total; the afternoon rod is the rest less what was left over
// at yesterday's close (never below zero). Each rod rounds up to `roundTo` (or to 0.001). Unknown totals give unknown plans.
function plan(meat,projectedCents,previousLeftover){
 const total=dayTotal(meat,projectedCents);if(total===null)return{total:null,morning:null,afternoonShare:null,afternoon:null,leftoverTaken:0};
 const morningShare=total*meat.morningPercent/100,afternoonShare=total-morningShare,left=typeof previousLeftover==='number'&&previousLeftover>0?previousLeftover:0;
 return{total:round3(total),morning:roundUp(morningShare,meat.roundTo),afternoonShare:roundUp(afternoonShare,meat.roundTo),afternoon:roundUp(Math.max(0,afternoonShare-left),meat.roundTo),leftoverTaken:round3(Math.min(left,afternoonShare))};
}
function create({folder,need,mutate,readJson,today,now,projection,person}){
 const itemsFile=actor=>path.join(folder(actor),'meat.json'),dayFile=(actor,date)=>path.join(folder(actor),'meat-days',date+'.json');
 async function readItems(actor){const state=await readJson(itemsFile(actor),{items:[]});state.items=(state.items||[]).filter(item=>item.companyId===actor.companyId);return state;}
 const present=item=>{const{requestId,requestFingerprint,companyId,locationId,deleted,...rest}=item;return rest;};
 const quantity=entry=>typeof entry?.quantity==='number'&&Number.isFinite(entry.quantity)?entry.quantity:null;
 // Records can be entered for today and yesterday (closing often runs past midnight); other days are read-only.
 const editable=(day,current)=>day===current||day===shift(current,-1);
 async function projected(actor,day){try{const value=await projection(actor,shift(day,1-weekday(day)));const cents=value?.days?.[weekday(day)-1];return Number.isSafeInteger(cents)?cents:null;}catch{return null;}}
 async function list(actor,{date}={}){
  need(actor);const current=today(),day=date||current;if(!validDate(day)||day<shift(current,-90)||day>shift(current,7))fail('Choose a date within the last 90 days or the next week.');
  const [state,record,before]=await Promise.all([readItems(actor),readJson(dayFile(actor,day),{}),readJson(dayFile(actor,shift(day,-1)),{})]);
  const live=state.items.filter(item=>!item.deleted),active=live.filter(item=>item.active),manage=can(actor,'prep.manage'),salesView=can(actor,'sales.view');
  const cents=active.length?await projected(actor,day):null,rods=record.rods||{},leftovers=record.leftover||{},previous=before.leftover||{};
  const rows=active.map(meat=>row(meat,cents,rods[meat.id],leftovers[meat.id],previous[meat.id],salesView));
  // Meats removed or switched off since still show for a day with records, from their saved snapshots.
  for(const id of new Set([...Object.keys(rods),...Object.keys(leftovers)]))if(!rows.some(entry=>entry.id===id)){const snap=Object.values(rods[id]||{}).find(rod=>rod?.snapshot)?.snapshot||leftovers[id]?.snapshot;if(snap)rows.push(row({id,...snap,removed:true},null,rods[id],leftovers[id],previous[id],false));}
  rows.sort((a,b)=>a.name.localeCompare(b.name));
  return{date:day,today:current,canEdit:editable(day,current),canManage:manage,rows,...(salesView&&cents!==null?{projectedSalesCents:cents}:{}),...(manage?{items:live.map(present).sort((a,b)=>a.name.localeCompare(b.name))}:{})};
 }
 function row(meat,cents,rodRecords,leftoverRecord,previousRecord,salesView){
  const previousLeftover=quantity(previousRecord),value=meat.removed?{total:null,morning:null,afternoonShare:null,afternoon:null,leftoverTaken:0}:plan(meat,cents,previousLeftover);
  const rod=key=>{const entry=rodRecords?.[key],made=quantity(entry?.made===undefined?null:{quantity:entry.made}),planned=made!==null&&typeof entry.planned==='number'?entry.planned:value[key];
   return{planned,made,difference:made!==null&&typeof planned==='number'?round3(made-planned):null,revision:entry?.revision||0,by:made!==null?entry.by||null:null,at:made!==null?entry.at||null:null};};
  const morning=rod('morning'),afternoon=rod('afternoon'),leftover=quantity(leftoverRecord);
  return{id:meat.id,name:meat.name,unit:meat.unit||'kg',morningPercent:meat.morningPercent??50,...(meat.removed?{removed:true}:{}),total:value.total,...(value.total===null&&!meat.removed?(meat.basis==='percent'&&!(meat.costCents>0)?{totalMissing:'cost',totalReason:'Add the cost per unit in Manage meats.'}:{totalMissing:'projection',totalReason:'No sales projection for this day yet.'}):{}),
   ...(salesView&&!meat.removed?{basis:meat.basis,...(meat.basis==='percent'?{percent:meat.percent,costCents:meat.costCents}:{amount:meat.amount,salesPer:meat.salesPer}),...(meat.roundTo?{roundTo:meat.roundTo}:{})}:{}),
   morning,afternoon:{...afternoon,share:value.afternoonShare,leftoverTaken:value.leftoverTaken},previousLeftover,
   made:morning.made===null&&afternoon.made===null?null:round3((morning.made??0)+(afternoon.made??0)),
   leftover:{quantity:leftover,revision:leftoverRecord?.revision||0,by:leftover!==null?leftoverRecord.by||null:null,at:leftover!==null?leftoverRecord.at||null:null}};
 }
 async function create(actor,input){
  need(actor,'prep.manage');if(!uuid(input?.requestId))fail('Refresh the page before adding a meat.');
  const values=details(input),print=fingerprint(values);
  return mutate(itemsFile(actor),{items:[]},state=>{
   state.items||=[];const existing=state.items.find(item=>item.requestId===input.requestId&&item.companyId===actor.companyId);
   if(existing){if(existing.createdBy?.id!==actor.id||existing.requestFingerprint!==print)fail('This meat was already saved with different details. Reload and try again.',409);return{changed:false,value:present(existing)};}
   if(state.items.filter(item=>!item.deleted&&item.companyId===actor.companyId).length>=50)fail('A location can have up to 50 meats.');
   const stamp=new Date(now()).toISOString(),item={id:crypto.randomUUID(),companyId:actor.companyId,locationId:actor.locationId,...values,revision:1,requestId:input.requestId,requestFingerprint:print,createdAt:stamp,createdBy:person(actor),updatedAt:stamp,updatedBy:person(actor)};
   state.items.push(item);return{changed:true,value:present(item)};
  });
 }
 async function update(actor,id,input){
  need(actor,'prep.manage');if(!uuid(id))fail('Meat not found.',404);if(!Number.isSafeInteger(input?.revision))fail('Reload the meat before saving.');
  const values=details(input);
  return mutate(itemsFile(actor),{items:[]},state=>{
   const item=(state.items||[]).find(entry=>entry.id===id&&!entry.deleted&&entry.companyId===actor.companyId);if(!item)fail('Meat not found.',404);
   if(item.revision!==input.revision)fail('This meat changed since you opened it. Reload to see the latest version.',409);
   for(const key of ['amount','salesPer','percent','costCents','roundTo'])delete item[key];
   Object.assign(item,values,{revision:item.revision+1,updatedAt:new Date(now()).toISOString(),updatedBy:person(actor)});return{changed:true,value:present(item)};
  });
 }
 async function remove(actor,id,input){
  need(actor,'prep.manage');if(!uuid(id))fail('Meat not found.',404);if(!Number.isSafeInteger(input?.revision))fail('Reload the meat before deleting it.');
  return mutate(itemsFile(actor),{items:[]},state=>{
   const item=(state.items||[]).find(entry=>entry.id===id&&entry.companyId===actor.companyId);
   if(item?.deleted&&item.deletedBy?.id===actor.id)return{changed:false,value:{deleted:true,id}};
   if(!item||item.deleted)fail('Meat not found.',404);if(item.revision!==input.revision)fail('This meat changed since you opened it. Reload to see the latest version.',409);
   // Hidden rather than erased, so past rods and leftovers keep their history.
   Object.assign(item,{deleted:true,revision:item.revision+1,deletedAt:new Date(now()).toISOString(),deletedBy:person(actor)});return{changed:true,value:{deleted:true,id}};
  });
 }
 // Shared checks for recording: an editable date, an amount (or null to clear) and the meat as it is today.
 async function recordable(actor,input,label){
  need(actor);const current=today();
  if(!validDate(input?.date)||!editable(input.date,current))fail(label+' can only be entered for today or yesterday. Reload the list.',409);
  if(!uuid(input.itemId)||!Number.isSafeInteger(input.revision))fail('Reload the meat rods before entering amounts.');
  const value=input.quantity;if(value!==null&&(!thousandths(value)||value<0||value>100000))fail('Enter the amount as a number from 0 with up to three decimal places, or leave it blank.');
  const meat=(await readItems(actor)).items.find(item=>item.id===input.itemId&&!item.deleted&&item.active);
  return{meat,value};
 }
 const snapshot=meat=>({name:meat.name,unit:meat.unit||'kg',morningPercent:meat.morningPercent??50});
 // What a rod actually came to. The plan shown at the time is frozen with it so later projection changes don't move it.
 async function setRod(actor,input){
  if(!RODS.includes(input?.rod))fail('Choose the morning or afternoon rod.');
  const{meat,value}=await recordable(actor,input,'Rod amounts');
  let planned=null;if(meat){const shown=(await list(actor,{date:input.date})).rows.find(entry=>entry.id===meat.id);planned=shown?.[input.rod]?.made===null?shown[input.rod].planned:shown?.[input.rod]?.planned??null;}
  return mutate(dayFile(actor,input.date),{},state=>{
   state.rods||={};const rods=state.rods[input.itemId]||={},existing=rods[input.rod];
   if(!meat&&!existing)fail('This meat is not on the list.',404);
   const view=entry=>({itemId:input.itemId,rod:input.rod,made:typeof entry?.made==='number'?entry.made:null,planned:typeof entry?.made==='number'?entry.planned??null:null,revision:entry?.revision||0,by:typeof entry?.made==='number'?entry.by:null,at:typeof entry?.made==='number'?entry.at:null});
   if((existing?.made??null)===value&&(existing||value===null))return{changed:false,value:view(existing)};
   if((existing?.revision||0)!==input.revision)fail('Someone else just changed this rod. Reload the meat rods.',409);
   const stamp=new Date(now()).toISOString(),next={made:value,planned:value===null?null:(existing?.made!=null?existing.planned:planned),snapshot:meat?snapshot(meat):existing?.snapshot,revision:(existing?.revision||0)+1,at:stamp,by:person(actor),history:[...(existing?.history||[]),{made:value,at:stamp,by:person(actor)}].slice(-20)};
   rods[input.rod]=next;return{changed:true,value:view(next)};
  });
 }
 // What was left over at close. It comes off the next day's afternoon rod.
 async function setLeftover(actor,input){
  const{meat,value}=await recordable(actor,input,'Leftover amounts');
  return mutate(dayFile(actor,input.date),{},state=>{
   state.leftover||={};const existing=state.leftover[input.itemId];
   if(!meat&&!existing)fail('This meat is not on the list.',404);
   const view=entry=>({itemId:input.itemId,quantity:quantity(entry),revision:entry?.revision||0,by:quantity(entry)!==null?entry.by:null,at:quantity(entry)!==null?entry.at:null});
   if((existing?.quantity??null)===value&&(existing||value===null))return{changed:false,value:view(existing)};
   if((existing?.revision||0)!==input.revision)fail('Someone else just changed this leftover. Reload the meat rods.',409);
   const stamp=new Date(now()).toISOString(),next={quantity:value,snapshot:meat?snapshot(meat):existing?.snapshot,revision:(existing?.revision||0)+1,at:stamp,by:person(actor),history:[...(existing?.history||[]),{quantity:value,at:stamp,by:person(actor)}].slice(-20)};
   state.leftover[input.itemId]=next;return{changed:true,value:view(next)};
  });
 }
 return{list,create,update,remove,setRod,setLeftover};
}
async function route({req,url,params,session,store,body,json}){
 if(url==='/api/prep-list/meat'&&req.method==='GET'){json(200,await store.meat.list(session,{date:params.get('date')||undefined}));return true;}
 if(url==='/api/prep-list/meat/items'&&req.method==='POST'){json(201,await store.meat.create(session,await body(req,8000)));return true;}
 if(url==='/api/prep-list/meat/rod'&&req.method==='POST'){json(200,await store.meat.setRod(session,await body(req,4000)));return true;}
 if(url==='/api/prep-list/meat/leftover'&&req.method==='POST'){json(200,await store.meat.setLeftover(session,await body(req,4000)));return true;}
 const match=url.match(/^\/api\/prep-list\/meat\/items\/([a-f0-9-]{36})$/i);
 if(match&&req.method==='PUT'){json(200,await store.meat.update(session,match[1],await body(req,8000)));return true;}
 if(match&&req.method==='DELETE'){json(200,await store.meat.remove(session,match[1],await body(req,4000)));return true;}
 return false;
}
module.exports={create,route,details,plan,dayTotal,roundUp};
