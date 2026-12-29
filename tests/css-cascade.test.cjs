// tests/helpers/css-cascade.cjs가 실제 브라우저처럼 이기는 선언을 고르는지 본다. 기대값은 같은 CSS를 Chromium에서 잰 결과다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {openPage}=require('./helpers/css-cascade.cjs');

// 실제 회차 버튼과 같은 구조에 규칙 하나를 더 붙여 본다. 저장소의 CSS 네 파일은 그대로 적용된다.
const html='<div class="bp"><section class="card bp-chart"><div class="bp-plot"></div><div class="bp-xaxis"><button class="bp-x first done" type="button">25일</button><button class="bp-x sel blue" type="button" data-curve-pick="1" aria-pressed="true" style="left:40%">32일</button></div></section></div>';
const paint=(css='',{theme='light',env={},on=false}={})=>{const page=openPage('index.html',{buysView:html},theme,css),chip=page.one('.bp-x.sel');return page.paint(chip,{...env,...(on?{[on]:chip}:{})});};
const base={color:'#3d6be0',background:'color-mix(in srgb,#3d6be0 24%,transparent)'};

test('선택자가 달라도 같은 버튼에 적용되면 이기는 선언을 고른다',()=>{
  assert.deepEqual(paint(),base);
  assert.deepEqual(paint('#buysView .bp .bp-xaxis button.sel.blue{background:red;color:lime}'),{color:'lime',background:'red'});
  for(const selector of ['#buysView [data-curve-pick][aria-pressed="true"]','#buysView .bp-xaxis>:nth-child(2)','#buysView .bp-xaxis>:last-child','#buysView .bp-plot~.bp-xaxis button','#buysView .bp-plot + .bp-xaxis .done+button',
    '#buysView :is(.nope,.bp-xaxis) :where(button):not(.first)','#buysView .bp:has(>.bp-chart .done) button','#buysView div:has(+.bp-xaxis)~div>.blue'])
    assert.equal(paint(`${selector}{color:lime}`).color,'lime',selector);
  for(const selector of ['#buysView .bp-xaxis>:first-child','#buysView .bp>button','#buysView .bp-plot button','#buysView .bp:has(>.bp-xaxis) button','#buysView .bp-xaxis:has(>.bp-x .sel) button','#purchaseDialog button','#buysView button.sel::before'])
    assert.equal(paint(`${selector}{color:lime}`).color,base.color,selector);
});
test('명시도·순서·!important·style·묶음 속성의 우열을 지킨다',()=>{
  assert.equal(paint(':where(#buysView) .bp-x.sel{color:lime}').color,base.color,':where는 명시도가 없다');
  assert.equal(paint('.bp .bp-x.sel{color:lime}').color,base.color,'명시도가 낮으면 뒤에 있어도 진다');
  assert.equal(paint('.bp .bp-x.sel.blue{color:lime}').color,'lime','같으면 뒤가 이긴다');
  assert.equal(paint('button{color:lime!important}').color,'lime');
  assert.deepEqual(paint('#buysView .bp-x{background-color:red}'),{...base,'background-color':'red'},'이긴 낱개 배경은 드러난다');
  assert.deepEqual(paint('.bp-x{background-color:red}'),base,'묶음 배경에 진 낱개 배경은 없는 것과 같다');
});
test('테마·화면 폭·인쇄·가리킴은 그 조건에서만 적용하고 변수는 선언한 요소에서 풀어 물려준다',()=>{
  const dark={...base,color:'color-mix(in srgb,#5b8cff 70%,#fff)',background:'color-mix(in srgb,#5b8cff 24%,transparent)'};
  assert.deepEqual(paint('',{theme:'dark'}),dark);
  assert.deepEqual(paint('',{theme:'dark',env:{media:'print'}}),base,'다크도 인쇄는 라이트 색');
  const wide='@media(min-width:701px){#buysView button{color:lime}}',hover='@media(hover:hover) and (pointer:fine){#buysView button:hover{color:lime}}',pc={width:1280,touch:false};
  assert.deepEqual([paint(wide).color,paint(wide,{env:pc}).color],[base.color,'lime']);
  assert.deepEqual([paint(hover,{env:pc}).color,paint(hover,{env:pc,on:'hover'}).color,paint(hover,{on:'hover'}).color],[base.color,'lime',base.color]);
  assert.equal(paint('#buysView button:focus-visible{color:lime}',{on:'focus'}).color,'lime');
  assert.deepEqual(paint('#buysView .bp-xaxis{--bpc-blue:lime}'),{color:'lime',background:'color-mix(in srgb,lime 24%,transparent)'});
  assert.equal(paint('#buysView .bp{--bpc-blue:lime}').color,base.color,'차트가 다시 선언해 위의 값은 닿지 않는다');
  assert.equal(paint('#buysView button{color:var(--none,var(--bpc-mint))}').color,'#13a36b');
});
test('판정할 요소에 닿는 모르는 문법은 넘어가지 않고 실패하고, 닿지 않으면 막지 않는다',()=>{
  assert.throws(()=>paint('#buysView button:target{color:lime}'),/모르는 상태 :target/);
  assert.throws(()=>paint('@media(orientation:portrait){#buysView button{color:lime}}'),/모르는 미디어/);
  assert.throws(()=>paint('@container(min-width:1px){#buysView button{color:lime}}'),/모르는 @규칙/);
  assert.throws(()=>paint('#buysView{button{color:lime}}'),/규칙 안에 규칙/);
  assert.throws(()=>paint('@import "x.css";#buysView button{color:lime}'),/중괄호 없는 @문장/);
  assert.throws(()=>paint('#buysView button{color:var(--none)}'),/정하지 않은 변수/);
  assert.deepEqual(paint('.unused:target{color:lime}@media(orientation:portrait){.unused{color:lime}}@container(min-width:1px){.unused{color:lime}}'),base);
});
