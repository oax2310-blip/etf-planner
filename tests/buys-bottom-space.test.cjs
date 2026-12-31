// 분할매수 탭 아래 여백·제목 줄 높이: css/purchases.css 블록과 css/app.css(main 여백·평단알림 스위치), js/purchases.js 제목 줄, js/assets-store.js purchaseAvgDropButton, js/alloc-link.js 알림 줄(toast)을 함께 본다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');

const read=file=>readFileSync(join(__dirname,'..',file),'utf8').replace(/\r\n/g,'\n');
const app=read('css/app.css'),css=read('css/purchases.css');
const LABEL='분할매수 탭 아래 여백·제목 줄 높이';
const start=`/* ${LABEL}: 시작 */`,end=`/* ${LABEL}: 끝 */`;
const plain=source=>source.replace(/\/\*[\s\S]*?\*\//g,'');
const rules=()=>plain(css.slice(css.indexOf(start),css.indexOf(end))).split('\n').map(line=>line.trim()).filter(Boolean);
// 선택자가 정확히 같고 그 속성을 정하는 규칙은 하나여야 하며, 그 px 값을 돌려준다.
function px(source,selector,property){
  const value=new RegExp(`(?:^|;)\\s*${property}:(-?\\d+)px\\s*(?:;|$)`);
  const found=[...plain(source).matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(rule=>rule[1].trim()===selector).map(rule=>value.exec(rule[2])).filter(Boolean);
  assert.equal(found.length,1,`${selector} ${property}`);
  return Number(found[0][1]);
}

test('블록은 탭 배경 흐름 바로 앞에 한 번만 있고 규칙은 세 개뿐이다',()=>{
  assert.equal(css.split(start).length,2);
  assert.equal(css.split(end).length,2);
  assert.ok(css.indexOf(start)<css.indexOf(end));
  assert.ok(css.includes(end+'\n/* 분할매수 탭 배경 흐름: 시작 */'));
  assert.deepEqual(rules(),[
    ':root:has(#buysView:not(.hidden)) main{padding-bottom:calc(max(8px,env(safe-area-inset-bottom,0px) - 14px) + var(--toast-lift,0px))}',
    ':where(#buysView) .bp>.section-heading>.purchase-avg-drop-switch{margin-block:-9px}',
    ':root:has(#buysView:not(.hidden)) .link-toast{width:max-content}'
  ]);
  assert.doesNotMatch(rules().join(''),/!important/);
});

// 회차표 상자와 매수대기 안내 글 아래 간격이 안전 영역에서 뺀 값보다 작아지면 내용이 홈 막대에 걸린다.
test('안전 영역에서 뺀 값은 마지막 상자·안내 글 아래 간격과 같다',()=>{
  const minus=/ - (\d+)px\)/.exec(rules()[0]);
  assert.ok(minus);
  assert.equal(px(css,':where(#buysView) .bp #purchaseTable','margin-bottom'),Number(minus[1]));
  const note=/\.footnote\{[^}]*margin:(\d+)px 4px\}/.exec(plain(app));
  assert.ok(note);
  assert.equal(Number(note[1]),Number(minus[1]));
});

test('다른 탭과 자산 화면이 쓰는 공통 아래 여백 80px은 그대로다',()=>{
  const common=[...plain(app).matchAll(/(?:^|\})\s*main\{([^{}]*)\}/g)].map(rule=>rule[1]).filter(body=>body.includes('padding:'));
  assert.equal(common.length,1);
  assert.ok(common[0].includes(' max(80px,env(safe-area-inset-bottom,0px)) '));
});

test('겹침은 두 스위치 높이 차이의 절반이고 평단알림의 누르는 영역은 44px이다',()=>{
  const average=px(app,'.purchase-avg-drop-switch','min-height'),alert=px(css,'.purchase-alert-switch','min-height');
  assert.equal(average,44);
  assert.equal(alert,26);
  const overlap=/margin-block:(-?\d+)px/.exec(rules()[1]);
  assert.ok(overlap);
  assert.equal(-Number(overlap[1]),(average-alert)/2);
});

test('분할매수 제목 줄은 이 규칙이 고르는 평단알림 스위치를 쓴다',()=>{
  const heading=read('js/purchases.js').split('\n').filter(line=>line.includes('<div class="section-heading"><h2 id="purchaseCheckTitle">'));
  assert.equal(heading.length,1);
  assert.ok(heading[0].includes('purchaseAvgDropButton(doc.allocation,it.id,prices)'));
  // 실제 함수 본문을 잘라 실행하고, 켤 수 있는 계획의 판정 결과만 연결한다.
  const store=read('js/assets-store.js'),from=store.indexOf('const escapeAvgDrop='),to=store.indexOf('// 소분류 토글은 일괄 변경이 아니라');
  assert.ok(from>0&&to>from);
  const context={purchaseAvgDropControl:()=>({setting:null}),purchaseAvgDropHint:()=>''};
  vm.runInNewContext(store.slice(from,to)+';globalThis.button=purchaseAvgDropButton;',context);
  assert.ok(context.button({},'row',null).startsWith('<button class="purchase-avg-drop-switch" type="button" role="switch"'));
  assert.ok(!context.button({},'row',null,true).includes('purchase-avg-drop-switch'));
});

test('결과 알림의 자리와 누르기 통과는 공통 규칙 그대로이고 분할매수 탭은 폭만 바꾼다',()=>{
  const common=/(?:^|\})\s*\.link-toast\{([^{}]*)\}\.link-toast\.show\{([^{}]*)\}/.exec(plain(app));
  assert.ok(common);
  for(const part of ['position:fixed','bottom:max(20px,env(safe-area-inset-bottom))','max-width:min(560px,calc(100vw - 32px))','pointer-events:none','transform:translate(-50%,12px)'])
    assert.ok(common[1].split(';').includes(part),part);
  assert.equal(common[2],'opacity:1;transform:translate(-50%,0)');
  assert.equal(plain(app).split('.link-toast{').length,2);
  assert.equal(plain(css).split('.link-toast').length,2,'purchases.css는 폭 규칙 하나만');
});

