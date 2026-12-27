/* Forgotten passwords (docs/password-security.md). A single-use emailed link lets someone choose a new password. Only the
   token's hash is kept on their private account; the request always gets the same answer whether or not an account exists. */
const crypto=require('node:crypto'),invitations=require('./account-invitations');
const LIFETIME=60*60000,WINDOW=60*60000,MAX_EMAILS=3;
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const digest=token=>crypto.createHash('sha256').update('opstack-password-reset:'+token).digest('hex');
const ANSWER='If an OpStack account uses that email, a reset link is on its way. It works once and lasts one hour. Check your junk folder too.';
const INVALID='This reset link has expired or was already used. Ask for a new one from the sign-in page.';
// Older accounts may sign in with an email address saved as their username.
function address(account){for(const value of [account.email,account.username])try{if(value)return invitations.email(value);}catch{}return null;}
const usable=account=>Boolean(account.hash&&!account.invitation&&!account.disabled);
const matches=(account,email)=>usable(account)&&address(account)===email;
function issue(account,now){
 const recent=account.passwordReset&&account.passwordReset.windowUntil>now?account.passwordReset:null;if(recent&&recent.count>=MAX_EMAILS)return null;
 const token=crypto.randomBytes(32).toString('hex'),id=crypto.randomUUID();
 account.passwordReset={id,tokenHash:digest(token),expiresAt:now+LIFETIME,version:account.version,count:(recent?.count||0)+1,windowUntil:recent?.windowUntil||now+WINDOW};
 return{token,id,email:address(account),username:account.username};
}
function find(accounts,token,now){
 if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))fail(INVALID);
 const hash=digest(token),account=accounts.find(account=>account.passwordReset?.tokenHash===hash);
 // Any change to the account since the email (new password, removed access) also ends the link.
 if(!account||!usable(account)||account.passwordReset.expiresAt<=now||account.passwordReset.version!==account.version)fail(INVALID);
 return account;
}
const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
async function send({token,id,email,username,network,origin},{env,fetchImpl=fetch}){
 const link=new URL('/reset-password',origin);link.searchParams.set('network',network.slug);link.hash='token='+token;
 const intro='Someone asked to reset the password for your OpStack account'+(network.name?' ('+network.name+')':'')+'. Choose a new password with the button below.',note='This link lasts one hour and works once. Choosing a new password signs you out everywhere else. If you didn’t ask for this, ignore this email — your password hasn’t changed.';
 const text=`Hi ${username},\n\n${intro}\n\nChoose a new password:\n${link.href}\n\n${note}`;
 const html=`<div style="font:16px/1.6 Arial,sans-serif;color:#182b3a;max-width:560px;margin:auto;padding:28px"><img src="${escape(origin)}/logo?platform=1" alt="OpStack" width="160"><h1 style="font-size:26px">Reset your password</h1><p>Hi ${escape(username)},</p><p>${escape(intro)}</p><p><a href="${escape(link.href)}" style="display:inline-block;background:#0d74c0;color:white;padding:12px 20px;border-radius:9px;text-decoration:none">Choose a new password</a></p><p style="font-size:13px;color:#627383">${escape(note)}</p></div>`;
 const response=await fetchImpl('https://api.resend.com/emails',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.apiKey,'Idempotency-Key':'opstack-password-reset-'+id},body:JSON.stringify({from:env.from,to:[email],subject:'Reset your OpStack password',text,html}),signal:AbortSignal.timeout(15000),redirect:'error'});
 if(!response.ok)throw Error('The email service rejected a password reset email (HTTP '+response.status+').');
}
module.exports={issue,find,send,matches,address,digest,ANSWER,INVALID,LIFETIME,MAX_EMAILS};
