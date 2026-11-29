// Unusual sales days. A completed day whose saved revenue is more than 30% above or below the usual amount (the median
// of its four previous non-holiday same weekdays, so one big event never makes the next normal day look unusual) is
// left out of later projections (the same way public holidays are), unless two or more of the four most recent same
// weekdays were unusual the same way (a new normal), or three or more swung both up and down (normal for that day).
// One event plus one quiet day is not a swing, so a promotion spike stays left out.
// This keeps projections from freezing on the same old weeks when a weekday keeps swinging up and down.
// The limit is a company setting (default 30%). Saved sales, reports and totals are never changed; only which days feed a projection.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {shift}=require('./stock-usage');
const monday=date=>shift(date,-(new Date(date+'T00:00:00Z').getUTCDay()+6)%7);
const weekday=date=>(new Date(date+'T00:00:00Z').getUTCDay()+6)%7;
const valid=value=>Number.isSafeInteger(value)&&value>=0;
const realDate=value=>typeof value==='string'&&/^\d{4}-\d\d-\d\d$/.test(value)&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;
const safe=value=>typeof value==='string'&&/^[a-zA-Z0-9-]{1,100}$/.test(value);
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const queues=new Map();

// Company setting: how far above and how far below usual a day must be before projections leave it out. Each side is
// either a percentage (above 10–500%, below 10–100%) or a dollar amount ($1–$100,000). Default 30% both ways. Legacy
// files holding only `unusualPercent` read as that percentage both ways.
const DEFAULT_PERCENT=30,MIN_PERCENT=10,MAX_PERCENT=100,MAX_ABOVE_PERCENT=500,MIN_CENTS=100,MAX_CENTS=10000000;
function file(dir,session){if(!safe(session?.companyId))fail('Select a company first.',403);return path.join(dir,'projection-settings',session.companyId+'.json');}
const percentLimit=value=>({type:'percent',percent:value});
function cleanLimit(value,side,fallback){
 if(value?.type==='amount'&&Number.isSafeInteger(value.cents)&&value.cents>=MIN_CENTS&&value.cents<=MAX_CENTS)return{type:'amount',cents:value.cents};
 if(value?.type==='percent'&&Number.isInteger(value.percent)&&value.percent>=MIN_PERCENT&&value.percent<=(side==='above'?MAX_ABOVE_PERCENT:MAX_PERCENT))return percentLimit(value.percent);
 return fallback;
}
function shape(value){
 const legacy=Number.isInteger(value?.unusualPercent)&&value.unusualPercent>=MIN_PERCENT&&value.unusualPercent<=MAX_PERCENT?value.unusualPercent:DEFAULT_PERCENT;
 const above=cleanLimit(value?.above,'above',percentLimit(legacy)),below=cleanLimit(value?.below,'below',percentLimit(legacy));
 // unusualPercent stays for older readers: the shared percentage when both sides are the same percentage.
 return{above,below,unusualPercent:above.type==='percent'&&below.type==='percent'&&above.percent===below.percent?above.percent:legacy};
}
async function readSettings(dir,session){
 if(!safe(session?.companyId))return{revision:0,...shape(null)};
 try{const value=JSON.parse(await fs.readFile(file(dir,session),'utf8'));return{revision:Number.isSafeInteger(value.revision)?value.revision:0,...shape(value),...(value.updatedAt?{updatedAt:value.updatedAt,updatedBy:value.updatedBy?.name||''}:{})};}
 catch(error){if(error.code==='ENOENT')return{revision:0,...shape(null)};throw error;}
}
function inputLimit(value,side){
 const label=side==='above'?'above':'below';
 if(value?.type==='amount'){if(!Number.isSafeInteger(value.cents)||value.cents<MIN_CENTS||value.cents>MAX_CENTS)fail('Enter a dollar amount '+label+' usual from $1 to $100,000.');return{type:'amount',cents:value.cents};}
 if(value?.type==='percent'){const max=side==='above'?MAX_ABOVE_PERCENT:MAX_PERCENT;if(!Number.isInteger(value.percent)||value.percent<MIN_PERCENT||value.percent>max)fail('Enter a whole percentage '+label+' usual from '+MIN_PERCENT+' to '+max+'.');return percentLimit(value.percent);}
 fail('Choose a percentage or a dollar amount for days '+label+' usual.');
}
// Revision-checked save of the company limits; saving the same values again is harmless. Older clients may still send
// one `unusualPercent`, which sets both sides to that percentage.
async function saveSettings(dir,session,input,{now=Date.now}={}){
 const target=file(dir,session);
 if(!input||typeof input!=='object')fail('Enter the unusual day limits.');
 let above,below;
 if(input.above!==undefined||input.below!==undefined){above=inputLimit(input.above,'above');below=inputLimit(input.below,'below');}
 else{if(!Number.isInteger(input.unusualPercent)||input.unusualPercent<MIN_PERCENT||input.unusualPercent>MAX_PERCENT)fail('Enter a whole percentage from '+MIN_PERCENT+' to '+MAX_PERCENT+'.');above=below=percentLimit(input.unusualPercent);}
 if(!Number.isSafeInteger(input.revision))fail('Reload the projection settings before saving.');
 const previous=queues.get(target)||Promise.resolve(),task=previous.then(async()=>{
  const state=await readSettings(dir,session),same=JSON.stringify([state.above,state.below])===JSON.stringify([above,below]);if(same&&state.revision===input.revision)return state;
  if(state.revision!==input.revision)fail('These projection settings changed since you opened them. Reload and try again.',409);
  const limits=shape({above,below}),next={revision:state.revision+1,above:limits.above,below:limits.below,unusualPercent:limits.unusualPercent,updatedAt:new Date(now()).toISOString(),updatedBy:{id:session.id||null,name:session.username||session.name||''}};
  await fs.mkdir(path.dirname(target),{recursive:true});const temp=target+'.'+crypto.randomUUID()+'.tmp';
  try{await fs.writeFile(temp,JSON.stringify(next),{mode:0o600});await fs.rename(temp,target);}finally{await fs.rm(temp,{force:true});}
  return{revision:next.revision,above:next.above,below:next.below,unusualPercent:next.unusualPercent,updatedAt:next.updatedAt,updatedBy:next.updatedBy.name};
 });
 queues.set(target,task.catch(()=>{}));return task;
}