// 실제 알림 함수 본문을 잘라 실행한다. DOM은 높이·위치·스크롤·시계만 있는 가짜 화면을 연결한다(폰 852px, 안전 영역 34px).
// 마지막 상자는 문서의 content 지점에서 끝나고 그 아래 34px(간격 14px + 여백 20px)이 있다. 알림 높이 59px이면 상자 끝이 852-34-59-4=755에 와야 한다.
// 브라우저처럼 프레임은 16ms마다 오고 숨은 탭에서는 오지 않으며, scroll 이벤트는 다음 프레임 맨 앞에 온다.
// 크기 감시(ResizeObserver)는 감시하는 요소의 크기가 바뀐 때만 알린다. 다시 그리면(redraw) #purchaseMain은 새 요소가 되고 떨어져 나간 옛 요소의 크기는 0으로 남는다.
const link=read('js/alloc-link.js'),from=link.indexOf('let toastEl=null'),to=link.indexOf('// 반영 기록 설명:'),FRAME=16;
function screen({buys=true,content=1000,above=0,visible=true,reduced=false}={}){
  const names=()=>{const set=new Set();return {add:(...list)=>list.forEach(name=>set.add(name)),remove:(...list)=>list.forEach(name=>set.delete(name)),contains:name=>set.has(name)};};
  let now=0,timers=[],frames=[],moved=false,y=0;
  const scrolls=[],body=[],observed=[],handlers=[],style=new Map(),state={content,visible};
  const lift=()=>parseFloat(style.get('--toast-lift'))||0,max=()=>Math.max(0,state.content+34+lift()-context.innerHeight);
  const view={size:()=>state.visible?`${context.innerWidth}x${state.content}`:'0',getBoundingClientRect:()=>({height:state.visible?state.content:0})};
  const section=()=>({size(){return this===main?view.size():'0';},lastElementChild:{getClientRects:()=>state.visible?[1]:[],getBoundingClientRect:()=>({bottom:state.content-context.scrollY})}});
  let main=section();
  const root={classList:names(),get scrollHeight(){return Math.max(context.innerHeight,state.content+34+lift());},
    style:{setProperty:(key,value)=>style.set(key,value),getPropertyValue:key=>style.get(key)??'',removeProperty:key=>style.delete(key)}};
  const fire=(type,extra={})=>{
    const event={type,detail:0,timeStamp:now,target:{closest:selector=>extra.outside||selector!=='#purchaseMain'?null:main},prevented:false,stopped:false,
      preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},...extra};
    handlers.filter(handler=>handler.type===type).forEach(handler=>handler.run(event));
    assert.equal(event.prevented,event.stopped);
    return event.prevented;
  };
  const flush=()=>{if(moved){moved=false;fire('scroll');}frames.splice(0).forEach(run=>run(now));};
  const context={innerHeight:852,innerWidth:393,Infinity,performance:{now:()=>now},addEventListener:(type,run)=>handlers.push({type,run}),
    get scrollY(){return y=Math.min(max(),y);},set scrollY(value){y=value;}, // 여백이 줄면 브라우저처럼 페이지 끝에 맞춰 내려온다
    scrollTo:move=>{scrolls.push({...move,at:now});y=Math.max(0,Math.min(max(),move.top));moved=true;},matchMedia:()=>({matches:reduced}),getComputedStyle:()=>({bottom:'34px'}),
    requestAnimationFrame:run=>frames.push(run),clearTimeout:id=>{timers=timers.filter(timer=>timer.id!==id);},
    setTimeout:(run,ms=0)=>{const id={};timers.push({id,run,at:now+ms});return id;},
    ResizeObserver:class{constructor(run){this.run=run;}observe(node){observed.push({node,run:this.run,size:null});}},
    document:{documentElement:root,hidden:false,addEventListener:(type,run)=>handlers.push({type,run}),body:{append:el=>body.push(el)},getElementById:id=>!buys?null:id==='buysView'?view:id==='purchaseMain'?main:null,
      createElement:()=>({attrs:{},classList:names(),offsetHeight:59,size(){return String(this.offsetHeight);},setAttribute(key,value){this.attrs[key]=value;}})}};
  vm.runInNewContext(link.slice(from,to)+';globalThis.notice=toast;globalThis.held=()=>!!toastMoved&&performance.now()-toastMoved.at<TOAST_AIM_MS;globalThis.moving=()=>!!toastMotion;globalThis.view=toastAct;globalThis.leaveView=toastLeave;',context);
  y=Math.max(0,max()-above);if(buys)fire('scroll'); // 사용자가 그 자리까지 내려 둔 화면
  const s={context,root,body,observed,scrolls,state,fire,max,
    notice(text='알림',height,drawn=true){if(height&&body[0])body[0].offsetHeight=height;context.notice(text);if(drawn)flush();},
    wait(ms){
      const end=now+ms;
      for(;;){
        const frame=(frames.length||moved)&&!context.document.hidden?(Math.floor(now/FRAME)+1)*FRAME:Infinity,timer=timers.filter(item=>item.at<=end).sort((a,b)=>a.at-b.at)[0];
        if(timer&&timer.at<=frame){now=timer.at;timers.splice(timers.indexOf(timer),1);timer.run();}else if(frame<=end){now=frame;flush();}else break;
      }
      now=end;
    },
    scroll(to){y=Math.max(0,Math.min(max(),to));moved=false;fire('scroll');}, // 사용자가 직접 한 스크롤
    turn(width,height){context.innerWidth=width;context.innerHeight=height;fire('resize');fire('scroll');},
    press:()=>fire('pointerdown'),click(extra){ // 버려졌으면 true. mousedown(수량 칸 초점)과 click(체크)은 따로 막아야 하며, 한쪽만 막히면 실패한다.
      const event={detail:1,...extra},down=fire('mousedown',event),click=fire('click',event);
      assert.equal(click,down,`mousedown은 ${down?'막고':'두고'} click은 ${click?'막음':'둠'}`);return click;
    },
    tap(){s.press();return s.click();},
    act(run,saves){return context.view(run,saves);}, // 회차표 버튼의 동작(purchases.js viewAction). saves는 체결을 저장하는 버튼
    leave(){context.document.hidden=true;fire('visibilitychange');},back(){context.document.hidden=false;fire('visibilitychange');},
    grow(px){state.content+=px;},redraw(){main=section();},
    resized(){const due=new Set();for(const entry of observed){const size=entry.node.size();if(size!==entry.size){entry.size=size;due.add(entry.run);}}due.forEach(run=>run());},
    lift:()=>style.get('--toast-lift'),held:()=>context.held(),moving:()=>context.moving(),end:()=>state.content-context.scrollY,
    last:()=>scrolls.at(-1)?.at};
  return s;
}

