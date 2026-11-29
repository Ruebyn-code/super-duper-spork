const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
// Hourly sales lists only the clock hours the store's trading period touches (display only).
const src=fs.readFileSync(__dirname+'/public/hourly-sales.js','utf8'),tradingHourSet=eval('('+src.slice(src.indexOf('function tradingHourSet'),src.indexOf(' function render(){'))+')');
const list=period=>{const set=tradingHourSet(period);return set===null?null:[...set];};
test('Hourly sales shows only the hours inside the store’s trading hours',()=>{
 assert.deepEqual(list({open:'10:00',close:'22:00'}),[10,11,12,13,14,15,16,17,18,19,20,21]);
 assert.deepEqual(list({open:'17:00',close:'02:00'}),[17,18,19,20,21,22,23,0,1],'overnight closing runs into the next day');
 assert.deepEqual(list({open:'10:30',close:'21:15'}),[10,11,12,13,14,15,16,17,18,19,20,21],'part hours count');
 assert.equal(list({open:'09:00',close:'09:00'}).length,24,'equal times mean 24 hours');
 assert.deepEqual(list({closed:true}),[],'closed days have no trading hours');
 assert.equal(list(null),null,'hours not set show every hour');
});
