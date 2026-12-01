(()=>{
 if(parent!==window)return;
 let staff,csrf='',expires=0,lastTouch=0,checking=false,touching=false,locking=false,notice;
 const pending=value=>{try{if(value)sessionStorage.setItem('opstack-kiosk-lock-pending','true');else sessionStorage.removeItem('opstack-kiosk-lock-pending');}catch{}};
 const hide=()=>document.documentElement.classList.add('kiosk-lock-pending');
 async function api(path,body){const response=await fetch('/api/kiosk/'+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:body===undefined?undefined:JSON.stringify(body)}),value=await response.json();if(!response.ok)throw Error(value.error||'Enter your PIN again.');return value;}
 function expiry(value){expires=Date.now()+Math.max(0,Date.parse(value.expiresAt)-Date.parse(value.now));}
 function leave(){locking=true;hide();location.replace('/kiosk');}
 async function lock(){if(locking)return;locking=true;pending(true);hide();try{if(csrf){await api('lock',{});pending(false);}}catch{}location.replace('/kiosk');}
 async function check(){if(checking||locking)return;checking=true;try{const value=await api('status');csrf=value.csrf||'';let needsLock=false;try{needsLock=Boolean(sessionStorage.getItem('opstack-kiosk-lock-pending'));}catch{}
  if(needsLock){if(value.worker)await api('lock',{});pending(false);leave();return;}
  if(!value.paired||!value.worker||value.worker.sessionId!==staff?.kiosk.sessionId){leave();return;}
  expiry({...value.worker,now:value.now});document.documentElement.classList.remove('kiosk-lock-pending');
 }catch{await lock();}finally{checking=false;}}
 function activity(){if(!staff||locking||touching||Date.now()-lastTouch<10000)return;if(Date.now()>=expires){lock();return;}lastTouch=Date.now();touching=true;api('touch',{}).then(expiry).catch(lock).finally(()=>touching=false);}
 function addSignOut(){const bar=document.querySelector('#app-sidebar>.sidebar-scroll');if(!bar||document.getElementById('kiosk-signout'))return;const button=document.createElement('button');button.type='button';button.id='kiosk-signout';button.className='kiosk-signout';button.title='Sign out of this kiosk';button.setAttribute('aria-label','Sign out');button.innerHTML='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 8l-4 4 4 4M6 12h10"/></svg><span>Sign out</span><span class="kiosk-signout-timer" id="kiosk-signout-timer" aria-hidden="true"></span>';button.onclick=()=>lock();addFullscreen(bar);bar.append(button);}
 function addFullscreen(bar){if(!window.kioskFullscreen?.supported()||document.getElementById('kiosk-fullscreen-toggle'))return;const button=document.createElement('button');button.type='button';button.id='kiosk-fullscreen-toggle';button.className='kiosk-fullscreen-toggle';button.dataset.kioskFullscreen='';button.innerHTML='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path class="kiosk-fs-enter" d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><path class="kiosk-fs-exit" d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg><span class="kiosk-fullscreen-label">Full screen</span>';bar.append(button);window.kioskFullscreen.bind(button);}
 window.appKioskSession={activity,lock,check,get locking(){return locking;}};
 document.addEventListener('click',event=>{if(event.target.closest('#logout')){event.preventDefault();event.stopImmediatePropagation();lock();}},true);
 for(const name of ['pointerdown','keydown'])document.addEventListener(name,event=>{if(event.isTrusted)activity();},true);
 window.addEventListener('pageshow',event=>{if(event.persisted){hide();check();}});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){hide();check();}});
 window.addEventListener('focus',()=>check());
 (async()=>{try{staff=await appAccess.initialSession();if(!staff?.kiosk){leave();return;}addSignOut();notice=document.createElement('div');notice.className='kiosk-idle-notice';notice.setAttribute('role','status');notice.hidden=true;document.body.append(notice);await check();setInterval(check,5000);setInterval(()=>{if(locking||!expires)return;const left=Math.max(0,Math.ceil((expires-Date.now())/1000));const timer=document.getElementById('kiosk-signout-timer');if(timer)timer.textContent=Math.floor(left/60)+':'+String(left%60).padStart(2,'0');notice.hidden=left>=20;notice.textContent=left<20?'Kiosk locks in '+left+'s — tap or type to continue':'';if(!left)lock();},1000);}catch{lock();}})();
})();