test('알림은 4.5초 동안 떠 있고, 그동안만 알림 높이를 분할매수 아래 여백에 더한다',()=>{
  assert.ok(from>0&&to>from&&link.includes('return {prepareTrade,notice:toast,'));
  const s=screen();s.notice('첫 알림');s.wait(1000);s.notice('다음 알림');
  assert.equal(s.body.length,1);
  const [toast]=s.body;
  assert.deepEqual([toast.className,toast.textContent,toast.attrs.role,toast.classList.contains('show')],['link-toast','다음 알림','status',true]);
  assert.equal(s.lift(),'63px');
  s.wait(4499);assert.equal(toast.classList.contains('show'),true);
  s.wait(1);assert.equal(toast.classList.contains('show'),false);
  s.wait(250);assert.equal(s.lift(),undefined,'평상시 여백으로 돌아온다');
});

test('페이지 끝을 보고 있으면 마지막 상자를 알림 바로 위로 부드럽게 한 번만 올리고, 사라지면 되돌린다',()=>{
  const s=screen(),y=s.context.scrollY;s.notice();s.wait(100);
  assert.ok(s.end()>755&&s.end()<818,'조금씩 올라감');s.wait(150);
  assert.deepEqual([s.end(),s.moving()],[755,false]);
  assert.ok(s.scrolls.every((move,i)=>move.behavior==='auto'&&(!i||move.top>=s.scrolls[i-1].top)),'코드가 직접 옮긴다');
  const count=s.scrolls.length;s.notice('이어진 알림');s.wait(300);
  assert.equal(s.scrolls.length,count,'이미 올라와 있으면 다시 움직이지 않는다');
  s.wait(4200);assert.equal(s.lift(),'63px');s.wait(100);assert.ok(s.context.scrollY>y&&s.end()>755,'조금씩 내려옴');
  s.wait(150);assert.deepEqual([s.lift(),s.context.scrollY,s.moving()],[undefined,y,false]);
  const still=screen({reduced:true});still.notice();assert.deepEqual([still.scrolls.length,still.end()],[1,755],'동작 줄이기에서는 한 번에');
  still.wait(4500);assert.deepEqual([still.scrolls.length,still.lift(),still.context.scrollY],[2,undefined,y]);
});

test('누르기는 코드가 마지막으로 옮긴 때부터 0.25초 동안만 버린다',()=>{
  const s=screen();s.notice();assert.equal(s.held(),false,'아직 움직이지 않았다');
  s.wait(300);const up=s.last();
  s.wait(up+249-300);assert.equal(s.tap(),true,'올린 뒤 249ms');s.wait(1);assert.equal(s.tap(),false,'250ms');
  s.wait(4500-up-250+300);const down=s.last();assert.ok(down>4500);
  s.wait(down+249-4800);assert.equal(s.tap(),true,'내린 뒤 249ms');s.wait(1);assert.equal(s.tap(),false,'250ms');
  for(const [name,height,at] of [['같은 높이',59,150],['더 짧은 알림',40,210],['더 긴 알림',79,120]]){
    const next=screen();next.notice();next.wait(at);next.notice('두 번째',height);assert.equal(next.tap(),true,name+' 직후');
    next.wait(400);const last=next.last();next.wait(last+249-at-400);assert.equal(next.tap(),true,name+' 249ms');next.wait(1);assert.equal(next.tap(),false,name+' 250ms');
  }
  const again=screen();again.notice();again.wait(4600);again.notice('내려오는 중 새 알림');assert.equal(again.tap(),true);
  again.wait(300);assert.deepEqual([again.end(),again.lift(),again.moving()],[755,'63px',false],'다시 올라온다');
  const late=screen();late.notice();late.wait(4702);late.notice('다 내려온 순간 새 알림');late.wait(300);assert.deepEqual([late.end(),late.lift()],[755,'63px'],'되돌리기가 새 알림의 여백을 지우지 않는다');
  const busy=screen();busy.notice();busy.wait(600);busy.fire('pointerdown',{timeStamp:300});assert.equal(busy.click(),true,'움직인 직후 눌렀지만 화면이 바빠 늦게 전해짐');
});

test('화면을 내려야 하면 이어 누르는 동안은 알림을 두고, 손을 멈춘 뒤 0.7초에 내린다',()=>{
  const s=screen();s.notice();s.wait(3800);const n=s.scrolls.length,lift=s.lift();
  for(let i=0;i<6;i++){s.press();s.wait(50);assert.equal(s.click(),false,`${i+1}번째 누르기는 버려지지 않는다`);s.wait(300);}
  assert.deepEqual([s.scrolls.length,s.lift()],[n,lift],'누르는 동안 화면을 옮기지 않는다');
  s.wait(1200);assert.ok(s.scrolls.length>n);assert.equal(s.lift(),undefined,'멈추면 되돌린다');
  // 화면을 옮길 일이 없으면 누르고 있어도 제때 사라진다.
  const still=screen({content:400});still.notice();still.wait(4400);still.press();still.wait(200);assert.equal(still.lift(),undefined);
});
test('사용자가 직접 한 스크롤은 막는 시간을 늘리지 않고, 알림이 옮긴 만큼 이상 올리면 바로 끝낸다',()=>{
  const s=screen({content:2000});s.notice();s.wait(70);
  const y=s.context.scrollY;assert.equal(s.held(),true);
  s.scroll(y-100);assert.equal(s.tap(),false,'크게 올린 뒤의 누르기는 새로 겨눈 것');
  const count=s.scrolls.length;
  for(let i=0;i<10;i++){s.wait(100);s.scroll(s.context.scrollY+(i%2?20:-20));}s.wait(100);s.scroll(s.context.scrollY+80);
  s.wait(145);assert.equal(s.tap(),false,'위아래로 스크롤한 뒤 145ms');
  assert.deepEqual([s.scrolls.length,s.moving(),s.context.scrollY],[count,false,y-20],'사용자가 옮긴 자리를 되돌리지 않는다');
  const small=screen({content:2000});small.notice();small.wait(200);small.wait(100);const last=small.last();
  for(let t=300;t<last+249;t+=10){small.scroll(small.context.scrollY+(t%20?3:-3));small.wait(Math.min(10,last+249-t));}
  assert.equal(small.tap(),true,'조금 움직인 것으로는 앞당겨 풀지 않는다');small.wait(1);assert.equal(small.tap(),false,'늘어나지도 않는다');
  const down=screen({content:2000});down.notice();down.wait(20);down.scroll(down.context.scrollY+30);assert.equal(down.held(),true,'알림이 늘린 자리로 내려간 것은 겨눈 자리를 바꾼 것이 아니다');
  down.wait(250);assert.equal(down.end(),755,'아래로 굴려도 나머지를 마저 올린다');
  const lower=screen({content:2000});lower.notice();lower.wait(4550);lower.scroll(lower.context.scrollY-200);const n=lower.scrolls.length,at=lower.context.scrollY;
  assert.equal(lower.tap(),false);lower.wait(300);assert.deepEqual([lower.scrolls.length,lower.context.scrollY,lower.lift()],[n,at,undefined],'내려올 때 올린 자리도 그대로');
});

