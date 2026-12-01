/* Kiosk full screen: one remembered choice per device (browser storage), shared by the locked kiosk screen and the
   signed-in kiosk app. Browsers only allow full screen from a tap or key press, so when the choice is on and the page
   is not full screen (after a reload, sign-in, sign-out or Escape) the next real tap/key press goes full screen again.
   Only the Full screen buttons change the choice; display only — nothing is saved on the server. */
(()=>{
 if(window.kioskFullscreen)return;
 const KEY='opstack-kiosk-fullscreen',buttons=new Set();
 const supported=()=>Boolean(document.documentElement.requestFullscreen&&document.fullscreenEnabled!==false);
 const active=()=>Boolean(document.fullscreenElement);
 function wanted(){try{return localStorage.getItem(KEY)==='on';}catch{return false;}}
 function remember(on){try{localStorage.setItem(KEY,on?'on':'off');}catch{}}
 async function enter(){if(active()||!supported())return true;try{await document.documentElement.requestFullscreen({navigationUI:'hide'});return true;}catch{return false;}}
 async function leave(){if(!active())return;try{await document.exitFullscreen();}catch{}}
 function sync(){const on=wanted();for(const button of buttons){if(!button.isConnected){buttons.delete(button);continue;}const label=on?'Exit full screen':'Full screen';button.setAttribute('aria-pressed',String(on));button.title=label;button.setAttribute('aria-label',label);button.classList.toggle('is-on',on);const text=button.querySelector('.kiosk-fullscreen-label');if(text)text.textContent=label;}document.documentElement.classList.toggle('kiosk-fullscreen-on',on);}
 // Returns false when the browser refused, so callers can explain the device setting instead.
 async function toggle(){const on=!wanted();remember(on);sync();if(on)return enter();await leave();return true;}
 function bind(button){if(!button||buttons.has(button))return button;buttons.add(button);button.addEventListener('click',async event=>{event.preventDefault();const ok=await toggle();if(!ok)button.dispatchEvent(new CustomEvent('kiosk-fullscreen-refused',{bubbles:true}));});sync();return button;}
 // Re-enter on the next genuine interaction while the remembered choice is on. Clicks on the toggle itself are left to it.
 function resume(event){if(!event.isTrusted||!wanted()||active()||event.target?.closest?.('[data-kiosk-fullscreen]'))return;enter();}
 for(const name of ['click','keydown','touchend'])document.addEventListener(name,resume,true);
 document.addEventListener('fullscreenchange',sync);
 window.addEventListener('storage',event=>{if(event.key===KEY)sync();});
 // Content frames relay their real taps here (page-bridge.js); a child frame's activation also counts for this window.
 function resumeFromFrame(){if(wanted()&&!active())enter();}
 window.kioskFullscreen={bind,toggle,wanted,enter,supported,sync,resumeFromFrame,key:KEY};
})();
