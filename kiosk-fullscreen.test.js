const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const shell=require('./persistent-shell'),files=require('./public-files');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
test('the kiosk full screen choice is a shared, remembered, display-only module on both kiosk screens',()=>{
 assert.equal(files['/kiosk-fullscreen.js'],'kiosk-fullscreen.js');
 assert.match(read('public/kiosk.html'),/<script src="\/kiosk-fullscreen\.js" defer><\/script><script src="\/kiosk\.js"/);
 assert.match(read('server.js'),/<script src="\/kiosk-fullscreen\.js" defer><\/script><script src="\/kiosk-session\.js"/);
 const page='<html><head><script src="/kiosk-fullscreen.js" defer></script><script src="/kiosk-session.js" defer></script></head><body></body></html>';
 assert.match(shell.render(page,false),/kiosk-fullscreen\.js/,'the parent shell keeps the module');
 assert.doesNotMatch(shell.render(page,true),/kiosk-fullscreen\.js/,'content frames never load it');
 const source=read('public/kiosk-fullscreen.js');
 assert.match(source,/localStorage\.setItem\(KEY,on\?'on':'off'\)/);assert.doesNotMatch(source,/fetch\(/,'nothing is saved on the server');
 assert.match(read('public/page-bridge.js'),/kioskFullscreen\?\.resumeFromFrame/,'content frame taps resume full screen');
 assert.match(read('public/kiosk-session.js'),/kioskFullscreen\.bind\(button\)/);
});