test('움직이기 전이나 움직이는 중에 시작한 누르기는 나중에 떼도 그 클릭만 버리고, 떼는 신호가 오지 않아도 남지 않는다',()=>{
  for(const [name,before,wait] of [['움직이기 전에 누름',true,700],['움직이는 중에 누름',false,600],['오래 누름',true,3000]]){
    const s=screen();if(before)s.press();s.notice();if(!before){s.wait(100);s.press();}
    s.wait(wait);assert.equal(s.held(),false);
    assert.equal(s.fire('mousedown',{detail:1}),true,name+': 다른 입력 칸으로 초점을 옮기지 않는다');
    assert.equal(s.click({outside:true}),false,name+': 회차표 밖은 막지 않는다');
    assert.equal(s.tap(),false,name+': 다음 누르기');
    // 누른 채 다른 탭·창으로 옮겨 그곳에서 떼면 pointerup·pointercancel·click이 모두 오지 않는다.
    const away=screen();if(before)away.press();away.notice();away.wait(100);if(!before)away.press();away.wait(5000);
    assert.equal(away.tap(),false,name+' → 돌아와 처음 누른 클릭');
  }
  const s=screen();s.press();s.notice();s.wait(700);
  assert.equal(s.click({detail:0}),false,'키보드로 누른 체크');assert.equal(s.click(),true,'키보드 뒤에도 누르고 있던 손가락은 버린다');
  assert.equal(s.click(),false,'버린 표시는 한 번만 쓴다');
  const down=screen();down.notice();down.wait(4400);down.press();down.wait(900);assert.equal(down.click(),true,'누른 채 0.7초가 지나 내려올 때');
  const label=screen();label.press();assert.equal(label.click(),false);label.notice();label.wait(100);
  assert.equal(label.click(),false,'움직임보다 먼저 끝난 누르기는 어긋난 것이 아니다');
});

test('움직이는 도중 탭을 떠나면 남은 만큼을 바로 끝내 돌아온 뒤에는 움직이지 않는다',()=>{
  const s=screen();s.notice();s.wait(50);s.leave();assert.deepEqual([s.end(),s.moving()],[755,false]);
  const count=s.scrolls.length;s.scroll(s.context.scrollY-5);s.leave();assert.equal(s.scrolls.length,count,'이미 맞춘 뒤 사용자가 옮긴 자리는 그대로');s.scroll(s.context.scrollY+5);
  s.wait(2000);s.back();s.wait(300);assert.equal(s.scrolls.length,count);assert.equal(s.tap(),false);
  for(const [name,first] of [['뜨자마자 떠남',s=>{s.notice('알림',0,false);s.leave();}],['떠나 있을 때 뜸',s=>{s.leave();s.notice('알림',0,false);}]]){
    const other=screen();first(other);other.wait(2000);assert.equal(other.end(),755,name);
    const n=other.scrolls.length;other.back();other.wait(300);assert.deepEqual([other.scrolls.length,other.end()],[n,755],name);assert.equal(other.tap(),false,name);
  }
  const y=screen().context.scrollY;
  for(const [name,at] of [['내려오는 도중 떠남',4550],['떠나 있는 동안 사라짐',1000]]){
    const other=screen();other.notice();other.wait(at);other.leave();other.wait(5000);
    assert.deepEqual([other.context.scrollY,other.lift(),other.moving()],[y,undefined,false],name);
    const n=other.scrolls.length;other.back();other.wait(300);assert.equal(other.scrolls.length,n,name);assert.equal(other.tap(),false,name);
  }
});

test('움직이는 도중 다른 화면 탭으로 옮기면 그 화면은 건드리지 않고 여백만 되돌린다',()=>{
  for(const at of [50,4550]){
    const s=screen();s.notice();s.wait(at);s.state.visible=false;if(at>4500)s.context.scrollY=s.max();const n=s.scrolls.length;s.wait(5000);
    assert.deepEqual([s.scrolls.length,s.lift(),s.moving()],[n,undefined,false]);
  }
});

test('체크한 줄에 글이 늘어 마지막 줄이 화면 밖으로 밀려도 끝을 보고 있었으면 올린다',()=>{
  const s=screen();s.fire('pointerdown');s.fire('pointerup');s.grow(80);
  assert.ok(s.end()>852+15,'다시 그린 뒤에는 끝이 화면 밖');
  s.notice();s.wait(300);assert.equal(s.end(),755);
  for(const [why,change] of [['누른 뒤 스크롤함',s=>{s.scroll(s.context.scrollY-40);s.grow(80);}],['완료 회차를 펼침',s=>{s.resized();s.click();s.act(()=>s.grow(600));s.resized();}],['누르기 전부터 위쪽',s=>{s.scroll(s.context.scrollY-60);s.fire('pointerdown');}]]){
    const other=screen();other.fire('pointerdown');change(other);other.notice();other.wait(300);assert.equal(other.scrolls.length,0,why);
    other.resized();assert.equal(rotate(other),false,why+' → 회전');
  }
});

test('마지막 상자가 화면 아래에 있거나 알림보다 위에서 끝나면 움직이지 않는다',()=>{
  for(const [state,why] of [[{above:400},'위쪽을 보는 중'],[{content:755},'이미 알림 위'],[{visible:false},'다른 탭'],[{content:700},'짧은 페이지']]){
    const s=screen(state);s.notice();s.wait(300);
    assert.equal(s.scrolls.length,0,why);assert.equal(s.held(),false,why);
    s.wait(4500);assert.deepEqual([s.scrolls.length,s.held(),s.lift()],[0,false,undefined],why+' 사라질 때');
  }
  assert.equal((s=>{s.notice();s.wait(300);return s.end();})(screen({above:49})),755,'마지막 줄이 다 보이면(상자 끝 867px) 올린다');
  assert.equal((s=>{s.notice();s.wait(300);return s.scrolls.length;})(screen({above:50})),0);
});

