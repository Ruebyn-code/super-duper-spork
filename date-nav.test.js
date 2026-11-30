const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const read=f=>fs.readFileSync(path.join(__dirname,f),'utf8');
test('shared date selector is served and injected on signed-in pages',()=>{
 const files=read('public-files.js');assert.match(files,/'\/date-nav\.js'/);assert.match(files,/'\/date-nav\.css'/);
 assert.match(read('server.js'),/<script src="\/date-nav\.js" defer><\/script><link rel="stylesheet" href="\/date-nav\.css">/);
});
test('page date selectors use the shared date selector',()=>{
 for(const [file,id,mode] of [['public/sales.html','hourly-date','day'],['public/order-history.html','history-from','range'],['public/reporting.html','report-from','range'],['public/wastage.html','waste-from','range'],['public/stock-transfers.html','transfer-from','range'],['public/stock-count.html','usage-week','week']]){
  assert.match(read(file),new RegExp('id="'+id+'"[^>]*data-date-nav="'+mode+'"'),file);
 }
 for(const file of ['public/rostering.js','public/ops-management.js','public/prep-list.js'])assert.match(read(file),/dateNav\?\.adopt\(/,file);
});
test('date selector date maths runs in Melbourne days and moves whole ranges',()=>{
 const listeners={};global.window={};global.document={readyState:'complete',body:{},querySelectorAll:()=>[],addEventListener(){}};global.MutationObserver=class{observe(){}};global.HTMLInputElement=class{};
 delete require.cache[require.resolve('./public/date-nav.js')];require('./public/date-nav.js');
 const nav=window.dateNav;assert.equal(nav.monday('2026-12-06'),'2026-11-30');assert.equal(nav.monday('2026-11-30'),'2026-11-30');assert.equal(nav.shift('2026-12-31',1),'2027-01-01');assert.match(nav.today(),/^\d{4}-\d{2}-\d{2}$/);
 delete global.window;delete global.document;delete global.MutationObserver;delete global.HTMLInputElement;void listeners;
});
