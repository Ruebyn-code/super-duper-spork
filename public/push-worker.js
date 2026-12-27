/* Phone alerts only (docs/phone-alerts.md): shows an alert sent by this OpStack server and opens the right page when it is
   tapped. It never intercepts requests, caches pages or works offline. */
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('push',event=>{
 let data={};try{data=event.data?.json()||{};}catch{}
 const href=typeof data.href==='string'&&/^\/(?!\/)/.test(data.href)?data.href:'/home';
 event.waitUntil(self.registration.showNotification(String(data.title||'New OpStack notification'),{body:String(data.body||''),tag:String(data.tag||'opstack'),renotify:true,icon:'/app-icon-192.png',badge:'/app-icon-192.png',data:{href}}));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();const href=event.notification.data?.href||'/home';
 event.waitUntil((async()=>{
  // An open OpStack page changes page itself, so unsaved work still gets its usual warning. Sign-in and kiosk pages don't count.
  const pages=(await self.clients.matchAll({type:'window',includeUncontrolled:true})).filter(client=>client.frameType!=='nested'&&!/^\/(login|setup|accept-invite|reset-password|kiosk|opstack)(\/|$)/.test(new URL(client.url).pathname)),page=pages.find(client=>client.focused)||pages[0];
  if(page){try{await page.focus();}catch{}page.postMessage({type:'opstack-open',href});return;}
  await self.clients.openWindow(href);
 })());
});
