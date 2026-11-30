const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const priceModel=require('./public/invoice-price-model');
const bundleZip=require('./invoice-bundle-zip'),transferReceipts=require('./transfer-receipts'),transferEffects=require('./stock-transfer-effects');
const {currentWeek}=require('./sales'),{shift}=require('./stock-usage');
const maximumFileBytes=10000000,maximumPreviewBytes=1000000,queues=new Map();
const validId=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
function fail(message,status=400){const error=Error(message);error.status=status;throw error;}
function folder(dir,session){if(!/^[a-zA-Z0-9-]{1,100}$/.test(session?.locationId||''))fail('Choose an accessible location.',403);return path.join(dir,'invoices',session.locationId);}
function day(value){return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&value>='1900-01-01'&&value<='9998-12-31'&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;}
function week(value){if(!day(value)||new Date(value+'T00:00:00Z').getUTCDay()!==1)fail('Choose a Monday-starting invoice bundle.');return value;}
function fields(input){
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Enter invoice details.');const result={weekStart:week(input.weekStart)};
 for(const [key,max] of [['supplier',120],['invoiceNumber',80],['notes',1000]]){if(typeof input[key]!=='string'||input[key].length>max)fail('Enter valid invoice details.');result[key]=input[key].trim();}
 if(input.invoiceDate!==null&&!day(input.invoiceDate))fail('Choose a valid invoice date, or leave it blank.');result.invoiceDate=input.invoiceDate;
 for(const key of ['subtotalCents','taxCents','totalCents']){const value=input[key];if(value!==null&&(!Number.isSafeInteger(value)||value<0||value>7000000000))fail('Enter non-negative invoice amounts with up to two decimal places.');result[key]=value;}
 if(input.priceSupplierId!==undefined){if(input.priceSupplierId!==null&&(typeof input.priceSupplierId!=='string'||!/^[-a-zA-Z0-9_]{1,100}$/.test(input.priceSupplierId)))fail('Choose a valid stock supplier.');result.priceSupplierId=input.priceSupplierId;}
 if(input.priceLines!==undefined){try{result.priceLines=priceModel.lines(input.priceLines);}catch(error){fail(error.message);}}
 return result;
}
function recognition(input,previous){
 if(input.intelligence===undefined)return{};
 if(previous&&input.intelligence?.requestId===previous.intelligence?.requestId&&input.ocrText===undefined&&input.originalOcrText===undefined)return{};
 if(!input.intelligence||!validId(input.intelligence.requestId)||typeof input.ocrText!=='string'||!input.ocrText.trim()||input.ocrText.length>200000||typeof input.originalOcrText!=='string'||input.originalOcrText.length>200000)fail('Choose a reviewed intelligence transcription.');
 return{ocrText:input.ocrText,originalOcrText:previous?.originalOcrText??previous?.ocrText??input.originalOcrText,intelligence:{requestId:input.intelligence.requestId}};
}
function decode(data,maximum){if(typeof data!=='string'||!data.length||data.length>Math.ceil(maximum/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))fail('Choose a valid invoice file.');const bytes=Buffer.from(data,'base64');if(!bytes.length||bytes.length>maximum||bytes.toString('base64')!==data)fail('Choose an invoice up to 10 MB.');return bytes;}
function source(input){
 if(typeof input?.name!=='string'||!input.name.trim()||input.name.length>200||/[\\/\x00-\x1f\x7f]/.test(input.name))fail('Choose a valid invoice filename.');const bytes=decode(input.data,maximumFileBytes),mime=input.mime;
 const valid=mime==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):mime==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:mime==='image/webp'?bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP':mime==='application/pdf'?bytes.subarray(0,5).toString()==='%PDF-':false;
 if(!valid)fail('Choose a JPEG, PNG, WebP or PDF invoice.');return {bytes,name:input.name.trim(),mime,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),size:bytes.length};
}
function preview(data){if(data===null||data===undefined)return null;const bytes=decode(data,maximumPreviewBytes);if(bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)fail('Invalid invoice preview.');return bytes;}
const summary=record=>{const {ocrText,originalOcrText,fingerprint,priceLines,...rest}=record;return{...rest,lineCount:priceLines?.length||0};};
async function read(dir,session,id){if(!validId(id))fail('Invoice not found.',404);try{return JSON.parse(await fs.readFile(path.join(folder(dir,session),id,'record.json'),'utf8'));}catch(error){if(error.code==='ENOENT')fail('Invoice not found.',404);throw error;}}
async function records(dir,session){let entries;try{entries=await fs.readdir(folder(dir,session),{withFileTypes:true});}catch(error){if(error.code==='ENOENT')return [];throw error;}const result=[];for(let i=0;i<entries.length;i+=16)result.push(...await Promise.all(entries.slice(i,i+16).filter(entry=>entry.isDirectory()&&validId(entry.name)).map(entry=>read(dir,session,entry.name).catch(error=>{if(error.status===404)return null;throw error;}))));return result.filter(Boolean);}
// Received stock transfers file a receipt in both stores' bundles (display and download only; never in invoice totals).
// Hidden when the network has switched transfers off.
async function receiptsFor(dir,session,selectedWeek){if((session.disabledFeatureKeys||[]).includes('transfers.view'))return[];return transferReceipts.list(await transferEffects.read(dir),session,{weekStart:selectedWeek||undefined});}
async function list(dir,session,selectedWeek,{transferReceipts:withReceipts=false}={}){if(selectedWeek)week(selectedWeek);const saved=(await records(dir,session)).filter(row=>!selectedWeek||row.weekStart===selectedWeek),groups=new Map(),group=weekStart=>{if(!groups.has(weekStart))groups.set(weekStart,{weekStart,weekEnd:shift(weekStart,6),invoices:[],totalCents:0,missingTotals:0,...(withReceipts?{transferReceipts:[]}:{})});return groups.get(weekStart);};if(withReceipts)for(const receipt of await receiptsFor(dir,session,selectedWeek))group(receipt.weekStart).transferReceipts.push(receipt);for(const record of saved){group(record.weekStart);const bundle=groups.get(record.weekStart);bundle.invoices.push(summary(record));bundle.totalCents+=record.totalCents??0;if(record.totalCents===null)bundle.missingTotals++;}return {bundles:[...groups.values()].sort((a,b)=>b.weekStart.localeCompare(a.weekStart)).map(bundle=>({...bundle,count:bundle.invoices.length,invoices:bundle.invoices.sort((a,b)=>b.createdAt.localeCompare(a.createdAt))})),currentWeek:currentWeek(),timeZone:'Australia/Melbourne'};}
async function serialized(dir,session,work){const key=folder(dir,session),operation=(queues.get(key)||Promise.resolve()).then(work),settled=operation.catch(()=>{});queues.set(key,settled);try{return await operation;}finally{if(queues.get(key)===settled)queues.delete(key);}}
async function create(dir,session,input){
 const values={...fields(input),...recognition(input)},file=source(input.source),thumbnail=preview(input.preview),id=input.id;if(!validId(id))fail('Start a new invoice scan before saving.');
 if(typeof input.ocrText!=='string'||input.ocrText.length>200000||input.pages!==null&&(!Number.isInteger(input.pages)||input.pages<1||input.pages>20)||input.confidence!==null&&(typeof input.confidence!=='number'||!Number.isFinite(input.confidence)||input.confidence<0||input.confidence>100))fail('Invalid invoice scan.');
 const fingerprint=crypto.createHash('sha256').update(JSON.stringify([values,file.sha256,input.ocrText,input.pages,input.confidence])).digest('hex');
 return serialized(dir,session,async()=>{
  const saved=await records(dir,session),sameId=saved.find(record=>record.id===id);if(sameId){if(sameId.fingerprint===fingerprint)return {...summary(sameId),alreadySaved:true};fail('This invoice has already been saved. Reopen it to edit.',409);}
  const duplicate=saved.find(record=>record.source.sha256===file.sha256);if(duplicate)fail('This file is already saved in the week of '+duplicate.weekStart+'.',409);
  const record={id,...values,source:{name:file.name,mime:file.mime,size:file.size,sha256:file.sha256},hasPreview:Boolean(thumbnail),ocrText:input.ocrText,pages:input.pages,confidence:input.confidence,revision:1,locationId:session.locationId,companyId:session.companyId,createdAt:new Date().toISOString(),createdBy:session.username,updatedAt:new Date().toISOString(),fingerprint},directory=folder(dir,session),temporary=path.join(directory,'.'+id+'-'+crypto.randomUUID());
  await fs.mkdir(temporary,{recursive:true,mode:0o700});try{await fs.writeFile(path.join(temporary,'source.bin'),file.bytes,{mode:0o600});if(thumbnail)await fs.writeFile(path.join(temporary,'preview.jpg'),thumbnail,{mode:0o600});await fs.writeFile(path.join(temporary,'record.json'),JSON.stringify(record),{mode:0o600});await fs.rename(temporary,path.join(directory,id));}finally{await fs.rm(temporary,{recursive:true,force:true});}return {...summary(record),alreadySaved:false};
 });
}
async function update(dir,session,id,input){const values=fields(input);if(!Number.isSafeInteger(input.revision)||input.revision<1)fail('Reload the invoice before editing.');return serialized(dir,session,async()=>{const previous=await read(dir,session,id);if(previous.revision!==input.revision)fail('This invoice changed in another tab. Reopen it before saving.',409);const record={...previous,...values,...recognition(input,previous),revision:previous.revision+1,updatedBy:session.username,updatedAt:new Date().toISOString()},target=path.join(folder(dir,session),id,'record.json'),temporary=target+'.'+crypto.randomUUID()+'.tmp';try{await fs.writeFile(temporary,JSON.stringify(record),{mode:0o600});await fs.rename(temporary,target);}finally{await fs.rm(temporary,{force:true});}return summary(record);});}
async function remove(dir,session,id,revision){return serialized(dir,session,async()=>{const record=await read(dir,session,id);if(record.revision!==revision)fail('This invoice changed. Reopen it before deleting.',409);const target=path.join(folder(dir,session),id),temporary=target+'.deleted-'+crypto.randomUUID();await fs.rename(target,temporary);await fs.rm(temporary,{recursive:true,force:true});return {removed:true};});}
async function asset(dir,session,id,kind){const record=await read(dir,session,id);if(kind==='preview'&&!record.hasPreview)fail('Preview not found.',404);return {data:await fs.readFile(path.join(folder(dir,session),id,kind==='preview'?'preview.jpg':'source.bin')),mime:kind==='preview'?'image/jpeg':record.source.mime,name:record.source.name};}
async function bundle(dir,session,selectedWeek){
 week(selectedWeek);
 return serialized(dir,session,async()=>{
  const saved=(await records(dir,session)).filter(row=>row.weekStart===selectedWeek).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.id.localeCompare(b.id)),transfers=await transferEffects.read(dir),receipts=(await receiptsFor(dir,session,selectedWeek)).map(receipt=>({receipt,data:transferReceipts.document(transfers.find(record=>record.id===receipt.id),session)})).filter(row=>row.data);if(!saved.length&&!receipts.length)fail('No invoices or transfer receipts are saved in this weekly bundle.',404);if(saved.length+receipts.length>=0xffff)fail('This bundle has too many files for one ZIP.');
  const handles=[],files=[];let closing;const close=()=>closing||=(async()=>{await Promise.allSettled(handles.map(handle=>handle.close()));})();
  try{
   // Pin immutable originals while holding the native location queue. A later
   // invoice move or deletion cannot remove a file from this download snapshot.
   for(const record of saved){if(!validId(record.id))fail('An invoice original is unavailable. Refresh the bundle.',409);const handle=await fs.open(path.join(folder(dir,session),record.id,'source.bin'),'r');handles.push(handle);const stat=await handle.stat();if(!stat.isFile()||stat.size!==record.source.size||stat.size>maximumFileBytes)fail('An invoice original is unavailable. Refresh the bundle.',409);files.push({record,handle,size:stat.size});}
   // Transfer receipts are generated PDFs added after the invoice originals.
   for(const {receipt,data} of receipts)files.push({record:{createdAt:receipt.receivedAt,receiptName:transferReceipts.filename(receipt)},data,size:data.length});
   const archive=bundleZip.plan(files);return{name:'invoices-'+bundleZip.label(session.locationName||session.locationId)+'-'+selectedWeek+'.zip',size:archive.size,count:files.length,close,async *chunks(){try{yield* bundleZip.chunks(archive.entries);}finally{await close();}}};
  }catch(error){await close();if(error.code==='ENOENT')fail('An invoice original is missing. Refresh the bundle and try again.',409);throw error;}
 });
}
async function withRecord(dir,session,id,revision,work){return serialized(dir,session,async()=>{const record=await read(dir,session,id);if(record.revision!==revision)fail('This invoice changed. Reopen it before confirming prices.',409);return work(record);});}
async function search(dir,session,terms){if(!require('./permissions').can(session,'invoices.view'))fail('Invoice viewing permission required.',403);return(await records(dir,session)).map(row=>({id:'invoice:'+row.id,type:'Invoices',title:[row.supplier,row.invoiceNumber].filter(Boolean).join(' · ')||row.source.name,text:[row.invoiceDate,row.weekStart,row.source.name,row.notes,row.ocrText].filter(Boolean).join(' '),url:'/home?invoice='+row.id})).filter(doc=>require('./global-search').matches(doc.title+' '+doc.text,terms));}
// One transfer receipt PDF for the session's store (received transfers involving this location only).
async function transferReceipt(dir,session,transferId){if((session.disabledFeatureKeys||[]).includes('transfers.view'))fail('Transfer receipt not found.',404);const record=(await transferEffects.read(dir)).find(row=>row.id===transferId),data=record&&transferReceipts.document(record,session);if(!data)fail('Transfer receipt not found.',404);const receipt=transferReceipts.list([record],session)[0];return{data,name:transferReceipts.filename(receipt),mime:'application/pdf'};}
module.exports={transferReceipt,search,validId,withRecord,list,create,update,remove,read,asset,bundle,day,week,maximumFileBytes,maximumPreviewBytes};