test('화면을 돌리면 끝을 보고 있었을 때만 새 끝에 맞추고, 그래프를 다시 그려 길어져도 따라간다',()=>{
  const s=screen({content:2000});s.turn(852,393);s.scroll(s.max());
  s.notice();s.wait(600);
  s.state.content=1600;s.turn(393,852);s.resized();
  assert.equal(s.end(),755);
  s.grow(60);s.resized();assert.equal(s.end(),755,'0.15초 뒤 다시 그린 그래프');
  assert.deepEqual([s.scrolls.at(-1).behavior,s.held()],['auto',true]);
  const count=s.scrolls.length;
  s.fire('pointerdown');s.grow(300);s.resized();
  assert.equal(s.scrolls.length,count,'화면을 건드린 뒤에는 따라가지 않는다');
  const wide=screen();wide.notice();wide.wait(600);wide.grow(1000);wide.turn(852,393);wide.resized();
  assert.equal(wide.end(),393-34-59-4,'가로로 돌려 길어진 경우');
  for(const [why,state] of [['중간',{content:2000,above:300}],['맨 위',{content:2000,above:2000}],['한 화면에 다 들어와 내리지 않음',{content:800}]]){
    const other=screen(state);other.notice();other.wait(600);const n=other.scrolls.length;
    other.grow(100);other.turn(852,393);other.grow(60);other.resized();
    assert.equal(other.scrolls.length,n,why);
  }
  const early=screen({content:800});early.notice();early.wait(50);early.state.content=1200;early.turn(852,393);early.resized();const n=early.scrolls.length;early.wait(300);
  assert.deepEqual([early.scrolls.length,early.moving()],[n,false],'올리는 도중에 돌리면 옛 폭에서 잰 만큼 더 올리지 않는다');
  const bar=screen();bar.notice();bar.wait(600);const bars=bar.scrolls.length;bar.context.innerHeight=800;bar.fire('resize');bar.resized();
  assert.equal(bar.scrolls.length,bars,'주소창·키보드로 높이만 바뀌면 움직이지 않는다');
  const steps=screen({content:2000});steps.notice();steps.wait(300);steps.state.content=1800;steps.turn(852,852);steps.resized();steps.turn(852,393);steps.resized();
  assert.equal(steps.end(),393-34-59-4,'폭과 높이가 차례로 바뀌어도 마지막 높이에 맞춘다');
});

// 첫 알림은 체결을 저장하면서 뜨고, 바로 뒤에 회차표가 다시 그려진다. 화면을 돌리면 새 폭으로 한 번 맞춘 뒤 그래프 때문에 0.15초 뒤 또 다시 그린다.
test('알림이 뜬 뒤 회차표를 다시 그려 안쪽 요소가 바뀌어도, 화면을 돌릴 때마다 마지막 회차를 알림 위에 둔다',()=>{
  const purchases=read('js/purchases.js'),html=read('index.html');
  assert.match(purchases,/const view=el\("buysView"\);/);assert.match(purchases,/\n  view\.innerHTML=`[^`]*(?:`[^`]*`[^`]*)*<section id="purchaseMain">/,'다시 그리면 #purchaseMain이 바뀐다');
  assert.equal(html.split('id="buysView"').length,2,'#buysView는 처음부터 있는 요소');
  for(const file of ['js/purchases.js','js/core.js','js/start.js'])assert.doesNotMatch(read(file),/(?:el\("buysView"\)|\bview)\.(?:outerHTML\s*=|replaceWith\(|remove\()/,file);
  const long={852:393,393:852};
  for(const [name,second] of [['첫 알림',null],['크기가 같은 다음 알림',59],['더 큰 다음 알림',79],['더 작은 다음 알림',40]])for(const first of [393,852]){
    const s=screen({content:2000});s.context.innerWidth=first;s.context.innerHeight=long[first];s.context.scrollY=s.max();
    s.notice();s.redraw();s.resized();s.wait(300);
    if(second){s.notice('다음',second);s.redraw();s.resized();s.wait(300);}
    const top=()=>s.context.innerHeight-34-s.body[0].offsetHeight-4;
    assert.ok(s.end()<=top(),name+' 돌리기 전');
    let width=first;
    for(const [turn,content] of [[1,2700],[2,2100],[3,2600],[4,2000]]){
      width=width===393?852:393;s.state.content=content;s.turn(width,long[width]);s.resized();assert.ok(s.end()<=top(),`${name} ${first} ${turn}번째 돌린 직후 ${s.end()}`);
      s.wait(150);s.grow(60);s.redraw();s.resized();s.wait(300);assert.ok(s.end()<=top()&&s.end()>top()-60,`${name} ${first} ${turn}번째 다시 그린 뒤 ${s.end()}`);
    }
  }
  const away=screen({content:2000});away.notice();away.redraw();away.resized();away.wait(300);
  away.press();away.state.visible=false;away.resized();const n=away.scrolls.length; // 다른 탭을 누름
  away.turn(852,393);away.body[0].offsetHeight=40;away.resized();away.wait(300);assert.equal(away.scrolls.length,n,'돌려도 다른 탭 화면은 건드리지 않는다');
  away.press();away.state.visible=true;away.resized();away.wait(300);assert.equal(away.scrolls.length,n,'돌아와도 그 자리 그대로');
});

// 저장 → 알림 → 자동으로 올리는 0.2초 → 멈춤까지 어느 순간에 돌려도, 돌리기 전에 끝을 보고 있었으면 새 화면에서도 마지막 회차가 알림 위에 있어야 한다.
// 자동으로 올리는 동안에는 늘어난 마지막 상자가 아직 화면 아래에 있어, 그때의 위치로 다시 판정하면 끝을 보고 있던 것을 잊는다.
test('저장한 뒤 자동으로 올리는 도중 어느 순간에 돌려도 마지막 회차를 알림 위에 둔다',()=>{
  const top=s=>s.context.innerHeight-34-s.body[0].offsetHeight-4;
  const save=(s,grow)=>{s.press();s.fire('pointerup');s.grow(grow);s.notice();s.redraw();s.resized();};
  const turn=(s,width,height,content)=>{s.state.content=content;s.turn(width,height);s.resized();s.wait(150);s.grow(60);s.redraw();s.resized();s.wait(300);};
  for(const [name,content,grow] of [['긴 계획',2000,80],['글이 늘지 않음',2000,0],['30px만 내려 본 계획',848,0],['저장으로 한 화면을 넘긴 계획',800,80]])for(let at=0;at<=400;at+=8){
    const s=screen({content});save(s,grow);s.wait(at);
    turn(s,852,393,2300);assert.ok(s.end()<=top(s),`${name} ${at}ms 가로 ${s.end()}`);
    turn(s,393,852,content);assert.ok(s.end()<=top(s),`${name} ${at}ms 세로 ${s.end()}`);
  }
  for(let at=0;at<=300;at+=20){
    const tap=screen({content:2000});save(tap,80);tap.wait(at);tap.press();tap.click();tap.wait(1000);turn(tap,852,393,2300);assert.ok(tap.end()<=top(tap),`올리는 중 ${at}ms에 화면을 누름 ${tap.end()}`);
  }
  const down=screen({content:2000});save(down,80);down.wait(20);down.scroll(down.context.scrollY+5);down.wait(1000);turn(down,852,393,2300);assert.ok(down.end()<=top(down),'올리는 중 아래로 굴림 '+down.end());
  const small=screen({content:848});small.notice();small.body[0].offsetHeight=79;small.resized();small.notice('긴 알림',79);small.wait(400);small.notice('짧은 알림',40);small.wait(400);
  turn(small,852,393,2300);assert.ok(small.end()<=top(small),'올릴 필요가 없는 작은 다음 알림 뒤 '+small.end());
  const wide=screen({content:2000});wide.turn(852,393);wide.resized();wide.scroll(wide.max());
  wide.notice();wide.wait(300);turn(wide,393,852,600);turn(wide,852,393,2000);assert.ok(wide.end()<=top(wide),'세로에서는 한 화면에 다 들어온 뒤 다시 가로 '+wide.end());
});

