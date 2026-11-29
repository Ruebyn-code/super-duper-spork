/* Cross-device live updates. Successful saves record only a topic name plus the company/location they belong to (never
   record contents), so other devices signed in to the same company can refresh their open pages. Kept in memory per
   network: a restart simply starts a new sequence. Reading the feed never writes anything. */
const crypto=require('node:crypto');
const ROUTES=[
 [/^\/api\/(sales|home-daily-sales|promotions)(\/|$|\?)/,['sales']],
 [/^\/api\/hourly-sales(\/|$|\?)/,['hourly-sales']],
 [/^\/api\/weekly-sales-(reports|import)(\/|$|\?)/,['weekly-report']],
 [/^\/api\/operating-expense/,['operating-expenses']],
 [/^\/api\/(invoices|invoice-bundles)(\/|$|\?)/,['invoices','stock-prices']],
 [/^\/api\/(orders|order-history|manual-orders)(\/|$|\?)/,['usage','order-delivery']],
 [/^\/api\/(stock-counts|wastage)(\/|$|\?)/,['usage']],
 [/^\/api\/(products|suppliers|catalogue)(\/|$|\?)/,['stock-prices','order-delivery']],
 [/^\/api\/locations\/[^/]+\/supplier-delivery-days/,['supplier-deliveries']],
 [/^\/api\/stock-transfers(\/|$|\?)/,['transfers','usage']],
 [/^\/api\/communications(\/|$|\?)/,['messages','required-posts']],
 [/^\/api\/rostering(\/|$|\?)/,['clock','roster']],
 [/^\/api\/(learning-centre|in-store-training)(\/|$|\?)/,['learning']],
 [/^\/api\/(ops-management|checklist-extras)(\/|$|\?)/,['checklists']],
 [/^\/api\/locations(\/|$|\?)/,['location-setup']]
];
function topics(url){const found=new Set();for(const[pattern,names]of ROUTES)if(pattern.test(String(url||'')))for(const name of names)found.add(name);return[...found];}
const originOf=session=>session?crypto.createHash('sha256').update(String(session.token||session.id||'')).digest('hex').slice(0,24):'';
function create({now=Date.now,limit=500}={}){
 let seq=0;const items=[];
 function record(method,url,status,session){
  if(['GET','HEAD','OPTIONS'].includes(method)||!(status>=200&&status<300)||!session?.companyId)return null;
  const names=topics(url);if(!names.length)return null;
  // Company-wide settings (unusual sales day limits) change projections at every location of the company.
  const companyWide=/^\/api\/sales\/projection-settings(\?|$)/.test(String(url||''));
  seq+=1;items.push({seq,at:now(),topics:names,companyId:session.companyId,locationId:companyWide?null:session.locationId||null,origin:originOf(session)});
  while(items.length>limit)items.shift();return seq;
 }
 /* Changes after `since` for the session's company, excluding saves made by this same sign-in (that device already
    refreshed itself). A missing, stale or future cursor returns the current sequence with reset:true and no changes. */
 function since(cursor,session){
  const n=Number(cursor),oldest=items.length?items[0].seq-1:seq;
  if(cursor===undefined||cursor===null||cursor===''||!Number.isSafeInteger(n)||n<0||n>seq||n<oldest)return{seq,changes:[],reset:true};
  const origin=originOf(session);
  return{seq,changes:items.filter(item=>item.seq>n&&item.companyId===session.companyId&&item.origin!==origin).map(({seq,topics,locationId})=>({seq,topics,locationId}))};
 }
 return{record,since,get seq(){return seq;}};
}
module.exports={create,topics};
