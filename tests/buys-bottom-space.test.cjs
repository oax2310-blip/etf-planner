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

test('블록은 탭 배경 흐름 바로 앞에 한 번만 있고 규칙은 다섯 개뿐이다',()=>{
  assert.equal(css.split(start).length,2);
  assert.equal(css.split(end).length,2);
  assert.ok(css.indexOf(start)<css.indexOf(end));
  assert.ok(css.includes(end+'\n/* 분할매수 탭 배경 흐름: 시작 */'));
  assert.deepEqual(rules(),[
    ':root:has(#buysView:not(.hidden)) main{padding-bottom:calc(max(8px,env(safe-area-inset-bottom,0px) - 14px) + var(--toast-lift,0px))}',
    ':where(#buysView) .bp>.section-heading>.purchase-avg-drop-switch{margin-block:-9px}',
    ':root:has(#buysView:not(.hidden)) .link-toast{width:max-content}',
    ':root.toast-down:has(#buysView:not(.hidden)) main{transition:padding-bottom .2s}',
    ':root:is(.toast-up,.toast-down) #purchaseMain{pointer-events:none}'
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

// 실제 알림 함수 본문을 잘라 실행한다. DOM은 높이·위치·스크롤만 있는 가짜 노드를 연결한다(폰 852px, 안전 영역 34px).
const link=read('js/alloc-link.js'),from=link.indexOf('let toastEl=null'),to=link.indexOf('// 반영 기록 설명:');
function screen({buys=true,end=818,scrollY=163,rest=0,visible=true}={}){
  const names=()=>{const set=new Set();return {add:(...list)=>list.forEach(name=>set.add(name)),remove:(...list)=>list.forEach(name=>set.delete(name)),contains:name=>set.has(name),list:()=>[...set]};};
  const timers=[],frames=[],scrolls=[],body=[],observed=[],style=new Map();
  const box={getClientRects:()=>visible?[1]:[],getBoundingClientRect:()=>({bottom:end})};
  const root={classList:names(),scrollHeight:852+scrollY+rest,style:{setProperty:(key,value)=>style.set(key,value),getPropertyValue:key=>style.get(key)??'',removeProperty:key=>style.delete(key)}};
  const context={innerHeight:852,scrollY,scrollBy:move=>scrolls.push(move),matchMedia:()=>({matches:false}),getComputedStyle:()=>({bottom:'34px'}),
    requestAnimationFrame:run=>frames.push(run),clearTimeout:id=>{if(id)timers[id-1].off=true;},setTimeout:(run,ms)=>timers.push({run,ms}),
    ResizeObserver:class{constructor(run){this.run=run;}observe(node){observed.push({node,run:this.run});}},
    document:{documentElement:root,body:{append:el=>body.push(el)},getElementById:id=>!buys?null:id==='buysView'?{}:id==='purchaseMain'?{lastElementChild:box}:null,
      createElement:()=>({attrs:{},classList:names(),offsetHeight:59,setAttribute(key,value){this.attrs[key]=value;}})}};
  vm.runInNewContext(link.slice(from,to)+';globalThis.notice=toast;',context);
  const live=ms=>timers.filter(timer=>timer.ms===ms&&!timer.off&&!timer.done);
  const fire=ms=>live(ms).forEach(timer=>{timer.done=true;timer.run();});
  return {notice:context.notice,context,root,body,observed,scrolls,live,fire,frame:()=>frames.splice(0).forEach(run=>run()),lift:()=>style.get('--toast-lift'),moving:()=>root.classList.list(),move:value=>{end=value;}};
}

test('알림은 4.5초 동안 떠 있고, 그동안만 알림 높이를 분할매수 아래 여백에 더한다',()=>{
  assert.ok(from>0&&to>from&&link.includes('return {prepareTrade,notice:toast,'));
  const s=screen();s.notice('첫 알림');s.notice('다음 알림');
  assert.equal(s.body.length,1);
  const [toast]=s.body;
  assert.deepEqual([toast.className,toast.textContent,toast.attrs.role,toast.classList.contains('show')],['link-toast','다음 알림','status',true]);
  assert.equal(s.lift(),'63px');
  assert.equal(s.live(4500).length,1);
  s.fire(4500);
  assert.equal(toast.classList.contains('show'),false);
  assert.equal(s.lift(),undefined,'평상시 여백으로 돌아온다');
});

test('페이지 끝을 보고 있을 때만 마지막 상자를 알림 바로 위로 올리고 내릴 때까지 잠깐씩 누르기를 막는다',()=>{
  const s=screen();s.notice('알림');s.frame();
  // 알림 위 끝 852-34-59=759, 상자 끝 818 → 759-4까지 63px
  assert.deepEqual(s.scrolls.map(move=>({...move})),[{top:63,behavior:'smooth'}]);
  assert.deepEqual(s.moving(),['toast-up']);
  s.fire(450);assert.deepEqual(s.moving(),[]);
  s.move(755);s.context.scrollY+=63;s.root.scrollHeight+=63;
  s.notice('이어진 알림');s.frame();
  assert.equal(s.scrolls.length,1,'이미 올라와 있으면 다시 움직이지 않는다');
  s.fire(4500);assert.deepEqual(s.moving(),['toast-down']);
  s.fire(450);assert.deepEqual(s.moving(),[]);
});

test('마지막 상자가 화면 아래에 있거나 알림보다 위에서 끝나면 움직이지 않는다',()=>{
  for(const [state,why] of [[{end:868,rest:400},'위쪽을 보는 중'],[{end:755},'이미 알림 위'],[{visible:false},'다른 탭'],[{end:700,scrollY:0},'짧은 페이지']]){
    const s=screen(state);s.notice('알림');s.frame();
    assert.equal(s.scrolls.length,0,why);assert.deepEqual(s.moving(),[],why);
    if(why==='이미 알림 위')continue;
    s.fire(4500);assert.deepEqual(s.moving(),[],why+' 사라질 때');assert.equal(s.lift(),undefined);
  }
  const edge=screen({end:867});edge.notice('알림');edge.frame();
  assert.equal(edge.scrolls.length,1,'마지막 줄이 다 보이면 올린다');
});

test('줄 수가 늘면 여백을 늘리고, 뒤 알림이 짧아도 떠 있는 동안에는 줄이지 않는다',()=>{
  const s=screen();s.notice('알림');
  assert.equal(s.observed.length,1);
  s.body[0].offsetHeight=79;s.observed[0].run();assert.equal(s.lift(),'83px');
  s.body[0].offsetHeight=40;s.notice('짧은 알림');assert.equal(s.lift(),'83px');
  s.fire(4500);s.observed[0].run();assert.equal(s.lift(),undefined,'사라진 뒤에는 다시 넣지 않는다');
});

test('분할매수 화면이 없는 페이지에서는 알림만 띄운다',()=>{
  const s=screen({buys:false});s.notice('알림');s.frame();
  assert.equal(s.body[0].classList.contains('show'),true);
  s.fire(4500);
  assert.equal(s.body[0].classList.contains('show'),false);
  assert.deepEqual([s.lift(),s.moving(),s.scrolls.length,s.observed.length],[undefined,[],0,0]);
});
