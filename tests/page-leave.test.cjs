const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../js/page-leave.js'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../css/page-leave.css'),'utf8');
const turn=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
class FakeEvent {
  constructor(type,options={}){Object.assign(this,{type,defaultPrevented:false,stopped:false,...options});}
  preventDefault(){this.defaultPrevented=true;}
  stopImmediatePropagation(){this.stopped=true;}
}
function page({popover=true,popoverError,onAssign,storage=new Map(),blockedStore=false,locks,navigation={canGoForward:false}}={}){
  const listeners={},timers=new Map(),moves=[],errors=[];
  let now=0,id=0;const historyCalls=[],capture={};
  function element(tagName){
    const events=new Map();
    const node={tagName,children:[],attributes:{},className:'',textContent:'',style:{},
      setAttribute(key,value){this.attributes[key]=String(value);},getAttribute(key){return this.attributes[key]??null;},
      removeAttribute(key){delete this.attributes[key];},get open(){return Object.hasOwn(this.attributes,'open');},
      addEventListener(type,fn){if(!events.has(type))events.set(type,new Set());events.get(type).add(fn);},
      removeEventListener(type,fn){events.get(type)?.delete(fn);},listenerCount(type){return events.get(type)?.size||0;},
      emit(type,extra={}){const event={type,target:this,...extra};for(const fn of [...(events.get(type)||[])])fn(event);},
      append(...children){for(const child of children){child.parentElement=this;this.children.push(child);}},
      remove(){const parent=this.parentElement;if(parent)parent.children.splice(parent.children.indexOf(this),1);this.parentElement=null;},
      matches(selector){return selector==='dialog'&&this.tagName==='dialog';},
      closest(selector){
        if(selector==='dialog[open]'&&this.tagName==='dialog'&&this.open)return this;
        if(selector.startsWith('button,')&&this.tagName==='button')return this;
        if(selector.includes('[data-close]')&&Object.hasOwn(this.attributes,'data-close'))return this;
        return this.parentElement?.closest(selector)||null;
      },
      dispatchEvent(event){
        event.target=this;listeners[event.type]?.(event);
        if(!event.stopped)for(const fn of [...(events.get(event.type)||[])])fn(event);
        return !event.defaultPrevented;
      },
      click(){this.dispatchEvent(new FakeEvent('click',{button:0,clientX:0,clientY:0}));},
      requestClose(){if(this.dispatchEvent(new FakeEvent('cancel',{cancelable:true}))&&this.open)this.close();},
      close(){listeners.beforetoggle?.({target:this,newState:'closed'});this.removeAttribute('open');listeners.close?.({target:this});},
      focus(){document.activeElement=this;}};
    if(popover)node.showPopover=function(){assert.equal(this.getAttribute('popover'),'manual');if(popoverError)throw popoverError;this.popoverOpen=true;};
    return node;
  }
  const body=element('body'),initialFocus=element('input');
  const document={body,activeElement:initialFocus,createElement:element,
    querySelectorAll:selector=>{
      assert.equal(selector,'dialog[open]');
      const visit=n=>[...(n.tagName==='dialog'&&n.open?[n]:[]),...n.children.flatMap(visit)];
      return visit(body);
    },
    addEventListener:(type,fn,option)=>{listeners[type]=fn;capture[type]=option;}};
  // 이동이 취소되면 새 문서나 pageshow가 생기지 않는다. assign은 요청만 기록하고 이 문서를 유지한다.
  const location={href:'https://example.test/app/index.html',origin:'https://example.test',assign:href=>{onAssign?.();moves.push(href);}};
  const history={state:{existing:42},pushState(state,blank,url){historyCalls.push(['push',url]);this.state=state;},
    back(){historyCalls.push(['back']);this.state={existing:42};}};
  const localStorage={getItem(k){if(blockedStore)throw Error('read denied');return storage.get(k)??null;},
    setItem(k,v){if(blockedStore)throw Error('write denied');storage.set(k,v);},
    removeItem(k){if(blockedStore)throw Error('write denied');storage.delete(k);}};
  const context=vm.createContext({URL,Event:FakeEvent,MouseEvent:FakeEvent,location,document,history,navigation,localStorage,queueMicrotask,AbortController,navigator:{locks},console:{error:error=>errors.push(error)},
    addEventListener:(type,fn)=>listeners[type]=fn,
    setTimeout:(fn,ms)=>{if(ms===0)return setImmediate(fn);timers.set(++id,{fn,at:now+ms});return id;},clearTimeout:key=>timers.delete(key)});
  const leave=vm.runInContext(source+'\npageLeave',context);
  function click({href='assets.html',attrs={},target,parent=body, ...options}={}){
    const attributes={href,...attrs},link={hasAttribute:key=>Object.hasOwn(attributes,key),getAttribute:key=>attributes[key]??null,
      closest:selector=>{assert.equal(selector,'dialog[open]');return parent.closest(selector);}};
    const event={button:0,defaultPrevented:false,target:target||{closest:selector=>selector==='a[href]'?link:null},
      preventDefault(){this.defaultPrevented=true;},...options};
    listeners.click(event);return event;
  }
  async function advance(ms){
    now+=ms;
    for(const [key,timer] of [...timers])if(timer.at<=now){timers.delete(key);timer.fn();}
    await turn();
  }
  const findWaiting=node=>node.className==='page-leave'?node:node.children.map(findWaiting).find(Boolean);
  function dispatch(type,extra={}){
    const ev={defaultPrevented:false,stopped:false,preventDefault(){this.defaultPrevented=true;},stopImmediatePropagation(){this.stopped=true;},...extra};
    listeners[type]?.(ev);return ev;
  }
  return {leave,click,moves,timers,advance,body,document,initialFocus,errors,context,waiting:()=>findWaiting(body),
    show:(persisted=true)=>listeners.pageshow({persisted}),history,historyCalls,location,capture,dispatch,storage};
}

test('대기 화면 스타일은 CSS에 있고 content·message·spinner 규칙과 대비 배경만 남긴다',()=>{
  const rule=selector=>{
    const match=css.match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*\\{([^}]+)\\}'));
    assert.ok(match,`${selector} 규칙이 있어야 한다`);
    return Object.fromEntries(match[1].split(';').filter(s=>s.trim()).map(s=>{const at=s.indexOf(':');return [s.slice(0,at).trim(),s.slice(at+1).trim()];}));
  };
  const content=rule('.page-leave-content'),message=rule('.page-leave-message'),spinner=rule('.page-leave-spinner');
  assert.equal(content.display,'flex');assert.equal(content['flex-direction'],'column');assert.equal(content['align-items'],'center');assert.equal(content.gap,'16px');
  assert.equal(message['font-size'],'15px');assert.equal(message['font-weight'],'600');assert.equal(message.color,'var(--text)');assert.equal(message['letter-spacing'],'-.02em');
  assert.equal(spinner.margin,'0');assert.equal(rule('.page-leave').background,'var(--top)');
  assert.doesNotMatch(css,/\.page-leave-(?:panel|title|hint)\b/,'사용하지 않는 카드 규칙은 제거한다');
  assert.doesNotMatch(source,/\b(?:waiting|group|spinner|label)\.style\b/,'CSS를 인라인 스타일로 덮어쓰지 않는다');
});

test('동기화 대기는 카드 없이 회전 표시·문구·읽기 도구용 안내를 즉시 만들고 포커스를 유지한다',async()=>{
  const h=page(),work=deferred();let calls=0;
  h.leave.register({pending:()=>true,flush:()=>{calls++;return work.promise;}});
  h.click();
  const waiting=h.waiting();assert.ok(waiting,'기다리는 이유가 클릭 직후 보여야 한다');
  assert.equal(calls,0);assert.equal(waiting.getAttribute('role'),'status');
  assert.equal(waiting.getAttribute('aria-live'),'polite');assert.equal(waiting.getAttribute('aria-atomic'),'true');
  const [group,message]=waiting.children,[spinner,label]=group.children;
  assert.equal(waiting.children.length,2);assert.equal(group.className,'page-leave-content');
  assert.equal(group.children.length,2);assert.equal(spinner.className,'page-leave-spinner');
  assert.equal(spinner.getAttribute('aria-hidden'),'true');
  assert.equal(label.className,'page-leave-message');assert.equal(label.textContent,'동기화 대기 중…');
  assert.equal(label.getAttribute('aria-hidden'),'true','같은 안내를 읽기 도구에 중복 전달하지 않는다');
  assert.equal(message.className,'sync-status sr-only');assert.equal(message.textContent,'동기화 대기 중… 잠시 후 다음 화면으로 이동합니다.');
  assert.equal(waiting.popoverOpen,true,'열린 설정 창 위에서도 안내를 표시한다');
  assert.equal(h.document.activeElement,h.initialFocus,'입력을 강제로 확정하지 않는다');
  await turn();work.resolve();await turn();
  assert.equal(h.waiting(),undefined,'동기화 대기가 끝나면 다음 문서의 로딩과 관계없이 안내를 닫는다');
});