test('직접 올렸거나 한 화면에 다 들어오는 계획은 자동으로 올리는 도중 돌려도 끝으로 옮기지 않는다',()=>{
  for(let at=16;at<=200;at+=8){
    const up=screen({content:2000});up.press();up.grow(80);up.notice();up.redraw();up.resized();up.wait(at);up.scroll(up.context.scrollY-200);up.wait(16);
    const n=up.scrolls.length;up.state.content=2300;up.turn(852,393);up.resized();up.wait(400);assert.equal(up.scrolls.length,n,`${at}ms에 직접 올림`);
    if(at<=24){const bit=screen({content:2000});bit.press();bit.grow(80);bit.notice();bit.redraw();bit.resized();bit.wait(at);bit.scroll(bit.context.scrollY-10);bit.wait(16);const k=bit.scrolls.length;bit.state.content=2300;bit.turn(852,393);bit.resized();bit.wait(400);assert.equal(bit.scrolls.length,k,`${at}ms에 조금만 올려 마지막 줄이 안 보임`);}
    const short=screen({content:780});short.press();short.notice();short.redraw();short.resized();short.wait(at);
    const m=short.scrolls.length;short.state.content=1500;short.turn(852,393);short.resized();short.wait(400);assert.equal(short.scrolls.length,m,`${at}ms 짧은 페이지`);
  }
});

// 누가 배치를 바꿨는지로 정한다. 사용자가 바꾼 보기(펼치기·접기·계좌 상자·메모)는 실행하는 쪽이 viewAction으로 알려 주므로 크기와 관계없이 따라가지 않고,
// 그 밖에 바뀐 높이(저장·가격 확인·동기화·그래프)는 모두 프로그램이 바꾼 것이라 따라간다. 버튼마다 어느 쪽인지는 tests/purchases.test.cjs가 실제 버튼으로 확인한다.
const top=s=>s.context.innerHeight-34-s.body[0].offsetHeight-4;
const rotate=(s,extra=300)=>{const n=s.scrolls.length;s.state.content+=extra;s.turn(852,393);s.resized();s.wait(150);s.grow(60);s.redraw();s.resized();s.wait(300);return s.scrolls.length>n;};
const ways=[['탭',s=>{s.press();s.fire('pointerup');s.click();}],['키보드',s=>{s.fire('keydown');s.click({detail:0});}]];
const opened=(s,push,px)=>{push(s);s.act(()=>{s.grow(px);s.redraw();});s.resized();s.wait(250);};
const shown=(content=2000)=>{const s=screen({content});s.resized();s.press();s.notice();s.redraw();s.resized();s.wait(700);return s;};
test('알림이 떠 있는 동안 버튼으로 펼치거나 접으면 크기와 관계없이 돌려도 끝으로 옮기지 않는다',()=>{
  for(const [how,push] of ways)for(const px of [700,120,40,5,-5,-40,-120,-700]){
    const name=`${how} ${px}px`,s=shown();opened(s,push,px);assert.equal(rotate(s),false,name);
    const blank=shown();opened(blank,push,px);blank.press();blank.click();blank.wait(100);assert.equal(rotate(blank),false,name+' 뒤 빈 곳을 누름');
    const again=shown();opened(again,push,px);again.notice('누르지 않은 새 알림');again.wait(400);assert.equal(rotate(again),false,name+' 뒤 누르지 않은 새 알림');
    const before=screen({content:2000});before.resized();opened(before,push,px);before.notice();before.wait(400);assert.equal(rotate(before),px<0,name+' 뒤 첫 알림: 접어서 이미 맨 끝이면 끝을 보던 것이다');
    const saved=screen({content:2000});saved.resized();saved.press();saved.click();saved.grow(43);saved.notice();saved.redraw();saved.resized();saved.wait(700);opened(saved,push,px);assert.equal(rotate(saved),false,'저장 → '+name);
  }
  // 접으며 페이지가 짧아져 브라우저가 끝으로 당긴 것은 사용자가 끝까지 내린 것이 아니다. 접는 처리 중에 당겨져 크기 감시보다 scroll이 먼저 오기도 한다.
  for(const early of [true,false]){
    const s=shown();ways[0][1](s);s.act(()=>s.grow(-300));s.context.scrollY;if(early)s.fire('scroll');s.resized();s.fire('scroll');s.wait(250);assert.equal(rotate(s),false,'접은 뒤 당겨짐 '+early);
  }
  // 높이가 그대로인 동작(이름 바꾸기 창·알림 스위치·곡선 칩)은 보기를 바꾼 것이 아니다. 알림이 없을 때와 회차표가 없는 페이지에서도 동작의 결과·오류를 그대로 돌려준다.
  const same=shown();same.press();same.click();same.act(()=>{});same.body[0].offsetHeight=79;same.resized();same.wait(250);assert.ok(rotate(same)&&same.end()<=top(same),'높이가 그대로인 버튼');
  for(const s of [shown(),screen(),screen({buys:false})])for(const saves of [false,true]){assert.equal(s.act(()=>7,saves),7);assert.throws(()=>s.act(()=>{throw Error('동작 오류');},saves),/동작 오류/);}
  // 다른 계획을 그리면 높이가 같아도 그만둔다.
  const other=shown();other.press();other.click();other.context.leaveView();other.redraw();other.resized();assert.equal(rotate(other),false,'다른 계획');
  // 알림이 없을 때 높이가 같은 계획으로 바뀌면 크기 감시가 울리지 않는다. 그래도 맨 끝에 닿아 있으면 끝을 보는 것이고, 중간이면 아니다.
  for(const [where,follow] of [['끝',true],['중간',false]]){
    const s=screen({content:2000});s.resized();if(!follow)s.scroll(s.max()-300);s.press();s.click();s.context.leaveView();s.redraw();s.wait(20);s.notice('누르지 않은 알림');s.wait(400);
    assert.equal(rotate(s),follow,'높이가 같은 계획의 '+where);if(follow)assert.ok(s.end()<=top(s),'높이가 같은 계획의 끝을 가림');
  }
  // 떠 있는 알림이 있거나 그사이 다른 화면 탭으로 옮겼으면 다시 보지 않는다.
  const kept=shown();kept.context.leaveView();kept.redraw();kept.wait(100);assert.equal(rotate(kept),false,'알림이 떠 있을 때 높이가 같은 계획');
  const gone=screen({content:2000});gone.resized();gone.context.leaveView();gone.state.visible=false;gone.wait(20);gone.notice('다른 탭 알림');gone.state.visible=true;gone.resized();gone.wait(300);assert.equal(rotate(gone),false,'계획을 바꾸고 다른 탭으로');
  // 돌려서 끝에 맞추던 중 푸시 알림·동기화로 다른 계획이 그려져도 그 계획의 끝으로 옮기지 않는다.
  const turned=shown();assert.ok(rotate(turned));const n=turned.scrolls.length;turned.context.leaveView();turned.grow(700);turned.redraw();turned.resized();turned.wait(300);assert.equal(turned.scrolls.length,n,'돌린 뒤 다른 계획');
});

