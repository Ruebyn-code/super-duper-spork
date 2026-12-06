const fs=require('node:fs/promises'),path=require('node:path');
const par=require('./par-levels'),orderCosts=require('./order-cost-period'),rostering=require('./public/rostering-model');
const melbourneDay=value=>par.calendar(par.defaultTimeZone).format(new Date(value));
// The transfer date is the date everything goes by: both locations' stock and cost move on it, whenever the transfer was
// recorded, received or corrected. On the day it was recorded it uses the recorded time; any other date uses midday Melbourne.
// Legacy records without a transfer date keep the old rule: the sender moves when sent and the receiver when received.
function backdatedAt(record){if(typeof record?.transferDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(record.transferDate)||!Number.isFinite(Date.parse(record.createdAt))||record.transferDate===melbourneDay(record.createdAt))return null;return rostering.instant(record.transferDate,'12:00');}
function validDate(record){return typeof record?.transferDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(record.transferDate)&&Number.isFinite(Date.parse(record.createdAt));}
function transferAt(record){if(!validDate(record))return null;return record.transferDate===melbourneDay(record.createdAt)?new Date(record.createdAt).toISOString():rostering.instant(record.transferDate,'12:00');}
function effectiveAt(record,direction){return transferAt(record)||(direction==='out'?record.createdAt:record.receivedAt);}
// When a transfer's cost lands (its cost week): the transfer date, else (legacy) the receipt.
function costAt(record){return transferAt(record)||record.receivedAt;}
async function read(dir){try{return JSON.parse(await fs.readFile(path.join(dir,'stock-transfers.json'),'utf8'));}catch(error){if(error.code==='ENOENT')return [];throw error;}}
function movements(records,session){
 const result=[],seen=new Set();for(const record of records||[]){if(record?.status!=='received'||seen.has(record.id)||!Array.isArray(record.items))continue;seen.add(record.id);
  const outgoing=record.from?.id===session.locationId,incoming=record.to?.id===session.locationId;if(!outgoing&&!incoming)continue;
  const createdAt=effectiveAt(record,outgoing?'out':'in');if(!Number.isFinite(Date.parse(createdAt)))continue;
  for(const [index,item] of record.items.entries()){const product=outgoing?item.source:item.target,quantity=outgoing?-item.quantity:item.targetQuantity;if(!product||!Number.isFinite(quantity))continue;result.push({id:record.id+'-'+index,transferId:record.id,createdAt,receivedAt:record.receivedAt,effectiveAt:createdAt,product,quantity,direction:outgoing?'out':'in',counterpart:outgoing?record.to:record.from,transferDate:record.transferDate,sentAt:record.createdAt,handledBy:(outgoing?record.createdBy?.name:record.receivedBy?.name)||'',moveCosts:record.moveCosts,totalCents:record.moveCosts?(outgoing?-item.totalCents:item.totalCents):0,pricePending:false});}
 }return result;
}
function costLines(records,session,{startDate,endDate,weeks}={}){
 const formatter=par.calendar(par.defaultTimeZone);return movements(records,session).filter(row=>row.moveCosts).map(row=>({...row,...orderCosts.dates({createdAt:costAt({transferDate:row.transferDate,createdAt:row.sentAt,receivedAt:row.receivedAt})},formatter)})).filter(row=>(!startDate||row.costDate>=startDate)&&(!endDate||row.costDate<=endDate)&&(!weeks||weeks.has(row.costWeekStart)));
}
function costs(records,session,options){const lines=costLines(records,session,options);return {totalCents:lines.reduce((sum,row)=>sum+row.totalCents,0),transferCount:new Set(lines.map(row=>row.transferId)).size,lines};}
module.exports={read,effectiveAt,backdatedAt,transferAt,costAt,melbourneDay,movements,costLines,costs};