test('완료·실패·4초 경과 뒤 이동이 취소돼도 안내를 닫고 링크를 다시 사용할 수 있다',async t=>{
  for(const reason of ['완료','거부','동기 예외','4초 경과'])await t.test(reason,async()=>{
    const work=deferred(),visibleAtAssign=[];
    const h=page({onAssign:()=>visibleAtAssign.push(!!h.waiting())});let pending=true;
    h.leave.register({pending:()=>pending,flush:()=>{if(reason==='동기 예외')throw Error('synthetic failure');return work.promise;}});
    h.click();assert.ok(h.waiting());await turn();
    if(reason==='완료')work.resolve();
    else if(reason==='거부')work.reject(Error('synthetic failure'));
    else if(reason==='4초 경과')await h.advance(4000);
    await turn();
    assert.deepEqual(visibleAtAssign,[false],'이동 요청 전에 안내를 닫아야 한다');
    assert.equal(h.waiting(),undefined);assert.equal(h.moves.length,1);assert.equal(h.timers.size,0);
    // pageshow 없이도, 대기 없는 다음 클릭은 브라우저가 원래대로 이동할 수 있어야 한다.
    pending=false;assert.equal(h.click({href:'valuation.html'}).defaultPrevented,false,'이동 취소 뒤 링크 잠금을 풀어야 한다');
  });
});

test('4초 뒤 이동을 취소하고 다시 기다릴 때 앞선 동기화의 늦은 완료가 새 안내를 닫지 않는다',async()=>{
  const h=page(),first=deferred(),second=deferred();let calls=0;
  h.leave.register({pending:()=>true,flush:()=>++calls===1?first.promise:second.promise});
  h.click();await turn();await h.advance(4000);
  assert.equal(h.waiting(),undefined);assert.equal(h.moves.length,1);
  h.click({href:'valuation.html'});const waiting=h.waiting();assert.ok(waiting);await turn();
  assert.equal(calls,2,'이동 취소 뒤에도 새 동기화를 기다릴 수 있어야 한다');
  first.resolve();await turn();assert.equal(h.waiting(),waiting);assert.equal(h.moves.length,1);
  second.resolve();await turn();assert.equal(h.waiting(),undefined);assert.equal(h.timers.size,0);
  assert.deepEqual(h.moves,['https://example.test/app/assets.html','https://example.test/app/valuation.html']);
});

test('대기 없는 이동과 대상 아닌 클릭에는 동기화 안내를 만들지 않는다',()=>{
  const h=page();
  h.click();assert.equal(h.body.children.length,0);
  h.leave.register({pending:()=>false,flush:()=>assert.fail('대기 없음')});
  h.click();assert.equal(h.body.children.length,0);
  h.leave.register({pending:()=>true,flush:()=>assert.fail('대상 아님')});
  h.click({href:'#section'});h.click({href:'assets.html',ctrlKey:true});
  assert.equal(h.body.children.length,0);
});

test('포커스가 body여도 창 안 링크의 대기 안내는 그 창에 붙는다',async()=>{
  const h=page(),dialog=h.document.createElement('dialog'),work=deferred();
  dialog.setAttribute('open','');h.body.append(dialog);h.document.activeElement=h.body;
  h.leave.register({pending:()=>true,flush:()=>work.promise});h.click({parent:dialog});
  assert.equal(h.waiting().parentElement,dialog,'모달 밖의 안내는 화면 읽기 도구에서 제외된다');
  assert.equal(h.waiting().popoverOpen,true);assert.equal(h.document.activeElement,h.body);
  await turn();work.resolve();await turn();assert.equal(h.waiting(),undefined);
});

test('포커스가 창 안에 있어도 창 밖 링크의 대기 안내는 body에 붙는다',async()=>{
  const h=page(),dialog=h.document.createElement('dialog'),work=deferred();
  dialog.setAttribute('open','');h.body.append(dialog);dialog.append(h.initialFocus);
  h.leave.register({pending:()=>true,flush:()=>work.promise});h.click();
  assert.equal(h.waiting().parentElement,h.body,'포커스 대신 누른 링크의 위치를 따라야 한다');
  assert.equal(h.document.activeElement,h.initialFocus);
  await turn();work.resolve();await turn();assert.equal(h.waiting(),undefined);
});

test('showPopover가 예외를 던져도 오류만 기록하고 flush 뒤 이동한다',async()=>{
  const error=Error('synthetic popover failure'),h=page({popoverError:error}),work=deferred();let calls=0;
  h.leave.register({pending:()=>true,flush:()=>{calls++;return work.promise;}});
  assert.equal(h.click().defaultPrevented,true);assert.deepEqual(h.errors,[error]);
  assert.equal(h.click({href:'valuation.html'}).defaultPrevented,true);
  await turn();assert.equal(calls,1);assert.equal(h.moves.length,0);
  work.resolve();await turn();
  assert.deepEqual(h.moves,['https://example.test/app/assets.html']);assert.equal(h.waiting(),undefined);assert.equal(h.timers.size,0);
});

test('모달의 cancel·close·beforetoggle 닫힘은 이동 대기를 취소한다',async t=>{
  for(const type of ['cancel','close','beforetoggle'])await t.test(type,async()=>{
    const h=page(),dialog=h.document.createElement('dialog'),work=deferred();let pending=true;
    dialog.setAttribute('open','');h.body.append(dialog);
    h.leave.register({pending:()=>pending,flush:()=>work.promise});h.click({parent:dialog});await turn();
    if(type==='close')dialog.removeAttribute('open');
    dialog.emit(type,{newState:'closed'});
    assert.equal(h.waiting(),undefined,'창 닫힘과 함께 대기 표시를 정리해야 한다');
    for(const event of ['cancel','close','beforetoggle'])assert.equal(dialog.listenerCount(event),0);
    pending=false;assert.equal(h.click({href:'valuation.html'}).defaultPrevented,false,'창 닫힘 뒤 이동 잠금을 풀어야 한다');
    work.resolve();await turn();await h.advance(4000);
    assert.deepEqual(h.moves,[],'창을 닫은 뒤 이전 대기가 자동으로 이동하면 안 된다');assert.equal(h.timers.size,0);
  });
});

test('모달 close 이벤트가 오기 전에 닫혀도 완료·4초 경과 시 이동하지 않는다',async t=>{
  for(const end of ['flush 완료','4초 경과'])await t.test(end,async()=>{
    const h=page(),dialog=h.document.createElement('dialog'),work=deferred();
    dialog.setAttribute('open','');h.body.append(dialog);
    h.leave.register({pending:()=>true,flush:()=>work.promise});h.click({parent:dialog});await turn();
    dialog.removeAttribute('open'); // close 이벤트는 다음 작업에서 도착할 수 있다.
    if(end==='flush 완료'){work.resolve();await turn();}else await h.advance(4000);
    assert.deepEqual(h.moves,[]);assert.equal(h.waiting(),undefined);assert.equal(h.timers.size,0);
    for(const event of ['cancel','close','beforetoggle'])assert.equal(dialog.listenerCount(event),0);
  });
});

test('끝난 모달 감시는 제거하고 다시 열린 창의 늦은 close·여는 beforetoggle은 새 대기를 유지한다',async()=>{
  const h=page(),dialog=h.document.createElement('dialog'),first=deferred(),second=deferred();let calls=0;
  dialog.setAttribute('open','');h.body.append(dialog);
  h.leave.register({pending:()=>true,flush:()=>++calls===1?first.promise:second.promise});
  h.click({parent:dialog});await turn();first.resolve();await turn();
  for(const event of ['cancel','close','beforetoggle'])assert.equal(dialog.listenerCount(event),0,'종료한 대기의 모달 감시를 해제한다');
  h.click({parent:dialog,href:'valuation.html'});await turn();const waiting=h.waiting();assert.ok(waiting);
  dialog.emit('close');dialog.emit('beforetoggle',{newState:'open'});
  assert.equal(h.waiting(),waiting);assert.equal(h.moves.length,1,'다시 열린 창의 이전 닫힘 이벤트를 무시한다');
  second.resolve();await turn();assert.equal(h.waiting(),undefined);
  assert.deepEqual(h.moves,['https://example.test/app/assets.html','https://example.test/app/valuation.html']);
  for(const event of ['cancel','close','beforetoggle'])assert.equal(dialog.listenerCount(event),0);
});

test('persisted:false인 pageshow는 안내·잠금·이동 대기를 유지한다',async t=>{
  for(const end of ['flush 완료','4초 경과'])await t.test(end,async()=>{
    const h=page(),work=deferred();let calls=0;
    h.leave.register({pending:()=>true,flush:()=>{calls++;return work.promise;}});h.click();await turn();const waiting=h.waiting();
    h.show(false);assert.equal(h.waiting(),waiting);assert.deepEqual(h.moves,[]);
    h.click({href:'valuation.html'});await turn();assert.equal(calls,1,'일반 pageshow가 잠금을 풀면 안 된다');
    if(end==='flush 완료'){work.resolve();await turn();}else await h.advance(4000);
    assert.deepEqual(h.moves,['https://example.test/app/assets.html']);assert.equal(h.waiting(),undefined);assert.equal(h.timers.size,0);
  });
});

test('popover가 없는 브라우저도 동기화 안내와 기존 이동을 유지한다',async()=>{
  const h=page({popover:false}),work=deferred();
  h.leave.register({pending:()=>true,flush:()=>work.promise});h.click();
  assert.ok(h.waiting());assert.equal(h.waiting().getAttribute('popover'),null);
  await turn();work.resolve();await turn();assert.equal(h.moves.length,1);
});

