// Transfer receipts: one PDF per received stock transfer for each of the two stores, filed in the weekly invoice
// bundle of the week its cost belongs to (the same week Net transfers uses, so a Sunday transfer joins the next
// Monday's bundle like other transfer costs). Receipts are worked out from the saved transfer record on every read,
// so date corrections and cancellations are always reflected and nothing extra is stored. They never add to invoice
// totals: transfer costs already reach Cost of goods through Net transfers.
const effects=require('./stock-transfer-effects'),orderCosts=require('./order-cost-period'),par=require('./par-levels'),pdf=require('./simple-pdf');
const money=cents=>(cents<0?'-':'')+'$'+(Math.abs(cents)/100).toLocaleString('en-AU',{minimumFractionDigits:2,maximumFractionDigits:2});
const qty=value=>Number(value).toLocaleString('en-AU',{maximumFractionDigits:3});
const dayText=value=>value?new Intl.DateTimeFormat('en-AU',{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(value+'T12:00:00Z')):'';
const timeText=value=>value&&Number.isFinite(Date.parse(value))?new Intl.DateTimeFormat('en-AU',{weekday:'short',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true,timeZone:'Australia/Melbourne'}).format(new Date(value)):'';
const shift=(date,days)=>new Date(Date.parse(date+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
const number=record=>'TR-'+String(record.id).replace(/-/g,'').slice(0,8).toUpperCase();
// The date (and Monday-starting week) a received transfer's cost is counted in, for both stores.
function costDates(record){const at=effects.backdatedAt(record)||record.receivedAt;return orderCosts.dates({createdAt:at},par.calendar(par.defaultTimeZone));}
function direction(record,session){return record.from?.id===session.locationId?'out':record.to?.id===session.locationId?'in':null;}
// Receipt summaries for the session's location (optionally one bundle week), newest first.
function list(records,session,{weekStart}={}){
 const result=[];for(const record of records||[]){
  if(record?.status!=='received'||!Array.isArray(record.items))continue;const side=direction(record,session);if(!side)continue;
  const dates=costDates(record);if(!dates||weekStart&&dates.costWeekStart!==weekStart)continue;
  const other=side==='out'?record.to:record.from,total=record.moveCosts?record.totalCents:null;
  result.push({id:record.id,number:number(record),direction:side,weekStart:dates.costWeekStart,date:dates.costDate,transferDate:record.transferDate||effects.melbourneDay(record.createdAt),counterpart:{name:other?.name||'',companyName:other?.companyName||''},itemCount:record.items.length,moveCosts:Boolean(record.moveCosts),totalCents:total===null?null:side==='out'?-total:total,receivedAt:record.receivedAt});
 }
 return result.sort((a,b)=>b.date.localeCompare(a.date)||b.receivedAt.localeCompare(a.receivedAt)||a.id.localeCompare(b.id));
}
// File name used in bundles and downloads.
function filename(receipt){return 'Transfer '+(receipt.direction==='out'?'to ':'from ')+(receipt.counterpart.name||'another store')+' '+receipt.number+'.pdf';}
// The receipt PDF for one received transfer, as seen by the session's store.
function document(record,session){
 const side=direction(record,session);if(record?.status!=='received'||!side)return null;
 const dates=costDates(record),out=side==='out',doc=pdf.create(),w=doc.width,store=out?record.from:record.to,other=out?record.to:record.from;
 doc.row([{text:'Stock transfer receipt',bold:true,size:18},{text:number(record),x:w-160,w:160,align:'right',size:12,bold:true}],{size:18,gap:6});
 doc.text(out?'Transfer out — stock sent from this store':'Transfer in — stock received by this store',{size:11,colour:'0.25 0.3 0.35'});
 doc.rule();
 const line=(label,value)=>{if(value)doc.row([{text:label,w:120,colour:'0.35 0.35 0.35'},{text:value,x:125,w:w-125}],{size:10,gap:4});};
 line('This store',[store?.name,store?.companyName].filter(Boolean).join(' · '));
 line('From',[record.from?.name,record.from?.companyName].filter(Boolean).join(' · '));
 line('To',[record.to?.name,record.to?.companyName].filter(Boolean).join(' · '));
 line('Transfer date',dayText(record.transferDate||effects.melbourneDay(record.createdAt)));
 line('Sent',[timeText(record.createdAt),record.createdBy?.name?'by '+record.createdBy.name:''].filter(Boolean).join(' '));
 line('Received',[timeText(record.receivedAt),record.receivedBy?.name?'by '+record.receivedBy.name:''].filter(Boolean).join(' '));
 if(dates)line('Invoice bundle','Week of '+dayText(dates.costWeekStart)+' – '+dayText(shift(dates.costWeekStart,6)));
 doc.space(6);
 const cols=[{text:'Item',w:200},{text:'SKU',x:205,w:70},{text:'Unit',x:280,w:80},{text:'Qty',x:362,w:40,align:'right'},{text:'Unit cost',x:405,w:50,align:'right'},{text:'Total',x:458,w:w-458,align:'right'}];
 doc.row(cols.map(c=>({...c,bold:true,colour:'0.2 0.2 0.2'})),{size:9,gap:2});doc.rule({gap:3,grey:0.6});
 for(const item of record.items){
  const product=(out?item.source:item.target)||{},amount=out?item.quantity:item.targetQuantity,total=record.moveCosts&&Number.isSafeInteger(item.totalCents)?item.totalCents:null,unit=record.moveCosts&&Number.isSafeInteger(item.unitCostCents)&&(out||item.quantity===item.targetQuantity)?item.unitCostCents:null;
  const cells=[product.name||'Item',product.sku||'',product.unitAmount||'',qty(amount),unit===null?'':money(unit),total===null?'':money(total)];
  doc.row(cols.map((c,i)=>({...c,text:cells[i],bold:false})),{size:9,gap:3});
 }
 doc.rule({gap:3,grey:0.6});
 if(record.moveCosts){doc.row([{text:out?'Cost moved out of this store':'Cost moved into this store',bold:true,size:11},{text:money(out?-record.totalCents:record.totalCents),x:w-160,w:160,align:'right',bold:true,size:11}],{size:11,gap:6});
  doc.text(out?'This amount comes off this store’s Cost of goods for the week through Net transfers.':'This amount is added to this store’s Cost of goods for the week through Net transfers.',{size:9,colour:'0.35 0.35 0.35'});}
 else doc.text('Costs were not moved with this transfer: stock quantities only.',{size:10,colour:'0.35 0.35 0.35'});
 if(record.notes){doc.space(6);doc.text('Notes',{size:10,bold:true});doc.text(record.notes,{size:9});}
 doc.space(8);doc.text('This receipt is generated from the saved transfer record. It is filed with the weekly invoice bundle for reference and is not counted in invoice totals.',{size:8,colour:'0.4 0.4 0.4'});
 return doc.build({title:'Stock transfer receipt '+number(record),footer:(page,count)=>number(record)+' · '+(store?.name||'')+' · Page '+page+' of '+count});
}
module.exports={list,document,filename,costDates,number};
