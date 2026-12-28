const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
// Runs the real Create menu code from public/communications.js against a tiny fake page.
function page({grants=['comms.chat','comms.post.company']}={}){
 const source=fs.readFileSync(require.resolve('./public/communications.js'),'utf8'),start=source.indexOf(' let closeInboxMenu=null;'),end=source.indexOf(' function showInbox(');assert.ok(start>0&&end>start);
 const listeners=[],opened=[],actions=element('div');let focused=null;
 function element(tag,text,className){const item={tag,textContent:text||'',className:className||'',children:[],parent:null,attributes:{},events:{},hidden:false,setAttribute(name,value){this.attributes[name]=String(value);},append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}},remove(){if(this.parent)this.parent.children=this.parent.children.filter(child=>child!==this);this.parent=null;},contains(target){return target===this||this.children.some(child=>child.contains(target));},querySelector(){return this.children.find(child=>child.tag==='button')||null;},addEventListener(name,run){this.events[name]=run;},focus(){focused=this;}};return item;}
 const document={body:{classList:{toggle(){}}},querySelector:()=>actions,addEventListener:(name,run)=>listeners.push(run),removeEventListener:(name,run)=>{const index=listeners.indexOf(run);if(index>=0)listeners.splice(index,1);}};
 const context={document,location:{hash:''},$:id=>actions.children.find(child=>child.id===id)||null,node:element,appAccess:{can:key=>grants.includes(key)},postEditor:()=>opened.push('post'),createGroup:()=>opened.push('group'),setTimeout:()=>{}};
 vm.runInNewContext(source.slice(start,end)+';this.inboxActions=inboxActions;',context);context.inboxActions(true);
 const button=()=>context.$('comms-inbox-create'),menus=()=>actions.children.filter(child=>child.className==='comms-inbox-menu');
 // A real press reaches the page as pointerdown first, then the click.
 const press=target=>{for(const run of [...listeners])run({target});target.onclick?.();};
 return{button,menus,press,opened,listeners,element,show:on=>context.inboxActions(on),focused:()=>focused};
}
test('pressing Create again closes its menu instead of stacking another one',()=>{const app=page(),create=app.button();assert.equal(create.attributes['aria-expanded'],'false');
 for(let round=0;round<4;round++){app.press(create);assert.equal(app.menus().length,1);assert.equal(create.attributes['aria-expanded'],'true');assert.equal(app.listeners.length,1);app.press(create);assert.equal(app.menus().length,0);assert.equal(create.attributes['aria-expanded'],'false');assert.equal(app.listeners.length,0);}
 // Clicks with no pointer event (keyboard, screen readers) behave the same.
 create.onclick();create.onclick();create.onclick();assert.equal(app.menus().length,1);});
test('the Create menu closes on a choice, Escape, an outside press and leaving the list',()=>{const app=page(),create=app.button();
 app.press(create);const [menu]=app.menus();assert.deepEqual(menu.children.map(item=>item.textContent),['New post','New message','New group']);app.press(menu.children[2]);assert.equal(app.menus().length,0);assert.deepEqual(app.opened,['group']);
 app.press(create);app.menus()[0].events.keydown({key:'Escape'});assert.equal(app.menus().length,0);assert.equal(app.focused(),create);
 app.press(create);app.press(app.element('a'));assert.equal(app.menus().length,0);
 app.press(create);app.show(false);assert.equal(app.menus().length,0);assert.equal(create.hidden,true);app.show(true);assert.equal(app.menus().length,0);assert.equal(app.button(),create);app.press(create);assert.equal(app.menus().length,1);});
