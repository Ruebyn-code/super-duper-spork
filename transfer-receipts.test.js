const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const receipts=require('./transfer-receipts'),pdf=require('./simple-pdf');
const {fixture}=require('./test-support/roster-hourly-fixture.cjs');
const base=(extra={})=>({id:crypto.randomUUID(),status:'received',from:{id:'source',name:'Source',companyId:'a',companyName:'Company A'},to:{id:'target',name:'Target (North)',companyId:'a',companyName:'Company A'},createdAt:'2026-10-21T00:00:00Z',createdBy:{name:'Alex'},receivedAt:'2026-10-21T04:00:00Z',receivedBy:{name:'Sam'},transferDate:'2026-10-21',moveCosts:true,notes:'Sent (two) boxes \\ thanks',items:[{source:{name:'Rice',sku:'R-1',unitAmount:'1 kg'},target:{name:'Rice',sku:'R-1',unitAmount:'1 kg'},quantity:4,targetQuantity:4,unitCostCents:650,totalCents:2600}],totalCents:2600,...extra});

test('each received transfer files one receipt for each store in the week its cost is counted',()=>{
 const record=base();
 const [out]=receipts.list([record],{locationId:'source'}),[into]=receipts.list([record],{locationId:'target'});
 assert.deepEqual([out.direction,out.weekStart,out.totalCents,out.counterpart.name],['out','2026-10-19',-2600,'Target (North)']);
 assert.deepEqual([into.direction,into.weekStart,into.totalCents,into.counterpart.name],['in','2026-10-19',2600,'Source']);
 assert.equal(out.number,into.number);assert.match(out.number,/^TR-[0-9A-F]{8}$/);
 /* a Sunday transfer joins the next Monday's bundle, like transfer costs */
 assert.equal(receipts.list([base({createdAt:'2026-10-25T00:00:00Z',receivedAt:'2026-10-25T03:00:00Z',transferDate:'2026-10-25'})],{locationId:'source'})[0].weekStart,'2026-10-26');
 /* a backdated transfer uses its transfer date */
 assert.equal(receipts.list([base({transferDate:'2026-10-12',createdAt:'2026-10-21T00:00:00Z'})],{locationId:'target'})[0].weekStart,'2026-10-12');
 /* pending, cancelled and other stores' transfers have no receipt; no-cost transfers have no amount */
 assert.equal(receipts.list([base({status:'sent',receivedAt:null}),base({status:'cancelled'})],{locationId:'source'}).length,0);
 assert.equal(receipts.list([record],{locationId:'elsewhere'}).length,0);
 assert.equal(receipts.list([base({moveCosts:false})],{locationId:'target'})[0].totalCents,null);
 assert.deepEqual(receipts.list([record],{locationId:'source'},{weekStart:'2026-10-12'}),[]);
});

test('receipt PDFs are valid, deterministic and safe for any text',()=>{
 const record=base({items:Array.from({length:70},(_,i)=>({source:{name:'Item '+i+' (special) \\ ✓',unitAmount:'1 box'},target:{name:'Item '+i},quantity:1,targetQuantity:1,unitCostCents:100,totalCents:100}))});
 const file=receipts.document(record,{locationId:'source'}),text=file.toString('latin1');
 assert.equal(text.slice(0,8),'%PDF-1.4');assert.match(text,/%%EOF\n$/);assert.match(text,/\/Count 2 /,'long transfers continue on a second page');
 const xref=Number(text.match(/startxref\n(\d+)/)[1]);assert.equal(text.slice(xref,xref+4),'xref','the cross-reference offset is exact');
 assert.match(text,/Item 0 \\\(special\\\) \\\\ \?/,'brackets and backslashes are escaped and unsupported characters replaced');
 assert.deepEqual(receipts.document(record,{locationId:'source'}),file,'the same transfer gives the same bytes');
 assert.equal(receipts.document(record,{locationId:'elsewhere'}),null);assert.equal(receipts.document(base({status:'sent'}),{locationId:'source'}),null);
 assert.equal(pdf.encode('a(b)c\\'),'a\\(b\\)c\\\\');
});

test('both stores see the receipt in that week’s invoice bundle, download it and get it in the bundle ZIP, without changing invoice totals',async t=>{
 const f=await fixture({seed:false});t.after(()=>f.close());
 const south=await f.api(f.office,'/api/locations','POST',{name:'South'}),record=base({from:{id:f.location,name:f.office.session.locationName,companyId:f.office.session.companyId,companyName:f.office.session.companyName},to:{id:south.id,name:'South',companyId:f.office.session.companyId,companyName:f.office.session.companyName}}),pending=base({status:'sent',receivedAt:null,from:record.from,to:record.to});
 await fs.writeFile(path.join(f.dir,'stock-transfers.json'),JSON.stringify([record,pending]));
 const here=await f.api(f.office,'/api/invoices?receipts=1');
 assert.equal(here.bundles.length,1);const [bundle]=here.bundles;
 assert.deepEqual([bundle.weekStart,bundle.count,bundle.totalCents,bundle.transferReceipts.length],['2026-10-19',0,0,1],'a week with only a transfer still has a bundle, and the invoice total is unchanged');
 assert.deepEqual([bundle.transferReceipts[0].direction,bundle.transferReceipts[0].totalCents],['out',-2600]);
 assert.deepEqual((await f.api(f.office,'/api/invoices')).bundles,[],'other invoice readers are unchanged');
 const there=await f.api(f.office,'/api/invoices?receipts=1','GET',undefined,{'X-Location-Id':south.id});
 assert.deepEqual([there.bundles[0].transferReceipts[0].direction,there.bundles[0].transferReceipts[0].totalCents],['in',2600]);
 const get=(url,headers={})=>fetch(f.base+url,{headers:{...f.office.headers,...headers}});
 const one=await get('/api/invoices/transfer-receipts/'+record.id+'?location='+f.location);
 assert.equal(one.status,200);assert.equal(one.headers.get('content-type'),'application/pdf');assert.equal(one.headers.get('cache-control'),'private, no-store');
 assert.equal(Buffer.from(await one.arrayBuffer()).toString('latin1',0,5),'%PDF-');
 assert.equal((await get('/api/invoices/transfer-receipts/'+pending.id+'?location='+f.location)).status,404,'pending transfers have no receipt yet');
 assert.equal((await get('/api/invoices/transfer-receipts/'+record.id+'?location='+south.id)).status,409,'the requested store must be the selected one');
 const zip=await get('/api/invoices/bundles/2026-10-19/download?location='+f.location);assert.equal(zip.status,200);
 const bytes=Buffer.from(await zip.arrayBuffer()).toString('latin1');assert.match(bytes,/0001-Transfer to South TR-[0-9A-F]{8}\.pdf/);assert.match(bytes,/%PDF-1\.4/);
 assert.equal((await fetch(f.base+'/api/invoices/transfer-receipts/'+record.id+'?location='+f.location)).status,401,'signed-out requests are refused');
 assert.deepEqual(require('./access-routes').apiPermission('/api/invoices/transfer-receipts/'+record.id,'GET'),['invoices.view'],'reading a receipt needs invoice viewing');
 assert.equal(f.calls(),0);
});
