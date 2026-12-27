const http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const platformStore=require('./opstack-store'),accountEmails=require('./account-email-settings'),invitations=require('./account-invitations');
const publicFiles=require('./public-files'),newNetworkDefaults=require('./new-network-defaults');
const monthlyReports=require('./opstack-monthly-reports');
const oppos=require('./oppos-integration');
const sessionStore=require('./session-store'),webPush=require('./web-push'),errorLog=require('./error-log'),passwordReset=require('./password-reset');
const {supportIdentity,parsedBody}=require('./platform-identity');
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const emailReady=settings=>Boolean(settings.enabled&&settings.apiKey&&settings.from);
const cookies=req=>Object.fromEntries((req.headers.cookie||'').split(';').map(part=>{const at=part.indexOf('=');return[part.slice(0,at).trim(),part.slice(at+1)];}).filter(([name])=>name));
function createPlatformServer(root,options,createNetworkServer){
 const store=platformStore.createStore(root,{now:options.invitationNow,passwordNow:options.passwordNow||Date.now}),errors=errorLog.createStore(root,{now:options.errorNow||Date.now,...(options.errorOutput?{log:options.errorOutput}:{})}),sessions=sessionStore.createStore(path.join(root,'opstack','sessions.json'),{now:options.sessionNow||Date.now,onError:error=>errors.record(error,{source:'Saving Opstack sign-ins'})}),reserveAttempt=require('./login-limiter')({now:options.passwordNow||Date.now}),services=new Map();
 const origin=req=>options.publicOrigin||`http${req.socket.encrypted?'s':''}://${req.headers.host}`;
 const cookie=(req,name,value,maxAge=28800)=>`${name}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${origin(req).startsWith('https:')?'; Secure':''}`;
 const addCookie=(res,value)=>res.setHeader('Set-Cookie',[...(res.getHeader('Set-Cookie')||[]),value]);
 async function session(req){const token=cookies(req).opstack_session,entry=await sessions.get(token);if(!entry)return null;const account=await store.account(entry.id,entry.version);if(!account){sessions.remove(token);return null;}return{...entry,csrf:sessions.csrf(token),account,token};}
 function actor(entry,network){return{id:'opstack-'+entry.id,username:entry.account.username+' (Opstack)',role:'admin',roleName:'Opstack support',roleLevel:100,csrf:entry.csrf,token:entry.token,version:entry.version,locationId:entry.locations[network.id],companyLocations:entry.companyLocations[network.id]||{},[supportIdentity]:{platformRole:entry.account.role,selectLocation:async(id,check)=>{const location=await check(id);entry.locations[network.id]=id;(entry.companyLocations[network.id]||={})[location.companyId]=id;await sessions.save();return id;}}};}
 // One identity for phone alerts across every network, created the first time someone turns alerts on.
 const pushSender=webPush.createSender({file:path.join(root,'opstack','push-keys.json'),subject:/^https:/.test(options.publicOrigin||'')?options.publicOrigin:'https://localhost',fetchImpl:options.fetchImpl});
 function service(network){if(!services.has(network.id)){const server=createNetworkServer(store.folder(network),{...options,platformDataDir:root,platformStore:store,network,pushSender,reportError:(error,context)=>errors.record(error,{...context,networkId:network.id})});services.set(network.id,server);}return services.get(network.id);}
 const primary=service({id:'default',slug:'default',name:'Existing network',active:true});
 const opposMisses=oppos.limiter({max:30,now:options.salesNow||Date.now});
 async function body(req,limit=16000){let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>limit)fail('Request is too large.',413);}try{return JSON.parse(raw);}catch{fail('Invalid JSON.');}}
 function trusted(req){if(req.headers['content-type']!=='application/json'||(req.headers.origin&&req.headers.origin!==origin(req)))fail('Invalid request origin or content type.',403);}
 function rate(req,kind,max){return reserveAttempt(kind+':'+req.socket.remoteAddress,max);}
 async function discoverNetwork(input){
  const identity=typeof input?.username==='string'?input.username.trim():'',candidates=[];
  for(const network of (await store.summary()).networks.filter(network=>network.active)){
   const people=await service(network).networkServices.auth.directory();
   if(people.some(person=>!person.invitation&&(person.email===identity.toLowerCase()||person.username===identity)))candidates.push(network);
  }
  const matches=[];for(const network of candidates)if(await service(network).networkServices.auth.matchesLogin(input))matches.push(network);
  if(!candidates.length)await primary.networkServices.auth.matchesLogin(input);
  if(!matches.length)fail('Incorrect username or password.',401);
  if(matches.length>1)fail('These sign-in details belong to more than one network. Enter your network code to continue.',409);
  return matches[0];
 }
 async function billingSource(){const locations=[],users=[],networks=[];for(const network of (await store.summary()).networks){networks.push({id:network.id,name:network.name,active:network.active});let values;try{values=JSON.parse(await fs.readFile(path.join(store.folder(network),'locations.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;values=[];}for(const location of values)locations.push({id:location.id,name:location.name,networkId:network.id,networkName:network.name,networkActive:network.active,archived:Boolean(location.archived)});for(const person of await service(network).networkServices.auth.directory())users.push({id:person.id,networkId:network.id,locationId:person.locationId,locationIds:person.locationIds,invitation:person.invitation});}return{locations,users,networks};}
 const stripe=require('./opstack-stripe').createStore(root,{fetchImpl:options.fetchImpl,now:options.stripeNow||Date.now,publicOrigin:options.publicOrigin,source:billingSource,ownerActive:async(id,version)=>(await store.account(id,version))?.role==='owner'});
 const archive=require('./archived-collections').createArchive(root,async()=>(await billingSource()).locations);
 async function deliver(req,issued,company,inviter,network,setupPath){const delivery=await invitations.send({...issued,origin:origin(req),company,inviter,network,setupPath},{env:await accountEmails.read(root),fetchImpl:options.fetchImpl});return delivery;}
 const resetTasks=new Set();
 async function sendPasswordResets(email,linkOrigin,env){for(const network of(await store.summary()).networks.filter(network=>network.active))for(const issued of await service(network).networkServices.auth.issuePasswordReset(email))await passwordReset.send({...issued,network,origin:linkOrigin},{env,fetchImpl:options.fetchImpl});}
 const server=http.createServer(async(req,res)=>{
  const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));};
  try{
   const url=new URL(req.url,'http://localhost'),route=url.pathname;
   if(cookies(req).opstack_kiosk&&(/^\/api\/opstack\//.test(route)||route==='/opstack'))fail('The Opstack console is not available on a paired kiosk.',403);
   if(options.migrationMode||route==='/healthz')return primary.emit('request',req,res);
   if(route.startsWith('/api/opstack/gocardless/webhook/'))fail('GoCardless has been disconnected.',410);
   const stripeWebhook=route.match(/^\/api\/opstack\/stripe\/webhook\/(sandbox|live)$/);if(stripeWebhook){if(req.method!=='POST')fail('Unsupported webhook action.',405);let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>512000)fail('Webhook is too large.',413);chunks.push(chunk);}await stripe.webhook(stripeWebhook[1],Buffer.concat(chunks),req.headers['stripe-signature']);res.writeHead(204,{'Cache-Control':'no-store'});return res.end();}
   /* OpPOS sales (oppos-integration.js): the Bearer key names its network, so route it there before any session, cookie or
      network-selection handling. Unknown or malformed keys get the same 401 whether or not anything exists. */
   if(route===oppos.ROUTE){
    res.setHeader('Cache-Control','no-store');if(req.method!=='POST'){res.setHeader('Allow','POST');fail('Send OpPOS sales with POST.',405);}
    const id=oppos.networkOf(req.headers.authorization),network=id?await store.network(id):null;
    if(!network||network.id!==id){if(!opposMisses.take(String(req.socket.remoteAddress)))fail('Too many requests with a wrong key. Wait a minute and try again.',429);fail(oppos.KEY_PROBLEM,401);}
    if(!network.active)fail('This OpStack network is suspended, so sales can\'t be saved. Contact OpStack support.',403);
    req.opstackNetwork=network;return service(network).emit('request',req,res);
   }
   if(publicFiles[route]&&!publicFiles[route].endsWith('.html'))return primary.emit('request',req,res);
   if(req.method==='GET'&&url.searchParams.get('platform')==='1'&&(['/logo','/sidebar-logo','/interface-text','/element-overrides','/font-library','/layouts'].includes(route)||(route==='/appearance'&&url.searchParams.get('console')==='1')))return primary.emit('request',req,res);
   const entry=await session(req);
   if(route==='/api/kiosk/pair'&&req.method==='POST'&&entry)res.once('finish',()=>{if(res.statusCode===200)sessions.remove(entry.token);});
   if(route==='/opstack'||route==='/opstack/accept-invite'){
    if(req.method!=='GET')fail('Unsupported action.',405);res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'});return res.end(await fs.readFile(path.join(__dirname,'public/opstack.html')));
   }
   if(route.startsWith('/api/opstack/')){
    if(req.method==='GET'&&route==='/api/opstack/session')return json(200,{configured:await store.enabled(),...(entry?{account:{id:entry.id,username:entry.account.username,email:entry.account.email,role:entry.account.role},csrf:entry.csrf}:{})});
    if(req.method==='POST'&&route==='/api/opstack/login'){
     trusted(req);const limit=rate(req,'login',10);let account;try{account=await store.verify(await body(req));limit.success();}catch(error){limit.failure();throw error;}
     const created=await sessions.create({id:account.id,version:account.version,locations:{},companyLocations:{}});addCookie(res,cookie(req,'opstack_session',created.token));addCookie(res,cookie(req,'opstack_support','',0));await store.audit(account,'signed.in');return json(200,{signedIn:true});
    }
    if(req.method==='POST'&&/^\/api\/opstack\/invitations\/(inspect|accept)$/.test(route)){
     trusted(req);const limit=rate(req,'invitations',40);try{const input=await body(req),result=route.endsWith('/inspect')?await store.inspect(input?.token):await store.accept(input);limit.success();return json(200,result);}catch(error){if(error.status<500)limit.failure();throw error;}
    }
    if(!entry)fail('Sign in with your Opstack account.',401);
    if(!['GET','HEAD'].includes(req.method)){trusted(req);if(req.headers['x-csrf-token']!==entry.csrf)fail('Invalid session token. Sign in again.',403);}
    const account=entry.account,owner=account.role==='owner';
    if(route==='/api/opstack/logout'&&req.method==='POST'){sessions.remove(entry.token);addCookie(res,cookie(req,'opstack_session','',0));addCookie(res,cookie(req,'opstack_support','',0));await store.audit(account,'signed.out');return json(200,{signedOut:true});}
    if(route==='/api/opstack/leave'&&req.method==='POST'){addCookie(res,cookie(req,'opstack_support','',0));await store.audit(account,'network.closed');return json(200,{closed:true});}
    if(route==='/api/opstack/networks'&&req.method==='GET'){const summary=await store.summary(),features=require('./network-features');return json(200,{networks:await Promise.all(summary.networks.map(async network=>({...network,disabledFeatures:(await features.read(store.folder(network))).disabled,signInUrl:origin(req)+'/login?network='+encodeURIComponent(network.slug)})))});}
    const networkRoute=route.match(/^\/api\/opstack\/networks\/([a-z0-9-]+)(?:\/(open|invitation|features))?$/);
    if(networkRoute){const network=await store.network(networkRoute[1]);if(!network)fail('Network not found.',404);
     if(req.method==='POST'&&networkRoute[2]==='open'){if(!network.active)fail('Activate this network before opening it.',409);const input=await body(req);addCookie(res,cookie(req,'opstack_support',network.id));await store.audit(account,'network.opened',{networkId:network.id});return json(200,{url:input.appearance&&owner?'/admin/settings?platform=1#colours':'/home'});}
    }
    if(!owner)fail('Opstack owner access required.',403);
    if(await require('./reference-pack').route({req,res,url:route,base:'/api/opstack/reference-pack'}))return;
    if(route.startsWith('/api/opstack/gocardless'))fail('GoCardless has been removed. Use Stripe in Console → Billing.',410);
    if(route==='/api/opstack/stripe'&&req.method==='GET')return json(200,await stripe.settings(account,url.searchParams.get('environment')||'sandbox'));
    if(route==='/api/opstack/stripe'&&req.method==='PUT'){const result=await stripe.save(account,await body(req,512000));await store.audit(account,'stripe.settings.updated',{environment:result.environment,enabled:result.enabled});return json(200,result);}
    const billingNetwork=route.match(/^\/api\/opstack\/stripe\/networks\/([a-z0-9-]+)$/);
    if(billingNetwork&&req.method==='GET')return json(200,await stripe.networkSettings(account,url.searchParams.get('environment')||'sandbox',billingNetwork[1]));
    if(billingNetwork&&req.method==='PUT'){const input=await body(req),result=await stripe.saveNetwork(account,billingNetwork[1],input);await store.audit(account,'stripe.network.updated',{environment:result.environment,networkId:billingNetwork[1],automaticUpdates:result.settings.automaticUpdates,createdPlans:result.createdPlans,requestId:input.requestId});return json(200,result);}
    if(route==='/api/opstack/stripe/prices/load'&&req.method==='POST'){const input=await body(req);return json(200,await stripe.loadPrices(account,input.environment));}
    if(route==='/api/opstack/stripe/customers/review'&&req.method==='POST')return json(200,await stripe.customerReview(account,await body(req)));
    if(route==='/api/opstack/stripe/customers'&&req.method==='POST'){const input=await body(req),result=await stripe.customerCreate(account,input);await store.audit(account,'stripe.customer.'+(result.reused?'reused':'created'),{environment:input.environment,customerId:result.customerId,requestId:input.requestId});return json(200,result);}
    if(route==='/api/opstack/stripe/review'&&req.method==='POST')return json(200,await stripe.review(account,await body(req)));
    if(route==='/api/opstack/stripe/retry'&&req.method==='POST')return json(200,await stripe.retry(account,await body(req)));
    if(route==='/api/opstack/stripe/action'&&req.method==='POST'){const input=await body(req),result=await stripe.action(account,input);await store.audit(account,'stripe.'+input.kind,{environment:input.environment,planId:input.planId,requestId:input.requestId});return json(200,result);}
    if(route==='/api/opstack/stripe/sync'&&req.method==='POST'){const input=await body(req);return json(200,await stripe.sync(account,input.environment));}
    if(route==='/api/opstack/monthly-report'&&req.method==='GET'){const result=await stripe.forecastReport(await monthlyReports.report(root,(await store.summary()).networks,url.searchParams.get('month')||undefined)),env=url.searchParams.get('collectionEnvironment')||'live';return json(200,{...result,collections:env.startsWith('archive-')?await archive.report(result.month,env.slice(8)):await stripe.collections(result.month,env)});}
    const feeRoute=route.match(/^\/api\/opstack\/monthly-report\/fees\/([a-f0-9-]+|default)\/([a-zA-Z0-9-]{1,100})$/);
    if(feeRoute&&req.method==='PUT'){const input=await body(req);await monthlyReports.saveFee(root,(await store.summary()).networks,feeRoute[1],feeRoute[2],input);await store.audit(account,'report.fee.updated',{networkId:feeRoute[1],locationId:feeRoute[2],month:input.month});return json(200,{saved:true});}
    if(route==='/api/opstack/monthly-report/expenses'&&req.method==='PUT'){const input=await body(req,128000),saved=await monthlyReports.saveExpenses(root,input);await store.audit(account,'report.expenses.updated',{month:input.month});return json(200,saved);}
    if(route==='/api/opstack/networks'&&req.method==='POST'){
     invitations.sender(await accountEmails.read(root));const issued=await store.createNetwork(account,await body(req)),network=issued.network,delivery=await deliver(req,issued,network.name,account.username,network.slug);await service(network).networkServices.auth.invitationDelivered(issued.account.id,issued.invitationId,delivery);return json(201,{network,delivery});
    }
    if(networkRoute&&networkRoute[2]==='features'){const network=await store.network(networkRoute[1]),features=require('./network-features');if(!network)fail('Network not found.',404);if(req.method==='GET')return json(200,{...(await features.read(store.folder(network))),catalogue:require('./public/network-features-model').features.map(({id,name,description})=>({id,name,description}))});if(req.method==='PUT'){const saved=await features.save(store.folder(network),await body(req),account);await store.audit(account,'network.features.updated',{networkId:network.id,disabled:saved.disabled.join(',')||'none'});const{previous,...result}=saved;return json(200,result);}fail('Method not allowed.',405);}
    if(networkRoute&&req.method==='PUT'&&!networkRoute[2])return json(200,await store.updateNetwork(account,networkRoute[1],await body(req)));
    if(networkRoute?.[2]==='invitation'&&req.method==='POST'){
     invitations.sender(await accountEmails.read(root));const network=await store.network(networkRoute[1]),auth=service(network).networkServices.auth,identity=actor(entry,network),issued=await auth.resendInvitation(identity,network.ownerId),delivery=await deliver(req,issued,network.name,account.username,network.slug);await auth.invitationDelivered(issued.account.id,issued.invitationId,delivery);await store.audit(account,'network.invitation.resent',{networkId:network.id});return json(200,{delivery});
    }
    if(route==='/api/opstack/accounts'&&req.method==='GET')return json(200,{accounts:(await store.summary()).accounts});
    if(route==='/api/opstack/accounts'&&req.method==='POST'){invitations.sender(await accountEmails.read(root));const issued=await store.invite(account,await body(req)),delivery=await deliver(req,issued,'Opstack platform',account.username,undefined,'/opstack/accept-invite');await store.delivered(issued.account.id,issued.invitationId,delivery);return json(201,{account:issued.account,delivery});}
    const accountRoute=route.match(/^\/api\/opstack\/accounts\/([a-f0-9-]+)(\/invitation)?$/);
    if(accountRoute&&req.method==='PUT'&&!accountRoute[2])return json(200,await store.updateAccount(account,accountRoute[1],await body(req)));
    if(accountRoute?.[2]&&req.method==='POST'){invitations.sender(await accountEmails.read(root));const issued=await store.resend(account,accountRoute[1]),delivery=await deliver(req,issued,'Opstack platform',account.username,undefined,'/opstack/accept-invite');await store.delivered(issued.account.id,issued.invitationId,delivery);return json(200,{delivery});}
    if(route==='/api/opstack/account-email-settings'){
     if(req.method==='GET')return json(200,accountEmails.summary(await accountEmails.read(root)));
     if(req.method==='PUT'){const settings=await accountEmails.save(root,await body(req));await store.audit(account,'account.emails.updated');return json(200,settings);}
    }
    if(route==='/api/opstack/new-network-defaults'){if(req.method==='GET')return json(200,await newNetworkDefaults.read(root));if(req.method==='PUT'){const saved=await newNetworkDefaults.save(root,await body(req));await store.audit(account,'network.defaults.updated');return json(200,saved);}}
    if(route==='/api/opstack/errors'&&req.method==='GET')return json(200,{...await errors.list(),emailReady:emailReady(await accountEmails.read(root))});
    if(route==='/api/opstack/errors/settings'&&req.method==='PUT'){const saved=await errors.settings(await body(req));await store.audit(account,'errors.settings.updated',{email:saved.settings.email});return json(200,{...saved,emailReady:emailReady(await accountEmails.read(root))});}
    const errorRoute=route.match(/^\/api\/opstack\/errors\/([a-f0-9-]{36})\/resolve$/);
    if(errorRoute&&req.method==='POST'){const saved=await errors.resolve(account,errorRoute[1]);await store.audit(account,'errors.resolved');return json(200,{...saved,emailReady:emailReady(await accountEmails.read(root))});}
    if(route==='/api/opstack/activity'&&req.method==='GET')return json(200,{events:await store.activity()});
    fail('Opstack action not found.',404);
   }
   /* Forgotten password: everyone gets the same answer, sent before any account lookup, so neither the reply nor its timing
      says whether an email has an account. Only this app's own address is ever used in the emailed link. */
   if(route==='/api/password-reset/request'){
    res.setHeader('Cache-Control','no-store');if(req.method!=='POST')fail('Unsupported password reset action.',405);trusted(req);
    if(cookies(req).opstack_kiosk)fail('Reset passwords on your own phone or computer, not on a kiosk.',403);
    rate(req,'password-reset',60);const email=invitations.email((await body(req,2000))?.email),env=await accountEmails.read(root),host=new URL('http://'+(req.headers.host||'invalid')).hostname;
    if(!emailReady(env)||!options.publicOrigin&&!['localhost','127.0.0.1','[::1]'].includes(host))fail('Password reset emails aren’t set up yet. Ask your manager to set a new password for you in Users.',503);
    json(200,{message:passwordReset.ANSWER});const task=sendPasswordResets(email,origin(req),env).catch(error=>errors.record(error,{source:'Password reset emails'}));resetTasks.add(task);task.finally(()=>resetTasks.delete(task));return;
   }
   const sharedSignIn=req.method==='GET'&&['/login','/reset-password'].includes(route)&&!url.searchParams.has('network');
   const pairedNetwork=cookies(req).opstack_kiosk?.match(/^([-a-zA-Z0-9]+)\.[a-f0-9]{64}$/)?.[1];
   let network=await store.network(pairedNetwork||(sharedSignIn?'default':cookies(req).opstack_network||'default'));
   if(sharedSignIn&&cookies(req).opstack_support)addCookie(res,cookie(req,'opstack_support','',0));
   const normalLogin=req.method==='POST'&&route==='/api/login';
   if(normalLogin){
    if(req.headers.origin&&req.headers.origin!==origin(req))fail('Invalid request origin.',403);const limit=rate(req,'network-login',10);res.once('finish',()=>{if(res.statusCode===200)limit.success();else limit.failure();});req[parsedBody]=await body(req);
    if(req[parsedBody]?.network){if(typeof req[parsedBody].network!=='string')fail('Check your network code.',400);network=await store.network(req[parsedBody].network.trim().toLowerCase());if(!network)fail('Check your network code.',404);}
    else if(req[parsedBody]?.autoNetwork===true)network=await discoverNetwork(req[parsedBody]);
    if(network){const selected=network,writeHead=res.writeHead;res.writeHead=function(status,...args){if(status===200){addCookie(res,cookie(req,'opstack_network',selected.id,365*86400));addCookie(res,cookie(req,'opstack_support','',0));}return writeHead.call(this,status,...args);};}
   }
   if(url.searchParams.has('network')){
    if(!['/login','/accept-invite','/reset-password','/kiosk'].includes(route)||req.method!=='GET')fail('Choose a network from its sign-in link.',400);
    network=await store.network(url.searchParams.get('network'));if(!network)fail('Network not found.',404);
    if(cookies(req).opstack_network!==network.id){addCookie(res,cookie(req,'opstack_network',network.id,365*86400));addCookie(res,cookie(req,'admin_session','',0));}
    addCookie(res,cookie(req,'opstack_support','',0));
   }else if(!pairedNetwork&&cookies(req).opstack_support&&!normalLogin&&!sharedSignIn){
    if(!entry)fail('Opstack support session expired. Return to the Opstack console.',401);
    network=await store.network(cookies(req).opstack_support);if(!network)fail('Network not found.',404);
    req[supportIdentity]=actor(entry,network);
   }
   if(!network)fail('Network not found.',404);
   if(route!=='/api/login'&&req.headers['x-opstack-network']&&req.headers['x-opstack-network']!==network.id)fail('The selected network changed. Reload this page before continuing.',409);
   if(!network.active&&!sharedSignIn&&!['/api/session','/api/logout'].includes(route))fail('This network is currently suspended. Contact Opstack support.',503);
   if(req[supportIdentity]&&route==='/api/logout'&&req.method==='POST'){trusted(req);if(req.headers['x-csrf-token']!==entry.csrf)fail('Invalid session token.',403);addCookie(res,cookie(req,'opstack_support','',0));return json(200,{signedOut:true});}
   if(req[supportIdentity]&&route.startsWith('/api/')&&!['GET','HEAD'].includes(req.method)){const requestPath=route;res.on('finish',()=>{store.audit(entry.account,'network.action',{networkId:network.id,method:req.method,path:requestPath,status:res.statusCode}).catch(()=>{});});}
   req.opstackNetwork=network;return service(network).emit('request',req,res);
  }catch(error){
   if(error.status){if(!res.headersSent)json(error.status,{error:error.message});else res.end();return;}
   const reference=errors.record(error,{method:req.method,path:req.url});
   if(!res.headersSent&&!res.destroyed)json(500,{error:'Unable to complete the Opstack request. Please try again.'+(reference?' (Reference '+reference+')':''),...(reference?{reference}:{})});else res.end();
  }
 });
 let schedulerTimer,schedulerFlight,stopping=false;
 server.runScheduledReports=()=>{if(stopping||options.migrationMode)return Promise.resolve({processed:0});if(schedulerFlight)return schedulerFlight;const task=(async()=>{let processed=0;for(const network of (await store.summary()).networks.filter(item=>item.active)){if(stopping)break;const result=await service(network).networkServices.reportStore.tick();processed+=result.processed;}return{processed};})();schedulerFlight=task;return task.finally(()=>{schedulerFlight=null;});};
 server.on('listening',()=>{if(options.reportScheduler===false||options.migrationMode)return;const tick=()=>server.runScheduledReports().catch(error=>errors.record(error,{source:'Scheduled reports'}));schedulerTimer=setInterval(tick,60000);schedulerTimer.unref();tick();});
 let stripeTimer;server.runStripeSync=()=>stripe.tick();server.waitForStripeSync=()=>stripe.wait();server.stripeBilling=stripe;
 server.on('listening',()=>{if(options.stripeScheduler===false||options.migrationMode)return;const tick=()=>stripe.tick().catch(error=>errors.record(error,{source:'Stripe sync'}));stripeTimer=setInterval(tick,60000);stripeTimer.unref();tick();});
 // Phone alerts: a regular check catches anything that starts with the clock, such as today's shift or a scheduled post.
 let pushTimer,pushFlight;
 server.runPhoneAlerts=()=>{if(stopping||options.migrationMode)return Promise.resolve({sent:0});return pushFlight||=(async()=>{let sent=0;for(const network of(await store.summary()).networks.filter(item=>item.active)){if(stopping)break;sent+=(await service(network).networkServices.pushAlerts.tick()).sent;}return{sent};})().finally(()=>{pushFlight=null;});};
 server.on('listening',()=>{if(options.pushScheduler===false||options.migrationMode)return;pushTimer=setInterval(()=>server.runPhoneAlerts().catch(error=>errors.record(error,{source:'Phone alerts'})),5*60000);pushTimer.unref();});
 // New errors are emailed to active owners in batches through the shared account sender.
 let errorTimer;
 async function errorEmail(items,id){const summary=await store.summary(),env=await accountEmails.read(root),names=new Map(summary.networks.map(network=>[network.id,network.name]));return errorLog.email({owners:summary.accounts.filter(account=>account.role==='owner'&&!account.disabled&&!account.pending).map(account=>account.email),errors:items,id,origin:options.publicOrigin||'http://localhost',env,fetchImpl:options.fetchImpl,networkName:value=>names.get(value)||value});}
 errorEmail.ready=async()=>emailReady(await accountEmails.read(root))&&(await store.summary()).accounts.some(account=>account.role==='owner'&&!account.disabled&&!account.pending);
 server.runErrorEmails=()=>errors.tick(errorEmail);server.errors=errors;server.sessionsSaved=()=>sessions.settled();server.passwordResetsSent=()=>Promise.all([...resetTasks]);
 server.on('listening',()=>{if(options.errorScheduler===false||options.migrationMode)return;errorTimer=setInterval(()=>server.runErrorEmails().catch(error=>console.error('Error emails could not be checked:',errorLog.clean(error.message))),60000);errorTimer.unref();});
 server.on('close',()=>{stopping=true;clearInterval(schedulerTimer);clearInterval(stripeTimer);clearInterval(errorTimer);clearInterval(pushTimer);for(const running of services.values())running.networkServices.pushAlerts.stop();stripe.stop();});
 server.platformStore=store;return server;
}
module.exports={createPlatformServer};
