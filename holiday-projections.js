const {shift}=require('./stock-usage');
const publicHolidays=require('./australian-public-holidays');
const exclusions=require('./projection-exclusions');
const nameKey=value=>String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/['’]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
const monday=date=>shift(date,-(new Date(date+'T00:00:00Z').getUTCDay()+6)%7);
const valid=value=>Number.isSafeInteger(value)&&value>=0;
const fs=require('node:fs/promises'),path=require('node:path');

// The selected location's saved closed dates (Edit location → Trading hours), expanded to date → note.
async function closedDays(dir,session){
 const days=new Map();if(!session?.locationId||!session.companyId)return days;
 let locations=[];try{locations=JSON.parse(await fs.readFile(path.join(dir,'locations.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
 const location=locations.find(item=>item.id===session.locationId&&(item.companyId||'default')===session.companyId);
 for(const item of Array.isArray(location?.closedDates)?location.closedDates:[]){if(typeof item?.from!=='string')continue;const to=item.to||item.from;for(let date=item.from,count=0;date<=to&&count<93;date=shift(date,1),count++)days.set(date,typeof item.note==='string'?item.note:'');}
 return days;
}

// Only location-scoped holiday dates and revenue aggregates enter forecasts.
async function adjustments(dir,session,{weekStarts,anchor,asOf=anchor,readRevenue}){
 if(!session.locationId||!session.companyId)return {};
 const years=weekStarts.flatMap(start=>[Number(start.slice(0,4)),Number(shift(start,6).slice(0,4))]).flatMap(year=>[year-2,year-1,year]),calendars=await publicHolidays.locationCalendars(dir,session,years);
 const holidays=[];for(const calendar of calendars)for(const item of calendar.dates||[]){if(typeof item.date==='string'&&Number(item.date.slice(0,4))===calendar.year&&nameKey(item.name)&&!holidays.some(day=>day.date===item.date&&nameKey(day.name)===nameKey(item.name)))holidays.push({date:item.date,name:item.name});}
 const closed=await closedDays(dir,session),dates=new Set(weekStarts.flatMap(start=>Array.from({length:7},(_,index)=>shift(start,index)))),targets=holidays.filter(day=>dates.has(day.date)&&!closed.has(day.date));
 // A closed date is forecast as zero sales, ahead of any public holiday that falls on it.
 const shut={};for(const date of dates)if(closed.has(date))shut[date]={name:closed.get(date)||'Closed',status:'adjusted',amountCents:0,closed:true};
 if(!targets.length)return shut;
 const plans=targets.map(target=>{
  const matches=holidays.filter(day=>Number(day.date.slice(0,4))===Number(target.date.slice(0,4))-1&&nameKey(day.name)===nameKey(target.name)),sameDay=targets.filter(day=>day.date===target.date),meta={name:target.name,status:'fallback'},pairs=[];
  if(sameDay.length!==1||matches.length!==1)meta.reason='A unique matching holiday is needed in last year’s public holiday calendar.';
  else{
   meta.previousDate=matches[0].date;
   if(closed.has(meta.previousDate))meta.reason='Last year’s matching holiday was a closed day.';
   else if(meta.previousDate>=asOf)meta.reason='Last year’s matching holiday is not in the completed sales history yet.';
   else{
    const fromDate=shift(meta.previousDate,1),throughDate=shift(asOf<target.date?asOf:target.date,-1);
    for(let date=fromDate;date<=throughDate;date=shift(date,1)){
     const previous=(Number(date.slice(0,4))-1)+date.slice(4);if(new Date(previous+'T00:00:00Z').toISOString().slice(0,10)!==previous)continue;
     pairs.push({date,previous});
    }
    meta.comparison={kind:'since-previous-holiday',fromDate,throughDate,previousFromDate:pairs[0]?.previous||null,previousThroughDate:pairs.at(-1)?.previous||null};
   }
  }
  return{target,meta,pairs};
 });
 const needed=new Set();for(const {meta,pairs}of plans)if(!meta.reason){needed.add(monday(meta.previousDate));for(const pair of pairs){needed.add(monday(pair.date));needed.add(monday(pair.previous));}}
 const starts=[...needed],records=[];for(let offset=0;offset<starts.length;offset+=16)records.push(...await readRevenue(starts.slice(offset,offset+16)));
 const revenue=new Map();for(const record of records)for(const [index,value]of (record.days||[]).entries())if(valid(value))revenue.set(shift(record.weekStart,index),value);
 const result={};
 for(const {target,meta,pairs}of plans){
  if(!meta.reason){
   let currentTotal=0,previousTotal=0,comparisonDays=0;
   if(!revenue.has(meta.previousDate))meta.reason='Sales for last year’s matching holiday are missing.';
   for(const {date,previous}of pairs){
    if(holidays.some(day=>day.date===date||day.date===previous)||closed.has(date)||closed.has(previous))continue;
    if(!revenue.has(date)||!revenue.has(previous)){meta.reason||='Sales are missing from the comparison since last year’s holiday.';continue;}
    currentTotal+=revenue.get(date);previousTotal+=revenue.get(previous);comparisonDays++;
   }
   if(!meta.reason&&(!comparisonDays||previousTotal===0))meta.reason='The year-on-year sales change cannot be calculated from the available comparison sales.';
   if(!meta.reason){
    const previousSalesCents=revenue.get(meta.previousDate),amountCents=Number((2n*BigInt(previousSalesCents)*BigInt(currentTotal)+BigInt(previousTotal))/(2n*BigInt(previousTotal)));
    if(!valid(amountCents))meta.reason='The adjusted holiday sales exceed the supported forecast range.';
    else Object.assign(meta,{status:'adjusted',previousSalesCents,amountCents,growthPercent:Math.round((currentTotal/previousTotal-1)*10000)/100,comparisonDays});
   }
  }
  result[target.date]=meta;
 }
 return {...result,...shut};
}


// Retain actual source history; only replace the derived forecast's holiday samples.
async function normalForecast(dir,session,projection,{anchor,records,readRevenue,dailyKey='dailyProjections',amountKey='amountCents'}){
 if(!session.locationId||!session.companyId)return projection;
 const oldest=shift(anchor,-364-63),years=[];for(let year=Number(oldest.slice(0,4));year<=Number(anchor.slice(0,4));year++)years.push(year);
 const calendars=await publicHolidays.locationCalendars(dir,session,years),holidays=new Set([...calendars.flatMap(c=>(c.dates||[]).map(d=>d.date)),...(await closedDays(dir,session)).keys()]);
 // Public holidays and closed dates and unusual days (more than the company's limit, default 30%, above or below their own projected sales) are replaced
 // by the next older normal same weekday; saved sales themselves are never changed.
 const settings=await exclusions.readSettings(dir,session),check=exclusions.classifier({holidays,above:settings.above,below:settings.below,records,readRevenue});
 await check.load(Array.from({length:12},(_,index)=>shift(anchor,-7*(index+1))));
 const skipped=new Map(),leftOut=async date=>{if(!skipped.has(date)){const result=await check.status(date,anchor);skipped.set(date,result.used?null:result.reason);}return skipped.get(date);};
 const base=Array.from({length:7},(_,day)=>[1,2,3,4].map(n=>shift(anchor,day-7*n)));
 let any=false;for(const date of base.flat())if(await leftOut(date))any=true;if(!any)return projection;
 const samples=[];for(let day=0;day<7;day++){const selected=[];for(let n=1;n<=52&&selected.length<4;n++){const date=shift(anchor,day-7*n);if(!await leftOut(date))selected.push(date);}samples.push(selected);}
 await check.load(samples.flat());
 const values=samples.map(dates=>dates.length===4?dates.map(check.value):[]),complete=values.every(days=>days.length===4&&days.every(valid));
 const daily=projection[dailyKey].map((day,index)=>({...day,[amountKey]:values[index].length===4&&values[index].every(valid)?Math.round(values[index].reduce((a,b)=>a+b,0)/4):null,normalSourceDates:samples[index],...(base[index].some(date=>skipped.get(date)&&skipped.get(date)!=='holiday')?{unusualDates:base[index].filter(date=>skipped.get(date)&&skipped.get(date)!=='holiday')}:{})}));
 const total=complete?Math.round(values.flat().reduce((a,b)=>a+b,0)/4):null,result={...projection,[dailyKey]:daily,projectedSalesCents:total,normalHolidayExclusion:true,...([...skipped.values()].some(reason=>reason&&reason!=='holiday')?{unusualDayExclusion:true,unusualPercent:settings.unusualPercent}:{})};
 if(Object.hasOwn(result,'budgetCents')){result.budgetCents=total===null?null:Math.round(total*result.budgetPercent/100);result.remainingCents=result.budgetCents===null||result.pricePending?null:result.budgetCents-result.spentCents;}
 return result;
}

function apply(projection,changes,{dailyKey='dailyProjections',amountKey='amountCents'}={}){
 const original=projection[dailyKey];if(!original.some(day=>changes[day.date]))return projection;
 let adjusted=false;const daily=original.map(day=>{const holiday=changes[day.date];if(!holiday)return day;adjusted||=holiday.status==='adjusted';return {...day,[amountKey]:holiday.status==='adjusted'?holiday.amountCents:day[amountKey],holiday};});
 const total=adjusted?(daily.every(day=>valid(day[amountKey]))?daily.reduce((sum,day)=>sum+day[amountKey],0):null):projection.projectedSalesCents,projectedSalesCents=valid(total)?total:null;
 const result={...projection,[dailyKey]:daily,projectedSalesCents};
 if(Object.hasOwn(projection,'budgetCents')){result.budgetCents=projectedSalesCents===null?null:Math.round(projectedSalesCents*projection.budgetPercent/100);result.remainingCents=result.budgetCents===null||projection.pricePending?null:result.budgetCents-projection.spentCents;}
 return result;
}
module.exports={adjustments,apply,normalForecast,closedDays};
