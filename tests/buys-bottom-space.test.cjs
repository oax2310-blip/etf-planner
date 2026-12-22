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

test('블록은 탭 배경 흐름 바로 앞에 한 번만 있고 규칙은 네 개뿐이다',()=>{
  assert.equal(css.split(start).length,2);
  assert.equal(css.split(end).length,2);
  assert.ok(css.indexOf(start)<css.indexOf(end));
  assert.ok(css.includes(end+'\n/* 분할매수 탭 배경 흐름: 시작 */'));
  assert.deepEqual(rules(),[
    ':root:has(#buysView:not(.hidden)) main{padding-bottom:calc(max(8px,env(safe-area-inset-bottom,0px) - 14px) + var(--toast-lift,0px))}',
    ':where(#buysView) .bp>.section-heading>.purchase-avg-drop-switch{margin-block:-9px}',
    ':root:has(#buysView:not(.hidden)) .link-toast{width:max-content}',
    ':root.toast-down:has(#buysView:not(.hidden)) main{transition:padding-bottom .2s}'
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
const link=read('js/alloc-link.js'),from=link.indexOf('let toastEl=null'),to=link.indexOf('// 반영 기록 설명:');
function screen({buys=true,content=1000,above=0,visible=true,reduced=false}={}){
  const names=()=>{const set=new Set();return {add:(...list)=>list.forEach(name=>set.add(name)),remove:(...list)=>list.forEach(name=>set.delete(name)),contains:name=>set.has(name)};};
  let now=0,timers=[],frames=[];
  const scrolls=[],body=[],observed=[],handlers=[],style=new Map(),state={content};
  const lift=()=>parseFloat(style.get('--toast-lift'))||0,max=()=>Math.max(0,state.content+34+lift()-context.innerHeight);
  const main={lastElementChild:{getClientRects:()=>visible?[1]:[],getBoundingClientRect:()=>({bottom:state.content-context.scrollY})}};
  const root={classList:names(),get scrollHeight(){return Math.max(context.innerHeight,state.content+34+lift());},
    style:{setProperty:(key,value)=>style.set(key,value),getPropertyValue:key=>style.get(key)??'',removeProperty:key=>style.delete(key)}};
  const fire=(type,extra={})=>{
    const event={type,detail:0,timeStamp:now,target:{closest:selector=>extra.outside||selector!=='#purchaseMain'?null:main},prevented:false,stopped:false,
      preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},...extra};
    handlers.filter(handler=>handler.type===type).forEach(handler=>handler.run(event));
    assert.equal(event.prevented,event.stopped);
    return event.prevented;
  };
  const context={innerHeight:852,innerWidth:393,scrollY:0,Infinity,performance:{now:()=>now},addEventListener:(type,run)=>handlers.push({type,run}),
    scrollTo:move=>{scrolls.push({...move});context.scrollY=Math.min(max(),move.top);fire('scroll');},matchMedia:()=>({matches:reduced}),getComputedStyle:()=>({bottom:'34px'}),
    requestAnimationFrame:run=>frames.push(run),clearTimeout:id=>{timers=timers.filter(timer=>timer.id!==id);},
    setTimeout:(run,ms)=>{const id={};timers.push({id,run,at:now+ms});return id;},
    ResizeObserver:class{constructor(run){this.run=run;}observe(node){observed.push({node,run:this.run});}},
    document:{documentElement:root,hidden:false,addEventListener:(type,run)=>handlers.push({type,run}),body:{append:el=>body.push(el)},getElementById:id=>!buys?null:id==='buysView'?{}:id==='purchaseMain'?main:null,
      createElement:()=>({attrs:{},classList:names(),offsetHeight:59,setAttribute(key,value){this.attrs[key]=value;}})}};
  vm.runInNewContext(link.slice(from,to)+';globalThis.notice=toast;globalThis.held=()=>performance.now()<toastHoldUntil;',context);
  context.scrollY=Math.max(0,max()-above);
  const s={context,root,body,observed,scrolls,state,fire,max,
    notice(text='알림',height){if(height&&body[0])body[0].offsetHeight=height;context.notice(text);frames.splice(0).forEach(run=>run());},
    wait(ms){const end=now+ms;for(;;){const next=timers.filter(timer=>timer.at<=end).sort((a,b)=>a.at-b.at)[0];if(!next)break;now=next.at;timers.splice(timers.indexOf(next),1);next.run();}now=end;},
    scroll(y){context.scrollY=y;fire('scroll');},
    turn(width,height){context.innerWidth=width;context.innerHeight=height;context.scrollY=Math.min(context.scrollY,max());fire('resize');fire('scroll');},
    press:()=>fire('pointerdown'),click:extra=>{const event={detail:1,...extra};return [fire('mousedown',event),fire('click',event)].some(Boolean);}, // 버려졌으면 true
    leave(){context.document.hidden=true;fire('visibilitychange');},back(){context.document.hidden=false;fire('visibilitychange');},
    grow(px){state.content+=px;},resized(){observed.forEach(entry=>entry.run());},
    lift:()=>style.get('--toast-lift'),held:()=>context.held(),down:()=>root.classList.contains('toast-down'),
    end:()=>state.content-context.scrollY};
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
  assert.equal(s.lift(),undefined,'평상시 여백으로 돌아온다');
});

test('페이지 끝을 보고 있으면 마지막 상자를 알림 바로 위로 한 번만 올리고, 올리고 내릴 때만 누르기를 막는다',()=>{
  const s=screen();s.notice();
  assert.deepEqual(s.scrolls,[{top:s.context.scrollY,behavior:'smooth'}]);
  assert.equal(s.end(),755);
  assert.equal(s.held(),true);s.wait(449);assert.equal(s.held(),true);s.wait(1);assert.equal(s.held(),false);
  s.notice('이어진 알림');
  assert.equal(s.scrolls.length,1,'이미 올라와 있으면 다시 움직이지 않는다');
  assert.equal(s.held(),false,'움직이지 않으면 막지 않는다');
  s.wait(4500);assert.deepEqual([s.held(),s.down()],[true,true]);
  s.wait(249);assert.equal(s.down(),true,'0.2초 전환이 끝날 때까지');s.wait(201);assert.deepEqual([s.held(),s.down()],[false,false]);
  const still=screen({reduced:true});still.notice();assert.equal(still.scrolls[0].behavior,'auto');
});

test('움직이는 동안 새 알림이 와도 먼저 시작한 보호를 앞당겨 풀지 않는다',()=>{
  for(const [name,height,at] of [['같은 높이',59,150],['더 짧은 알림',40,210],['더 긴 알림',79,120]]){
    const s=screen();s.notice();s.wait(at);assert.equal(s.held(),true);
    s.notice('두 번째',height);assert.equal(s.held(),true,name+' 직후');
    s.wait(449-at);assert.equal(s.held(),true,name+' 첫 움직임의 보호');
    if(height>59){s.wait(at);assert.equal(s.held(),true,'더 올라간 만큼 다시 보호');}
    s.wait(1);assert.equal(s.held(),false,name+' 보호가 끝나면 누를 수 있다');
  }
  const s=screen();s.notice();s.wait(4500);s.scroll(s.max());s.wait(100);
  s.notice('내려오는 중 새 알림');
  assert.deepEqual([s.held(),s.down(),s.end()],[true,false,755]);
  s.wait(449);assert.equal(s.held(),true);s.wait(1);assert.equal(s.held(),false);
});

test('보호는 화면이 실제로 멈추면 풀리고, 떼는 신호가 오지 않아도 남지 않는다',()=>{
  const slow=screen();slow.notice();slow.wait(400);slow.fire('scroll');
  slow.wait(249);assert.equal(slow.held(),true,'늦게까지 움직임');slow.wait(1);assert.equal(slow.held(),false);
  // 누른 채 다른 탭·창으로 옮겨 그곳에서 떼면 pointerup·pointercancel·click이 모두 오지 않는다.
  for(const when of ['움직이기 전','움직이는 중']){
    const s=screen();if(when==='움직이기 전')s.press();s.notice();if(when==='움직이는 중'){s.wait(200);s.press();s.wait(250);}else s.wait(450);
    assert.equal(s.held(),false,when);
    s.wait(5000);assert.deepEqual([s.held(),s.down()],[false,false]);
    s.press();assert.equal(s.click(),false,when+' 누른 뒤 돌아와 처음 누른 클릭');
  }
});

test('움직이기 전이나 움직이는 중에 시작한 누르기는 보호가 풀린 뒤에 떼도 그 클릭만 버린다',()=>{
  for(const [name,before,wait] of [['움직이기 전에 누름',true,700],['움직이는 중에 누름',false,200],['오래 누름',true,3000]]){
    const s=screen();if(before)s.press();s.notice();if(!before){s.wait(400);s.press();}
    s.wait(wait);assert.equal(s.held(),false);
    assert.equal(s.fire('mousedown',{detail:1}),true,name+': 다른 입력 칸으로 초점을 옮기지 않는다');
    assert.equal(s.click({outside:true}),false,name+': 회차표 밖은 막지 않는다');
    s.press();assert.equal(s.click(),false,name+': 다음 누르기');
  }
  const s=screen();s.press();s.notice();s.wait(700);
  assert.equal(s.click({detail:0}),false,'키보드로 누른 체크');assert.equal(s.click(),true,'키보드 뒤에도 누르고 있던 손가락은 버린다');
  assert.equal(s.click(),false,'버린 표시는 한 번만 쓴다');
  const down=screen();down.notice();down.wait(4400);down.press();down.wait(700);assert.equal(down.click(),true,'내려올 때');
  const busy=screen();busy.notice();busy.wait(600);busy.fire('pointerdown',{timeStamp:300});assert.equal(busy.click(),true,'움직일 때 눌렀지만 화면이 바빠 늦게 전해짐');
  const user=screen();user.notice();user.wait(600);user.scroll(user.context.scrollY-40);user.press();assert.equal(user.click(),false,'직접 스크롤한 직후의 클릭');
  const label=screen();label.press();assert.equal(label.click(),false);label.notice();
  assert.equal(label.click(),false,'움직임보다 먼저 끝난 누르기는 어긋난 것이 아니다');
  const fast=screen();fast.notice();for(let i=0;i<5;i++){fast.wait(100);fast.press();fast.click({outside:true});}
  assert.equal(fast.held(),false,'빠르게 연달아 눌러도 보호가 늘어나지 않는다');fast.press();assert.equal(fast.click(),false);
});

test('올리는 도중 탭을 떠나면 남은 만큼을 바로 끝내 돌아온 뒤에는 움직이지 않는다',()=>{
  const s=screen();s.notice();const goal=s.context.scrollY;s.context.scrollY=goal-40;
  s.leave();assert.deepEqual(s.scrolls.at(-1),{top:goal,behavior:'auto'});assert.equal(s.context.scrollY,goal);
  const count=s.scrolls.length;s.back();assert.equal(s.scrolls.length,count,'돌아올 때는 움직이지 않는다');
  for(const [why,change] of [['스크롤함',s=>s.fire('wheel')],['누름',s=>s.press()],['알림이 사라짐',s=>s.wait(4500)]]){
    const other=screen();other.notice();change(other);const n=other.scrolls.length;other.leave();assert.equal(other.scrolls.length,n,why);
  }
  const middle=screen({above:400});middle.notice();middle.leave();assert.equal(middle.scrolls.length,0,'올리지 않았으면 그대로 둔다');
});

test('체크한 줄에 글이 늘어 마지막 줄이 화면 밖으로 밀려도 끝을 보고 있었으면 올린다',()=>{
  const s=screen();s.fire('pointerdown');s.fire('pointerup');s.grow(80);
  assert.ok(s.end()>852+15,'다시 그린 뒤에는 끝이 화면 밖');
  s.notice();assert.equal(s.end(),755);
  for(const [why,change] of [['누른 뒤 스크롤함',s=>{s.scroll(s.context.scrollY-40);s.grow(80);}],['완료 회차를 펼침',s=>s.grow(600)],['누르기 전부터 위쪽',s=>{s.scroll(s.context.scrollY-60);s.fire('pointerdown');}]]){
    const other=screen();other.fire('pointerdown');change(other);other.notice();assert.equal(other.scrolls.length,0,why);
  }
});

test('마지막 상자가 화면 아래에 있거나 알림보다 위에서 끝나면 움직이지 않는다',()=>{
  for(const [state,why] of [[{above:400},'위쪽을 보는 중'],[{content:755},'이미 알림 위'],[{visible:false},'다른 탭'],[{content:700},'짧은 페이지']]){
    const s=screen(state);s.notice();
    assert.equal(s.scrolls.length,0,why);assert.equal(s.held(),false,why);
    s.wait(4500);assert.deepEqual([s.held(),s.down()],[false,false],why+' 사라질 때');assert.equal(s.lift(),undefined);
  }
  assert.equal((s=>{s.notice();return s.scrolls.length;})(screen({above:49})),1,'마지막 줄이 다 보이면(상자 끝 867px) 올린다');
  assert.equal((s=>{s.notice();return s.scrolls.length;})(screen({above:50})),0);
});

test('화면을 돌리면 끝을 보고 있었을 때만 새 끝에 맞추고, 그래프를 다시 그려 길어져도 따라간다',()=>{
  const s=screen({content:2000});s.context.innerWidth=852;s.context.innerHeight=393;s.context.scrollY=s.max();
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
  const bar=screen();bar.notice();bar.wait(600);bar.context.innerHeight=800;bar.fire('resize');bar.resized();
  assert.equal(bar.scrolls.length,1,'주소창·키보드로 높이만 바뀌면 움직이지 않는다');
});

test('줄 수가 늘면 여백을 늘리고, 뒤 알림이 짧아도 떠 있는 동안에는 줄이지 않는다',()=>{
  const s=screen();s.notice();
  assert.equal(s.observed.length,2);
  s.body[0].offsetHeight=79;s.resized();assert.equal(s.lift(),'83px');
  s.notice('짧은 알림',40);assert.equal(s.lift(),'83px');
  s.wait(4500);s.resized();assert.equal(s.lift(),undefined,'사라진 뒤에는 다시 넣지 않는다');
});

test('분할매수 화면이 없는 페이지에서는 알림만 띄운다',()=>{
  const s=screen({buys:false});s.notice();
  assert.equal(s.body[0].classList.contains('show'),true);
  for(const type of ['pointerdown','scroll','resize','visibilitychange'])s.fire(type);assert.equal(s.click(),false);
  s.wait(4500);
  assert.equal(s.body[0].classList.contains('show'),false);
  assert.deepEqual([s.lift(),s.held(),s.down(),s.scrolls.length,s.observed.length],[undefined,false,false,0,0]);
});