test('동기화 대기 안내는 연속 클릭에도 하나이며 뒤로 가기 복원 때 제거한다',async t=>{
  for(const end of ['flush 완료','4초 경과'])await t.test(end,async()=>{
    const h=page(),work=deferred();let pending=true;
    h.leave.register({pending:()=>pending,flush:()=>work.promise});h.click();
    const first=h.waiting();h.click({href:'valuation.html'});
    assert.equal(h.body.children.length,1);assert.equal(h.waiting(),first);await turn();
    h.show();assert.equal(h.body.children.length,0,'flush가 끝나기 전에 복원해도 안내를 제거해야 한다');
    pending=false;assert.equal(h.click({href:'valuation.html'}).defaultPrevented,false,'복원 시 링크 잠금도 해제해야 한다');
    if(end==='flush 완료'){work.resolve();await turn();}else await h.advance(4000);
    assert.deepEqual(h.moves,[],'복원이 무효로 한 대기는 이전 링크로 이동하면 안 된다');assert.equal(h.timers.size,0);
    work.resolve();await turn();await h.advance(4000);assert.deepEqual(h.moves,[]);
  });
});

test('대기 중 복원 뒤 새 대기를 시작하면 앞선 완료·4초 경과가 새 안내와 링크 잠금을 건드리지 않는다',async t=>{
  for(const end of ['flush 완료','4초 경과'])await t.test(end,async()=>{
    const h=page(),first=deferred(),second=deferred();let calls=0;
    h.leave.register({pending:()=>true,flush:()=>++calls===1?first.promise:second.promise});
    h.click();await turn();await h.advance(1000);h.show();
    assert.equal(h.waiting(),undefined);h.click({href:'valuation.html'});const waiting=h.waiting();assert.ok(waiting);await turn();
    if(end==='flush 완료'){first.resolve();await turn();}else await h.advance(3000);
    assert.equal(h.waiting(),waiting,'앞선 대기의 종료가 새 안내를 지우면 안 된다');assert.deepEqual(h.moves,[]);
    assert.equal(h.timers.size,1,'새 대기의 타이머만 남아야 한다');
    h.click({href:'other.html'});await turn();assert.equal(calls,2,'앞선 대기가 새 링크 잠금을 풀면 안 된다');
    second.resolve();await turn();assert.equal(h.waiting(),undefined);assert.equal(h.timers.size,0);
    assert.deepEqual(h.moves,['https://example.test/app/valuation.html']);
    first.resolve();await turn();await h.advance(4000);assert.deepEqual(h.moves,['https://example.test/app/valuation.html']);
  });
});

test('pending이 있으면 기본 이동을 막고 4초를 기다리지 않고 flush 완료 즉시 이동한다',async()=>{
  const h=page(),work=deferred();let calls=0;
  h.leave.register({pending:()=>true,flush:()=>{calls++;return work.promise;}});
  assert.equal(h.click({href:'assets.html?tab=ledger#month'}).defaultPrevented,true);
  await turn();assert.equal(calls,1);assert.equal(h.moves.length,0);
  await h.advance(25);work.resolve();await turn();
  assert.deepEqual(h.moves,['https://example.test/app/assets.html?tab=ledger#month']);assert.equal(h.timers.size,0);
});

test('flush 실패·동기 예외도 4초를 기다리지 않고 이동한다',async()=>{
  for(const flush of [()=>Promise.reject(Error('synthetic failure')),()=>{throw Error('synthetic failure');}]){
    const h=page();h.leave.register({pending:()=>true,flush});
    assert.equal(h.click().defaultPrevented,true);await turn();
    assert.equal(h.moves.length,1);assert.equal(h.timers.size,0);
  }
});

test('flush가 끝나지 않아도 4초에 이동하고 나중에 완료돼도 다시 이동하지 않는다',async()=>{
  const h=page(),work=deferred();h.leave.register({pending:()=>true,flush:()=>work.promise});
  h.click();await turn();await h.advance(3999);assert.equal(h.moves.length,0);
  await h.advance(1);assert.equal(h.moves.length,1);
  work.resolve();await turn();await h.advance(4000);assert.equal(h.moves.length,1);
});

test('pending이 없으면 기본 이동을 막거나 flush하지 않는다',async()=>{
  const h=page();assert.equal(h.click().defaultPrevented,false);
  h.leave.register({pending:()=>false,flush:()=>assert.fail('대기 없음')});
  assert.equal(h.click().defaultPrevented,false);await turn();
  assert.equal(h.moves.length,0);assert.equal(h.timers.size,0);
});

test('새 탭·수정키·외부·다운로드·페이지 이동이 아닌 클릭에는 개입하지 않는다',async t=>{
  const cases={
    '가운데 버튼':{button:1},'오른쪽 버튼':{button:2},Ctrl:{ctrlKey:true},Meta:{metaKey:true},Shift:{shiftKey:true},Alt:{altKey:true},
    '새 탭':{attrs:{target:'_blank'}},'target 속성':{attrs:{target:'_self'}},'빈 target':{attrs:{target:''}},
    download:{attrs:{download:''}},'다른 사이트':{href:'https://other.test/assets.html'},
    '다른 프로토콜':{href:'http://example.test/assets.html'},'다른 포트':{href:'https://example.test:8443/assets.html'},
    JSON:{href:'data/example.json'},'문서 안 위치':{href:'#section'},'빈 주소':{href:''},'잘못된 주소':{href:'https://['},
    '링크 밖':{target:{closest:()=>null}},'다른 처리기가 막은 클릭':{defaultPrevented:true}
  };
  for(const [name,options] of Object.entries(cases))await t.test(name,async()=>{
    const h=page();h.leave.register({pending:()=>assert.fail('대상 링크 아님'),flush:()=>assert.fail('대상 링크 아님')});
    const event=h.click(options);assert.equal(event.defaultPrevented,!!options.defaultPrevented);
    await turn();assert.equal(h.moves.length,0);assert.equal(h.timers.size,0);
  });
});

test('등록자 중 pending인 flush만 모두 끝나면 이동한다',async()=>{
  const h=page(),work=deferred();let calls=0;
  h.leave.register({pending:()=>false,flush:()=>assert.fail('대기 아님')});
  h.leave.register({pending:()=>true,flush:()=>{calls++;return Promise.reject(Error('synthetic failure'));}});
  h.leave.register({pending:()=>true,flush:()=>{calls++;return work.promise;}});
  h.click();await turn();assert.equal(calls,2);assert.equal(h.moves.length,0);
  work.resolve();await turn();assert.equal(h.moves.length,1);
});

test('기다리는 동안 연속 클릭은 무시하고 첫 주소로 한 번만 이동한다',async()=>{
  const h=page(),work=deferred();let calls=0;
  h.leave.register({pending:()=>true,flush:()=>{calls++;return work.promise;}});
  assert.equal(h.click().defaultPrevented,true);
  assert.equal(h.click({href:'valuation.html'}).defaultPrevented,true);
  await turn();assert.equal(calls,1);
  work.resolve();await turn();
  assert.deepEqual(h.moves,['https://example.test/app/assets.html']);
});

test('뒤로 가기로 복원된 페이지에서는 다음 링크 이동도 처리한다',async()=>{
  const h=page();let calls=0;
  h.leave.register({pending:()=>true,flush:async()=>{calls++;}});
  h.click();await turn();h.show();h.click({href:'valuation.html'});await turn();
  assert.equal(calls,2);assert.equal(h.moves.length,2);
});

test('pageLeave.wait는 열린 창 위에 지정 문구로 동기화 진행 중 화면을 띄우고 완료 뒤 후속 동작을 실행한다',async()=>{
  const h=page(),dialog=h.document.createElement('dialog'),btn=h.document.createElement('button'),work=deferred();
  dialog.setAttribute('open','');dialog.append(btn);h.body.append(dialog);h.document.activeElement=h.body;
  const finishes=[];let workCalls=0;
  const started=h.leave.wait(btn,()=>{workCalls++;return work.promise;},info=>finishes.push({info,visible:!!h.waiting()}),{
    label:'동기화 진행 중…',
    announce:'동기화 진행 중… 동기화가 끝나면 삭제를 진행합니다.'
  });
  assert.equal(started,true);
  const waiting=h.waiting();assert.ok(waiting);
  assert.equal(waiting.parentElement,dialog,'포커스가 body여도 누른 버튼이 있는 열린 창 안에 붙는다');
  assert.equal(waiting.popoverOpen,true);
  assert.equal(h.document.activeElement,h.body,'포커스를 강제로 옮기지 않는다');
  const [group,sr]=waiting.children,[,label]=group.children;
  assert.equal(label.textContent,'동기화 진행 중…');
  assert.equal(sr.textContent,'동기화 진행 중… 동기화가 끝나면 삭제를 진행합니다.');
  assert.equal(h.leave.wait(btn,()=>{workCalls++;},()=>finishes.push('dup')),false,'대기 중 중복 요청은 무시한다');
  assert.equal(h.click({href:'valuation.html'}).defaultPrevented,true,'대기 중 화면 이동 클릭도 막는다');
  await turn();assert.equal(workCalls,1);assert.equal(finishes.length,0);
  work.resolve();await turn();
  assert.equal(h.waiting(),undefined);assert.equal(h.timers.size,0);
  assert.deepEqual(finishes.map(f=>({timedOut:f.info.timedOut,visible:f.visible})),[{timedOut:false,visible:false}],'후속 동작 전에 안내를 닫고 완료 상태를 전달한다');
  assert.equal(h.leave.wait(btn,()=>Promise.resolve(),()=>finishes.push('next')),true,'완료 뒤 잠금이 풀린다');
  await turn();assert.equal(finishes.length,2);
});