// 수량을 입력하던 중 펼치기·메모 취소·계좌 상자를 누르면 그 값의 저장 알림과 보기 변경이 한 프레임에 겹친다.
test('입력하던 값의 저장과 겹쳐도 보기를 바꿨으면 보던 자리를 지키고, 저장만 했으면 새 끝을 따라간다',()=>{
  for(const [how,push] of ways)for(const px of [205,75,-75])for(const first of [true,false]){ // 처음 뜨는 알림, 이어진 알림
    const name=`${how} ${px}px ${first}`,s=first?screen({content:2000}):shown();s.resized();push(s);const n=s.scrolls.length,y=s.context.scrollY;
    s.grow(37);s.notice('저장',0,false);s.redraw();s.act(()=>{s.grow(px);s.redraw();});s.wait(20);s.resized();s.wait(400);
    if(px===205)assert.deepEqual([s.scrolls.length,s.context.scrollY],[n,y],name);
    else assert.ok(s.end()<=top(s)||s.end()>852,name+' 보이는 마지막 줄은 알림 위로 올린다');
    assert.equal(rotate(s),false,name+' → 회전');
    const only=first?screen({content:2000}):shown();only.resized();push(only);only.grow(37);only.notice('저장',0,false);only.redraw();only.wait(20);only.resized();only.wait(400);
    assert.ok(only.end()<=top(only)&&rotate(only)&&only.end()<=top(only),name+' 저장만');
  }
  // 알림이 올리는 도중에 보기가 바뀌면 옛 화면에서 잰 만큼 더 올리지 않는다. 바뀐 화면에서도 마지막 줄이 보이면 가려지지 않게만 올린다.
  for(const change of [s=>s.act(()=>s.grow(700)),s=>{s.context.leaveView();s.grow(700);}]){
    const s=screen({content:2000});s.resized();s.fire('keydown');s.notice();s.redraw();s.wait(50);const y=s.context.scrollY;assert.equal(s.moving(),true);
    change(s);s.redraw();s.resized();s.wait(400);assert.deepEqual([s.context.scrollY,s.moving()],[y,false]);assert.equal(rotate(s),false);
  }
  const small=screen({content:2000});small.resized();small.fire('keydown');small.notice();small.redraw();small.wait(50);small.act(()=>small.grow(5));small.resized();small.wait(400);
  assert.equal(small.end(),top(small),'조금 펼침');assert.equal(rotate(small),false);
});

// 가격 확인처럼 알림이 뜨지 않는 저장은 확인 버튼이 사라져 줄이 줄어든다. 보기를 바꾼 것이 아니므로 앞 체결 알림이 떠 있는 동안 돌려도 마지막 회차를 따라간다.
test('알림 없는 저장으로 줄이 늘거나 줄어도 화면을 돌리면 마지막 회차를 따라간다',()=>{
  for(const [how,push] of ways)for(const px of [-22,43]){
    const save=s=>{push(s);s.act(()=>{s.grow(px);s.redraw();},true);s.resized();s.wait(250);};
    const follows=(s,name)=>{assert.ok(rotate(s)&&s.end()<=top(s),name);s.state.content-=360;s.turn(393,852);s.resized();s.wait(300);assert.ok(s.end()<=top(s),name+' → 되돌림');};
    const s=shown();save(s);follows(s,`${how} ${px}px`);
    // 조금 펼쳐 마지막 줄이 아직 보일 때 저장하면 다시 끝을 따라간다. 위로 올려 마지막 줄이 안 보이면 따라가지 않는다.
    const near=shown();opened(near,push,40);assert.equal(near.end(),795);save(near);follows(near,`펼친 뒤 ${how} ${px}px`);
    const far=shown();far.press();far.scroll(far.context.scrollY-300);far.wait(300);save(far);assert.equal(rotate(far),false,`올려 둔 뒤 ${how} ${px}px`);
    // 한 화면에 다 들어와 내리지 않은 계획은 끝을 보러 간 것이 아니다.
    const short=screen({content:780});short.resized();short.press();short.notice();short.redraw();short.resized();short.wait(700);save(short);assert.equal(rotate(short,900),false,`짧은 계획 ${how} ${px}px`);
  }
  // 저장이 거부돼 아무것도 바뀌지 않아도 그대로 따라간다.
  const none=shown();none.press();none.click();none.act(()=>false,true);none.wait(250);assert.ok(rotate(none));
});

test('펼친 뒤에도 직접 끝까지 내리거나 마지막 회차를 저장하면 다시 끝을 따라간다',()=>{
  for(const [how,push] of ways)for(const px of [700,120,40]){
    const down=shown();opened(down,push,px);down.press();down.scroll(down.max());down.wait(100);assert.ok(rotate(down)&&down.end()<=top(down),`${how} ${px}px 직접 내림`);
    const save=shown();opened(save,push,px);save.press();save.scroll(save.max());save.wait(300);save.press();save.click();save.act(()=>{save.grow(43);save.notice('저장',0,false);save.redraw();},true);save.resized();save.wait(400);
    assert.ok(save.end()<=top(save),`${how} ${px}px 저장`);assert.ok(rotate(save)&&save.end()<=top(save),`${how} ${px}px 저장 → 회전`);
  }
  // 조금 펼쳐 마지막 회차가 아직 보이면 스크롤하지 않고 바로 저장할 수 있다.
  const near=shown();opened(near,ways[0][1],40);near.press();near.click();near.grow(43);near.notice('저장');near.redraw();near.resized();near.wait(400);
  assert.ok(near.end()<=top(near));assert.ok(rotate(near)&&near.end()<=top(near));
});

