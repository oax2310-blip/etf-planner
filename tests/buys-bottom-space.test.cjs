// 분할매수 탭 아래 여백·제목 줄 높이: css/purchases.css 블록과 css/app.css(main 여백·평단알림 스위치), js/purchases.js 제목 줄, js/assets-store.js purchaseAvgDropButton, js/alloc-link.js toast(결과 알림)를 함께 본다.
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
    ':root:has(#buysView:not(.hidden)) main{padding-bottom:max(8px,env(safe-area-inset-bottom,0px) - 14px)}',
    ':where(#buysView) .bp>.section-heading>.purchase-avg-drop-switch{margin-block:-9px}',
    ':root:has(#buysView:not(.hidden)) .link-toast{top:calc(env(safe-area-inset-top,0px) + 2px);bottom:auto;width:max-content}',
    ':root:has(#buysView:not(.hidden)) .link-toast:not(.show){transform:translate(-50%,-12px)}'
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

// 아래에 고정하면 줄인 여백 탓에 페이지 끝의 마지막 회차·안내 글을 가리고, 더 내려 피할 수도 없다.
test('결과 알림은 분할매수 탭에서만 위로 옮기고 다른 탭의 자리와 표시 동작은 그대로다',()=>{
  const common=/(?:^|\})\s*\.link-toast\{([^{}]*)\}\.link-toast\.show\{([^{}]*)\}/.exec(plain(app));
  assert.ok(common);
  for(const part of ['position:fixed','bottom:max(20px,env(safe-area-inset-bottom))','max-width:min(560px,calc(100vw - 32px))','pointer-events:none','transform:translate(-50%,12px)'])
    assert.ok(common[1].split(';').includes(part),part);
  assert.equal(common[2],'opacity:1;transform:translate(-50%,0)');
  assert.equal(plain(app).split('.link-toast{').length,2);
  assert.equal(plain(css).split('.link-toast').length,3,'purchases.css는 분할매수 탭 규칙 두 개만');
  // 실제 toast 본문을 실행해 위 규칙이 고르는 요소와 4.5초 표시를 확인한다.
  const link=read('js/alloc-link.js'),from=link.indexOf('let toastEl=null'),to=link.indexOf('// 반영 기록 설명:');
  assert.ok(from>0&&to>from);
  assert.ok(link.includes('return {prepareTrade,notice:toast,'));
  const timers=[],body=[],attrs={};
  const context={clearTimeout(){},setTimeout:(run,ms)=>timers.push({run,ms}),document:{body:{append:el=>body.push(el)},createElement:()=>{
    const names=new Set();
    return {setAttribute:(key,value)=>{attrs[key]=value;},set className(value){names.add(value);},classList:{add:name=>names.add(name),remove:name=>names.delete(name)},names};}}};
  vm.runInNewContext(link.slice(from,to)+';globalThis.notice=toast;',context);
  context.notice('첫 알림');context.notice('다음 알림');
  assert.equal(body.length,1);
  assert.equal(body[0].textContent,'다음 알림');
  assert.equal(attrs.role,'status');
  assert.deepEqual([...body[0].names],['link-toast','show']);
  assert.equal(timers.at(-1).ms,4500);
  timers.at(-1).run();
  assert.deepEqual([...body[0].names],['link-toast']);
});