test('pageLeave.wait는 모달 닫힘·bfcache 복원 시 대기 안내를 지우고 후속 동작을 취소한다',async t=>{
  for(const reason of ['cancel','close','beforetoggle','open 제거','pageshow 복원'])await t.test(reason,async()=>{
    const h=page(),dialog=h.document.createElement('dialog'),btn=h.document.createElement('button'),work=deferred();
    dialog.setAttribute('open','');dialog.append(btn);h.body.append(dialog);
    let ran=0;
    h.leave.wait(btn,()=>work.promise,()=>{ran++;},{label:'동기화 진행 중…'});
    await turn();assert.ok(h.waiting());
    if(reason==='pageshow 복원'){h.show(true);}
    else if(reason==='open 제거'){dialog.removeAttribute('open');}
    else{if(reason==='close')dialog.removeAttribute('open');dialog.emit(reason,{newState:'closed'});}
    if(reason!=='open 제거')assert.equal(h.waiting(),undefined);
    work.resolve();await turn();await h.advance(4000);
    assert.equal(ran,0,'취소된 대기는 후속 동작을 실행하지 않는다');
    assert.equal(h.waiting(),undefined);assert.equal(h.timers.size,0);
  });
});

test('pageLeave.wait는 4초 경과·작업 오류·showPopover 예외에서도 잠금을 풀고 정리한다',async t=>{
  for(const kind of ['4초 경과','거부','동기 예외','popover 예외'])await t.test(kind,async()=>{
    const h=page({popoverError:kind==='popover 예외'?Error('popover fail'):undefined}),work=deferred();
    const finishes=[];
    h.leave.wait(null,()=>{
      if(kind==='동기 예외')throw Error('sync fail');
      if(kind==='거부')return Promise.reject(Error('async fail'));
      return work.promise;
    },info=>finishes.push({timedOut:info.timedOut}));
    await turn();
    if(kind==='4초 경과'){await h.advance(3999);assert.equal(finishes.length,0);await h.advance(1);}
    else if(kind==='popover 예외'){work.resolve();await turn();}
    assert.equal(h.waiting(),undefined);assert.equal(h.timers.size,0);
    assert.deepEqual(finishes,[{timedOut:kind==='4초 경과'}]);
    if(kind==='4초 경과'){work.resolve();await turn();assert.equal(finishes.length,1,'시간 초과 뒤 늦은 완료는 무시한다');}
  });
});


test('앱 내부 링크 처리는 캡처 단계이며 브라우저 종료는 dirty·syncing일 때만 네이티브 알림을 요청한다',async()=>{
  const h=page();let dirty=false,syncing=false,pending=true,flushed=0;
  h.leave.register({dirty:()=>dirty,syncing:()=>syncing,pending:()=>pending,flush:()=>{flushed++;}});
  assert.equal(h.capture.click,true);
  assert.equal(h.dispatch('beforeunload').defaultPrevented,false,'단순 pending은 명시 dirty보다 우선하지 않는다');
  for(const mode of ['dirty','syncing']){
    dirty=mode==='dirty';syncing=mode==='syncing';
    assert.equal(h.dispatch('beforeunload').defaultPrevented,true);
  }
  assert.equal(flushed,0,'beforeunload에서 네트워크나 저장은 시작하지 않는다');
  h.click();await turn();assert.equal(flushed,1);
  await turn();assert.equal(h.dispatch('beforeunload').defaultPrevented,true,'취소된 내부 이동 뒤 네이티브 보호를 복구한다');
  const legacy=page();legacy.leave.register({pending:()=>true});
  assert.equal(legacy.dispatch('beforeunload').defaultPrevented,true,'옛 pending 계약의 보수적 대체 동작');
});

test('내부 assign 동안만 beforeunload를 우회하며 복원 때 이전 예외를 지운다',async()=>{
  const seen=[];const h=page({onAssign:()=>seen.push(h.dispatch('beforeunload').defaultPrevented)});
  h.leave.register({dirty:()=>true,pending:()=>true,flush:()=>{}});
  h.click();await turn();assert.deepEqual(seen,[false]);
  h.show();assert.equal(h.dispatch('beforeunload').defaultPrevented,true);
});

test('기기 대기 표시는 저장소와 플래너·자산·시나리오를 분리하고 값 하나만 기록한다',()=>{
  const shared=new Map(),a=page({storage:shared}),b=page({storage:shared});
  a.leave.markPending('planner','Example/Repo');b.leave.markPending('assets','example/repo');b.leave.markPending('scenarios','example/other');
  assert.equal(a.leave.hasPending('planner','example/repo'),true);
  assert.equal(a.leave.hasPending('scenarios','example/repo'),false);
  a.leave.clearPending('planner','example/repo');
  assert.equal(b.leave.hasPending('planner','example/repo'),false);
  assert.equal(b.leave.hasPending('assets','example/repo'),true);
  assert.equal(b.leave.hasPending('scenarios','example/other'),true);
  a.leave.markPending('planner','token-not-a-repo');a.leave.markPending('prices','example/repo');
  assert.deepEqual(JSON.parse(shared.get('etf-planner-sync-queue-v1')),{'example/repo:assets':1,'example/other:scenarios':1});
});

test('저장소 접근 거부와 깨진 대기 표시는 조용히 처리한다',()=>{
  const off=page({blockedStore:true});
  off.leave.markPending('planner','a/b');assert.equal(off.leave.hasPending('planner','a/b'),true);
  off.leave.clearPending('planner','a/b');assert.equal(off.leave.hasPending('planner','a/b'),false);
  const corrupt=page({storage:new Map([['etf-planner-sync-queue-v1','not-json']])});
  corrupt.leave.markPending('planner','a/b');assert.equal(corrupt.leave.hasPending('planner','a/b'),true);
});

function guarded(h,id='planDialog'){
  const dlg=h.document.createElement('dialog'),button=h.document.createElement('button');
  dlg.id=id;dlg.setAttribute('open','');button.setAttribute('data-close','');
  dlg.append(button);h.body.append(dlg);h.dispatch('beforetoggle',{target:dlg,newState:'open'});h.leave.notifySyncState();
  return {dlg,button,notice:()=>dlg.children.find(e=>e.className==='page-leave-toast')};
}

test('활성 동기화만 창의 일반 닫기·바깥·Escape·cancel을 캡처에서 막는다',()=>{
  const h=page();let syncing=false;
  h.leave.register({dirty:()=>true,syncing:()=>syncing,pending:()=>false});
  const {dlg,button,notice}=guarded(h);
  assert.equal(h.click({target:button}).defaultPrevented,false);
  syncing=true;h.leave.notifySyncState();
  assert.equal(h.capture.keydown,true);assert.equal(h.capture.cancel,true);
  assert.equal(notice().children[0].getAttribute('role'),'status');
  assert.equal(notice().children[0].getAttribute('aria-live'),'polite');
  assert.equal(h.click({target:button}).defaultPrevented,true);
  assert.equal(h.click({target:dlg}).defaultPrevented,true);
  assert.equal(h.dispatch('keydown',{key:'Escape',isComposing:true}).defaultPrevented,false);
  assert.equal(h.dispatch('keydown',{key:'Escape'}).defaultPrevented,true);
  assert.equal(h.dispatch('cancel',{target:dlg}).defaultPrevented,true);
  const save=h.document.createElement('button');dlg.append(save);
  assert.equal(h.click({target:save}).defaultPrevented,false,'저장 제출은 막지 않는다');
  assert.equal(h.dispatch('keydown',{key:'Enter'}).defaultPrevented,false);
  syncing=false;h.leave.notifySyncState();assert.equal(notice(),undefined);
  assert.equal(h.click({target:button}).defaultPrevented,false);
});

test('가장 위의 충돌·동기화·금 시세·알림 기록 창은 아래 창이 열려 있어도 닫을 수 있다',()=>{
  for(const id of ['conflictDialog','syncDialog','goldEstimateDialog','alertHistoryDialog']){
    const h=page();h.leave.register({syncing:()=>true});
    const lower=guarded(h);assert.ok(lower.notice());
    const upper=guarded(h,id);
    assert.equal(upper.notice(),undefined);assert.equal(lower.notice(),undefined);
    assert.equal(h.dispatch('keydown',{key:'Escape'}).defaultPrevented,false);
    assert.equal(h.dispatch('cancel',{target:upper.dlg}).defaultPrevented,false);
    assert.equal(h.click({target:upper.button}).defaultPrevented,false);
  }
});

