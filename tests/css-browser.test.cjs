// Chromium 자체의 판정을 쓰므로 도우미 시험은 CSS를 흉내 내는 것이 아니라 전달·관찰 경로를 확인한다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {withBrowser}=require('./helpers/browser-paint.cjs');
const html='<div class="bp"><section class="card bp-chart"><svg><path class="bp-line" stroke="red"/></svg><div class="bp-xaxis"><button class="bp-x first done" type="button">25일</button><button class="bp-x sel blue" type="button" data-curve-pick="1" aria-pressed="true" style="left:40%">32일</button></div></section></div>';
const base={color:'#3d6be0',background:'color-mix(in srgb,#3d6be0 24%,transparent)'};
const chip={selector:'.bp-x.sel',index:0,label:'예정 회차'};
test('색 관찰: 다른 선택자와 명시도·중괄호·!important를 실제 브라우저가 판정한다',async()=>withBrowser(async b=>{
  for(const [rule,want] of [
    ['',base],
    ['#buysView .bp .bp-xaxis button.sel.blue{background:red;color:lime}',{color:'lime',background:'red'}],
    [':where(#buysView) .bp-x.sel{color:lime}',base],
    ['#buysView .bp-plot button{color:lime}',base],
    ['#buysView [data-curve-pick][aria-pressed=true]{color:lime}',{...base,color:'lime'}],
    ['button{color:lime!important}',{...base,color:'lime'}],
    ['#buysView .bp-xaxis{--bpc-blue:lime}',{color:'lime',background:'color-mix(in srgb,lime 24%,transparent)'}]
  ]){await b.open(html,'light',rule);await b.check([{...chip,want}]);}
}));
test('색 관찰: @supports 참·거짓·부정·미디어 조건을 실제 브라우저가 판정한다',async()=>withBrowser(async b=>{
  const effect='#buysView .bp .bp-xaxis button.sel.blue{color:lime}';
  for(const [rule,want] of [
    ['@supports (background:color-mix(in srgb,#000 50%,#fff)){'+effect+'}',{...base,color:'lime'}],
    ['@supports not (background:color-mix(in srgb,#000 50%,#fff)){'+effect+'}',base],
    ['@supports (not-a-property:yes){'+effect+'}',base],
    ['@media(min-width:701px){'+effect+'}',base]
  ]){await b.open(html,'light',rule);await b.check([{...chip,want}]);}
  await b.open(html,'light','@media(min-width:701px){'+effect+'}');
  await b.check([{...chip,want:{...base,color:'lime'}}],{width:1280,touch:false});
}));
test('색 관찰: 상속 글자 채움·SVG stroke·가상 요소·상위 효과를 놓치지 않는다',async()=>withBrowser(async b=>{
  await b.open(html,'light','#buysView .bp-xaxis{-webkit-text-fill-color:lime}');
  await assert.rejects(b.check([{...chip,want:base}]),/text-fill-color/);
  await b.open(html,'light','#buysView .bp-chart path{stroke:blue}');
  await assert.rejects(b.check([{selector:'.bp-line',index:0,label:'선',want:{stroke:'red'}}]),/stroke/);
  await b.open(html,'light','#buysView button.sel::before{content:"x";color:lime}');
  await assert.rejects(b.check([{...chip,pseudo:'before',want:{}}]),/가상 요소/);
  await b.open(html,'light','#buysView .bp-xaxis{opacity:.4}');
  await assert.rejects(b.check([{...chip,want:base}]),/색 효과/);
}));
test('색 관찰: CSS 가리킴·누름·초점 상태와 인쇄가 실제로 바뀌며 다음 관찰에 남지 않는다',async()=>withBrowser(async b=>{
  for(const [rule,options] of [
    ['#buysView button:active{color:lime}',{width:393,touch:true,interactive:true}],
    ['@media(hover:hover) and (pointer:fine){#buysView button:hover{color:lime}}',{width:1280,touch:false,interactive:true}],
    ['#buysView button:focus-visible{color:lime}',{width:1280,touch:false,interactive:true}],
  ]){
    await b.open(html,'light',rule);
    await assert.rejects(b.check([{...chip,want:base}],options),/color/);
    await b.check([{...chip,want:base}],{width:1280,touch:false});
  }
  await b.open(html,'dark');
  await b.check([{...chip,want:base}],{media:'print',width:794,touch:false});
}));