test('프로그램이 바꾼 높이는 알림이 있든 없든 끝을 보던 것으로 둔다',()=>{
  for(const px of [700,43,-43]){
    const s=shown();s.press();s.click();s.grow(px);s.redraw();s.resized();s.wait(250);assert.ok(rotate(s)&&s.end()<=top(s),`알림 없는 저장·동기화 ${px}px`);
  }
  const link=screen({content:2000});link.resized();link.press();link.click();link.grow(80);link.notice('계좌 창에서 저장');link.redraw();link.resized();link.wait(400);
  assert.ok(link.end()<=top(link),'버튼으로 저장');assert.ok(rotate(link)&&link.end()<=top(link));
  // 돌린 직후 화면을 누르고 그 뒤 그래프가 다시 그려져도, 되돌리면 끝을 보여 준다.
  const graph=shown();graph.state.content=2300;graph.turn(852,393);graph.resized();graph.wait(60);graph.press();graph.click();graph.wait(90);graph.grow(60);graph.redraw();graph.resized();graph.wait(300);
  graph.state.content=2000;graph.turn(393,852);graph.resized();graph.wait(300);assert.ok(graph.end()<=top(graph),'그래프가 늦게 다시 그려짐');
});

test('끝에서 밀려났거나 돌린 뒤 바뀐 자리에서는 앞서 끝을 보던 것을 이어 쓰지 않는다',()=>{
  // 다른 기기의 기록이 들어와 끝이 밀려난 뒤, 지금 보이는 회차를 저장한 경우
  for(const how of ['저장','빈 곳을 누름']){
    const s=shown();s.wait(1000);s.grow(700);s.redraw();s.resized();const n=s.scrolls.length;
    s.press();s.click();if(how==='저장'){s.grow(43);s.notice('저장');s.redraw();s.resized();}s.wait(300);
    assert.equal(s.scrolls.length,n,how);assert.equal(rotate(s),false,how+' → 회전');
  }
  // 알림이 없을 때 돌린 자리는 끝을 보던 것이 아니다. 누른 뒤 저장이 끝나기 전에 돌려도 같다.
  for(const press of [true,false]){
    const s=screen({content:2000});s.resized();if(press){s.press();s.click();}
    s.state.content+=300;s.turn(852,393);s.resized();s.notice('늦은 저장');s.wait(300);assert.equal(s.scrolls.length,0,'돌린 뒤 뜬 알림 '+press);assert.equal(rotate(s),false);
  }
  // 돌리거나 다른 계획을 골라 페이지가 짧아져 이미 맨 끝이면, 더 스크롤하지 않았어도 끝을 보는 것이다. 한 화면에 다 들어오면 아니다.
  for(const content of [1500,700]){
    const s=screen({content:2000});s.resized();s.press();s.click();s.act(()=>{s.state.content=content;s.redraw();});s.context.scrollY;s.resized();s.fire('scroll');s.notice();s.wait(400);assert.equal(rotate(s),content===1500,'계획 고름 '+content);
    const wide=screen({content:2300});wide.resized();wide.turn(852,393);wide.resized();wide.scroll(wide.max());wide.state.content=content;wide.context.scrollY;wide.turn(393,852);wide.resized();wide.notice();wide.wait(400);assert.equal(rotate(wide),content===1500,'돌려서 짧아짐 '+content);
  }
  // 다른 탭의 맨 끝은 회차표의 끝이 아니다.
  const tab=screen({content:2000});tab.resized();tab.state.visible=false;tab.resized();tab.notice('다른 탭 알림');tab.wait(100);tab.turn(852,393);tab.state.visible=true;tab.resized();tab.wait(300);
  assert.equal(tab.scrolls.length,0,'다른 탭에서 돌린 뒤 돌아옴');
  // 알림이 떠 있는 동안 다른 화면 탭에 다녀온 뒤에도 이어 가지 않는다.
  const away=shown();away.press();away.click();away.state.visible=false;away.resized();away.state.visible=true;away.resized();assert.equal(rotate(away),false,'다른 탭에 다녀옴');
  // 한 화면에 다 들어오는 계획은 알림이 늘린 만큼 안에서 직접 움직여도 끝을 보러 간 것이 아니다.
  const short=screen({content:800});short.resized();short.notice();short.wait(400);short.press();short.scroll(short.context.scrollY-20);short.scroll(short.max());assert.equal(rotate(short),false,'짧은 페이지');
  // 돌린 뒤 높이만 또 바뀌고(주소창) 화면을 눌러도, 끝이 보이면 다시 돌릴 때 이어 간다.
  const bar=shown();assert.ok(rotate(bar));bar.turn(852,340);bar.press();bar.click();bar.wait(100);
  bar.state.content+=900;bar.turn(393,852);bar.resized();bar.wait(300);assert.ok(bar.end()<=top(bar)&&bar.end()>top(bar)-2,'주소창');
  // 펼친 뒤 스크롤바로 끝까지 내리면(누르기 신호 없음) 그 뒤의 다시 그리기는 펼치기와 관계없다.
  const drag=shown();opened(drag,ways[0][1],700);drag.scroll(drag.max());drag.grow(20);drag.redraw();drag.resized();assert.ok(rotate(drag),'스크롤바');
});

test('줄 수가 늘면 여백을 늘리고, 뒤 알림이 짧아도 떠 있는 동안에는 줄이지 않는다',()=>{
  const s=screen();s.notice();
  assert.equal(s.observed.length,2);
  s.body[0].offsetHeight=79;s.resized();assert.equal(s.lift(),'83px');
  s.notice('짧은 알림',40);assert.equal(s.lift(),'83px');
  s.wait(4750);s.resized();assert.equal(s.lift(),undefined,'사라진 뒤에는 다시 넣지 않는다');
});

test('분할매수 화면이 없는 페이지에서는 알림만 띄운다',()=>{
  const s=screen({buys:false});s.notice();
  assert.equal(s.body[0].classList.contains('show'),true);
  for(const type of ['pointerdown','scroll','resize','visibilitychange'])s.fire(type);assert.equal(s.click(),false);
  s.wait(4500);
  assert.equal(s.body[0].classList.contains('show'),false);
  assert.deepEqual([s.lift(),s.held(),s.scrolls.length,s.observed.length],[undefined,false,0,0]);
});
