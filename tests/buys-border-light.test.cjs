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

// 함수·속성 안의 쉼표와 결합자는 선택자 목록이나 바깥쪽 결합자가 아니다.
function selectorParts(source){
  let depth=0,from=0,quote='',outside=false;const result=[];
  const add=i=>{result.push({selector:source.slice(from,i).trim(),outside});from=i+1;outside=false;};
  for(let i=0;i<source.length;i++){
    const c=source[i];
    if(c==='\\'){i++;continue;}
    if(quote){if(c===quote)quote='';continue;}
    if(c==='"'||c==="'"){quote=c;continue;}
    if(c==='('||c==='[')depth++;
    if(c===')'||c===']')depth--;
    if(depth!==0)continue;
    if(c===',')add(i);
    // 바깥쪽 형제/열 결합자는 접두어가 맞아도 다른 탭까지 선택할 수 있다.
    if(c==='+'||c==='~'||source.startsWith('||',i))outside=true;
  }
  add(source.length);
  return result;
}
const ids='(?:#buysView|#purchaseDialog|#purchaseAccountDialog|#purchaseLinkDialog|#purchaseNoteDialog)';
const scope=new RegExp('^(?::root\\[data-theme=dark\\] |dialog)?\\x3awhere\\('+ids+'(?:,'+ids+')*\\)(?=\\s|$)');

// 색 전체가 투명한 리터럴만 셈한다. color-mix(...,transparent)의 재료는 제외한다.
function transparentColor(value){
  if(/^transparent$/i.test(value)||/^#(?:[\da-f]{3}|[\da-f]{6}0)0$/i.test(value))return true;
  const color=value.match(/^(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(([^()]*)\)$/i);
  if(!color)return false;
  const [,name,body]=color,parts=body.split(','),slash=body.lastIndexOf('/');
  const alpha=(slash>=0?body.slice(slash+1):/^(rgba?|hsla?)$/i.test(name)&&parts.length===4?parts.at(-1):'').trim();
  const number=alpha.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)%?$/i);
  return !!number&&Number(number[1])<=0;
}

test('분할매수 테두리 블록은 CSS 맨 끝에 한 개만 둔다',()=>{
  assert.equal(css.split(start).length,2);
  assert.equal(css.split(end).length,2);
  assert.ok(css.indexOf(start)<css.indexOf(end)&&css.trimEnd().endsWith(end));
  assert.ok(rules.length>0);
});
test('분할매수 테두리 셀렉터는 해당 탭과 계획 창에만 적용한다',()=>{
  for(const rule of rules)for(const {selector,outside} of selectorParts(rule.selector)){
    assert.match(selector,scope);
    assert.equal(outside,false,selector);
  }
});
test('분할매수 테두리는 !important 없이 색 속성과 전용 변수만 바꾼다',()=>{
  // 색 전용 블록에는 느낌표가 필요 없다. 이스케이프된 important도 앞의 !는 남는다.
  assert.doesNotMatch(block,/!/,'승인 CSS 블록은 !important를 사용하지 않는다');
  for(const {decl} of rules)for(const [property] of decl)assert.match(property,/^(?:--buys-[a-z-]+|border-color|border-top-color)$/);
});
test('완전 투명 외곽선은 지정한 카드와 도달 상자에만 쓴다',()=>{
  const transparent=rules.flatMap(({selector,decl})=>decl.filter(([,v])=>transparentColor(v)).map(([name])=>[selector,name]));
  assert.deepEqual(transparent,[
    [':where(#buysView) .card','border-color'],
    [':where(#buysView) .bp .card:is(.bp-sum,.bp-chart,.purchase-price-chart)','border-color'],
    [':where(#buysView) .bp-due','border-color']
  ]);
});
test('분할매수의 라이트·다크 구분선 알파는 0 초과 .06 이하이다',()=>{
  for(const name of ['--buys-hairline','--buys-row-line']){
    const defs=rules.filter(({decl})=>decl.some(([key])=>key===name));
    assert.equal(defs.length,2);
    assert.equal(defs.filter(({selector})=>selector.startsWith(':root[data-theme=dark] ')).length,1);
    for(const {decl} of defs){
      const vals=decl.filter(([key])=>key===name);
      assert.equal(vals.length,1);
      const match=vals[0][1].match(/^rgba\(\d+,\d+,\d+,(\d*\.?\d+)\)$/);
      assert.ok(match,vals[0][1]);
      assert.ok(Number(match[1])>0&&Number(match[1])<=.06,vals[0][1]);
    }
  }
});