test('다른 입력을 건드리지 않고 3초 또는 반복 시도 뒤 강제 닫기, 8초 뒤 지금 닫기를 제공한다',async()=>{
  for(const mode of ['3초','반복','8초']){
    const h=page();h.leave.register({syncing:()=>true});
    const {dlg,button,notice}=guarded(h);
    assert.equal(h.document.activeElement,h.initialFocus);
    if(mode==='3초'){h.click({target:button});await h.advance(2999);assert.equal(notice().children.length,1);await h.advance(1);}
    if(mode==='반복'){h.click({target:button});h.click({target:button});}
    if(mode==='8초'){
      await h.advance(8000);
      assert.equal(h.click({target:button}).defaultPrevented,false);
      assert.match(notice().children[0].textContent,/다음 접속 시 다시 동기화/);
    }
    const action=notice().children[1];
    assert.equal(action.textContent,mode==='8초'?'지금 닫기':'강제 닫기');
    action.emit('click');assert.equal(dlg.open,false);assert.equal(notice(),undefined);
    assert.deepEqual(h.historyCalls,[]);
  }
});

test('되돌아온 페이지에서 기존 기록을 그대로 두고 네이티브 닫기 요청만 막는다',()=>{
  const h=page();let syncing=true;h.leave.register({syncing:()=>syncing});
  const g=guarded(h);
  assert.equal(h.dispatch('cancel',{target:g.dlg,cancelable:true}).defaultPrevented,true);
  assert.match(g.notice().children[0].textContent,/동기화 중/);
  h.show(false);assert.ok(g.notice());h.show(true);assert.equal(g.notice(),undefined);
  h.dispatch('popstate');assert.deepEqual(h.historyCalls,[]);
  syncing=false;h.leave.notifySyncState();
  assert.equal(h.dispatch('cancel',{target:g.dlg,cancelable:true}).defaultPrevented,false);
});

test('오프라인으로 전환하면 진행 표시가 남아도 모달 보호를 끝낸다',()=>{
  const h=page();h.leave.register({syncing:()=>true});
  const g=guarded(h);h.click({target:g.button});assert.ok(g.notice());
  h.dispatch('offline');assert.equal(g.notice(),undefined);
  assert.equal(h.click({target:g.button}).defaultPrevented,false);
  assert.equal(h.dispatch('keydown',{key:'Escape'}).defaultPrevented,false);
  h.dispatch('online');assert.equal(h.click({target:g.button}).defaultPrevented,true);
});

test('이미 제한 시간이 지난 창은 예외 창이 열렸다 닫혀도 다시 잠기지 않는다',async()=>{
  const h=page();h.leave.register({syncing:()=>true});
  const lower=guarded(h);await h.advance(8000);
  assert.equal(h.click({target:lower.button}).defaultPrevented,false);
  const upper=guarded(h,'syncDialog');assert.equal(upper.notice(),undefined);upper.dlg.close();
  assert.equal(h.click({target:lower.button}).defaultPrevented,false);
  assert.match(lower.notice().children[0].textContent,/지연/);
});

test('창 정리 때 주소가 바뀌었으면 같은 표식이 남아도 뒤로 이동하지 않는다',()=>{
  const h=page();let syncing=true;h.leave.register({syncing:()=>syncing});
  const g=guarded(h);
  h.location.href+='?other=1#new';syncing=false;h.leave.notifySyncState();
  assert.equal(g.notice(),undefined);
  assert.equal(h.historyCalls.filter(([op])=>op==='back').length,0);
});

test('브라우저가 연속 뒤로가기를 강제로 허용하면 모달 안내를 즉시 해제한다',()=>{
  const h=page();h.leave.register({syncing:()=>true});
  const g=guarded(h);
  assert.equal(h.dispatch('cancel',{target:g.dlg,cancelable:true}).defaultPrevented,true);
  assert.equal(h.dispatch('cancel',{target:g.dlg,cancelable:false}).defaultPrevented,false);
  assert.equal(g.notice(),undefined);assert.deepEqual(h.historyCalls,[]);
});

test('기기에도 원격에도 남지 않은 입력이면 내부 링크 이동도 네이티브 종료 경고를 건너뛰지 않는다',async()=>{
  let cancel=false,memoryOnly=true;
  const h=page({onAssign:()=>{cancel=h.dispatch('beforeunload').defaultPrevented;}});
  h.leave.register({pending:()=>true,flush:()=>{},dirty:()=>memoryOnly,unpersisted:()=>memoryOnly});
  h.click();await turn();assert.equal(cancel,true);
  memoryOnly=false;h.click();await turn();assert.equal(cancel,false);
});

test('뒤로 돌아온 페이지에서 모달을 잠가도 원래 앞으로가기 항목은 자르지 않는다',()=>{
  for(const navigation of [{canGoForward:true},null]){
    const h=page({navigation});let active=true;h.leave.register({syncing:()=>active});
    const g=guarded(h);
    assert.deepEqual(h.historyCalls,[]);
    assert.equal(h.click({target:g.button}).defaultPrevented,true);
    h.dispatch('popstate');
    active=false;h.leave.notifySyncState();
    assert.deepEqual(h.historyCalls,[]);
  }
});

test('Navigation API에 보이지 않는 다른 출처의 앞으로가기까지 모달이 덮어쓰지 않는다',()=>{
  const h=page({navigation:{canGoForward:false}});h.leave.register({syncing:()=>true});
  const g=guarded(h);
  assert.deepEqual(h.historyCalls,[]);
  const ev=h.dispatch('cancel',{target:g.dlg});assert.equal(ev.defaultPrevented,true);
  assert.equal(g.dlg.open,true);
  h.dispatch('popstate');assert.deepEqual(h.historyCalls,[]);
});

test('시나리오 강제 닫기와 지금 닫기는 그 창의 보조 버튼 모양을 사용한다',async()=>{
  const h=page();h.leave.register({syncing:()=>true});const g=guarded(h,'savesDialog');
  h.click({target:g.button});h.click({target:g.button});
  assert.match(g.notice().children[1].className,/\bbtn-line\b/);
  await h.advance(8000);
  assert.equal(g.notice().children[1].textContent,'지금 닫기');
  assert.match(g.notice().children[1].className,/\bbtn-line\b/);
});

test('기기 저장 대기는 연결 없이 이탈과 내부 이동을 보호하고 성공·실패 뒤 정리한다',async()=>{
  let internal;const h=page({onAssign:()=>{internal=h.dispatch('beforeunload').defaultPrevented;}});
  const a=deferred(),b=deferred();
  assert.equal(h.leave.trackLocalSave(false),false);
  assert.equal(h.dispatch('beforeunload').defaultPrevented,false);
  const watch=h.leave.watchLocalSaves(),counts=w=>[w.saved,w.failed];assert.equal(watch.idle(),null,'저장 중이 아니면 기다리지 않는다');
  h.leave.trackLocalSave(true);h.leave.trackLocalSave(false);h.leave.trackLocalSave(undefined);assert.deepEqual(counts(watch),[1,1],'바로 끝난 저장도 세고, 결과가 없으면 세지 않는다');watch.stop();
  const first=h.leave.trackLocalSave(a.promise),second=h.leave.trackLocalSave(b.promise);let saved=0;const late=h.leave.watchLocalSaves();late.idle().then(()=>saved++);
  assert.equal(h.dispatch('beforeunload').defaultPrevented,true);
  h.leave.register({pending:()=>true,dirty:()=>false,flush:()=>{}});
  h.click();await turn();assert.equal(internal,true,'내부 assign도 실제 쓰기 전에는 우회하지 않는다');
  a.resolve(true);assert.equal(await first,true);
  await turn();assert.equal(saved,0,'모든 쓰기가 끝나야 알린다');assert.deepEqual(counts(late),[1,0],'먼저 시작한 저장의 결과도 센다');
  assert.equal(h.dispatch('beforeunload').defaultPrevented,true,'다른 쓰기가 남아 있으면 해제하지 않는다');
  b.reject(Error('synthetic failure'));await assert.rejects(second,/synthetic failure/);
  await turn();assert.equal(saved,1);assert.equal(late.idle(),null);assert.deepEqual(counts(late),[1,1],'예외로 끝난 저장은 실패');assert.deepEqual(counts(watch),[1,1],'그만둔 뒤에는 세지 않는다');
  assert.equal(h.dispatch('beforeunload').defaultPrevented,false);
});

test('오프라인 기기 쓰기는 클릭·바깥·Escape·닫기 요청에서 보호하고 8초 뒤 미저장을 안내한다',async()=>{
  const h=page(),work=deferred();
  const g=guarded(h);
  h.dispatch('offline');
  const save=h.leave.trackLocalSave(work.promise);
  assert.equal(h.click({target:g.button}).defaultPrevented,true);
  assert.equal(h.click({target:g.dlg}).defaultPrevented,true);
  assert.equal(h.dispatch('keydown',{key:'Escape'}).defaultPrevented,true);
  assert.equal(h.dispatch('cancel',{target:g.dlg,cancelable:true}).defaultPrevented,true);
  assert.match(g.notice().children[0].textContent,/이 기기에 저장 중/);
  await h.advance(7999);
  assert.equal(h.click({target:g.button}).defaultPrevented,true);
  await h.advance(1);
  assert.equal(h.click({target:g.button}).defaultPrevented,true);
  assert.equal(h.click({target:g.dlg}).defaultPrevented,true);
  assert.equal(h.dispatch('keydown',{key:'Escape'}).defaultPrevented,true);
  assert.equal(h.dispatch('cancel',{target:g.dlg,cancelable:true}).defaultPrevented,true);
  assert.equal(h.leave.blockLocalClose(h.dispatch('submit'),g.dlg),true);
  assert.equal(g.notice().children[1].textContent,'지금 닫기');
  assert.match(g.notice().children[0].textContent,/아직 이 기기에 저장되지/);
  assert.doesNotMatch(g.notice().children[0].textContent,/다음 접속/);
  assert.equal(h.dispatch('beforeunload').defaultPrevented,true,'창 닫기 유예가 전체 탭의 보호까지 끄지는 않는다');
  work.resolve(true);assert.equal(await save,true);
  assert.equal(g.notice(),undefined);
  assert.equal(h.dispatch('beforeunload').defaultPrevented,false);
});

