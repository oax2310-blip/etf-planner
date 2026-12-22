const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

const css=readFileSync(join(__dirname,'../css/purchases.css'),'utf8').replace(/\r\n/g,'\n');
const label='분할매수 제목 줄·상자 색 흐름';
const start='/* '+label+': 시작 */',end='/* '+label+': 끝 */';
const tableStart='/* 분할매수 체크 한 상자: 시작 */';
const tableEnd='/* 분할매수 체크 한 상자: 끝 */';
const body=(a,b)=>css.slice(css.indexOf(a)+a.length,css.indexOf(b)).replace(/\/\*[\s\S]*?\*\//g,'');
const block=body(start,end),table=body(tableStart,tableEnd);
const rules=source=>[...source.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}]+)\{([^{}]+)\}/g)].map(([,selector,decl])=>[
  selector.trim(),decl.split(';').filter(s=>s.trim()).map(s=>s.split(':').map(v=>v.trim()))
]);

// :where()와 :is() 안의 쉼표는 목록을 나누지 않는다.
function selectors(list){
  let depth=0,from=0;
  const parts=[];
  for(let i=0;i<list.length;i++){
    if(list[i]==='(')depth++;
    if(list[i]===')')depth--;
    if(depth!==0)continue;
    assert.doesNotMatch(list.slice(i,i+2),/^(?:[+~]|\|\|)/,'분할매수 탭 밖 결합자 금지');
    if(list[i]===','){parts.push(list.slice(from,i).trim());from=i+1;}
  }
  return [...parts,list.slice(from).trim()];
}
const scope=':where(#buysView) .bp';
const dark=':root[data-theme=dark] ';
const tableColors=rules(table).filter(([sel])=>[scope+' #purchaseTable',dark+scope+' #purchaseTable'].includes(sel))
  .flatMap(([,decl])=>decl.filter(([name])=>name==='background').map(([,value])=>value));

test('제목 줄·상자 색 블록은 체크 상자 표식 바로 앞에 한 번만 둔다',()=>{
  assert.equal(css.split(start).length,2);
  assert.equal(css.split(end).length,2);
  assert.ok(css.indexOf(start)<css.indexOf(end)&&css.includes(end+'\n'+tableStart));
});

test('제목 줄·상자 색 셀렉터는 분할매수 탭 안에만 적용한다',()=>{
  assert.ok(rules(block).length);
  for(const [list] of rules(block))for(const sel of selectors(list)){
    assert.ok(sel.startsWith(':where(#buysView) ')||sel.startsWith(dark+':where(#buysView) '),sel);
  }
});

test('제목 줄·상자 색 블록은 좌우 여백과 배경만 바꾼다',()=>{
  assert.doesNotMatch(block,/!/);
  const allowed=new Set(['margin-left','margin-right','background','--bpc-bg',
    ...['top','mid','end','hold','f1','f2','a0','a1','c1','c2','ca0','ca1'].map(name=>'--bp-flow-'+name)]);
  for(const [,decl] of rules(block))for(const [key] of decl)assert.ok(allowed.has(key),key);
  const heading=scope+'>.section-heading';
  const offsets=['18px','14px'].map(px=>'calc('+px+' + 1px)').map(value=>heading+'{margin-left:'+value+';margin-right:'+value+'}');
  assert.ok(block.includes(offsets[0])&&block.includes('@media(max-width:700px){'+offsets[1]+'}'),
    '제목과 버튼은 상자 좌우 패딩에 테두리 1px을 더해 놓는다');
  assert.equal(rules(block).filter(([sel])=>sel===heading).length,2);
});

test('BTC 회차표만 제목 왼쪽에 기존 행 여백 2px을 더한다',()=>{
  const heading=scope+':has(>#purchaseTable.btc)>.section-heading>h2';
  const headingRules=rules(block).filter(([selector])=>selector.includes('.section-heading'));
  assert.deepEqual(headingRules.filter(([selector])=>selector!==scope+'>.section-heading'),
    [[heading,[['margin-left','2px']]]]);
});

test('체크 상자는 민트 빛 없이 테마별 지정 단색을 한 번씩 적용한다',()=>{
  assert.doesNotMatch(table,/radial-gradient/i);
  assert.deepEqual(tableColors,['#f8f9fa','#0c0f16']);
  for(const color of tableColors)assert.equal(table.split(color).length,2);
});

test('요약·곡선·완료 가격 차트·체크 상자는 승인 색을 쓰고 아래로 어두워진다',()=>{
  const rule=rules(block);
  function color(sel,prop){
    const values=rule.filter(([s])=>s===sel)
      .flatMap(([,decl])=>decl.filter(([key])=>key===prop).map(([,value])=>value));
    assert.equal(values.length,1,sel);
    assert.match(values[0],/^#[\da-f]{6}$/i);
    return values[0];
  }
  function luminance(hex){
    return [0.2126,0.7152,0.0722].reduce((sum,weight,i)=>{
      const v=parseInt(hex.slice(1+2*i,3+2*i),16)/255;
      return sum+weight*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
    },0);
  }
  const mainSummary=rules(css).find(([s])=>s.split(',').includes('.bp .card.bp-sum'));
  assert.ok(mainSummary?.[1].some(([key,value])=>key==='background'&&value==='var(--bp-card)'));
  assert.ok(rules(css).find(([s])=>s==='.bp')?.[1].some(([k,v])=>k==='--bp-card'&&v==='var(--surface)'));
  const appCss=readFileSync(join(__dirname,'../css/app.css'),'utf8');
  const lightCard=rules(appCss).find(([s,decl])=>s===':root'&&decl.some(([k])=>k==='--surface'))?.[1].find(([k])=>k==='--surface')?.[1];
  assert.match(lightCard,/^#[\da-f]{3}$/i);
  assert.ok(lightCard);
  const lightSummary='#'+[...lightCard.slice(1)].map(c=>c+c).join('');
  for(const [prefix,summary,check,approved] of [
    ['',lightSummary,tableColors[0],['#ffffff','#fbfbfc','#f8f9fa']],
    [dark,color(dark+scope+' .card.bp-sum','background'),tableColors[1],['#111520','#0e121b','#0c0f16']]
  ]){
    const curve=color(prefix+scope+' .bp-chart','--bpc-bg');
    assert.equal(color(prefix+scope+' .card.purchase-price-chart','background'),curve);
    assert.deepEqual([summary,curve,check],approved);
    const [a,b,c]=[summary,curve,check].map(luminance);
    assert.ok(a>b&&b>c);
  }
});
