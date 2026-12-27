/* Standards-based phone and browser alerts without a dependency: Web Push (RFC 8030), message encryption (RFC 8291,
   aes128gcm) and VAPID server identification (RFC 8292). The message is encrypted for one browser, so Apple, Google,
   Mozilla or Microsoft carry it without being able to read it. See docs/phone-alerts.md. */
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const from64=value=>Buffer.from(String(value),'base64url'),to64=value=>Buffer.from(value).toString('base64url');
/* The server only ever connects to the browser makers' own push services, over https on the default port. */
const HOSTS=[/^fcm\.googleapis\.com$/,/^(?:[a-z0-9-]+\.)*push\.apple\.com$/,/^(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com$/,/^(?:[a-z0-9-]+\.)+notify\.windows\.com$/];
function endpoint(value){
 let url;try{url=new URL(typeof value==='string'&&value.length<=2000?value:'');}catch{fail('This browser gave an address for alerts that can’t be used.');}
 if(url.protocol!=='https:'||url.port||url.username||url.password||!HOSTS.some(host=>host.test(url.hostname)))fail('Alerts aren’t supported by this browser’s notification service.');
 return url.href;
}
function subscription(input){
 const keys=input?.keys,text=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{16,120}={0,2}$/.test(value)?from64(value):Buffer.alloc(0),publicKey=text(keys?.p256dh),auth=text(keys?.auth);
 if(publicKey.length!==65||publicKey[0]!==4||auth.length!==16)fail('This browser didn’t give the details needed for alerts. Turn them off and on again.');
 // Reject a point that isn't on the curve before it is ever used.
 try{const check=crypto.createECDH('prime256v1');check.generateKeys();check.computeSecret(publicKey);}catch{fail('This browser didn’t give the details needed for alerts. Turn them off and on again.');}
 return{endpoint:endpoint(input.endpoint),p256dh:to64(publicKey),auth:to64(auth)};
}
const hmac=(key,...parts)=>{const h=crypto.createHmac('sha256',key);for(const part of parts)h.update(part);return h.digest();};
const expand=(key,info,length)=>hmac(key,info,Buffer.from([1])).subarray(0,length);
function encrypt(payload,{p256dh,auth},{privateKey,salt=crypto.randomBytes(16)}={}){
 const local=crypto.createECDH('prime256v1');if(privateKey)local.setPrivateKey(privateKey);else local.generateKeys();
 const receiver=from64(p256dh),sender=local.getPublicKey(),text=Buffer.from(payload);if(text.length>3000)fail('An alert is too long.',500);
 const secret=expand(hmac(from64(auth),local.computeSecret(receiver)),Buffer.concat([Buffer.from('WebPush: info\0'),receiver,sender]),32),key=hmac(salt,secret);
 const cipher=crypto.createCipheriv('aes-128-gcm',expand(key,'Content-Encoding: aes128gcm\0',16),expand(key,'Content-Encoding: nonce\0',12));
 const size=Buffer.alloc(5);size.writeUInt32BE(4096);size[4]=sender.length;
 return Buffer.concat([salt,size,sender,cipher.update(Buffer.concat([text,Buffer.from([2])])),cipher.final(),cipher.getAuthTag()]);
}
/* One key pair identifies this OpStack server to every push service. Replacing it would silently end every saved alert. */
function createSender({file,subject='https://localhost',fetchImpl,now=Date.now}){
 let keys,tokens=new Map();
 function load(){return keys||=(async()=>{
  const read=async()=>{const saved=JSON.parse(await fs.readFile(file,'utf8'));if(from64(saved.publicKey).length!==65||from64(saved.privateKey).length!==32)throw Error('The saved alert keys are invalid.');return saved;};
  try{return await read();}catch(error){if(error.code!=='ENOENT')throw error;}
  const pair=crypto.createECDH('prime256v1');pair.generateKeys();const created={publicKey:to64(pair.getPublicKey()),privateKey:to64(Buffer.concat([Buffer.alloc(32),pair.getPrivateKey()]).subarray(-32))},temp=file+'.'+crypto.randomUUID()+'.tmp';
  await fs.mkdir(path.dirname(file),{recursive:true});try{await fs.writeFile(temp,JSON.stringify(created),{mode:0o600});await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true});}
  return read();
 })().catch(error=>{keys=undefined;throw error;});}
 async function authorization(audience){
  const saved=await load(),known=tokens.get(audience),at=now();if(known&&known.until>at)return known.value;
  const point=from64(saved.publicKey),key=crypto.createPrivateKey({key:{kty:'EC',crv:'P-256',x:to64(point.subarray(1,33)),y:to64(point.subarray(33)),d:saved.privateKey},format:'jwk'});
  const text=to64(JSON.stringify({typ:'JWT',alg:'ES256'}))+'.'+to64(JSON.stringify({aud:audience,exp:Math.floor(at/1000)+12*3600,sub:subject}));
  const value='vapid t='+text+'.'+to64(crypto.sign('sha256',Buffer.from(text),{key,dsaEncoding:'ieee-p1363'}))+', k='+saved.publicKey;tokens.set(audience,{value,until:at+6*3600000});return value;
 }
 /* Returns what happened without throwing: sent, gone (the browser ended it) or failed. Never retried. */
 async function send(device,message,{ttl=86400,urgent=false}={}){
  try{
   const url=endpoint(device.endpoint),response=await(fetchImpl||fetch)(url,{method:'POST',headers:{Authorization:await authorization(new URL(url).origin),'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',TTL:String(ttl),Urgency:urgent?'high':'normal'},body:encrypt(JSON.stringify(message),device),signal:AbortSignal.timeout(10000),redirect:'error'});
   await response.body?.cancel?.().catch(()=>{});return response.ok?'sent':[404,410].includes(response.status)?'gone':'failed';
  }catch{return'failed';}
 }
 return{publicKey:async()=>(await load()).publicKey,send};
}
module.exports={createSender,subscription,endpoint,encrypt};