test('원격 유예가 끝났더라도 새 로컬 쓰기는 보호하며 오프라인 전환에도 타이머를 유지한다',async()=>{
  const h=page(),work=deferred();
  h.leave.register({syncing:()=>true});
  const g=guarded(h);
  await h.advance(8000);
  assert.match(g.notice().children[0].textContent,/다음 접속/);
  const save=h.leave.trackLocalSave(work.promise);
  await h.advance(4000);
  h.dispatch('offline');
  assert.equal(h.click({target:g.button}).defaultPrevented,true);
  await h.advance(4000);
  assert.match(g.notice().children[0].textContent,/아직 이 기기에 저장되지/);
  work.reject(Error('synthetic write failure'));
  await assert.rejects(save,/synthetic write failure/);
  assert.match(g.notice().children[0].textContent,/저장을 완료하지 못했습니다/,'오프라인 상태에서도 실패 안내는 유지한다');
});

test('창의 전용 안내 자리에 배치하고 완료 제출의 닫기만 기기 쓰기 동안 유예한다',async()=>{
  const h=page(),work=deferred();let remote=true;
  h.leave.register({syncing:()=>remote});
  const {dlg}=guarded(h,'installment-settings-panel'),slot=h.document.createElement('div');
  dlg.append(slot);
  dlg.querySelector=selector=>selector==='[data-page-leave-notice]'?slot:null;
  remote=false;h.leave.notifySyncState();
  remote=true;h.leave.notifySyncState();
  assert.equal(slot.children[0]?.className,'page-leave-toast');
  const submit=()=>({preventDefault(){this.prevented=true;}});
  assert.equal(h.leave.blockLocalClose(submit(),dlg),false,'원격 대기만으로 정상 입력 완료를 막지 않는다');
  const save=h.leave.trackLocalSave(work.promise),event=submit();
  assert.equal(h.leave.blockLocalClose(event,dlg),true);
  assert.equal(event.prevented,true);
  work.resolve();await save;
  assert.equal(h.leave.blockLocalClose(submit(),dlg),false);
});

test('폐기 가능한 편집 초안의 창만 대기 중 닫을 수 있고 탭 이탈 보호는 유지한다',async()=>{
  const h=page(), work=deferred();
  const g=guarded(h,'cashDialog');
  const release=h.leave.allowDraftClose(g.dlg);
  const pending=h.leave.trackLocalSave(work.promise);
  assert.equal(g.notice(),undefined);
  assert.equal(h.click({target:g.button}).defaultPrevented,false);
  assert.equal(h.dispatch('cancel',{target:g.dlg}).defaultPrevented,false);
  assert.equal(h.dispatch('beforeunload').defaultPrevented,true);
  const second=guarded(h,'planDialog');
  assert.equal(h.click({target:second.button}).defaultPrevented,true,'다른 편집 창 보호는 그대로');
  second.dlg.removeAttribute('open');
  const newer=h.leave.allowDraftClose(g.dlg);
  release();
  assert.equal(h.click({target:g.button}).defaultPrevented,false,'옛 요청이 새 요청의 취소를 막지 않는다');
  newer();
  assert.equal(h.click({target:g.button}).defaultPrevented,true,'이후 별개 저장에는 원래 보호를 적용한다');
  work.resolve(true);await pending;
  assert.equal(h.dispatch('beforeunload').defaultPrevented,false);
});

test('취소된 편집 초안의 잠금과 이탈 보호만 해제하고 별개 저장·동기화는 보호한다',async()=>{
  const queue=[];
  const locks={request(_name,options,callback){
    if(options.ifAvailable)return Promise.resolve(callback(null));
    return new Promise((resolve,reject)=>{
      queue.push({signal:options.signal,finish:()=>resolve(callback({}))});
      // 일부 구현에서 늦은 잠금 응답이 와도 실제 저장이 실행되지 않아야 한다.
      options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true});
    });
  }};
  const h=page({locks});
  const trade=vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/trade-storage.js'),'utf8')+'\ntradeStorage',h.context);
  let saved=0, canceledWrites=0, remote=false;
  const draft=new AbortController();
  const first=guarded(h,'cashDialog');
  const stop=h.leave.allowDraftClose(first.dlg);
  h.leave.register({syncing:()=>remote});
  const job=trade.saveWhenReady(()=>{canceledWrites++;return true;},()=>{},draft.signal);
  await turn();
  assert.equal(queue.length,1);
  assert.equal(h.dispatch('beforeunload').defaultPrevented,true);
  assert.equal(h.click({target:first.button}).defaultPrevented,false);
  first.dlg.close();draft.abort();stop();
  assert.equal(await job,false);
  assert.equal(queue[0].signal.aborted,true);
  const reopened=guarded(h,'cashDialog');
  assert.equal(h.click({target:reopened.button}).defaultPrevented,false);
  assert.equal(h.dispatch('beforeunload').defaultPrevented,false);
  queue[0].finish();
  assert.equal(canceledWrites,0);

  const next=trade.saveWhenReady(()=>{saved++;return true;},()=>{});
  await turn();
  remote=true;
  assert.equal(h.click({target:reopened.button}).defaultPrevented,true);
  assert.equal(h.dispatch('beforeunload').defaultPrevented,true);
  queue[1].finish();
  assert.equal(await next,true);
  assert.equal(saved,1);
  assert.equal(h.click({target:reopened.button}).defaultPrevented,true,'별개 원격 동기화 보호는 유지한다');
  remote=false;
  assert.equal(h.click({target:reopened.button}).defaultPrevented,false);
  assert.equal(h.dispatch('beforeunload').defaultPrevented,false);
});

// 실제 창 저장·원장 저장·잠금·이탈 코드를 함께 실행하고 DOM과 잠금만 대신한다.
function assetDialogHarness({blocked=true,failWrite=false}={}){
  const queue=[], alerts=[], key='etf-planner-assets-v1';
  const h=page({locks:{request(_name,options,callback){
    if(options.ifAvailable)return Promise.resolve(callback(blocked?null:{}));
    return new Promise((resolve,reject)=>{
      queue.push({finish:()=>resolve(callback({})),signal:options.signal});
      options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true});
    });
  }},storage:new Map([[key,JSON.stringify({version:1,allocation:{groups:[],classes:[],cash:[]}})]])});
  const g=guarded(h,'cashDialog'),form=h.document.createElement('form');
  const grid=h.document.createElement('div'),button=h.document.createElement('button'),status=h.document.createElement('p');
  status.setAttribute('role','status');status.setAttribute('data-asset-save-status','');
  g.dlg.append(form);
  form.append(grid,status,button);
  form.onsubmit=()=>{};
  form.querySelector=sel=>({'.dialog-grid':grid,'[data-asset-save-status]':status})[sel]??null;
  form.querySelectorAll=()=>[button];
  const query=h.document.querySelectorAll;
  h.document.querySelectorAll=sel=>sel==="dialog[open]"?query(sel):[];
  h.document.getElementById=id=>id===g.dlg.id?g.dlg:null;
  const close=g.dlg.close;
  g.dlg.close=()=>{g.dlg.emit('beforetoggle',{newState:'closed'});close.call(g.dlg);g.dlg.emit('close');};
  Object.assign(h.context,{form,after:()=>{},alert:message=>alerts.push(message),URLSearchParams});
  for(const file of ['ma-ladder.js','prices.js','assets-calc.js','money-input.js','trade-storage.js','price-collection.js','assets-store.js','assets.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',file),'utf8'),h.context,{filename:file});
  if(failWrite){
    const set=h.context.localStorage.setItem;
    h.context.localStorage.setItem=(k,v)=>{if(k===key)throw Error('fixture');set(k,v);};
  }
  return {...h,...g,form,grid,saveButton:button,status,queue,alerts,
    read:()=>h.storage.get(key),save:()=>vm.runInContext(`saveAssetDialog(form,"cashDialog",
      (current,signal,onWait)=>assetStore.saveSectionEdit("allocation",alloc=>{
        alloc.cash.push({id:"demo",name:"합성",amount:500,currency:"KRW"});return true;
      },current,signal,onWait),after)`,h.context)};
}

for(const method of ['click','cancel'])test(`자산 창의 실제 잠금 대기 중 ${method}로 닫으면 이탈 보호를 푼다`,async()=>{
  const h=assetDialogHarness(),before=h.read(),saving=h.save();
  await turn();
  assert.equal(h.queue.length,1);
  assert.equal(h.grid.inert,true);
  assert.equal(h.saveButton.disabled,true);
  assert.equal(h.dispatch('beforeunload').defaultPrevented,true);
  const event=h.dispatch(method,{target:method==='click'?h.button:h.dlg,cancelable:true,button:0});
  assert.equal(event.defaultPrevented,false,method);
  h.dlg.close();
  await saving;
  assert.equal(h.queue[0].signal.aborted,true);
  assert.equal(h.dispatch('beforeunload').defaultPrevented,false);
  h.queue[0].finish();
  assert.equal(h.read(),before);
  assert.deepEqual(h.alerts,[]);
});

