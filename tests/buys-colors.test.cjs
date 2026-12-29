// 분할매수 색: 도달 상자 다홍, 그래프·비중 막대 연하게, 매수 중 수익이면 장미색, 누른 회차 글자(css/purchases.css). 여기서는 선택자별 규칙과 값을 본다. bp-gain을 붙이는 판단과, 다른 선택자가 덮는 경우까지 포함해 실제 요소에 적용되는 색은 tests/purchases.test.cjs가 본다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

const read=file=>readFileSync(join(__dirname,'..',file),'utf8').replace(/\r\n/g,'\n');
const source=read('css/purchases.css');
const label='분할매수 수익이면 붉은 계열';
const start='/* '+label+': 시작 */',end='/* '+label+': 끝 */',border='/* 분할매수 테두리 연하게·카드 외곽선 없앰: 시작 */';
const plain=text=>text.replace(/\/\*[\s\S]*?\*\//g,'');
const DARK='@media screen';

// 중첩 없는 선언 블록만 읽는다. 같은 선택자를 두 번 적은 곳은 뒤 선언이 이긴다.
function rulesOf(text){
  const css=plain(text),stack=[],rules=[];
  for(const match of css.matchAll(/([^{}]+)\{|\}/g)){
    if(match[1]!==undefined){stack.push({selector:match[1].trim(),from:match.index+match[0].length});continue;}
    const rule=stack.pop();
    if(!rule||rule.selector.startsWith('@'))continue;
    const decls=css.slice(rule.from,match.index).split(';').filter(v=>v.includes(':')).map(v=>{const at=v.indexOf(':');return [v.slice(0,at).trim(),v.slice(at+1).replace(/\s+/g,'')];});
    rules.push({selector:rule.selector,media:stack.map(s=>s.selector).join(''),decls});
  }
  return rules;
}
const all=rulesOf(source);
function rule(selector,media='',rules=all){
  const found=rules.filter(r=>r.selector===selector&&r.media===media);
  assert.ok(found.length,`${selector} ${media||'기본'} 규칙`);
  return Object.fromEntries(found.flatMap(r=>r.decls));
}
const light=rule('.bp'),dark={...light,...rule(':root[data-theme=dark] .bp',DARK)};
const flow=rule(':where(#buysView) .bp'),flowDark={...flow,...rule(':root[data-theme=dark] :where(#buysView) .bp',DARK)};

// 색은 [빨강, 초록, 파랑, 불투명도]. 글자와 바탕은 실제로 겹치는 순서대로 합쳐 WCAG 대비를 잰다.
function color(value){
  const hex=/^#([\da-f]{3}|[\da-f]{6})$/i.exec(value)?.[1];
  if(hex){const h=hex.length===3?[...hex].map(c=>c+c).join(''):hex;return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16)).concat(1);}
  const rgba=/^rgba\((\d+),(\d+),(\d+),(\d*\.?\d+)\)$/.exec(value);
  assert.ok(rgba,`색 ${value}`);
  return rgba.slice(1).map(Number);
}
const over=([r,g,b,a],under)=>[r,g,b].map((v,i)=>v*a+under[i]*(1-a)).concat(1);
const luminance=c=>c.slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
const contrast=(a,b)=>{const [hi,lo]=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (hi+.05)/(lo+.05);};
// 요약 상자 바탕은 위 색에서 --bp-flow-f1만큼 중간색 쪽으로 어두워진다. 양 끝에서 모두 읽혀야 한다.
const boxes=vars=>{const top=color(vars['--bp-flow-top']),mid=color(vars['--bp-flow-mid']),f=Number(vars['--bp-flow-f1']);return [top,top.slice(0,3).map((v,i)=>v*(1-f)+mid[i]*f).concat(1)];};
const themes=[['라이트',light,flow],['다크',dark,flowDark]];
const readable=(text,bg,what)=>{const ratio=contrast(text,bg);assert.ok(ratio>=4.5,`${what} 대비 ${ratio.toFixed(2)}:1`);};

