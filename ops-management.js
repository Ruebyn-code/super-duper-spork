const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {can}=require('./permissions'),files=require('./communication-media');
const stepModel=require('./public/ops-step-model'),plannerModel=require('./public/ops-planner-model'),stepTiming=require('./public/ops-step-timing');
const stepLogic=require('./public/ops-step-logic'),categoryIcons=require('./public/category-icons');
const queues=new Map(),types=[...Object.keys(stepModel.kinds),'yesno','choice','multiple','photo','date','time'];
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const uuid=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/i.test(value);
const text=(value,max,label,empty=false)=>{if(typeof value!=='string'||value.length>max||(!empty&&!value.trim()))fail('Enter '+label+'.');return value.trim();};
function date(value){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)fail('Choose a valid date.');return value;}
const shift=(day,offset)=>new Date(Date.parse(day+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
const monday=day=>shift(day,-((new Date(day+'T00:00:00Z').getUTCDay()+6)%7));
const period=plannerModel.period;
function normalize(input){
 const title=text(input.title,160,'a checklist name'),description=text(input.description??'',2000,'checklist instructions',true);
 if(!Array.isArray(input.locationIds)||!input.locationIds.length||input.locationIds.length>500||input.locationIds.some(id=>typeof id!=='string')||new Set(input.locationIds).size!==input.locationIds.length)fail('Choose at least one location.');
 if(typeof input.active!=='boolean')fail('Choose whether this checklist is active.');
 const s=input.schedule;
 if(!s||!['manual','once','daily','weekly'].includes(s.kind))fail('Choose a checklist schedule.');
 const startDate=date(s.startDate),endDate=s.endDate?date(s.endDate):null;
 if(endDate&&endDate<startDate)fail('The end date must follow the start date.');
 if(s.kind==='weekly'&&(!Number.isInteger(s.weekday)||s.weekday<1||s.weekday>7))fail('Choose the weekly due day.');
 if(!Array.isArray(input.steps)||!input.steps.length||input.steps.length>100)fail('Add between 1 and 100 steps.');
 const ids=new Set(),earlier=[],steps=input.steps.map(step=>{
  if(!step||!types.includes(step.type)||!uuid(step.id)||ids.has(step.id)||typeof step.required!=='boolean')fail('Choose valid, unique checklist steps.');
  ids.add(step.id);
  const result={id:step.id,type:step.type,title:step.type==='timed-section'?stepTiming.sectionTitle(step):text(step.type==='checklist'&&!step.title?'Checklist':step.title,200,'a step title'),help:text(step.help??'',2000,'step instructions',true),required:stepModel.responseStep(step)&&step.required};
  if(['choice','multiple'].includes(step.type)||step.type==='selection'&&(step.source||'custom')==='custom'){
   const minimum=step.type==='selection'?1:2;
   if(!Array.isArray(step.options)||step.options.length<minimum||step.options.length>100)fail('Add '+minimum+'–100 choices.');
   result.options=step.options.map(option=>text(option,120,'a choice'));
   if(new Set(result.options).size!==result.options.length)fail('Choices must be different.');
  }
  if(step.type==='yes-no-na'){const points=customPoints(step,2);if(points&&(points[0]!==1||points[1]!==0))result.points=points;}
  if(step.type==='buttons'){
   // Button types take their buttons from the shared catalogue (the saved step keeps a copy for run snapshots).
   if(typeof step.buttons!=='string'||step.buttons==='buttons'||!Object.hasOwn(stepModel.buttonSets,step.buttons))fail('Choose a valid button type for “'+result.title+'”.');
   result.buttons=step.buttons;result.options=[...stepModel.buttonSets[step.buttons].options];result.points=customPoints(step,result.options.length)||[...stepModel.buttonSets[step.buttons].points];
  }
  if(step.type==='selection'){
   result.source=step.source||'custom';result.multiple=step.multiple??false;
   if(!['users','locations','custom'].includes(result.source)||typeof result.multiple!=='boolean')fail('Choose a valid selection source.');
   if(step.buttons!==undefined&&step.buttons!==null&&step.buttons!==''){if(typeof step.buttons!=='string'||!Object.hasOwn(stepModel.buttonSets,step.buttons))fail('Choose a valid button style for “'+result.title+'”.');if(result.source==='custom'&&!result.multiple)result.buttons=step.buttons;}
  }
  // Checklist steps include another (unscheduled) company checklist; the server expands it into new runs.
  if(step.type==='checklist'){if(!uuid(step.checklistId))fail('Choose the checklist to include in “'+result.title+'”.');result.checklistId=step.checklistId;for(const key of ['showWhen','passRule','failAction','article','locationIds','roleIds'])if(step[key]!==undefined&&step[key]!==null)fail('Included checklists cannot have their own logic, article or audience. Set these on the included checklist’s steps.');}
  if(step.type==='timed-section'){if(!stepTiming.clock(step.startTime)||!stepTiming.clock(step.endTime)||step.startTime===step.endTime)fail('Choose different valid start and end times for the timed section.');result.startTime=step.startTime;result.endTime=step.endTime;
   // Optional: follow the store's trading hours; the saved times stay as the fallback for days without usable hours.
   if(step.tradingHours!==undefined&&step.tradingHours!==null){const value=step.tradingHours;if(!value||typeof value!=='object'||!stepTiming.validPoint(value.start)||!stepTiming.validPoint(value.end))fail('Choose valid trading-hour start and end points for the timed section.');result.tradingHours={start:{anchor:value.start.anchor,offsetMinutes:value.start.offsetMinutes},end:{anchor:value.end.anchor,offsetMinutes:value.end.offsetMinutes}};result.title=stepTiming.sectionTitle(result);}}
  if(stepModel.isSection(step)&&step.collapsed!==undefined){if(typeof step.collapsed!=='boolean')fail('Choose whether the section starts collapsed.');if(step.collapsed)result.collapsed=true;}
  if(step.type==='number'){
   if(step.format!==undefined){
    if(!Object.hasOwn(stepModel.formats,step.format))fail('Choose a valid number format.');
    result.format=step.format;result.decimals=step.format==='integer'?0:step.decimals??2;
    if(!Number.isInteger(result.decimals)||result.decimals<0||result.decimals>6)fail('Choose between 0 and 6 decimal places.');
    if(step.format==='currency'){
     result.currency=step.currency||'AUD';
     if(typeof result.currency!=='string'||!Intl.supportedValuesOf('currency').includes(result.currency))fail('Choose a valid currency.');
    }
   }
   result.unit=text(step.unit??stepModel.units[step.format]?.[0]??'',40,'a unit',true);
   if(stepModel.units[step.format]&&!stepModel.units[step.format].includes(result.unit))fail('Choose a unit for this number format.');
   for(const key of ['min','max']){
    result[key]=step[key]===null||step[key]===undefined||step[key]===''?null:step[key];
    if(result[key]!==null&&!stepModel.validNumber({...result,min:null,max:null},result[key]))fail('Enter valid number limits matching the format.');
   }
   if(result.min!==null&&result.max!==null&&result.min>result.max)fail('The minimum must not exceed the maximum.');
  }
  if(['media','file'].includes(step.type)){
   result.maxFiles=step.maxFiles??1;
   if(!Number.isInteger(result.maxFiles)||result.maxFiles<1||result.maxFiles>10)fail('Allow between 1 and 10 files.');
   if(step.type==='media'){result.mediaKind=step.mediaKind||'both';if(!['both','photo','video'].includes(result.mediaKind))fail('Choose photos, videos or both.');}
  }
  // Meat rods steps record the store's meat rods (Prep list) for the run's date: all of them, or one part.
  // Prep list steps tick off the store's prep list (Prep & labels) for the run's date, optionally one station only.
  if(step.type==='prep-list'){const station=text(step.prepStation??'',60,'a station',true);if(station)result.prepStation=station;}
  if(step.type==='meat-rods'){result.meatPart=step.meatPart||'all';if(!Object.hasOwn(stepModel.meatParts,result.meatPart))fail('Choose what the meat rods step records.');}
  if(step.type==='datetime'){result.dateMode=step.dateMode||'datetime';if(!['date','time','datetime'].includes(result.dateMode))fail('Choose a date and time format.');}
  if(step.type==='signature'&&step.signatureMode!==undefined){result.signatureMode=step.signatureMode;if(!['typed','drawn','either'].includes(result.signatureMode))fail('Choose a signature format.');}
  // Optional step audiences: only these locations / permission levels see the step; omitted means everyone.
  for(const [key,max,label] of [['locationIds',500,'locations'],['roleIds',100,'permission levels']]){
   const value=step[key];if(value===undefined||value===null)continue;
   if(stepModel.isSection(step))fail('Sections cannot be limited. Limit the steps inside them instead.');
   if(!Array.isArray(value)||!value.length||value.length>max||value.some(id=>typeof id!=='string'||!id||id.length>80)||new Set(value).size!==value.length)fail('Choose at least one of the '+label+' for “'+result.title+'”, or show it to everyone.');
   result[key]=[...value];
  }
  // Optional linked Knowledge centre article (opened read-only from the step; access is checked when it opens).
  if(step.article!==undefined&&step.article!==null){const article=step.article;if(stepModel.isSection(result)||!article||typeof article!=='object'||!uuid(article.id))fail('Choose a Knowledge centre article for “'+result.title+'”.');result.article={id:article.id,title:text(article.title,200,'the article title')};}
  // Optional logic: pass rule, corrective action on fail and show-when rule (source must be an earlier step).
  if(step.passRule!==undefined&&step.passRule!==null){
   const rule=step.passRule;if(!stepLogic.canHaveRule(result)||!rule||typeof rule!=='object'||Array.isArray(rule))fail('Choose a valid pass rule for “'+result.title+'”.');
   if(result.type==='yes-no-na'){if(!['yes','no'].includes(rule.pass))fail('Choose which answer passes for “'+result.title+'”.');result.passRule={pass:rule.pass};}
   else if(result.type==='number'){const limits={};for(const key of ['min','max']){const value=rule[key]===undefined||rule[key]===''?null:rule[key];if(value!==null&&!stepModel.validNumber({...result,min:null,max:null},value))fail('Enter valid pass limits for “'+result.title+'”.');limits[key]=value;}if(limits.min===null&&limits.max===null)fail('Enter a lowest or highest passing value for “'+result.title+'”.');if(limits.min!==null&&limits.max!==null&&limits.min>limits.max)fail('The lowest passing value must not exceed the highest for “'+result.title+'”.');result.passRule=limits;}
   else{if(!Array.isArray(rule.options)||!rule.options.length||rule.options.length>100||new Set(rule.options).size!==rule.options.length||rule.options.some(value=>!result.options.includes(value)))fail('Choose the passing items for “'+result.title+'”.');result.passRule={options:[...rule.options]};}
  }
  if(step.failAction!==undefined&&step.failAction!==null){
   const action=step.failAction;if(!result.passRule||!action||typeof action!=='object'||typeof action.note!=='boolean'||typeof action.photo!=='boolean'||!action.note&&!action.photo)fail('Choose a note and/or photo for the corrective action on “'+result.title+'”.');
   result.failAction={note:action.note,photo:action.photo};
  }
  if(step.showWhen!==undefined&&step.showWhen!==null){
   const condition=step.showWhen,source=earlier.find(item=>item.id===condition?.stepId);
   if(!stepLogic.canHaveCondition(result)||!condition||typeof condition!=='object'||!source||!stepLogic.operators(source).includes(condition.operator))fail('Choose an earlier step and rule for when “'+result.title+'” shows.');
   const value={stepId:source.id,operator:condition.operator};
   if(['is','isNot'].includes(condition.operator)){if(!stepLogic.valueOptions(source).some(([option])=>option===condition.value))fail('Choose the answer that shows “'+result.title+'”.');value.value=condition.value;}
   if(['lt','gt'].includes(condition.operator)){if(!stepModel.validNumber({...source,min:null,max:null},condition.value))fail('Enter the number that shows “'+result.title+'”.');value.value=condition.value;}
   result.showWhen=value;
  }
  earlier.push(result);
  return result;
 });
 if(input.autoCollapse!==undefined&&typeof input.autoCollapse!=='boolean')fail('Choose whether completed steps collapse.');
 if(input.scoring!==undefined&&typeof input.scoring!=='boolean')fail('Choose whether this checklist is scored.');
 if(input.icon!==undefined&&input.icon!==null&&!categoryIcons.valid(input.icon))fail('Choose a checklist icon from the list.');
 return{title,description,active:input.active,locationIds:[...input.locationIds],schedule:{kind:s.kind,startDate,endDate,weekday:s.kind==='weekly'?s.weekday:null},steps,...(typeof input.autoCollapse==='boolean'?{autoCollapse:input.autoCollapse}:{}),...(typeof input.scoring==='boolean'?{scoring:input.scoring}:{}),...(input.icon!==undefined?{icon:input.icon}:{})};
}
// Optional per-step score points (one per button, in button order): numbers from -1000 to 1000 with up to two decimals.
function customPoints(step,count){
 if(step.points===undefined||step.points===null)return null;
 if(!Array.isArray(step.points)||step.points.length!==count||step.points.some(value=>typeof value!=='number'||!Number.isFinite(value)||Math.abs(value)>1000||Math.abs(value*100-Math.round(value*100))>1e-9))fail('Give each button a score from -1000 to 1000 (up to two decimal places) for “'+String(step.title||'a step').slice(0,200)+'”.');
 return step.points.map(value=>Math.round(value*100)/100);
}
function normalizeContent(input){
 const value=normalize({...input,locationIds:['content'],active:true,schedule:{kind:'manual',startDate:'2026-01-01'}});
 return{title:value.title,description:value.description,steps:value.steps,...(value.autoCollapse!==undefined?{autoCollapse:value.autoCollapse}:{}),...(value.scoring!==undefined?{scoring:value.scoring}:{}),...(value.icon!==undefined?{icon:value.icon}:{})};
}
function normalizeTradingHours(value){
 if(value===undefined||value===null)return null;
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!['start','until','due'].includes(key)))fail('Choose a valid trading-hour schedule.');
 const result={};for(const key of ['start','until','due']){const point=value[key];if(key==='due'&&(point===null||point===undefined)){result[key]=null;continue;}if(!point||typeof point!=='object'||Array.isArray(point)||Object.keys(point).some(key=>!['anchor','offsetMinutes'].includes(key))||!['opening','closing'].includes(point.anchor)||!Number.isInteger(point.offsetMinutes)||Math.abs(point.offsetMinutes)>1440)fail('Choose opening or closing with an offset of up to 1,440 minutes.');result[key]={anchor:point.anchor,offsetMinutes:point.offsetMinutes};}
 if(result.start.anchor===result.until.anchor&&result.until.offsetMinutes<=result.start.offsetMinutes)fail('The trading-hour end must follow its start.');
 return result;
}
function normalizePlanner(input){
 const title=text(input.title,160,'a planner name'),instructions=text(input.instructions??'',2000,'planner instructions',true);
 if(!uuid(input.templateId))fail('Choose a checklist from Checklist builder.');
 if(!Array.isArray(input.locationIds)||!input.locationIds.length||input.locationIds.length>500||input.locationIds.some(id=>typeof id!=='string')||new Set(input.locationIds).size!==input.locationIds.length)fail('Choose at least one location.');
 if(typeof input.active!=='boolean')fail('Choose whether the planner is active.');
 const s=input.schedule,frequencies=['hourly','daily','weekly','fortnightly','monthly','yearly'];if(!s||![...frequencies,'manual','once','unscheduled'].includes(s.kind))fail('Choose a planner schedule.');
 const modern=input.type!==undefined,type=input.type||plannerModel.type(input);if(!['recurring','on-demand','once','unscheduled'].includes(type)||type==='recurring'&&!frequencies.includes(s.kind)||type==='on-demand'&&s.kind!=='manual'||type==='once'&&s.kind!=='once'||type==='unscheduled'&&s.kind!=='unscheduled')fail('Choose a valid checklist type and repeat frequency.');
 const startDate=date(s.startDate),endDate=s.endDate?date(s.endDate):null;if(endDate&&endDate<startDate)fail('The end date must follow the start date.');
 const anchor=s.kind==='weekly'?(s.anchor||'calendar'):null;if(anchor&&!['calendar','start'].includes(anchor))fail('Choose a valid weekly start format.');
 const weekday=s.kind==='weekly'&&anchor==='calendar'?(s.weekday??7):null;if(weekday!==null&&(!Number.isInteger(weekday)||weekday<1||weekday>7))fail('Choose the weekly due day.');
 const days=['daily','hourly'].includes(s.kind)?(s.days??[1,2,3,4,5,6,7]):null;if(days&&(!Array.isArray(days)||!days.length||days.some(day=>!Number.isInteger(day)||day<1||day>7)||new Set(days).size!==days.length))fail('Choose at least one valid repeat day.');
 function time(key){const value=input[key]===undefined||input[key]===null||input[key]===''?null:input[key];if(value!==null&&(typeof value!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)))fail('Choose valid start, due and active times.');return value;}
 const dueTime=time('dueTime'),startTime=time('startTime'),activeFrom=time('activeFrom'),activeUntil=time('activeUntil'),tradingHours=normalizeTradingHours(input.tradingHours);
 if(tradingHours&&(dueTime||startTime||activeFrom||activeUntil))fail('Choose fixed times or trading hours for this planner.');
 if(activeUntil&&activeUntil===(activeFrom||startTime||'00:00'))fail('The active opening and closing times must be different. Leave them blank for all-day access.');
 const hourly=s.kind==='hourly';if(hourly&&(dueTime||tradingHours?.due))fail('Hourly checklists are due at the end of each hour. Leave the separate due time blank.');
 // Hourly checklists may be due part-way through each hour (minutes after the hour opens); omitted or 60 means the end of the hour.
 const hourlyDueMinutes=input.hourlyDueMinutes===undefined||input.hourlyDueMinutes===null?60:input.hourlyDueMinutes;if(!Number.isInteger(hourlyDueMinutes)||hourlyDueMinutes<1||hourlyDueMinutes>60||!hourly&&hourlyDueMinutes!==60)fail('Choose when each hourly checklist is due, from 1 to 60 minutes into the hour.');
 const reminderMinutes=input.reminderMinutes??0;if(!Number.isInteger(reminderMinutes)||reminderMinutes<0||reminderMinutes>(hourly?60:1440)||reminderMinutes&&!hourly&&!dueTime&&!tradingHours?.due)fail('Choose a due time and a reminder of up to 24 hours.');
 if(!modern&&s.kind==='manual'&&(dueTime||reminderMinutes))fail('Manual planners do not have a due time or reminder.');
 const dueAfterDays=input.dueAfterDays??(modern||hourly?0:undefined),maxDays={hourly:0,daily:1,weekly:7,fortnightly:14,monthly:31,yearly:366,manual:1,once:366,unscheduled:366}[s.kind];if(dueAfterDays!==undefined&&(!Number.isInteger(dueAfterDays)||dueAfterDays<0||dueAfterDays>maxDays))fail('Choose a due day within this checklist format.');
 if(startTime&&dueTime&&dueAfterDays===0&&dueTime<startTime)fail('Choose a later due time or a later due day.');
 const roleIds=input.roleIds??null;if(roleIds!==null&&(!Array.isArray(roleIds)||!roleIds.length||roleIds.length>100||roleIds.some(id=>typeof id!=='string'||!id||id.length>80)||new Set(roleIds).size!==roleIds.length))fail('Choose at least one permission level or allow all permission levels.');
 const priority=input.priority||'normal';if(!['normal','high','urgent'].includes(priority))fail('Choose a valid priority.');
 const frequency=s.frequency??(frequencies.includes(s.kind)?s.kind:'daily');if(!frequencies.includes(frequency))fail('Choose a valid repeat frequency.');
 if(input.allLocations!==undefined&&typeof input.allLocations!=='boolean')fail('Choose whether the planner covers every location.');
 return{title,templateId:input.templateId,...(input.allLocations?{allLocations:true}:{}),locationIds:[...input.locationIds],active:input.active,...(modern?{type}:{}),schedule:{kind:s.kind,startDate,endDate,weekday,...(anchor?{anchor}:{}),...(modern?{frequency}:{}),...(days?{days:[...days].sort()}: {})},dueTime,startTime,activeFrom,activeUntil,tradingHours,roleIds:roleIds===null?null:[...roleIds],...(dueAfterDays===undefined?{}:{dueAfterDays}),...(hourly&&hourlyDueMinutes!==60?{hourlyDueMinutes}:{}),reminderMinutes,priority,instructions};
}
function upgrade(state){
 state.planners||=[];
 if(!state.plannersVersion){for(const item of state.templates)if(item.locationIds?.length&&!state.planners.some(plan=>plan.id===item.id))state.planners.push({id:item.id,legacy:true,templateId:item.id,title:item.title,companyId:item.companyId,locationIds:[...item.locationIds],active:item.active,schedule:structuredClone(item.schedule),dueTime:null,reminderMinutes:0,priority:'normal',instructions:'',revision:1,requestId:'migrated:'+item.id,createdAt:item.createdAt,createdById:item.createdById,createdBy:item.createdBy,updatedAt:item.updatedAt,updatedBy:item.updatedBy});state.plannersVersion=1;}
 return state;
}
function createStore(dir,{locations,people=async()=>[],roleLevels=async()=>require('./permissions').defaults,now=Date.now,meatRecorded=null,prepDone=null}={}){
 const file=path.join(dir,'ops-management.json'),media=files.createStore(path.join(dir,'ops-management')),stamp=()=>new Date(now()).toISOString(),today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Australia/Melbourne',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now()));
 async function read(){try{return upgrade(JSON.parse(await fs.readFile(file,'utf8')));}catch(error){if(error.code!=='ENOENT')throw error;return{templates:[],planners:[],plannersVersion:1,runs:[],assets:[]};}}
 function mutate(change){const task=(queues.get(file)||Promise.resolve()).then(async()=>{const state=await read(),result=await change(state);await fs.mkdir(dir,{recursive:true});const temp=file+'.'+crypto.randomUUID()+'.tmp';try{await fs.writeFile(temp,JSON.stringify(state),{mode:0o600});await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true});}return result;});queues.set(file,task.catch(()=>{}));return task;}
 function need(actor,key='ops.view'){if(!can(actor,'ops.view')||!can(actor,key))fail('Your permission level does not allow this checklist action.',403);}
 async function access(actor){need(actor);return(await locations(actor)).filter(item=>(item.companyId||'default')===actor.companyId);}
 const company=(item,actor)=>item.companyId===actor.companyId;
 const audience=(plan,actor)=>!Array.isArray(plan?.roleIds)||plan.roleIds.includes(actor.role);
 const allowed=(run,actor,stores,state)=>company(run,actor)&&(!actor.kiosk||run.locationId===actor.locationId)&&stores.some(item=>item.id===run.locationId)&&audience(state.planners.find(plan=>plan.id===(run.plannerId||run.templateId)&&company(plan,actor))||run.snapshot.planner,actor);
 const levelOptions=async actor=>(await roleLevels(actor)).map(role=>({id:role.id,name:role.name,canView:(role.permissions||[]).includes('ops.view')}));
 // A step limited to locations or permission levels is hidden from, and not required for, everyone else.
 const stepApplies=(step,locationId,actor)=>(!Array.isArray(step.locationIds)||step.locationIds.includes(locationId))&&(!Array.isArray(step.roleIds)||step.roleIds.includes(actor.role));
 const visibleSteps=(steps,locationId,actor)=>steps.filter(step=>stepApplies(step,locationId,actor));
 const assignments=(state,template)=>[...new Set(state.planners.filter(plan=>!plan.retired&&plan.templateId===template.id&&plan.companyId===template.companyId).flatMap(plan=>plan.locationIds))];
 const editable=(template,actor,stores,state)=>can(actor,'ops.manage')&&company(template,actor)&&(can(actor,'locations.all')||!state.planners.some(plan=>!plan.retired&&plan.allLocations&&plan.templateId===template.id&&company(plan,actor)))&&assignments(state,template).every(id=>stores.some(item=>item.id===id));
 // Deleted checklists keep their tombstone for history; inactive ones stay editable but create no new work.
 const templateLive=item=>!item?.status||item.status==='active';
 const visibleTemplate=(state,item,actor,stores)=>item.status!=='deleted'&&company(item,actor)&&(can(actor,'ops.manage')&&(!assignments(state,item).length||assignments(state,item).some(id=>stores.some(store=>store.id===id)))||state.planners.some(plan=>!plan.retired&&plan.templateId===item.id&&company(plan,actor)&&audience(plan,actor)&&plan.locationIds.some(id=>stores.some(store=>store.id===id))));
 const editablePlan=(plan,actor,stores)=>can(actor,'ops.manage')&&company(plan,actor)&&(!plan.allLocations||can(actor,'locations.all'))&&plan.locationIds.every(id=>stores.some(store=>store.id===id));
 const runPlanner=run=>run.plannerId||run.templateId;
 // Only checklists whose current plan is Unscheduled can be included inside another checklist.
 const includable=(state,actor,id)=>state.templates.some(item=>item.id===id&&company(item,actor)&&item.status!=='deleted')&&state.planners.some(plan=>!plan.retired&&plan.templateId===id&&company(plan,actor)&&plannerModel.type(plan)==='unscheduled');
 // Included checklists expand into a heading and a copy of their current steps when work starts or is previewed.
 const expandSteps=(state,companyId,steps)=>stepModel.expand(steps,id=>{const item=state.templates.find(entry=>entry.id===id&&entry.companyId===companyId&&entry.status!=='deleted');return item?{title:item.title,steps:item.steps}:null;});
 // Plans for every current and future location cover each active company location, including ones added later.
 function spread(state,actor,stores){for(const plan of state.planners)if(plan.allLocations&&company(plan,actor)){const ids=new Set(plan.locationIds);for(const store of stores)ids.add(store.id);plan.locationIds=[...ids];}return state;}
 function findRun(state,actor,stores,id){const run=state.runs.find(item=>item.id===id&&allowed(item,actor,stores,state));if(!run)fail('Checklist record not found.',404);return run;}
 async function selectionOptions(actor,stores,run){
  const options={};let directory;
  for(const step of run.snapshot.steps.filter(step=>step.type==='selection')){
   if(step.source==='users'){
    directory||=await people();
    options[step.id]=directory.filter(person=>!person.invitation&&(person.locationIds||[person.locationId]).includes(run.locationId)).map(person=>({value:person.id,label:person.username}));
   }else if(step.source==='locations')options[step.id]=stores.map(store=>({value:store.id,label:store.name}));
   else options[step.id]=(step.options||[]).map(value=>({value,label:value}));
  }
  return options;
 }
 async function presentRun(state,actor,stores,run){
  const attached=new Set([...run.snapshot.steps.flatMap(step=>stepModel.assetIds(step,run.answers[step.id])),...Object.values(run.actions||{}).flatMap(action=>action?.photos||[])]),resources={};
  for(const asset of state.assets.filter(asset=>asset.runId===run.id&&(run.status==='draft'||attached.has(asset.id)))){
   const record=asset.name?asset:await media.info(asset.id);
   resources[asset.id]={id:asset.id,name:record.name,mime:record.mime,size:record.size,url:'/api/ops-management/media/'+asset.id};
  }
  const view=structuredClone(run),hidden=new Set(run.snapshot.steps.filter(step=>!stepApplies(step,run.locationId,actor)).map(step=>step.id));
  if(hidden.size){view.snapshot.steps=view.snapshot.steps.filter(step=>!hidden.has(step.id));for(const id of hidden){delete view.answers[id];if(view.stepActivity)delete view.stepActivity[id];if(view.selectionLabels)delete view.selectionLabels[id];if(view.actions)delete view.actions[id];if(view.notes)delete view.notes[id];}for(const asset of state.assets)if(asset.runId===run.id&&hidden.has(asset.stepId))delete resources[asset.id];}
  if(view.notes)view.notes=Object.fromEntries(Object.entries(view.notes).map(([key,value])=>[key,noteList(key,value)]));
  const options=await selectionOptions(actor,stores,run);for(const id of hidden)delete options[id];
  return{...view,selectionOptions:options,resources};
 }
 const summary=(run,actor)=>{const{answers,snapshot,stepActivity,requestId,actions,notes,...result}=run,steps=actor?visibleSteps(snapshot.steps,run.locationId,actor):snapshot.steps,logic=stepLogic.evaluate(steps,answers,actions||{});return{...result,title:snapshot.title,...(snapshot.icon?{icon:snapshot.icon}:{}),stepCount:logic.responses.length,answered:logic.answered,failed:logic.fails.length,...(snapshot.scoring?{score:stepLogic.score(steps,answers)}:{})};};
 async function list(actor,params={}){
  const stores=await access(actor),state=spread(await read(),actor,stores),day=date(params.date||today());if(day>today())fail('Choose today or an earlier date.');const whole=params.whole==='1'||params.whole===true,location=actor.kiosk?actor.locationId:params.location||'all';if(actor.kiosk&&params.location&&params.location!=='all'&&params.location!==actor.locationId)fail('This kiosk is assigned to another location.',403);if(location!=='all'&&!stores.some(item=>item.id===location))fail('Location access required.',403);const query=text(params.q||'',180,'a search',true).toLowerCase(),selected=stores.filter(item=>location==='all'||item.id===location);
  const templates=state.templates.filter(item=>visibleTemplate(state,item,actor,stores)).map(item=>({...item,locationIds:assignments(state,item).filter(id=>stores.some(store=>store.id===id)),locationCount:assignments(state,item).length,plannerCount:state.planners.filter(plan=>!plan.retired&&plan.templateId===item.id&&company(plan,actor)&&plan.locationIds.some(id=>stores.some(store=>store.id===id))).length,canManage:editable(item,actor,stores,state)}));
  const planners=state.planners.filter(plan=>!plan.retired&&company(plan,actor)&&state.templates.find(item=>item.id===plan.templateId)?.status!=='deleted'&&(can(actor,'ops.manage')||audience(plan,actor))&&plan.locationIds.some(id=>stores.some(store=>store.id===id))).map(plan=>({...plan,templateTitle:state.templates.find(item=>item.id===plan.templateId&&company(item,actor))?.title||'',locationCount:plan.locationIds.length,locationIds:plan.locationIds.filter(id=>stores.some(store=>store.id===id)),canManage:editablePlan(plan,actor,stores)&&state.planners.filter(other=>!other.retired&&other.templateId===plan.templateId&&company(other,actor)).every(other=>editablePlan(other,actor,stores))}));
  const expanded=new Map(),stepsOf=item=>{if(!expanded.has(item.id)){let value;try{value=expandSteps(state,item.companyId,item.steps);}catch{value=item.steps.filter(step=>!stepModel.isEmbed(step));}expanded.set(item.id,value);}return expanded.get(item.id);};
  const tasks=[];let nextChangeAt=plannerModel.deadline(shift(today(),1),'00:00');
  for(const plan of planners){
   const template=state.templates.find(item=>item.id===plan.templateId&&company(item,actor));if(!template||template.status==='deleted'||!audience(plan,actor)||query&&!(template.title+' '+plan.title).toLowerCase().includes(query))continue;
   const schedulePlan=templateLive(template)?plan:{...plan,active:false};
   for(const store of selected.filter(store=>plan.locationIds.includes(store.id))){
    const boundary=plannerModel.nextChange(schedulePlan,today(),now(),store.tradingHours);if(boundary&&boundary<nextChangeAt)nextChangeAt=boundary;
    let slot=plannerModel.occurrence(schedulePlan,day,now(),store.tradingHours);
    if(!slot&&plan.active){const saved=state.runs.findLast(run=>runPlanner(run)===plan.id&&run.locationId===store.id&&(day===today()||run.workDate===day)&&plannerModel.visible(run.activeWindow,now()));if(saved)slot={key:saved.periodKey,startDate:saved.workDate||day,endDate:saved.workDate||day,dueDate:saved.dueDate};}
    // Whole-day view (the Checklists page): an hourly checklist that hasn't opened yet shows its first hour as upcoming.
    if(!slot&&whole&&plan.active&&plan.schedule.kind==='hourly'&&day===today()){const base=plannerModel.period(schedulePlan,day),window=base&&plannerModel.activeWindow(schedulePlan,base,store.tradingHours);if(window&&window.allowed!==false&&Date.parse(window.opensAt)>now())slot={...base,key:day+'@'+window.opensAt,tradingDate:day,hourStartsAt:window.opensAt,hourEndsAt:new Date(Math.min(Date.parse(window.opensAt)+3600000,Date.parse(window.closesAt))).toISOString()};}
    const addTask=(slot,forcedRun)=>{
    const run=forcedRun||state.runs.findLast(run=>runPlanner(run)===plan.id&&run.locationId===store.id&&(slot.key===null?run.status==='draft':run.periodKey===slot.key)),storedPlan=run?.snapshot.planner?{...run.snapshot.planner,active:true,schedule:run.snapshot.planner.schedule||run.snapshot.schedule}:plan,storedSlot=run?plannerModel.period(storedPlan,run.workDate||slot.startDate)||slot:slot,activeWindow=run?.activeWindow||plannerModel.activeWindow(storedPlan,storedSlot,store.tradingHours);
    // Outside the whole-day view only open windows are listed. The whole-day view also keeps finished (closed) and not-yet-open (upcoming) ones on their day; neither can be started.
    let windowState='open';if(!plannerModel.visible(activeWindow,now())){if(!whole||activeWindow.allowed===false||!activeWindow.opensAt||!activeWindow.closesAt)return run;windowState=now()<Date.parse(activeWindow.opensAt)?'upcoming':'closed';}
    if(windowState==='open'&&activeWindow.closesAt<nextChangeAt)nextChangeAt=activeWindow.closesAt;if(windowState==='upcoming'&&activeWindow.opensAt<nextChangeAt)nextChangeAt=activeWindow.opensAt;
    const currentDue=plannerModel.due(plan,slot,store.tradingHours),dueDate=run?run.dueDate:currentDue.dueDate,dueAt=run?(run.dueAt!==undefined?run.dueAt:plannerModel.deadline(dueDate,run.snapshot.planner?.dueTime)):currentDue.dueAt,reminderMinutes=run?(run.snapshot.planner?.reminderMinutes||0):plan.reminderMinutes,dueTime=run?((run.snapshot.planner?.tradingHours||run.snapshot.schedule.kind==='hourly')&&dueAt?plannerModel.local(Date.parse(dueAt)).slice(11,16):run.snapshot.planner?.dueTime||null):currentDue.dueTime;
    tasks.push({plannerId:plan.id,plannerName:run?.plannerName||plan.title,templateId:template.id,title:run?.snapshot.title||template.title,icon:(run?run.snapshot.icon:template.icon)||null,locationId:store.id,locationName:store.name,type:plannerModel.type(plan),schedule:plan.schedule.kind,periodKey:slot.key,activeWindow,workDate:run?.workDate||slot.tradingDate||day,dueDate,dueAt,window:windowState,availability:{...activeWindow,allowed:windowState==='open',...(windowState==='upcoming'?{reason:'This checklist has not started yet.'}:windowState==='closed'?{reason:'This checklist is outside its active hours.'}:{})},startWindow:{plan:{schedule:{endDate:plan.schedule.endDate||null},startTime:plan.startTime||null,activeFrom:plan.activeFrom||null,activeUntil:plan.activeUntil||null,tradingHours:plan.tradingHours||null},slot,...(plan.tradingHours?{hours:store.tradingHours||[]}: {})},dueTime,reminderMinutes,priority:run?(run.snapshot.planner?.priority||'normal'):plan.priority,timing:run?.status==='completed'||windowState==='closed'?null:plannerModel.timing(dueAt,reminderMinutes,now()),...(windowState==='upcoming'&&!run?{preview:{description:template.description||'',instructions:plan.instructions||'',steps:stepTiming.resolveSteps(visibleSteps(stepsOf(template),store.id,actor),store.tradingHours,slot.tradingDate||day)}}:{}),quickStep:(()=>{const all=visibleSteps(run?run.snapshot.steps:stepsOf(template),store.id,actor),steps=all.filter(stepModel.responseStep);return steps.length===1&&steps[0].type==='check'&&!all.some(step=>step.showWhen||step.passRule)?{id:steps[0].id,title:steps[0].title}:null;})(),stepCount:stepLogic.evaluate(visibleSteps(run?run.snapshot.steps:stepsOf(template),store.id,actor),run?.answers||{}).responses.length,run:run?summary(run,actor):null});return run;};
    const used=slot?addTask(slot):null;
    // Whole-day view: every later hour of an hourly checklist today shows as upcoming (Show upcoming), up to its active finish.
    if(whole&&plan.active&&plan.schedule.kind==='hourly'&&day===today()&&slot?.hourEndsAt){const base=plannerModel.period(schedulePlan,day),window=base&&plannerModel.activeWindow(schedulePlan,base,store.tradingHours),closes=window?.closesAt?Date.parse(window.closesAt):NaN,prefix=String(slot.key||day).split('@')[0];if(window&&window.allowed!==false&&Number.isFinite(closes))for(let start=Date.parse(slot.hourEndsAt),count=0;start<closes&&count<48;start+=3600000,count++){if(start<=now())continue;const opens=new Date(start).toISOString();addTask({...base,key:prefix+'@'+opens,tradingDate:slot.tradingDate||day,hourStartsAt:opens,hourEndsAt:new Date(Math.min(start+3600000,closes)).toISOString()});}}
    // Whole-day view: completed or started runs from this day stay listed after their window ends (earlier hours, finished on-demand runs).
    if(whole)for(const extra of state.runs.filter(item=>runPlanner(item)===plan.id&&item.locationId===store.id&&item.workDate===day&&item!==used&&(item.status==='completed'||item.status==='draft')&&!tasks.some(task=>task.run?.id===item.id)))addTask({key:extra.periodKey??null,startDate:extra.workDate,endDate:extra.workDate,dueDate:extra.dueDate},extra);
   }
  }
  const priority={urgent:0,high:1,normal:2};tasks.sort((a,b)=>(priority[a.priority]-priority[b.priority])||(a.dueAt||'z').localeCompare(b.dueAt||'z')||a.title.localeCompare(b.title));
  const history=state.runs.filter(run=>allowed(run,actor,selected,state)&&(!query||(run.snapshot.title+' '+(run.plannerName||'')).toLowerCase().includes(query))).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||b.id.localeCompare(a.id)),page=Math.max(1,Math.min(Number(params.page)||1,Math.max(1,Math.ceil(history.length/25))));if(!Number.isInteger(page))fail('Choose a valid page.');
  return{companyName:actor.companyName,today:today(),date:day,now:stamp(),nextChangeAt,pins:(state.pins||[]).filter(item=>item.companyId===actor.companyId&&planners.some(plan=>plan.id===item.plannerId)).map(item=>item.plannerId),locations:stores,permissionLevels:can(actor,'ops.manage')?await levelOptions(actor):[],templates,planners,tasks,runs:history.slice((page-1)*25,page*25).map(item=>summary(item,actor)),page,pages:Math.max(1,Math.ceil(history.length/25)),total:history.length,canManage:can(actor,'ops.manage'),canComplete:can(actor,'ops.complete'),stepTypes:Object.keys(stepModel.kinds)};
 }
 // Read-only run facts for checklist extras (issues, reviews, logs, trends and printing): runs the actor may open,
 // with only the steps (and answers) they can see.
 async function runFacts(actor,{from,to,ids,locationId}={}){
  const stores=await access(actor),state=spread(await read(),actor,stores),day=run=>run.workDate||plannerModel.local(Date.parse(run.createdAt)).slice(0,10);
  return state.runs.filter(run=>allowed(run,actor,stores,state)&&(!ids||ids.includes(run.id))&&(!locationId||run.locationId===locationId)&&(!from||day(run)>=from)&&(!to||day(run)<=to)).map(run=>{
   const steps=visibleSteps(run.snapshot.steps,run.locationId,actor),keep=new Set(steps.map(step=>step.id)),pick=value=>Object.fromEntries(Object.entries(value||{}).filter(([key])=>keep.has(key)));
   return{id:run.id,plannerId:runPlanner(run),templateId:run.templateId||null,title:run.snapshot.title,plannerName:run.plannerName||'',locationId:run.locationId,locationName:stores.find(store=>store.id===run.locationId)?.name||'',workDate:day(run),status:run.status,createdAt:run.createdAt,createdBy:run.createdBy||'',createdById:run.createdById||null,completedAt:run.completedAt||null,completedBy:run.completedBy||'',completedById:run.completedById||null,steps,answers:pick(run.answers),actions:pick(run.actions),notes:Object.fromEntries(Object.entries(pick(run.notes)).map(([key,value])=>[key,noteList(key,value)])),selectionLabels:pick(run.selectionLabels),stepActivity:pick(run.stepActivity),scoring:Boolean(run.snapshot.scoring)};
  });
 }
 // Step facts for reports: done/not done, when, by whom and timed-section timing. Never answer values.
 function reportSteps(list,run,locationId,actor,current){
  const timing=run?stepTiming.evaluate(run):{byStep:{},sections:[]},windows=new Map(timing.sections.map(item=>[item.id,item.window])),mine=visibleSteps(list,locationId,actor),visible=new Set(mine.map(step=>step.id)),off=stepLogic.hidden(mine,run?.answers||{}),result=[];let section=null;
  for(const step of list){
   if(stepModel.isSection(step)){section=step.type==='timed-section'?{id:step.id,title:stepTiming.sectionTitle(step),timed:true,window:windows.get(step.id)||null,startTime:step.startTime||null,endTime:step.endTime||null}:{id:step.id,title:step.title||'Section',timed:false};continue;}
   if(!stepModel.responseStep(step)||!visible.has(step.id)||off.has(step.id))continue;
   const done=!!run&&stepModel.answered(step,run.answers?.[step.id]),activity=run?.stepActivity?.[step.id];let state=null;
   if(section?.timed){state=run?(timing.byStep[step.id]?.state||'pending'):'pending';if(state==='pending'&&section.window&&Date.parse(section.window.end)<current)state='missed';}
   result.push({id:step.id,title:step.title||'Checklist step',type:step.type,sectionId:section?.id||null,sectionTitle:section?.title||'',timed:!!section?.timed,startTime:section?.timed?section.startTime:null,endTime:section?.timed?section.endTime:null,done,completedAt:done&&activity?.completedAt||null,completedBy:done&&activity?.completedBy||'',timing:state,ruled:Boolean(step.passRule),outcome:done?stepLogic.outcome(step,run.answers?.[step.id]):null,actionDone:done&&stepLogic.outcome(step,run.answers?.[step.id])==='fail'&&step.failAction?!stepLogic.actionMissing(step,run.answers[step.id],run.actions?.[step.id]).length:null});
  }
  return result;
 }
 async function report(actor,{start,end,locationId}){
  const stores=await access(actor),selected=stores.filter(store=>store.id===locationId);
  if(!selected.length||actor.kiosk&&locationId!==actor.locationId)fail('Location access required.',403);
  date(start);date(end);const state=spread(await read(),actor,stores),rows=[],current=now();
  for(const run of state.runs.filter(run=>run.locationId===locationId&&allowed(run,actor,selected,state))){
   const workDate=run.workDate||plannerModel.local(Date.parse(run.createdAt)).slice(0,10);
   if(workDate<start||workDate>end)continue;
   const item=summary(run),dueAt=run.dueAt!==undefined?run.dueAt:plannerModel.deadline(run.dueDate,run.snapshot.planner?.dueTime);
   rows.push({id:run.id,templateId:run.templateId||null,steps:reportSteps(run.snapshot.steps||[],{...run,workDate},run.locationId,actor,current),title:item.title,plannerName:run.plannerName||'',workDate,dueDate:run.dueDate,dueAt,status:run.status==='completed'?'completed':dueAt&&Date.parse(dueAt)<current?'overdue':'in-progress',answered:item.answered,stepCount:item.stepCount,percent:run.status==='completed'?100:Math.round(item.answered/Math.max(1,item.stepCount)*100),startedAt:run.createdAt,completedAt:run.completedAt,completedBy:run.completedBy||'',updatedBy:run.updatedBy||run.createdBy||'',...(item.score?{score:item.score}:{}),kind:'saved'});
  }
  if(start<=today()&&end>=today()){
   const dashboard=await list(actor,{date:today(),location:locationId});
   for(const task of dashboard.tasks.filter(task=>!task.run&&task.type!=='on-demand'&&task.availability.opensAt<=stamp()&&(!task.workDate||task.workDate>=start&&task.workDate<=end)))rows.push({id:task.plannerId+'|'+locationId+'|'+(task.periodKey||task.workDate||today()),templateId:task.templateId,steps:reportSteps(state.templates.find(item=>item.id===task.templateId)?.steps||[],null,locationId,actor,current).map(step=>step.timed&&step.endTime&&step.startTime?{...step,timing:(()=>{const window=stepTiming.windowFor({workDate:task.workDate||today()},{startTime:step.startTime,endTime:step.endTime});return window&&Date.parse(window.end)<current?'missed':'pending';})()}:step),title:task.title,plannerName:task.plannerName,workDate:task.workDate||today(),dueDate:task.dueDate,dueAt:task.dueAt,status:task.dueAt&&Date.parse(task.dueAt)<current?'overdue':'not-started',answered:0,stepCount:task.stepCount,percent:0,startedAt:null,completedAt:null,completedBy:'',updatedBy:'',kind:'scheduled'});
  }
  return{rows};
 }
 // Read-only staff activity: completed steps and checklists, limited to runs and steps this actor may see.
 async function activity(actor,{start,end,locationId}){
  const stores=await access(actor),selected=stores.filter(store=>store.id===locationId);
  if(!selected.length||actor.kiosk&&locationId!==actor.locationId)fail('Location access required.',403);
  date(start);date(end);const state=spread(await read(),actor,stores),events=[],inside=value=>{const day=plannerModel.local(Date.parse(value)).slice(0,10);return day>=start&&day<=end;};
  for(const run of state.runs.filter(run=>run.locationId===locationId&&allowed(run,actor,selected,state))){
   const title=summary(run).title;
   for(const step of visibleSteps(run.snapshot.steps||[],run.locationId,actor)){if(!stepModel.responseStep(step))continue;const item=run.stepActivity?.[step.id];if(item?.completedAt&&inside(item.completedAt))events.push({at:item.completedAt,userId:item.completedById||null,userName:item.completedBy||'',type:'checklist-step',title:step.title||'Checklist step',detail:title});}
   if(run.status==='completed'&&run.completedAt&&inside(run.completedAt))events.push({at:run.completedAt,userId:run.completedById||null,userName:run.completedBy||'',type:'checklist-complete',title:'Completed checklist: '+title,detail:run.plannerName&&run.plannerName!==title?run.plannerName:''});
  }
  return events;
 }
 function templateResult(state,item,actor,stores){const ids=assignments(state,item);return{...item,locationIds:ids.filter(id=>stores.some(store=>store.id===id)),locationCount:ids.length,canManage:editable(item,actor,stores,state)};}
 async function saveTemplate(actor,input,id){
  need(actor,'ops.manage');const stores=await access(actor);return mutate(async state=>{spread(state,actor,stores);
   const previous=id?state.templates.find(item=>item.id===id&&company(item,actor)&&item.status!=='deleted'):null;if(id&&!previous)fail('Checklist not found.',404);
   if(previous&&!editable(previous,actor,stores,state))fail('You need access to every assigned location to edit this checklist.',403);
   if(previous&&input?.revision!==previous.revision)fail('This checklist changed. Reload before saving.',409);
   const contentOnly=input?.contentOnly===true,value=contentOnly?normalizeContent(input):normalize(input||{});
   if(!contentOnly&&value.locationIds.some(id=>!stores.some(store=>store.id===id)))fail('Choose locations you can access in this company.',403);
   if(value.steps.some(step=>step.roleIds)){const levels=await levelOptions(actor);for(const step of value.steps)if(step.roleIds?.some(id=>!levels.some(level=>level.id===id)&&!previous?.steps?.find(old=>old.id===step.id)?.roleIds?.includes(id)))fail('Choose permission levels in this company for “'+step.title+'”.',403);}
   for(const step of value.steps)if(step.locationIds?.some(id=>!stores.some(store=>store.id===id)&&!previous?.steps?.find(old=>old.id===step.id)?.locationIds?.includes(id)))fail('Choose locations you can access for “'+step.title+'”.',403);
   for(const step of value.steps)if(step.type==='checklist'&&!previous?.steps?.some(old=>old.id===step.id&&old.checklistId===step.checklistId)&&(step.checklistId===previous?.id||!includable(state,actor,step.checklistId)))fail('Choose an unscheduled checklist in this company to include in “'+step.title+'”.');
   if(!previous&&!uuid(input.requestId))fail('Invalid request reference.');
   const duplicate=!previous&&state.templates.find(item=>item.requestId===input.requestId);
   if(duplicate){if(!company(duplicate,actor)||duplicate.createdById!==actor.id||JSON.stringify(contentOnly?normalizeContent(duplicate):normalize(duplicate))!==JSON.stringify(value))fail('This request reference was already used.',409);return templateResult(state,duplicate,actor,stores);}
   const saved={...previous,...value,contentOnly,id:previous?.id||crypto.randomUUID(),companyId:actor.companyId,requestId:previous?.requestId||input.requestId,revision:(previous?.revision||0)+1,createdAt:previous?.createdAt||stamp(),createdById:previous?.createdById||actor.id,createdBy:previous?.createdBy||actor.username,updatedAt:stamp(),updatedBy:actor.username};
   if(previous)state.templates.splice(state.templates.indexOf(previous),1,saved);else state.templates.push(saved);
   // Compatibility for older clients. The builder itself never edits location or scheduling data.
   if(!contentOnly){if(!can(actor,'ops.planners'))fail('Checklist planner permission required.',403);if(state.planners.some(plan=>!plan.retired&&plan.templateId===saved.id&&plan.id!==saved.id))fail('This checklist already has a planner. Edit it through Plans.',409);const old=state.planners.find(plan=>plan.id===saved.id&&plan.legacy);const plan={...old,id:saved.id,legacy:true,templateId:saved.id,companyId:saved.companyId,title:old?.title||saved.title,locationIds:value.locationIds,active:value.active,schedule:value.schedule,dueTime:old?.dueTime||null,reminderMinutes:old?.reminderMinutes||0,priority:old?.priority||'normal',instructions:old?.instructions||'',revision:(old?.revision||0)+1,requestId:old?.requestId||'migrated:'+saved.id,createdAt:old?.createdAt||saved.createdAt,createdById:old?.createdById||saved.createdById,createdBy:old?.createdBy||saved.createdBy,updatedAt:stamp(),updatedBy:actor.username};if(old)state.planners.splice(state.planners.indexOf(old),1,plan);else state.planners.push(plan);}
   return templateResult(state,saved,actor,stores);
  });
 }
 // Pinned checklists are shared by the whole company: managers pin a plan and it sits at the top of everyone's Checklists page.
 async function setPin(actor,input){
  need(actor,'ops.manage');if(!input||typeof input!=='object'||typeof input.plannerId!=='string'||typeof input.pinned!=='boolean')fail('Choose a checklist to pin or unpin.');const stores=await access(actor);
  return mutate(state=>{spread(state,actor,stores);
   const plan=state.planners.find(item=>item.id===input.plannerId&&!item.retired&&company(item,actor)&&item.locationIds.some(id=>stores.some(store=>store.id===id)));if(!plan)fail('Checklist not found.',404);
   state.pins=(state.pins||[]).filter(item=>!(item.companyId===actor.companyId&&item.plannerId===plan.id));
   if(input.pinned){if(state.pins.filter(item=>item.companyId===actor.companyId).length>=100)fail('Up to 100 checklists can be pinned.');state.pins.push({companyId:actor.companyId,plannerId:plan.id,pinnedAt:stamp(),pinnedById:actor.id||null,pinnedBy:actor.username||actor.name||''});}
   return{pins:state.pins.filter(item=>item.companyId===actor.companyId).map(item=>item.plannerId)};
  });
 }
 async function setTemplateStatus(actor,id,input){
  need(actor,'ops.manage');const stores=await access(actor);return mutate(state=>{spread(state,actor,stores);
   const template=state.templates.find(item=>item.id===id&&company(item,actor)&&item.status!=='deleted');if(!template)fail('Checklist not found.',404);
   if(!editable(template,actor,stores,state))fail('You need access to every assigned location to change this checklist.',403);
   if(!input||typeof input!=='object'||!['active','inactive','deleted'].includes(input.status))fail('Choose active, inactive or delete.');
   if(input.revision!==template.revision)fail('This checklist changed. Reload before changing it.',409);
   const from=template.status||'active';if(from===input.status)return templateResult(state,template,actor,stores);
   const at=stamp();Object.assign(template,{status:input.status,revision:template.revision+1,updatedAt:at,updatedBy:actor.username,statusHistory:[...(template.statusHistory||[]),{from,to:input.status,at,by:actor.username,userId:actor.id}]});
   if(input.status==='deleted')Object.assign(template,{deletedAt:at,deletedBy:actor.username,deletedById:actor.id});
   return input.status==='deleted'?{id:template.id,status:'deleted',revision:template.revision}:templateResult(state,template,actor,stores);
  });
 }
 async function savePlanner(actor,input,id){
  need(actor,'ops.planners');const stores=await access(actor);return mutate(async state=>{spread(state,actor,stores);
   const previous=id?state.planners.find(plan=>plan.id===id&&company(plan,actor)):null;if(id&&!previous)fail('Planner not found.',404);if(previous?.retired)fail('This planner was replaced. Open the checklist’s current Plans.',409);
   if(previous&&!editablePlan(previous,actor,stores))fail('You need access to every assigned location to edit this planner.',403);
   const everywhere=input?.allLocations===undefined?previous?.allLocations===true:input.allLocations===true;if(everywhere&&!can(actor,'locations.all')&&!(previous?.allLocations&&input?.allLocations===undefined))fail('You need access to every location to use this checklist at every current and future location.',403);
   const value=normalizePlanner({...input,...(everywhere?{allLocations:true,locationIds:[...new Set([...(input?.allLocations===undefined&&Array.isArray(input?.locationIds)?input.locationIds:[]),...stores.map(store=>store.id)])]}:typeof input?.allLocations!=="boolean"?{}:{allLocations:false}),...(input?.tradingHours===undefined&&previous?.tradingHours?{tradingHours:previous.tradingHours}:{}),...(input?.hourlyDueMinutes===undefined&&previous?.hourlyDueMinutes&&input?.schedule?.kind==='hourly'?{hourlyDueMinutes:previous.hourlyDueMinutes}:{})}),levels=await levelOptions(actor);if(value.roleIds?.some(id=>!levels.some(role=>role.id===id)&&!previous?.roleIds?.includes(id)))fail('Choose permission levels in this company.',403);const template=state.templates.find(item=>item.id===value.templateId&&visibleTemplate(state,item,actor,stores));if(!template)fail('Checklist not found in this company.',404);
   if(value.locationIds.some(id=>!stores.some(store=>store.id===id)))fail('Choose locations you can access in this company.',403);
   if(previous&&previous.templateId!==value.templateId&&state.runs.some(run=>runPlanner(run)===id))fail('This planner has checklist records. Create a new planner to use another checklist.');
   if(!previous&&!uuid(input.requestId))fail('Invalid request reference.');
   const duplicate=!previous&&state.planners.find(plan=>plan.requestId===input.requestId);if(duplicate){if(duplicate.retired)fail('This planner was replaced. Open the checklist’s current Plans.',409);if(!company(duplicate,actor)||duplicate.createdById!==actor.id||JSON.stringify(normalizePlanner(duplicate))!==JSON.stringify(value))fail('This request reference was already used.',409);return{...duplicate,canManage:true};}
   if(state.planners.some(plan=>!plan.retired&&plan.templateId===value.templateId&&company(plan,actor)&&plan.id!==previous?.id))fail('Each checklist has one planner. Open its existing Plans, or choose which existing planner to keep.',409);
   const fingerprint=crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
   if(input.updateRequestId!==undefined){if(!previous||!uuid(input.updateRequestId))fail('Invalid planner update reference.');const prior=(state.plannerUpdates||[]).find(entry=>entry.requestId===input.updateRequestId);if(prior){if(prior.actorId!==actor.id||prior.companyId!==actor.companyId||prior.locationId!==actor.locationId||prior.plannerId!==previous.id||prior.fingerprint!==fingerprint||prior.revision!==previous.revision)fail('This planner update reference was already used or the planner has changed.',409);return{...previous,canManage:true};}}
   if(previous&&input?.revision!==previous.revision)fail('This planner changed. Reload before saving.',409);
   const saved={...value,id:previous?.id||crypto.randomUUID(),legacy:previous?.legacy||false,companyId:actor.companyId,requestId:previous?.requestId||input.requestId,revision:(previous?.revision||0)+1,createdAt:previous?.createdAt||stamp(),createdById:previous?.createdById||actor.id,createdBy:previous?.createdBy||actor.username,updatedAt:stamp(),updatedBy:actor.username};
   if(previous)state.planners.splice(state.planners.indexOf(previous),1,saved);else state.planners.push(saved);if(input.updateRequestId)(state.plannerUpdates||=[]).push({requestId:input.updateRequestId,actorId:actor.id,companyId:actor.companyId,locationId:actor.locationId,plannerId:saved.id,fingerprint,revision:saved.revision,at:stamp()});return{...saved,canManage:true};
  });
 }
 async function keepPlanner(actor,id,input){
  need(actor,'ops.planners');if(!uuid(id)||!input||!uuid(input.requestId)||!Array.isArray(input.planners)||!input.planners.length||input.planners.length>100)fail('Reload Plans before choosing the planner to keep.');const selected=input.planners.map(item=>{if(!item||!uuid(item.id)||!Number.isInteger(item.revision)||item.revision<1)fail('Reload Plans before continuing.');return{id:item.id,revision:item.revision};}).sort((a,b)=>a.id.localeCompare(b.id));if(new Set(selected.map(item=>item.id)).size!==selected.length||!selected.some(item=>item.id===id))fail('Choose a valid planner to keep.');const fingerprint=JSON.stringify([id,selected]),stores=await access(actor);
  return mutate(state=>{spread(state,actor,stores);const plan=state.planners.find(item=>item.id===id&&company(item,actor)),template=plan&&state.templates.find(item=>item.id===plan.templateId&&company(item,actor));if(!plan||!template)fail('Planner not found.',404);const prior=(state.plannerConsolidations||[]).find(entry=>entry.requestId===input.requestId);if(prior){if(prior.actorId!==actor.id||prior.companyId!==actor.companyId||prior.locationId!==actor.locationId||prior.fingerprint!==fingerprint||plan.retired||plan.revision!==prior.revision||!editablePlan(plan,actor,stores))fail('This planner selection changed. Reload Plans.',409);return{...plan,canManage:true};}
   const current=state.planners.filter(item=>!item.retired&&item.templateId===template.id&&company(item,actor));if(plan.retired||!editable(template,actor,stores,state)||current.some(item=>!editablePlan(item,actor,stores)))fail('You need access to every assigned location to choose the checklist’s planner.',403);if(JSON.stringify(current.map(item=>({id:item.id,revision:item.revision})).sort((a,b)=>a.id.localeCompare(b.id)))!==JSON.stringify(selected))fail('These planners changed. Reload Plans before choosing one.',409);
   const at=stamp();for(const item of current)if(item.id!==id)Object.assign(item,{retired:true,active:false,replacementPlannerId:id,retiredAt:at,retiredById:actor.id,retiredBy:actor.username,revision:item.revision+1});plan.schedule={...plan.schedule,endDate:null};plan.revision++;plan.updatedAt=at;plan.updatedBy=actor.username;(state.plannerConsolidations||=[]).push({requestId:input.requestId,actorId:actor.id,companyId:actor.companyId,locationId:actor.locationId,fingerprint,plannerId:id,revision:plan.revision,at});return{...plan,canManage:true};
  });
 }
 async function start(actor,input){need(actor,'ops.complete');if(actor.kiosk&&input.locationId!==actor.locationId)fail('Checklist not found.',404);const stores=await access(actor);return mutate(async state=>{spread(state,actor,stores);
  const available=state.planners.filter(plan=>!plan.retired&&plan.templateId===input?.templateId&&company(plan,actor)&&plan.locationIds.includes(input.locationId));
  const plan=input?.plannerId?state.planners.find(plan=>plan.id===input.plannerId&&company(plan,actor)):available.find(plan=>plan.legacy)||available.length===1&&available[0];
  const template=plan&&state.templates.find(item=>item.id===plan.templateId&&company(item,actor));
  if(!plan||!template||template.status==='deleted'&&!state.runs.some(item=>runPlanner(item)===plan.id&&item.locationId===input.locationId&&item.status!=='completed')||!audience(plan,actor)||input.templateId&&input.templateId!==template.id||!plan.locationIds.includes(input.locationId)||!stores.some(item=>item.id===input.locationId))fail('Checklist not found for this location.',404);
  const day=date(input.date||today());if(day>today())fail('Future checklists cannot be started yet.');const store=stores.find(item=>item.id===input.locationId);if(!uuid(input.requestId))fail('Invalid request reference.');
  const duplicate=state.runs.find(item=>item.requestId===input.requestId);if(duplicate){if(!allowed(duplicate,actor,stores,state)||runPlanner(duplicate)!==plan.id||duplicate.templateId!==template.id||duplicate.locationId!==input.locationId||input.periodKey!==undefined&&input.periodKey!==duplicate.periodKey)fail('This request reference was already used.',409);return presentRun(state,actor,stores,duplicate);}
  if(plan.retired)fail('This planner was replaced. Refresh Active to use the current plan.',409);
  const slot=plannerModel.occurrence(plan,day,now(),store.tradingHours)||(plan.tradingHours&&plan.schedule.kind!=='hourly'?period(plan,day):null);if(!slot)fail('This checklist is not scheduled for this date.');
  if(input.periodKey!==undefined&&input.periodKey!==slot.key)fail('This checklist occurrence has ended. Refresh Active and open its current occurrence.',409);
  const existing=slot.key!==null&&state.runs.find(item=>runPlanner(item)===plan.id&&item.locationId===input.locationId&&item.periodKey===slot.key);if(existing)return presentRun(state,actor,stores,existing);
  if(!templateLive(template))fail(template.status==='deleted'?'This checklist was deleted.':'This checklist is inactive. Make it active in Checklist builder to start it.',409);
  const availability=plannerModel.availability(plan,slot,now(),store.tradingHours);if(!availability.allowed)fail(availability.reason);
  const plannerSnapshot={id:plan.id,title:plan.title,schedule:structuredClone(plan.schedule),dueTime:plan.dueTime,reminderMinutes:plan.reminderMinutes,priority:plan.priority,instructions:plan.instructions,type:plannerModel.type(plan),startTime:plan.startTime||null,activeFrom:plan.activeFrom||null,activeUntil:plan.activeUntil||null,roleIds:plan.roleIds||null,dueAfterDays:plan.dueAfterDays??null,...(plan.hourlyDueMinutes?{hourlyDueMinutes:plan.hourlyDueMinutes}:{}),tradingHours:structuredClone(plan.tradingHours||null)};
  const due=plannerModel.due(plan,slot,store.tradingHours);
  const run={id:crypto.randomUUID(),requestId:input.requestId,templateId:template.id,templateRevision:template.revision,plannerId:plan.id,plannerRevision:plan.revision,plannerName:plan.title,companyId:actor.companyId,locationId:input.locationId,locationName:stores.find(item=>item.id===input.locationId).name,periodKey:slot.key,workDate:slot.tradingDate||(plan.schedule.kind==='daily'?slot.startDate:day),dueDate:due.dueDate,dueAt:due.dueAt,activeWindow:{opensAt:availability.opensAt,closesAt:availability.closesAt},snapshot:{title:template.title,description:template.description,...(template.icon?{icon:template.icon}:{}),steps:stepTiming.resolveSteps(expandSteps(state,template.companyId,template.steps),stores.find(item=>item.id===input.locationId)?.tradingHours,slot.tradingDate||(plan.schedule.kind==='daily'?slot.startDate:day)),...(template.autoCollapse?{autoCollapse:true}:{}),...(template.scoring?{scoring:true}:{}),schedule:structuredClone(plan.schedule),planner:plannerSnapshot},answers:{},stepActivity:{},status:'draft',revision:1,createdAt:stamp(),createdBy:actor.username,updatedAt:stamp(),updatedBy:actor.username,completedAt:null,completedBy:null};state.runs.push(run);return presentRun(state,actor,stores,run);
 });}
 async function get(actor,id){const stores=await access(actor);const state=spread(await read(),actor,stores);return presentRun(state,actor,stores,findRun(state,actor,stores,id));}
 async function answers(state,run,input,complete,actor,stores){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!run.snapshot.steps.some(step=>step.id===key&&stepModel.responseStep(step)&&stepApplies(step,run.locationId,actor))))fail('Choose valid checklist answers.');
  const result={},labels={},choices=await selectionOptions(actor,stores,run);
  for(const step of run.snapshot.steps){
   if(!stepModel.responseStep(step))continue;
   if(!stepApplies(step,run.locationId,actor)){if(run.answers[step.id]!==undefined)result[step.id]=run.answers[step.id];if(run.selectionLabels?.[step.id])labels[step.id]=run.selectionLabels[step.id];continue;}
   let value=input[step.id];const missing=value===undefined||value===null||value===''||Array.isArray(value)&&!value.length;
   if(missing)continue;
   if(['text','textarea'].includes(step.type)){
    value=text(value,step.type==='textarea'?5000:500,'an answer',true);if(!value)continue;
   }
   if(step.type==='signature'){
    if(typeof value==='string'){
     if(step.signatureMode==='drawn')fail('Draw a signature for '+step.title+'.');
     value=text(value,500,'a signature',true);if(!value)continue;
    }else{
     if(!value||typeof value!=='object'||Array.isArray(value)||!['drawn','either'].includes(step.signatureMode)||!state.assets.some(asset=>asset.id===value.assetId&&asset.runId===run.id&&asset.stepId===step.id&&asset.kind==='signature'))fail('Add a valid signature for '+step.title+'.');
     value={name:text(value.name,500,'the signer’s name'),assetId:value.assetId};
    }
   }
   if(step.type==='check'&&typeof value!=='boolean')fail('Choose a valid checkbox answer.');
   if(step.type==='number'&&!stepModel.validNumber(step,value))fail('Enter a number matching the format and limits for '+step.title+'.');
   if(step.type==='yes-no-na'&&!['yes','no','na'].includes(value))fail('Choose Yes, No or N/A for '+step.title+'.');
   if(step.type==='buttons'&&(typeof value!=='string'||!(step.options||[]).includes(value)))fail('Choose one of the buttons for '+step.title+'.');
   // A meat rods step is done only once the store's meat rods for the run's date are actually recorded (checked when it changes).
   if(step.type==='prep-list'){if(value!=='done')fail('Tick off the prep list for '+step.title+'.');if(run.answers[step.id]!=='done'){if(!prepDone||!await prepDone(actor,run.locationId,run.workDate||today(),step.prepStation||''))fail('Tick off every prep item for '+step.title+' first.',409);}}
   if(step.type==='meat-rods'){if(value!=='done')fail('Record the meat rods for '+step.title+'.');if(run.answers[step.id]!=='done'){if(!meatRecorded||!await meatRecorded(actor,run.locationId,run.workDate||today(),step.meatPart||'all'))fail('Enter every meat rod amount for '+step.title+' first.',409);}}
   if(step.type==='yesno'&&!['yes','no'].includes(value)||step.type==='choice'&&!step.options.includes(value))fail('Choose an answer for '+step.title+'.');
   if(step.type==='multiple'&&(!Array.isArray(value)||value.length>100||new Set(value).size!==value.length||value.some(item=>!step.options.includes(item))))fail('Choose valid answers for '+step.title+'.');
   if(step.type==='selection'){
    const ids=step.multiple?value:[value],previous=Array.isArray(run.answers[step.id])?run.answers[step.id]:[run.answers[step.id]];
    if(!Array.isArray(ids)||ids.length>100||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'))fail('Choose valid selections for '+step.title+'.');
    labels[step.id]={};
    for(const id of ids){const option=choices[step.id].find(option=>option.value===id),saved=previous.includes(id)&&run.selectionLabels?.[step.id]?.[id];if(!option&&!saved)fail('Choose a selection you can access for '+step.title+'.',403);labels[step.id][id]=option?.label||saved;}
   }
   if(step.type==='date'||step.type==='datetime'&&step.dateMode==='date')date(value);
   if(step.type==='time'||step.type==='datetime'&&step.dateMode==='time'){if(typeof value!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))fail('Enter a valid time.');}
   if(step.type==='datetime'&&step.dateMode==='datetime'){
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(value))fail('Enter a valid date and time.');date(value.slice(0,10));
   }
   if(step.type==='photo'&&(typeof value!=='string'||!state.assets.some(asset=>asset.id===value&&asset.runId===run.id&&asset.stepId===step.id)))fail('Upload a photo for this step.');
   if(['media','file'].includes(step.type)&&(!Array.isArray(value)||value.length>step.maxFiles||new Set(value).size!==value.length||value.some(id=>typeof id!=='string'||!state.assets.some(asset=>asset.id===id&&asset.runId===run.id&&asset.stepId===step.id&&asset.kind===step.type))))fail('Upload valid files for '+step.title+'.');
   result[step.id]=value;
  }
  // Steps hidden by show-when rules (for this person) are not required; answers already saved stay unchanged.
  const mine=visibleSteps(run.snapshot.steps,run.locationId,actor),logic=stepLogic.evaluate(mine,result,{});
  if(complete)for(const step of logic.responses)if(step.required&&!stepModel.answered(step,result[step.id]))fail('Complete the required step: '+step.title);
  return{values:result,labels,hidden:logic.hidden,mine};
 }
 // Corrective actions for failed answers: a note and/or photos, kept separately from answers.
 function actions(state,run,input,values,hiddenIds,mine,complete,actor){
  if(input!==undefined&&(input===null||typeof input!=='object'||Array.isArray(input)))fail('Choose valid corrective actions.');
  const result={},given=input||{},allowed=new Map(mine.filter(step=>step.failAction).map(step=>[step.id,step]));
  for(const key of Object.keys(given))if(!allowed.has(key))fail('Choose valid corrective actions.');
  // Keep actions on steps this person can't see.
  for(const [key,saved] of Object.entries(run.actions||{}))if(!mine.some(step=>step.id===key))result[key]=saved;
  for(const [key,step] of allowed){
   const value=input===undefined?run.actions?.[key]:given[key];if(value===undefined||value===null)continue;
   if(typeof value!=='object'||Array.isArray(value))fail('Choose a valid corrective action for '+step.title+'.');
   const note=value.note===undefined||value.note===null?'':text(value.note,1000,'a corrective note',true),photos=value.photos===undefined?[]:value.photos;
   if(!Array.isArray(photos)||photos.length>5||new Set(photos).size!==photos.length||photos.some(id=>typeof id!=='string'||!state.assets.some(asset=>asset.id===id&&asset.runId===run.id&&asset.stepId===step.id&&asset.kind==='action')))fail('Upload valid corrective photos for '+step.title+'.');
   if(note||photos.length)result[key]={...(note?{note}:{}),...(photos.length?{photos:[...photos]}:{})};
  }
  if(complete)for(const step of mine){if(hiddenIds.has(step.id))continue;const gaps=stepLogic.actionMissing(step,values[step.id],result[step.id]);if(gaps.length)fail('Add '+(gaps.length>1?'a note and photo':'a '+gaps[0])+' explaining the corrective action for '+step.title+'.');}
  return result;
 }
 // Staff notes on response steps: a list per step, kept separately from answers, with who/when recorded on the server.
 // Each save sends a step's whole list; omitted steps keep their notes, notes on steps this person can't see are kept,
 // and only the author or a checklist manager may edit or delete a note. Older single notes read as a one-item list.
 const noteList=(stepId,value)=>Array.isArray(value)?value:value&&typeof value.note==='string'?[{id:'note-'+stepId,...value}]:[];
 function stepNotes(run,input,mine,actor,at){
  const saved=run.notes||{};if(input===undefined)return Object.keys(saved).length?saved:undefined;
  if(input===null||typeof input!=='object'||Array.isArray(input))fail('Enter valid step notes.');
  const allowed=new Map(mine.filter(stepModel.responseStep).map(step=>[step.id,step]));
  for(const key of Object.keys(input))if(!allowed.has(key))fail('Enter valid step notes.');
  const mayChange=note=>note.byId===actor.id||can(actor,'ops.manage'),result={};
  for(const [key,value] of Object.entries(saved))if(!allowed.has(key)||input[key]===undefined){const list=noteList(key,value);if(list.length)result[key]=list;}
  for(const [key,step] of allowed){
   const value=input[key];if(value===undefined)continue;const previous=noteList(key,saved[key]),given=value===null?[]:value;
   if(!Array.isArray(given)||given.length>20)fail('Each step can have up to 20 notes ('+step.title+').');
   const ids=new Set(),list=[];
   for(const item of given){
    if(!item||typeof item!=='object'||typeof item.id!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(item.id)||ids.has(item.id))fail('Enter valid step notes.');ids.add(item.id);
    if(typeof item.note!=='string'||item.note.length>1000)fail('Notes can be up to 1000 characters ('+step.title+').');
    const note=item.note.trim();if(!note)fail('Enter a note or delete it ('+step.title+').');
    const before=previous.find(entry=>entry.id===item.id);
    if(!before){list.push({id:item.id,note,by:actor.username,byId:actor.id,at});continue;}
    if(before.note===note){list.push(before);continue;}
    if(!mayChange(before))fail('Only the person who wrote a note or a checklist manager can edit it.',403);
    list.push({...before,note,editedAt:at,editedBy:actor.username});
   }
   for(const before of previous)if(!ids.has(before.id)&&!mayChange(before))fail('Only the person who wrote a note or a checklist manager can delete it.',403);
   if(list.length)result[key]=list;
  }
  return Object.keys(result).length?result:undefined;
 }
 function recordStepActivity(run,values,actor,at){
  const activity={...run.stepActivity};
  for(const step of run.snapshot.steps){
   if(!stepModel.responseStep(step))continue;
   const before=run.answers[step.id],after=values[step.id],wasDone=stepModel.answered(step,before),done=stepModel.answered(step,after);
   if(JSON.stringify(before)===JSON.stringify(after)||!wasDone&&!done)continue;
   const previous=activity[step.id]||{};
   activity[step.id]={...previous,firstRecordedAt:previous.firstRecordedAt||(done?at:null),completedAt:done?at:null,completedById:done?actor.id:null,completedBy:done?actor.username:null,updatedAt:at,updatedById:actor.id,updatedBy:actor.username,lastCompletedAt:done?at:previous.completedAt||previous.lastCompletedAt||null,clearedAt:done?null:at};
  }
  return activity;
 }
 async function saveRun(actor,id,input){
  need(actor,'ops.complete');const stores=await access(actor);
  return mutate(async state=>{spread(state,actor,stores);
   const run=findRun(state,actor,stores,id);
   if(run.status==='completed')fail('Completed checklists cannot be changed.',409);
   if(input?.revision!==run.revision)fail('Someone updated this checklist. Reload before saving.',409);
   if(typeof input.complete!=='boolean')fail('Choose a draft or completed checklist.');
   const saved=await answers(state,run,input.answers,input.complete,actor,stores),savedActions=actions(state,run,input.actions,saved.values,saved.hidden,saved.mine,input.complete,actor);run.stepActivity=recordStepActivity(run,saved.values,actor,stamp());run.answers=saved.values;run.selectionLabels=saved.labels;if(Object.keys(savedActions).length||run.actions)run.actions=savedActions;{const notes=stepNotes(run,input.notes,saved.mine,actor,stamp());if(notes)run.notes=notes;else delete run.notes;}
   run.revision++;run.updatedAt=stamp();run.updatedBy=actor.username;
   if(input.complete){run.status='completed';run.completedAt=stamp();run.completedBy=actor.username;run.completedById=actor.id;}
   return presentRun(state,actor,stores,run);
  });
 }
 async function upload(actor,id,input){
  need(actor,'ops.complete');const stores=await access(actor);
  return mutate(async state=>{spread(state,actor,stores);
   const run=findRun(state,actor,stores,id);
   if(run.status!=='draft')fail('Completed checklists cannot be changed.',409);
   if(typeof input?.name!=='string')fail('Choose a supported file.');
   const step=run.snapshot.steps.find(step=>step.id===input?.stepId&&stepApplies(step,run.locationId,actor)),mime=files.formats[path.extname(input?.name||'').toLowerCase()],category=mime?files.category(mime):null,forAction=input?.purpose==='action';
   if(forAction){if(!step?.failAction?.photo)fail('Choose a step that asks for a corrective photo.');if(category!=='image')fail('Choose a photo for the corrective action.');const saved=await media.save(actor,input);state.assets.push({...saved,runId:id,stepId:step.id,kind:'action'});return{...saved,url:'/api/ops-management/media/'+saved.id};}
   if(!step||!['photo','media','file','signature'].includes(step.type))fail('Choose a file submission step.');
   if(step.type==='photo'&&category!=='image'||step.type==='media'&&(!['image','video'].includes(category)||step.mediaKind==='photo'&&category!=='image'||step.mediaKind==='video'&&category!=='video'))fail('Choose a photo or video matching this step.');
   if(step.type==='signature'&&(!['drawn','either'].includes(step.signatureMode)||mime!=='image/png'))fail('Choose a drawn signature step.');
   const saved=await media.save(actor,input);state.assets.push({...saved,runId:id,stepId:step.id,kind:step.type});
   return{...saved,url:'/api/ops-management/media/'+saved.id};
  });
 }
 async function download(actor,id){
  const stores=await access(actor),state=spread(await read(),actor,stores),asset=state.assets.find(item=>item.id===id);
  if(!asset)fail('File not found.',404);
  const run=findRun(state,actor,stores,asset.runId),assetStep=run.snapshot.steps.find(step=>step.id===asset.stepId);if(assetStep&&!stepApplies(assetStep,run.locationId,actor))fail('File not found.',404);const attached=run.snapshot.steps.some(step=>stepModel.assetIds(step,run.answers[step.id]).includes(id))||Object.values(run.actions||{}).some(action=>action?.photos?.includes(id));
  if(run.status==='completed'&&!attached)fail('File not found.',404);
  return{record:await media.info(id),bytes:await media.bytes(id)};
 }
 return{runFacts,list,report,saveTemplate,setTemplateStatus,setPin,savePlanner,keepPlanner,start,get,saveRun,upload,download,activity};
}
async function route({req,res,url,params,session,store,body,json,fail}){
 if(url!=='/api/ops-management'&&!url.startsWith('/api/ops-management/'))return false;if(!session)fail('Sign-in required.',401);if(req.method!=='GET'&&req.headers['x-csrf-token']!==session.csrf)fail('Invalid session token. Sign in again.',403);
 if(url==='/api/ops-management'&&req.method==='GET'){json(200,await store.list(session,Object.fromEntries(params)));return true;}
 if(url==='/api/ops-management/templates'&&req.method==='POST'){json(201,await store.saveTemplate(session,await body(req,250000)));return true;}
 const templateStatus=url.match(/^\/api\/ops-management\/templates\/([a-f0-9-]{36})\/status$/i);if(templateStatus&&req.method==='PUT'){json(200,await store.setTemplateStatus(session,templateStatus[1],await body(req,10000)));return true;}
 const template=url.match(/^\/api\/ops-management\/templates\/([a-f0-9-]{36})$/i);if(template&&req.method==='PUT'){json(200,await store.saveTemplate(session,await body(req,250000),template[1]));return true;}
 if(url==='/api/ops-management/pins'&&req.method==='PUT'){json(200,await store.setPin(session,await body(req,5000)));return true;}
 if(url==='/api/ops-management/planners'&&req.method==='POST'){json(201,await store.savePlanner(session,await body(req,30000)));return true;}
 const keep=url.match(/^\/api\/ops-management\/planners\/([a-f0-9-]{36})\/keep$/i);if(keep&&req.method==='POST'){json(200,await store.keepPlanner(session,keep[1],await body(req,30000)));return true;}
 const planner=url.match(/^\/api\/ops-management\/planners\/([a-f0-9-]{36})$/i);if(planner&&req.method==='PUT'){json(200,await store.savePlanner(session,await body(req,30000),planner[1]));return true;}
 if(url==='/api/ops-management/runs'&&req.method==='POST'){json(201,await store.start(session,await body(req)));return true;}
 const run=url.match(/^\/api\/ops-management\/runs\/([a-f0-9-]{36})(\/media)?$/i);if(run){if(run[2]&&req.method==='POST')json(201,await store.upload(session,run[1],await body(req,35000000)));else if(!run[2]&&req.method==='GET')json(200,await store.get(session,run[1]));else if(!run[2]&&req.method==='PUT')json(200,await store.saveRun(session,run[1],await body(req,600000)));else fail('Unsupported checklist action.',405);return true;}
 const media=url.match(/^\/api\/ops-management\/media\/([a-f0-9-]{36})$/i);
 if(media&&req.method==='GET'){
  const result=await store.download(session,media[1]),inline=/^(image|video|audio)\//.test(result.record.mime),headers={'Content-Type':result.record.mime,'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store','Content-Security-Policy':"default-src 'none'; sandbox",'Content-Disposition':(inline?'inline':'attachment')+"; filename*=UTF-8''"+encodeURIComponent(result.record.name).replace(/'/g,'%27'),'Accept-Ranges':'bytes'};
  let start=0,end=result.bytes.length-1;
  if(req.headers.range){
   const match=req.headers.range.match(/^bytes=(\d*)-(\d*)$/);
   if(!match||!match[1]&&!match[2])fail('Invalid file range.',416);
   if(!match[1])start=Math.max(0,result.bytes.length-Number(match[2]));else{start=Number(match[1]);if(match[2])end=Math.min(end,Number(match[2]));}
   if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>end||start>=result.bytes.length)fail('Invalid file range.',416);
   headers['Content-Range']='bytes '+start+'-'+end+'/'+result.bytes.length;
  }
  headers['Content-Length']=end-start+1;res.writeHead(req.headers.range?206:200,headers);res.end(result.bytes.subarray(start,end+1));return true;
 }
 fail('Checklist action not found.',404);
}
module.exports={createStore,route,normalize,normalizeContent,normalizePlanner,period,types};