test('실제 자산 창은 잠금을 기다리는 동안에만 상태를 표시하고 모든 결과에서 지운다',async()=>{
  for(const mode of ['immediate','success','failure','cancel','timeout']){
    const h=assetDialogHarness({blocked:mode!=='immediate',failWrite:mode==='failure'});
    const before=h.read(),saving=h.save();await turn();
    assert.equal(h.status.textContent,mode==='immediate'?'':'저장 대기 중…',mode);
    if(mode==='success'||mode==='failure')h.queue[0].finish();
    if(mode==='cancel')h.dlg.close();
    if(mode==='timeout')await h.advance(30000);
    await saving;
    assert.equal(h.status.textContent,'',mode);
    const saved=mode==='success'||mode==='immediate';
    assert.equal(h.read()!==before,saved,mode);
    assert.equal(h.dlg.open,!saved&&mode!=='cancel',mode);
    assert.equal(h.alerts.length,Number(mode==='failure'||mode==='timeout'),mode);
    assert.equal(h.dispatch('beforeunload').defaultPrevented,false,mode);
  }
});

for(const path of ['control','escape','cancel','cancel fallback','cancel rejected','backdrop','dialog padding']){
  test('저장 뒤 원래 닫기 경로를 한 번 실행: '+path,async()=>{
    const h=page();let syncing=true,calls=0;
    h.leave.register({syncing:()=>syncing});
    const {dlg,button,notice}=guarded(h,['backdrop','dialog padding'].includes(path)?'savesDialog':'planDialog');
    if(dlg.id==='savesDialog'){
      const markup=fs.readFileSync(require('node:path').join(__dirname,'../valuation.html'),'utf8');
      dlg.setAttribute('data-page-leave-backdrop',markup.match(/<dialog[^>]*data-page-leave-backdrop="(\w+)"[^>]*id="savesDialog"/)?.[1]);
    }
    button.addEventListener('click',()=>{calls++;dlg.close();});
    dlg.addEventListener('cancel',e=>{calls++;if(path==='cancel rejected')e.preventDefault();});
    dlg.addEventListener('click',e=>{assert.equal(e.clientX,path==='dialog padding'?100:23);calls++;dlg.close();});
    dlg.getBoundingClientRect=()=>({left:30,right:300,top:30,bottom:800});
    if(path==='cancel fallback')dlg.requestClose=undefined;
    if(path==='control')button.click();
    else if(path==='escape')h.dispatch('keydown',{key:'Escape'});
    else if(['backdrop','dialog padding'].includes(path))dlg.dispatchEvent(new FakeEvent('click',{button:0,clientX:path==='dialog padding'?100:23,clientY:90}));
    else h.dispatch('cancel',{target:dlg,cancelable:true});
    assert.equal(dlg.open,true);assert.equal(calls,0);assert.match(notice().children[0].textContent,/완료되면 자동으로 닫힙니다/);
    syncing=false;h.leave.notifySyncState();await turn();
    assert.equal(calls,1);assert.equal(dlg.open,path==='cancel rejected');assert.equal(notice(),undefined);
  });
}

test('기기 저장 뒤 예약된 동기화까지 끝나야 원래 닫기 실행',async()=>{
  const h=page(),work=deferred();let queued=false,busy=false,calls=0;
  h.leave.register({settling:()=>queued,syncing:()=>busy});
  const g=guarded(h),pending=h.leave.trackLocalSave(work.promise);
  g.button.addEventListener('click',()=>{calls++;g.dlg.close();});
  g.button.click();
  assert.match(g.notice().children[0].textContent,/이 기기에 저장 중/);
  queued=true;work.resolve(true);await pending;await turn();
  assert.equal(calls,0);assert.match(g.notice().children[0].textContent,/동기화 중.*자동으로/);
  busy=true;queued=false;h.leave.notifySyncState();await turn();assert.equal(calls,0);
  busy=false;h.leave.notifySyncState();await turn();assert.equal(calls,1);assert.equal(g.dlg.open,false);
});

for(const path of ['remote','local','unpersisted','resolved false','rejected']){
  test('실패 또는 기기 미저장 상태면 원래 닫기를 실행하지 않음: '+path,async()=>{
    const h=page();let failure=null,calls=0,busy=true,unpersisted=false;
    h.leave.register({syncing:()=>busy,unpersisted:()=>unpersisted,closeFailure:()=>failure});
    const g=guarded(h),work=deferred(),pending=h.leave.trackLocalSave(work.promise).catch(()=>false);
    g.button.addEventListener('click',()=>{calls++;g.dlg.close();});g.button.click();
    failure=['remote','local'].includes(path)?path:null;
    unpersisted=path==='unpersisted';busy=false;
    if(path==='rejected')work.reject(Error('synthetic failure'));else work.resolve(path!=='resolved false');
    h.leave.notifySyncState();await pending;await turn();
    assert.equal(calls,0);assert.equal(g.dlg.open,true);
    assert.match(g.notice().children[0].textContent,path==='remote'?/동기화를 완료하지 못했습니다/:/기기에 저장을 완료하지 못했습니다/);
    g.button.click();assert.equal(calls,1);assert.equal(g.dlg.open,false);assert.equal(g.notice(),undefined);
  });
}

for(const action of ['input','change','draft button','upper','force','timeout close','pageshow','close reopen','replace control','none']){
  test('다른 동작으로 유효하지 않은 닫기 요청은 실행하지 않음: '+action,async()=>{
    const h=page();let busy=true,calls=0;h.leave.register({syncing:()=>busy});
    const g=guarded(h),input=h.document.createElement('input');g.dlg.append(input);
    g.button.addEventListener('click',()=>{calls++;g.dlg.close();});
    if(action!=='none')g.button.click();
    if(action==='input'||action==='change')h.dispatch(action,{target:input});
    if(action==='draft button'){
      const fill=h.document.createElement('button');g.dlg.append(fill);
      fill.addEventListener('click',()=>{input.value='changed without input event';});
      fill.click();assert.equal(input.value,'changed without input event');
    }
    if(action==='upper'){const upper=guarded(h,'conflictDialog');upper.dlg.close();}
    if(action==='force'){g.button.click();g.notice().children[1].emit('click');}
    if(action==='timeout close'){await h.advance(8000);g.notice().children[1].emit('click');}
    if(action==='pageshow')h.show();
    if(action==='close reopen'){g.dlg.close();h.dispatch('beforetoggle',{target:g.dlg,newState:'open'});g.dlg.setAttribute('open','');}
    if(action==='replace control')g.button.remove();
    busy=false;h.leave.notifySyncState();await turn();
    assert.equal(calls,0);assert.equal(g.dlg.open,!['force','timeout close'].includes(action));
  });
}

for(const ok of [true,false]){
  test('실제 할부 완료와 공통 닫기 요청이 중복 실행되지 않음: '+ok,async()=>{
    const h=page(),g=guarded(h,'installment-settings-panel'),write=deferred();
    let durable=10,closed=0;
    const close=g.dlg.close.bind(g.dlg);g.dlg.close=()=>{closed++;close();};
    const doc={installments:{price:12}};
    g.dlg.querySelector=()=>null;
    const assetStore={installmentUnpersisted:()=>doc.installments.price!==durable};
    h.leave.register({unpersisted:assetStore.installmentUnpersisted});
    Object.assign(h.context,{doc,assetStore,el:()=>g.dlg,saveSection:()=>h.leave.trackLocalSave(write.promise)});
    const raw=fs.readFileSync(path.join(__dirname,'../js/assets-installments.js'),'utf8');
    const f=vm.runInContext(raw+'\n({saveInstallmentLocal,finishInstallmentEditor})',h.context);
    const save=f.saveInstallmentLocal();
    f.finishInstallmentEditor(g.dlg,h.dispatch('submit'));
    g.button.addEventListener('click',()=>g.dlg.close());
    g.button.click(); // 마지막 요청인 실제 닫기 버튼만 실행
    assert.equal(closed,0);
    if(ok)durable=12;
    write.resolve(ok);await save;await turn();
    assert.equal(closed,ok?1:0);
    assert.equal(g.dlg.open,!ok);
    assert.equal(doc.installments.price,12);
    if(!ok)assert.match(g.notice().children[0].textContent,/저장을 완료하지 못했습니다/);
  });
}

for(const trigger of ['button','Escape']){
  test('배경 클릭은 먼저 들어온 '+trigger+' 닫기 요청을 덮지 않는다',async()=>{
    for(const marked of [false,true]){
      const h=page();let busy=true,explicit=0,background=0;
      h.leave.register({syncing:()=>busy});
      const {dlg,button}=guarded(h,marked?'savesDialog':'alertsDialog');
      if(marked)dlg.setAttribute('data-page-leave-backdrop','self');
      dlg.addEventListener('click',e=>{if(e.target===dlg){background++;if(marked)dlg.close();}});
      if(trigger==='button'){
        button.addEventListener('click',()=>{explicit++;dlg.close();});button.click();
      }else{
        dlg.addEventListener('cancel',()=>{explicit++;});
        h.dispatch('keydown',{key:'Escape'});
      }
      dlg.dispatchEvent(new FakeEvent('click',{button:0,clientX:5,clientY:5}));
      busy=false;h.leave.notifySyncState();await turn();
      assert.equal(explicit,1);assert.equal(background,0);assert.equal(dlg.open,false);
    }
  });
}