// Shared classifier over weekly-first revenue. `records` are already-read weeks; more are read on demand.
function classifier({holidays=new Set(),percent=DEFAULT_PERCENT,above,below,records=[],readRevenue}){
 const upper=above||percentLimit(percent),lower=below||percentLimit(percent);
 // Over the limit on that side: a percentage of usual, or a dollar amount away from usual.
 const beyond=(limit,difference,base)=>limit.type==='amount'?difference>limit.cents:base>0&&difference/base>limit.percent/100;
 const known=new Map(records.map(record=>[record.weekStart,record])),flags=new Map(),windows=new Map();
 async function load(dates){const need=[...new Set(dates.map(monday))].filter(start=>!known.has(start));if(!need.length)return;const found=await readRevenue(need);for(const record of found||[])known.set(record.weekStart,record);for(const start of need)if(!known.has(start))known.set(start,null);}
 const value=date=>{const amount=known.get(monday(date))?.days?.[weekday(date)];return valid(amount)?amount:null;};
 // The usual amount: the median (average of the middle two) of the four previous same weekdays that were not public
 // holidays (within 8 weeks). A median ignores one earlier spike or dip.
 async function usual(date){const dates=[];for(let n=1;n<=8&&dates.length<4;n++){const day=shift(date,-7*n);if(!holidays.has(day))dates.push(day);}if(dates.length<4)return null;await load(dates);const values=dates.map(value);if(!values.every(valid))return null;const sorted=[...values].sort((a,b)=>a-b);return(sorted[1]+sorted[2])/2;}
 async function flag(date){
  if(flags.has(date))return flags.get(date);await load([date]);const actual=value(date);let result=null;
  if(actual!==null&&!holidays.has(date)){const base=await usual(date);if(base!==null){const high=actual>base&&beyond(upper,actual-base,base),low=actual<base&&beyond(lower,base-actual,base);if(high||low)result={kind:high?'high':'low',usualCents:Math.round(base),actualCents:actual,changeCents:Math.round(actual-base),changePercent:base>0?Math.round((actual-base)/base*100):null};}}
  flags.set(date,result);return result;
 }
 // Two or more of the four most recent normal same weekdays before `before` moving the same way is the new normal.
 async function newNormal(day,before){const key=day+'|'+before;if(windows.has(key))return windows.get(key);const dates=[];for(let n=1;n<=8&&dates.length<4;n++){const date=shift(before,day-7*n);if(!holidays.has(date))dates.push(date);}const kinds=await Promise.all(dates.map(async date=>(await flag(date))?.kind));// A new normal must still be showing: the latest of those weekdays sits on the same side of the old usual amount.
 const latest=dates.length?value(dates[0]):null,result={latest,high:kinds.filter(kind=>kind==='high').length>=2,low:kinds.filter(kind=>kind==='low').length>=2,varies:kinds.filter(Boolean).length>=3&&kinds.includes('high')&&kinds.includes('low')};windows.set(key,result);return result;}
 // Whether a completed day feeds projections made for the week starting `before`.
 async function status(date,before){
  if(holidays.has(date))return{date,used:false,reason:'holiday'};
  const unusual=await flag(date);if(!unusual)return{date,used:true,reason:null};
  const normal=await newNormal(weekday(date),before);
  const still=normal.latest!==null&&(unusual.kind==='high'?normal.latest>unusual.usualCents:normal.latest<unusual.usualCents);
  return normal[unusual.kind]&&still?{date,used:true,reason:'new-normal',...unusual}:normal.varies?{date,used:true,reason:'varies',...unusual}:{date,used:false,reason:unusual.kind,...unusual};
 }
 return{load,flag,status,value};
}

// Daily sales markers for one shown week: completed days with saved sales and whether the current projection uses them
// (judged against the four latest same weekdays before this week, so older weeks agree with today's Based on n days list).
async function weekDays(dir,session,{weekStart,today,readRevenue,holidays=new Set()}){
 const settings=await readSettings(dir,session),check=classifier({holidays,above:settings.above,below:settings.below,readRevenue}),before=[shift(weekStart,7),monday(today)].sort().pop(),days=[];
 await check.load(Array.from({length:6},(_,index)=>shift(weekStart,-7*index)));
 for(let index=0;index<7;index++){const date=shift(weekStart,index);if(date>=today||check.value(date)===null){days.push({date,status:null});continue;}const result=await check.status(date,before);days.push({...result,status:result.used?'used':'left-out'});}
 return{weekStart,unusualPercent:settings.unusualPercent,above:settings.above,below:settings.below,days};
}

module.exports={DEFAULT_PERCENT,MIN_PERCENT,MAX_PERCENT,MAX_ABOVE_PERCENT,MIN_CENTS,MAX_CENTS,readSettings,saveSettings,classifier,weekDays};
