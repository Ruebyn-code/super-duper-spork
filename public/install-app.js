/* Install OpStack as an app (docs/install-app.md). Browsers that offer an install prompt (Chrome, Edge, Android) get a real
   Install app button; iPad/iPhone (which only install through Safari's Share → Add to Home Screen) get short illustrated steps.
   Entry points: the account menu (public/app-controls.js), the sign-in page and the kiosk pairing screen. Display only:
   nothing is saved and installing never changes accounts, sessions or data. */
(()=>{
 if(window.appInstall||window.frameElement)return;
 const ua=navigator.userAgent||'';let deferred=null,dialog,trigger;
 const installed=()=>matchMedia('(display-mode: standalone)').matches||matchMedia('(display-mode: fullscreen)').matches||navigator.standalone===true;
 const apple=()=>/iPad|iPhone|iPod/.test(ua)||(/Macintosh/.test(ua)&&navigator.maxTouchPoints>1);
 const otherIosBrowser=()=>apple()&&/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
 const ipad=()=>/iPad/.test(ua)||(/Macintosh/.test(ua)&&navigator.maxTouchPoints>1);
 const node=(tag,text,cls)=>{const element=document.createElement(tag);if(text!==undefined){element.textContent=text;window.appWording?.label?.(element,text);}if(cls)element.className=cls;return element;};
 const svg=path=>{const span=document.createElement('span');span.className='install-app-glyph';span.setAttribute('aria-hidden','true');span.innerHTML='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false">'+path+'</svg>';return span;};
 const shareIcon='<path d="M12 15V3M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/>',addIcon='<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/>',downloadIcon='<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>';
 addEventListener('beforeinstallprompt',event=>{event.preventDefault();deferred=event;sync();});
 addEventListener('appinstalled',()=>{deferred=null;sync();if(dialog?.open)dialog.close();});
 function step(number,icon,text,hint){const item=node('li',undefined,'install-app-step'),badge=node('span',String(number),'install-app-number'),copy=node('div');copy.append(node('strong',text));if(hint)copy.append(node('span',hint,'install-app-hint'));badge.setAttribute('aria-hidden','true');item.append(badge,svg(icon),copy);return item;}
 function body(){
  const parts=[];
  if(installed()){parts.push(node('p','OpStack is already installed and open as an app on this device.'));return parts;}
  if(deferred){
   parts.push(node('p','Add OpStack to this device so it opens like an app, in its own window, from your home screen or app list.'));
   const install=node('button','Install app','install-app-primary');install.type='button';install.prepend(svg(downloadIcon));
   install.onclick=async()=>{const prompt=deferred;if(!prompt)return;install.disabled=true;try{await prompt.prompt();const choice=await prompt.userChoice;if(choice?.outcome==='accepted'){deferred=null;dialog.close();}}catch{}finally{install.disabled=false;sync();}};
   parts.push(install);
  }else if(apple()){
   parts.push(node('p',ipad()?'Add OpStack to your iPad’s Home Screen so it opens full screen like an app.':'Add OpStack to your Home Screen so it opens full screen like an app.'));
   const list=node('ol',undefined,'install-app-steps');
   list.append(step(1,shareIcon,'Tap the Share button',ipad()?'In Safari’s toolbar, at the top right next to the address bar.':'In Safari’s toolbar at the bottom of the screen.'),step(2,addIcon,'Choose Add to Home Screen','Scroll down the share menu if you don’t see it straight away.'),step(3,'<path d="M5 12.5l4.5 4.5L19 7"/>','Tap Add','OpStack appears on your Home Screen. Open it from there from now on.'));
   parts.push(list);
   if(otherIosBrowser())parts.push(node('p','Don’t see Add to Home Screen? Open this page in Safari and try again.','install-app-note'));
  }else{
   parts.push(node('p','Open your browser’s menu and choose Install app, Install OpStack or Add to Home screen. In Safari on a Mac, choose File → Add to Dock.'));
  }
  parts.push(node('p','The installed app keeps its own sign-in, so you’ll sign in once more inside it. A kiosk iPad needs to be paired again inside the installed app.','install-app-note'));
  return parts;
 }
 function build(){
  dialog=node('dialog',undefined,'install-app-dialog');dialog.setAttribute('aria-labelledby','install-app-title');dialog.dataset.layoutUi='';
  const header=node('div',undefined,'install-app-heading'),icon=node('img'),title=node('h2','Install OpStack'),close=node('button','×','install-app-close');
  icon.src='/app-icon-192.png';icon.alt='';icon.width=icon.height=40;title.id='install-app-title';close.type='button';close.setAttribute('aria-label','Close');close.onclick=()=>dialog.close();
  header.append(icon,title,close);const content=node('div',undefined,'install-app-body'),done=node('button','Done','install-app-done');done.type='button';done.onclick=()=>dialog.close();
  const actions=node('div',undefined,'install-app-actions');actions.append(done);dialog.append(header,content,actions);
  dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});
  dialog.addEventListener('close',()=>{if(trigger?.isConnected)trigger.focus({preventScroll:true});trigger=null;});
  document.body.append(dialog);return dialog;
 }
 function open(from){(dialog||build());trigger=from||document.activeElement;dialog.querySelector('.install-app-body').replaceChildren(...body());if(!dialog.open)dialog.showModal();(dialog.querySelector('.install-app-primary')||dialog.querySelector('.install-app-done')).focus();}
 // Small "Install the app" buttons on the sign-in page and the kiosk pairing screen.
 function entry(text){const button=node('button',text,'install-app-link');button.type='button';button.dataset.installApp='';button.prepend(svg(downloadIcon));button.onclick=()=>open(button);return button;}
 function placeEntries(){
  if(installed())return;
  const login=document.getElementById('login-form');if(login&&!document.querySelector('.install-app-link-login')){const button=entry('Install the app');button.classList.add('install-app-link-login');login.closest('section')?.append(button);}
  const pair=document.getElementById('kiosk-pair');if(pair&&!document.querySelector('.install-app-link-kiosk')){const button=entry('Install as an app');button.classList.add('install-app-link-kiosk');pair.append(button);}
 }
 function sync(){const hide=installed();for(const element of document.querySelectorAll('[data-install-app]'))element.hidden=hide;}
 matchMedia('(display-mode: standalone)').addEventListener?.('change',sync);
 window.appInstall={open,installed,canPrompt:()=>Boolean(deferred),sync};
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>{placeEntries();sync();});else{placeEntries();sync();}
})();