test('도달 표시는 다홍이고 상자·알약 글자와 체결 버튼 글씨가 4.5:1 이상으로 읽힌다',()=>{
  const due=vars=>Object.fromEntries(['--bp-orange','--bp-due-mark','--bp-due-top','--bp-due-bot','--bp-due-pill','--bp-act-bg','--bp-act-text'].map(k=>[k,vars[k]]));
  assert.deepEqual(due(light),{'--bp-orange':'#b92a17','--bp-due-mark':'#e64a35','--bp-due-top':'rgba(230,74,53,.14)','--bp-due-bot':'rgba(230,74,53,.05)','--bp-due-pill':'rgba(230,74,53,.17)','--bp-act-bg':'#b92a17','--bp-act-text':'#fff'});
  assert.deepEqual(due(dark),{'--bp-orange':'#ff6f5c','--bp-due-mark':'#ff6f5c','--bp-due-top':'rgba(255,111,92,.12)','--bp-due-bot':'rgba(255,111,92,.04)','--bp-due-pill':'rgba(255,111,92,.15)','--bp-act-bg':'#ff6f5c','--bp-act-text':'#210d09'});
  assert.deepEqual(rule('.bp-badge.due'),{background:'var(--bp-due-pill)',color:'var(--bp-orange)'});
  const pulse=rule('.bp-pulse');
  assert.equal(pulse.background,'var(--bp-due-mark)');
  assert.equal(pulse['box-shadow'],'0003pxcolor-mix(insrgb,var(--bp-due-mark)22%,transparent)');
  assert.equal(rule('.bp-due').background,'linear-gradient(180deg,var(--bp-due-top),var(--bp-due-bot))');
  for(const selector of ['.bp-due-head b','.bp-due-row small i','.bp-due-foot b'])assert.equal(rule(selector).color,'var(--bp-orange)',selector);
  const button=rule('.bp .bp-act-btn');
  assert.deepEqual([button.border,button.background,button.color],['1pxsolidtransparent','var(--bp-act-bg)','var(--bp-act-text)']);
  for(const [name,vars,box] of themes){
    const text=color(vars['--bp-orange']);
    for(const under of boxes(box))for(const key of ['--bp-due-top','--bp-due-bot','--bp-due-pill'])readable(text,over(color(vars[key]),under),`${name} 도달 글자 / ${key}`);
    readable(color(vars['--bp-act-text']),color(vars['--bp-act-bg']),`${name} 체결 버튼`);
  }
});
test('회차표의 도달·부분 체결 줄은 앱 공통 주황(--warn) 그대로다',()=>{
  assert.doesNotMatch(plain(source),/--warn(?:-soft|-line)?\s*:/,'분할매수 CSS는 --warn 계열을 덮어쓰지 않는다');
  for(const selector of ['.purchase-row.due','.purchase-row.partial','#purchaseTable:not(.btc) .purchase-row:is(.due,.partial)']){
    const row=rule(selector);
    assert.equal(row.background,'var(--warn-soft)',selector);
    assert.equal(row['box-shadow'],'inset3px0var(--warn)',selector);
  }
});
test('그래프의 도달 표시는 예정 선과 같은 색이고 면·비중 막대는 연해지며 비중 초과 빨강은 그대로다',()=>{
  const chart=rule('.bp-chart'),chartDark=rule(':root[data-theme=dark] .bp .bp-chart',DARK),sum=rule('.bp-sum');
  assert.equal(chart['--bpc-orange'],'var(--bpc-blue)');
  assert.equal(chartDark['--bpc-orange'],'var(--bpc-blue)');
  assert.equal(chart['--bpc-done-top'],'color-mix(insrgb,var(--bp-mint)17%,transparent)');
  assert.equal(chart['--bpc-next-top'],'color-mix(insrgb,var(--bp-blue)15%,transparent)');
  assert.equal(chartDark['--bpc-done-top'],'rgba(57,208,139,.22)');
  assert.equal(chartDark['--bpc-next-top'],'rgba(57,119,246,.28)');
  assert.equal(sum['--bp-weight-fill'],'linear-gradient(90deg,rgba(74,136,245,.75),rgba(36,211,158,.75))');
  assert.equal(sum['--bp-weight-glow'],'rgba(36,211,158,.11)');
  assert.deepEqual(rule('.bp-sum.weight-over'),{'--bp-weight-color':'#fb7185','--bp-weight-fill':'linear-gradient(90deg,#ef4444,#f43f5e)','--bp-weight-glow':'rgba(244,63,94,.22)'});
  assert.deepEqual(rule('.bp-sum.weight-near'),{'--bp-weight-color':'var(--bp-mint)'});
});
test('누른 회차 글자는 라이트에서 상태마다 그래프 선과 같은 색이고 예정 회차에 흰색을 섞는 것은 다크뿐이다',()=>{
  // 라이트에서 흰색을 섞으면 옅은 알약 바탕에 묻힌다(대비 약 2:1). 수익이면 --bpc-blue가 장미색이라 글자도 따라간다.
  assert.equal(rule('.bp .bp-x.sel.blue').color,'var(--bpc-blue)','예정');
  assert.equal(rule('.bp .bp-x.sel.warn').color,'var(--bpc-orange)','도달');
  assert.equal(rule('.bp .bp-x.done').color,'var(--bpc-mint)','매수 완료');
  assert.equal(rule('.bp .bp-x.sel.mint').color,undefined,'누른 완료 회차는 완료 글자색 그대로');
  assert.deepEqual(rule(':root[data-theme=dark] .bp .bp-x.sel.blue',DARK),{color:'color-mix(insrgb,var(--bpc-blue)70%,#fff)'},'다크는 글자색만 바꾼다');
  const colored=all.filter(r=>/\.bp-x\b/.test(r.selector)&&r.decls.some(([k])=>k==='color')).map(r=>`${r.media}${r.selector}`);
  assert.deepEqual(colored,['.bp .bp-x','.bp .bp-x.done','.bp .bp-x.sel.warn','.bp .bp-x.sel.blue',DARK+':root[data-theme=dark] .bp .bp-x.sel.blue'],'회차 글자색을 다른 곳에서 덮지 않는다');
});
test('회차를 누르지 않을 때의 글자색과 예정·도달·완료 알약 바탕은 두 테마에서 그대로다',()=>{
  // 선택 글자색만 변경했다. BASE의 바탕·미선택 글자색을 현재 CSS와 독립된 기대값으로 둔다.
  const chip=rule('.bp .bp-x');
  assert.equal(chip.color,'var(--text-3)','미선택 글자');
  assert.equal(chip.background,'none','미선택 바탕');
  for(const [tone,value] of [
    ['mint','color-mix(insrgb,var(--bpc-mint)18%,transparent)'],
    ['warn','color-mix(insrgb,var(--bpc-orange)20%,transparent)'],
    ['blue','color-mix(insrgb,var(--bpc-blue)24%,transparent)']
  ])assert.equal(rule(`.bp .bp-x.sel.${tone}`).background,value,`누른 ${tone} 회차 바탕`);
  const backgrounds=all.filter(r=>/\.bp-x\b/.test(r.selector)&&r.decls.some(([k])=>/^background(?:-|$)/.test(k)))
    .map(r=>[`${r.media}${r.selector}`,r.decls.filter(([k])=>/^background(?:-|$)/.test(k)).map(([k])=>k)]);
  assert.deepEqual(backgrounds,['.bp .bp-x','.bp .bp-x.sel.mint','.bp .bp-x.sel.warn','.bp .bp-x.sel.blue'].map(selector=>[selector,['background']]),'다크와 수익 상태에서도 바탕을 따로 덮지 않는다');
});
test('수익 색은 테두리 블록 바로 앞 한 블록에서 그래프·비중 막대·다음 회차 글자·매수 완료 막대만 바꾼다',()=>{
  assert.equal(source.split(start).length,2);
  assert.equal(source.split(end).length,2);
  const from=source.indexOf(start),to=source.indexOf(end)+end.length;
  assert.ok(from<to&&source.slice(to).trimStart().startsWith(border),'테두리 블록 바로 앞');
  const block=source.slice(from,to),rules=rulesOf(block);
  assert.doesNotMatch(plain(source.slice(0,from)+source.slice(to)),/bp-gain/,'블록 밖에는 수익 규칙이 없다');
  assert.deepEqual(rules.map(r=>[r.media,r.selector,r.decls.map(([key])=>key)]),[
    ['','.bp.bp-gain',['--bp-gain-line','--bp-gain-text','--bp-gain-top','--bp-gain-fill','--bp-gain-glow']],
    [DARK,':root[data-theme=dark] .bp.bp-gain',['--bp-gain-line','--bp-gain-text','--bp-gain-top','--bp-gain-fill','--bp-gain-glow']],
    ['','.bp-gain .bp-next',['color']],
    ['','.bp-gain .bp-sum:not(.weight-over)',['--bp-weight-gap','--bp-weight-fill','--bp-weight-glow']],
    ['','.bp-gain .bp-sum:not(.weight-over):not(.weight-near)',['--bp-weight-color']],
    ['',':root .bp.bp-gain .card.bp-chart',['--bpc-blue','--bpc-next-top']],
    ['','.bp-gain .purchase-fold-fill',['background']],
  ]);
  assert.doesNotMatch(plain(block),/!important|--accent|--bp-(?:blue|blue-2|orange|due-[a-z]+|act-[a-z]+)\s*:/,'계좌 순위·버튼·도달 상자 색은 덮어쓰지 않는다');
  const chart=rule(':root .bp.bp-gain .card.bp-chart','',rules),sum=rule('.bp-gain .bp-sum:not(.weight-over)','',rules);
  assert.deepEqual(chart,{'--bpc-blue':'var(--bp-gain-line)','--bpc-next-top':'var(--bp-gain-top)'});
  assert.deepEqual(sum,{'--bp-weight-gap':'var(--bp-gain-text)','--bp-weight-fill':'var(--bp-gain-fill)','--bp-weight-glow':'var(--bp-gain-glow)'});
  assert.equal(rule('.bp-gain .purchase-fold-fill','',rules).background,'linear-gradient(90deg,rgba(36,211,158,.14),rgba(36,211,158,.30))','매수 완료 막대는 민트만');
});
test('확정한 수익 색 다섯 값은 라이트·다크 각각 유지되고 곡선·면·비중 표시까지 전달된다',()=>{
  // 사용자 확정 색을 CSS와 독립된 기대값으로 둔다. 대비가 충분한 옛 파랑도 통과해서는 안 된다.
  const expected=[
    ['라이트','.bp.bp-gain','',{
      '--bp-gain-line':'#d93a5c','--bp-gain-text':'#c12547','--bp-gain-top':'rgba(217,58,92,.13)',
      '--bp-gain-fill':'linear-gradient(90deg,rgba(217,58,92,.75),rgba(207,122,69,.75))','--bp-gain-glow':'rgba(217,58,92,.12)'
    }],
    ['다크',':root[data-theme=dark] .bp.bp-gain',DARK,{
      '--bp-gain-line':'#ff5f7e','--bp-gain-text':'#ff5f7e','--bp-gain-top':'rgba(255,95,126,.24)',
      '--bp-gain-fill':'linear-gradient(90deg,rgba(255,95,126,.75),rgba(255,180,140,.75))','--bp-gain-glow':'rgba(255,95,126,.12)'
    }]
  ];
  // 각 모드에서 직접 선언한 값을 본다. 다크 선언 누락을 라이트 상속으로 채우지 않는다.
  for(const [name,selector,media,want] of expected){
    const actual=rule(selector,media);
    for(const [key,value] of Object.entries(want))assert.equal(actual[key],value,`${name} ${key}`);
  }
  // 앞 시험의 수익→차트·요약 변수 연결에 이어, 실제 표시가 그 변수를 읽는지도 고정한다.
  for(const [selector,key,value] of [
    ['.bp-core','fill','var(--bpc-blue)'],
    ['.bp-core.warn','fill','var(--bpc-orange)'],
    ['.bp-t.blue','fill','var(--bpc-blue)'],
    ['.bp-area-next','--bp-area-color','var(--bpc-next-top)'],
    ['.bp-area>span','background','linear-gradient(var(--bp-area-color),transparent)'],
    ['.bp-meta .bp-goal','color','var(--bp-weight-color)'],
    ['.bp-gap b','color','var(--bp-weight-gap)'],
    ['.bp-weight-track::after','background','var(--bp-weight-fill)'],
    ['.bp-weight-track.has-target::before','background','radial-gradient(ellipse94%100%atcalc(18%+var(--bp-weight-progress)*.32)0%,var(--bp-weight-glow),transparent)']
  ])assert.equal(rule(selector)[key],value,`${selector} ${key}`);
});
test('수익 글자는 요약 상자 바탕과 10% 비중 알약 위에서 4.5:1 이상으로 읽힌다',()=>{
  const gain=rule('.bp.bp-gain'),gainDark={...gain,...rule(':root[data-theme=dark] .bp.bp-gain',DARK)};
  assert.equal(rule('.bp-gain .bp-next').color,'var(--bp-gain-text)');
  assert.equal(rule('.bp-gain .bp-sum:not(.weight-over):not(.weight-near)')['--bp-weight-color'],'var(--bp-gain-text)');
  assert.equal(rule('.bp-weight').background,'color-mix(insrgb,var(--bp-weight-color)10%,transparent)');
  for(const [name,vars,box] of [['라이트',gain,flow],['다크',gainDark,flowDark]]){
    const text=color(vars['--bp-gain-text']);
    for(const under of boxes(box)){
      readable(text,under,`${name} 수익 글자 / 상자`);
      readable(text,over([...text.slice(0,3),.1],under),`${name} 수익 글자 / 알약`);
    }
  }
});
