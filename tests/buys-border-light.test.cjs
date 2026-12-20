const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

const css=readFileSync(join(__dirname,'../css/purchases.css'),'utf8');
const label='분할매수 테두리 연하게·카드 외곽선 없앰';
const start='/* '+label+': 시작 */',end='/* '+label+': 끝 */';
const block=css.slice(css.indexOf(start)+start.length,css.indexOf(end)).replace(/\/\*[\s\S]*?\*\//g,'');
const rules=[...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([,selector,body])=>({
  selector:selector.trim(),decl:body.split(';').filter(s=>s.trim()).map(s=>s.split(':',2).map(v=>v.trim()))
}));

// :where()와 :is() 안의 쉼표를 선택자 간 쉼표로 보지 않는다.
function selectors(source){
  let depth=0,from=0;const result=[];
  for(let i=0;i<source.length;i++){
    if(source[i]==='(')depth++;
    if(source[i]===')')depth--;
    if(source[i]===','&&depth===0){result.push(source.slice(from,i).trim());from=i+1;}
  }
  result.push(source.slice(from).trim());
  return result;
}
const ids='(?:#buysView|#purchaseDialog|#purchaseAccountDialog|#purchaseLinkDialog|#purchaseNoteDialog)';
const scope=new RegExp('^(?::root\\[data-theme=dark\\] |dialog)?\\x3awhere\\('+ids+'(?:,'+ids+')*\\)(?=\\s|$)');

test('분할매수 테두리 블록은 CSS 맨 끝에 한 개만 둔다',()=>{
  assert.equal(css.split(start).length,2);
  assert.equal(css.split(end).length,2);
  assert.ok(css.indexOf(start)<css.indexOf(end)&&css.trimEnd().endsWith(end));
  assert.ok(rules.length>0);
});
test('분할매수 테두리 셀렉터는 해당 탭과 계획 창에만 적용한다',()=>{
  for(const {selector} of rules)for(const part of selectors(selector))assert.match(part,scope);
});
test('분할매수 테두리는 색 속성과 전용 변수만 바꾼다',()=>{
  for(const {decl} of rules)for(const [property] of decl)assert.match(property,/^(?:--buys-[a-z-]+|border-color|border-top-color)$/);
});
test('완전 투명 외곽선은 지정한 카드와 도달 상자에만 쓴다',()=>{
  const transparent=rules.flatMap(({selector,decl})=>decl.filter(([,v])=>v==='transparent').map(([name])=>[selector,name]));
  assert.deepEqual(transparent,[
    [':where(#buysView) .card','border-color'],
    [':where(#buysView) .bp .card:is(.bp-sum,.bp-chart,.purchase-price-chart)','border-color'],
    [':where(#buysView) .bp-due','border-color']
  ]);
});
test('분할매수의 라이트·다크 구분선 알파는 .06 이하이다',()=>{
  for(const name of ['--buys-hairline','--buys-row-line']){
    const defs=rules.filter(({decl})=>decl.some(([key])=>key===name));
    assert.equal(defs.length,2);
    assert.equal(defs.filter(({selector})=>selector.startsWith(':root[data-theme=dark] ')).length,1);
    for(const {decl} of defs){
      const vals=decl.filter(([key])=>key===name);
      assert.equal(vals.length,1);
      const match=vals[0][1].match(/^rgba\(\d+,\d+,\d+,(\d*\.?\d+)\)$/);
      assert.ok(match,vals[0][1]);
      assert.ok(Number(match[1])<=.06,vals[0][1]);
    }
  }
});