for(const mode of ['unmarked','installment padding']){
  test('닫지 않는 배경 클릭은 거짓 안내나 재실행을 남기지 않는다: '+mode,async()=>{
    const h=page();let busy=true,clicks=0;
    h.leave.register({syncing:()=>busy});
    const {dlg,notice}=guarded(h,mode==='unmarked'?'alertsDialog':'installment-settings-panel');
    if(mode!=='unmarked')dlg.setAttribute('data-page-leave-backdrop','outside');
    dlg.getBoundingClientRect=()=>({left:30,right:360,top:30,bottom:800});
    dlg.addEventListener('click',()=>{clicks++;});
    assert.equal(dlg.dispatchEvent(new FakeEvent('click',{button:0,clientX:40,clientY:50})),false);
    assert.doesNotMatch(notice().children[0].textContent,/자동으로 닫힙니다/);
    busy=false;h.leave.notifySyncState();await turn();
    assert.equal(clicks,0);assert.equal(dlg.open,true);
  });
}

for(const kind of ['local','remote']){
  test('재시도 성공은 요청 전의 '+kind+' 오류를 물려받지 않는다',async()=>{
    const h=page(),write=deferred();
    let failure=kind,busy=kind==='remote',calls=0;
    h.leave.register({syncing:()=>busy,closeFailure:()=>failure,unpersisted:()=>false});
    const pending=kind==='local'?h.leave.trackLocalSave(write.promise):null;
    const {dlg,button}=guarded(h);
    button.addEventListener('click',()=>{calls++;dlg.close();});button.click();
    h.leave.notifySyncState(); // 잠금 대기 중에도 옛 실패 상태는 남아 있을 수 있다.
    failure=null;busy=false;if(pending){write.resolve(true);await pending;}
    h.leave.notifySyncState();await turn();
    assert.equal(calls,1);assert.equal(dlg.open,false);
  });
}

for(const start of ['remote','local to remote','local and remote']){
  test('원격 대기 도중 오프라인이면 닫지 않고 실패를 안내한다: '+start,async()=>{
    const h=page(),write=deferred();let busy=start!=='local to remote',calls=0;
    h.leave.register({syncing:()=>busy});
    const pending=start==='remote'?null:h.leave.trackLocalSave(write.promise);
    const {dlg,button,notice}=guarded(h);
    button.addEventListener('click',()=>{calls++;dlg.close();});button.click();
    if(start==='local to remote'){busy=true;write.resolve(true);await pending;}
    if(start==='local and remote')assert.match(notice().children[0].textContent,/이 기기에 저장 중/);
    else assert.match(notice().children[0].textContent,/동기화 중/);
    h.dispatch('offline');
    if(start==='local and remote'){write.resolve(true);await pending;}
    await turn();
    assert.equal(calls,0);assert.equal(dlg.open,true);
    assert.match(notice().children[0].textContent,/동기화를 완료하지 못했습니다/);
    button.click();assert.equal(calls,1);
  });
}

// 페이지마다 실제 등록 객체를 불러오고, 이 테스트는 각 저장소의 상태와 타이머 진행만 대체한다.
function registerRetryPage(h,scope,state){
  const file={planner:'sync',assets:'assets-store',scenario:'valuation'}[scope];
  const raw=fs.readFileSync(path.join(__dirname,'../js',file+'.js'),'utf8');
  const actual=raw.match(/(?:pageLeave|scenarioLeave\(\)\?)\.register\(\{\s*pending:[\s\S]*?\}\);/)?.[0];
  assert.ok(actual,file+' pageLeave.register');
  const common={pageLeave:h.leave};
  if(scope==='planner')Object.assign(common,{sync:state,connected:()=>true,plannerOnline:()=>true,
    plannerUnpersisted:()=>false,plannerLeavePending:()=>false,flushPlanner:()=>{}});
  else if(scope==='assets')Object.assign(common,{aSync:state,assetSyncRunning:null,assetConfig:()=>({}),
    assetOnline:()=>true,linkedStorage:null,localSaveFailed:false,assetUnpersisted:()=>false,
    assetLeavePending:()=>false,flushAssets:()=>{}});
  else Object.assign(common,{scenarioSync:state,scenarioLeave:()=>h.leave,readSyncConfig:()=>({}),
    scenarioOnline:()=>true,assumptionStorageOk:true,assumptionSaveTimer:null,scenarioMemoryOnly:false,
    scenarioLeavePending:()=>false,flushScenarios:()=>{}});
  Object.assign(h.context,common);
  if(scope==='assets'){
    const ready=raw.match(/^const assetLeaveReady=.*$/m)?.[0];
    const syncing=raw.match(/^const assetLeaveSyncing=.*$/m)?.[0];
    assert.ok(ready&&syncing);
    vm.runInContext(ready+'\n'+syncing,h.context);
  }
  vm.runInContext(actual,h.context);
}

for(const scope of ['planner','assets','scenario']){
  for(const result of ['success','failure','no retry']){
    test('실제 '+scope+' 등록: 실패 후 원격 재시도와 닫기 '+result,async()=>{
      const h=page(),write=deferred();
      const state={timer:result==='no retry'?null:1,busy:false,failed:true,state:'error'};
      registerRetryPage(h,scope,state);
      const {dlg,button,notice}=guarded(h);let calls=0;
      button.addEventListener('click',()=>{calls++;dlg.close();});
      const pending=h.leave.trackLocalSave(write.promise);
      button.click();
      write.resolve(true);await pending;await turn();
      assert.equal(calls,0);assert.equal(dlg.open,true);
      if(result!=='no retry'){
        assert.match(notice().children[0].textContent,/동기화 중.*자동으로 닫힙니다/);
        Object.assign(state,{timer:null,busy:true,failed:false,state:'busy'});
        h.leave.notifySyncState();await turn();
        assert.equal(calls,0);assert.match(notice().children[0].textContent,/동기화 중/);
        Object.assign(state,{busy:false,failed:result==='failure',state:result==='failure'?'error':'done'});
        h.leave.notifySyncState();await turn();
      }
      if(result==='success'){assert.equal(calls,1);assert.equal(dlg.open,false);}
      else{
        assert.equal(calls,0);assert.equal(dlg.open,true);
        assert.match(notice().children[0].textContent,/동기화를 완료하지 못했습니다/);
        h.leave.notifySyncState();await turn();
        assert.match(notice().children[0].textContent,/동기화를 완료하지 못했습니다/);
        button.click();assert.equal(calls,1);
      }
    });
  }
}

test('실제 할부 창 테두리 밖 배경 클릭은 동기화 뒤 한 번 닫는다',async()=>{
  const h=page();let busy=true,closed=0;
  h.leave.register({syncing:()=>busy});
  const {dlg,notice}=guarded(h,'installment-settings-panel');
  const raw=fs.readFileSync(path.join(__dirname,'../js/assets-installments.js'),'utf8');
  dlg.setAttribute('data-page-leave-backdrop',raw.match(/<dialog[^>]*data-page-leave-backdrop="(\w+)"[^>]*id="installment-settings-panel"/)?.[1]);
  const handler=raw.match(/editor\.onclick=(e=>\{[\s\S]*?\n  \});/)?.[1];
  assert.ok(handler,'assets-installments.js editor.onclick');
  dlg.addEventListener('click',vm.runInContext('(editor=>'+handler+')',h.context)(dlg));
  const close=dlg.close.bind(dlg);dlg.close=()=>{closed++;close();};
  dlg.getBoundingClientRect=()=>({left:30,right:360,top:30,bottom:800});
  assert.equal(dlg.dispatchEvent(new FakeEvent('click',{button:0,clientX:5,clientY:50})),false);
  assert.equal(dlg.open,true);assert.equal(closed,0);
  assert.match(notice().children[0].textContent,/동기화 중.*자동으로 닫힙니다/);
  busy=false;h.leave.notifySyncState();await turn();
  assert.equal(closed,1);assert.equal(dlg.open,false);assert.equal(notice(),undefined);
});

test('실제 시나리오 등록: 가정 저장 타이머가 끝난 뒤에야 원래 닫기 실행',async()=>{
  const h=page(),state={timer:null,busy:true,state:'busy'};
  registerRetryPage(h,'scenario',state);
  const {dlg,button,notice}=guarded(h);let calls=0;
  button.addEventListener('click',()=>{calls++;dlg.close();});
  button.click();
  assert.match(notice().children[0].textContent,/동기화 중.*자동으로 닫힙니다/);
  h.context.assumptionSaveTimer=1;Object.assign(state,{busy:false,state:'done'});
  h.leave.notifySyncState();await turn();
  assert.equal(calls,0);assert.equal(dlg.open,true);
  assert.match(notice().children[0].textContent,/이 기기에 저장 중.*자동으로 닫힙니다/);
  h.context.assumptionSaveTimer=null;h.leave.notifySyncState();await turn();
  assert.equal(calls,1);assert.equal(dlg.open,false);
});
