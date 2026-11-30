(function(root,factory){const model=factory();if(typeof module==='object'&&module.exports)module.exports=model;else root.supplierDeliveryDays=model;})(globalThis,()=>{
 const holidayRules=['deliver','skip','before','after'];
 const days=[['mon','Monday','Mon'],['tue','Tuesday','Tue'],['wed','Wednesday','Wed'],['thu','Thursday','Thu'],['fri','Friday','Fri'],['sat','Saturday','Sat'],['sun','Sunday','Sun']];
 function date(value){return typeof value==='string'&&/^20\d\d-\d\d-\d\d$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;}
 function normalize(value){
  if(!Array.isArray(value)||value.length>2000)throw Error('Choose valid supplier delivery days.');const seen=new Set();
  return value.map(row=>{
   if(!row||typeof row!=='object'||typeof row.supplierId!=='string'||!/^[a-zA-Z0-9-]{1,100}$/.test(row.supplierId)||seen.has(row.supplierId)||!Array.isArray(row.days)||row.days.length>7||new Set(row.days).size!==row.days.length||row.days.some(day=>!days.some(([id])=>id===day)))throw Error('Choose each supplier and Monday–Sunday delivery day only once.');seen.add(row.supplierId);
   const result={supplierId:row.supplierId,days:days.filter(([id])=>row.days.includes(id)).map(([id])=>id)};
   if(Object.hasOwn(row,'leadDays')){if(row.leadDays!==null&&(!Number.isInteger(row.leadDays)||row.leadDays<0||row.leadDays>30))throw Error('Order lead time must be 0–30 calendar days, or blank.');result.leadDays=row.leadDays;}
   for(const key of ['cutoffTime','deliveryTime'])if(Object.hasOwn(row,key)){if(row[key]!==null&&(typeof row[key]!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(row[key])))throw Error('Enter a valid cutoff and delivery time.');result[key]=row[key];}
   if(result.leadDays===0&&result.cutoffTime&&result.deliveryTime&&result.cutoffTime>=result.deliveryTime)throw Error('For same-day delivery, the order cutoff must be before the delivery time.');
   if(Object.hasOwn(row,'skipHolidays')){if(typeof row.skipHolidays!=='boolean')throw Error('Choose whether deliveries skip public holidays.');result.skipHolidays=row.skipHolidays;}
   // Public holiday settings: what happens to a regular delivery on a public holiday, per-holiday overrides and order deadlines.
   if(Object.hasOwn(row,'holidayRule')&&row.holidayRule!==null){if(!holidayRules.includes(row.holidayRule))throw Error('Choose what happens to deliveries on public holidays.');result.holidayRule=row.holidayRule;result.skipHolidays=row.holidayRule!=='deliver';}
   if(Object.hasOwn(row,'holidayOverrides')){if(!Array.isArray(row.holidayOverrides)||row.holidayOverrides.length>60)throw Error('Use up to 60 public holiday choices.');const seen=new Set();result.holidayOverrides=row.holidayOverrides.map(item=>{if(!item||!date(item.date)||seen.has(item.date)||!holidayRules.includes(item.rule))throw Error('Choose a valid delivery option for each public holiday.');seen.add(item.date);return{date:item.date,rule:item.rule};}).sort((a,b)=>a.date.localeCompare(b.date));}
   if(Object.hasOwn(row,'cutoffHolidays')){if(typeof row.cutoffHolidays!=='boolean')throw Error('Choose whether order deadlines avoid public holidays.');result.cutoffHolidays=row.cutoffHolidays;}
   if(Object.hasOwn(row,'exceptions')){if(!Array.isArray(row.exceptions)||row.exceptions.length>120)throw Error('Use up to 120 one-off delivery dates.');const dates=new Set();result.exceptions=row.exceptions.map(item=>{if(!item||!date(item.date)||dates.has(item.date)||typeof item.delivery!=='boolean')throw Error('Use unique valid dates for delivery exceptions.');dates.add(item.date);return{date:item.date,delivery:item.delivery};}).sort((a,b)=>a.date.localeCompare(b.date));}
   // Closed periods (e.g. Christmas shutdown): no deliveries from `from` to `to` inclusive, and order deadlines inside one move to before it.
   if(Object.hasOwn(row,'closures')){if(!Array.isArray(row.closures)||row.closures.length>20)throw Error('Use up to 20 closed periods per supplier.');result.closures=row.closures.map(item=>{if(!item||!date(item.from)||!date(item.to)||item.to<item.from)throw Error('Enter a closed period with a start date on or before its end date.');if(closureDays(item)>92)throw Error('A closed period can be up to 92 days.');if(item.note!==undefined&&item.note!==null&&(typeof item.note!=='string'||item.note.trim().length>80))throw Error('Keep closed period notes to 80 characters.');return{from:item.from,to:item.to,...(typeof item.note==='string'&&item.note.trim()?{note:item.note.trim()}:{})};}).sort((a,b)=>a.from.localeCompare(b.from)||a.to.localeCompare(b.to));for(let i=1;i<result.closures.length;i++)if(result.closures[i].from<=result.closures[i-1].to)throw Error('Closed periods for a supplier cannot overlap.');}
   return result;
  }).filter(row=>row.days.length||row.leadDays!==undefined&&row.leadDays!==null||row.cutoffTime||row.deliveryTime||row.skipHolidays||row.holidayRule&&row.holidayRule!=='deliver'||row.holidayOverrides?.length||row.cutoffHolidays||row.exceptions?.length||row.closures?.length).sort((a,b)=>a.supplierId.localeCompare(b.supplierId));
 }
 const closureDays=item=>Math.round((Date.parse(item.to+'T00:00:00Z')-Date.parse(item.from+'T00:00:00Z'))/86400000)+1;
 // The closed period covering a date, if any.
 function closedOn(schedule,value){return(schedule?.closures||[]).find(item=>item.from<=value&&value<=item.to)||null;}
 // Effective rule: the saved holiday rule, or the older Skip public holidays switch.
 function holidayRule(schedule){return holidayRules.includes(schedule?.holidayRule)?schedule.holidayRule:schedule?.skipHolidays?'skip':'deliver';}
 function describe(value){return days.filter(([id])=>Array.isArray(value)&&value.includes(id)).map(([,name,short])=>short).join(', ');}
 function dateText(value){return value?new Intl.DateTimeFormat('en-AU',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(value+'T12:00:00Z')):'';}
 function planText(plan){if(!plan)return '';const date=value=>new Intl.DateTimeFormat('en-AU',{timeZone:plan.timeZone||'Australia/Melbourne',weekday:'short',day:'numeric',month:'short',...(plan.timingConfigured?{hour:'numeric',minute:'2-digit',hour12:true}:{})}).format(new Date(value));const text=[];if(plan.next)text.push('Estimated delivery '+date(plan.next.arrivesAt));if(plan.next?.movedFrom)text.push('Moved from '+dateText(plan.next.movedFrom)+' (public holiday)');if(plan.next?.orderBy)text.push('Order by '+date(plan.next.orderBy));if(plan.missedCutoff)text.push('Earlier cutoff passed');if(plan.reason)text.push(plan.reason);return text.join(' · ');}
 // Plain warning for an upcoming or current closed period on a delivery plan (display only).
 function closureText(plan,today=new Intl.DateTimeFormat('en-CA',{timeZone:plan?.timeZone||'Australia/Melbourne'}).format(new Date())){
  const closure=plan?.closure;if(!closure)return '';const note=closure.note?' ('+closure.note+')':'',resumes=closure.resumes?dateText(closure.resumes):null;
  if(closure.from<=today)return 'Closed until '+dateText(closure.to)+note+'.'+(resumes?' Deliveries resume '+resumes+'.':'');
  const range='Closed '+dateText(closure.from)+' – '+dateText(closure.to)+note+'.';
  if(closure.lastBefore&&resumes)return range+' Order enough for the '+dateText(closure.lastBefore)+' delivery to last until '+resumes+'.';
  if(resumes)return range+' No more deliveries before then; deliveries resume '+resumes+'.';
  return range;
 }
 // Supplier closures set in the supplier's own settings (company-wide), each for every store or chosen stores.
 // [{id,from,to,note?,allLocations:true}|{id,from,to,note?,locationIds:[...]}], ≤30 per supplier, each ≤92 days.
 function normalizeSupplierClosures(list,validLocationIds){
  if(!Array.isArray(list)||list.length>30)throw Error('Use up to 30 closed periods per supplier.');const valid=new Set(validLocationIds||[]),ids=new Set();
  return list.map(item=>{
   if(!item||typeof item!=='object')throw Error('Enter each closed period.');
   const id=typeof item.id==='string'&&/^[a-zA-Z0-9-]{1,64}$/.test(item.id)?item.id:null;if(!id||ids.has(id))throw Error('Each closed period needs its own ID. Reload and try again.');ids.add(id);
   if(!date(item.from)||!date(item.to)||item.to<item.from)throw Error('Enter a closed period with a start date on or before its end date.');if(closureDays(item)>92)throw Error('A closed period can be up to 92 days.');
   if(item.note!==undefined&&item.note!==null&&(typeof item.note!=='string'||item.note.trim().length>80))throw Error('Keep closed period notes to 80 characters.');
   const note=typeof item.note==='string'&&item.note.trim()?{note:item.note.trim()}:{};
   if(item.allLocations===true)return{id,from:item.from,to:item.to,...note,allLocations:true};
   if(!Array.isArray(item.locationIds)||!item.locationIds.length||item.locationIds.length>500||new Set(item.locationIds).size!==item.locationIds.length||item.locationIds.some(value=>!valid.has(value)))throw Error('Choose All stores or at least one store for each closed period.');
   return{id,from:item.from,to:item.to,...note,locationIds:[...item.locationIds].sort()};
  }).sort((a,b)=>a.from.localeCompare(b.from)||a.to.localeCompare(b.to)||a.id.localeCompare(b.id));
 }
 // A store's delivery schedules with its suppliers' closures added (suppliers without a schedule get one, so the closure still shows).
 function withSupplierClosures(schedules,suppliers,locationId){
  const result=(schedules||[]).map(row=>({...row}));
  for(const supplier of suppliers||[]){
   const closures=(supplier?.closures||[]).filter(item=>item.allLocations||item.locationIds?.includes(locationId)).map(({from,to,note})=>({from,to,...(note?{note}:{})}));if(!closures.length)continue;
   let row=result.find(item=>item.supplierId===supplier.id);if(!row){row={supplierId:supplier.id,days:[]};result.push(row);}
   row.closures=[...(row.closures||[]),...closures].sort((a,b)=>a.from.localeCompare(b.from)||a.to.localeCompare(b.to));
  }
  return result;
 }
 return{days,holidayRules,holidayRule,closedOn,closureDays,normalize,normalizeSupplierClosures,withSupplierClosures,describe,date,dateText,planText,closureText};
});
