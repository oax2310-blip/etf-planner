const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

const css=readFileSync(join(__dirname,'../css/purchases.css'),'utf8').replace(/\r\n/g,'\n');
const label='분할매수 체크 한 상자';
const start='/* '+label+': 시작 */',end='/* '+label+': 끝 */';
const next='/* 분할매수 휴대폰 상자 안 좌우 여백 15px: 시작 */';
const block=css.slice(css.indexOf(start)+start.length,css.indexOf(end)).replace(/\/\*[\s\S]*?\*\//g,'');
const rules=[...block.matchAll(/([^{}]+)\{([^{}]+)\}/g)].map(([,s,d])=>({
  selector:s.trim(),declarations:d.split(';').map(x=>x.trim()).filter(Boolean).map(x=>{
    const i=x.indexOf(':');
    return [x.slice(0,i).trim(),x.slice(i+1).trim()];
  })
}));
// :is()와 :where() 안 쉼표는 선택자 목록 구분자가 아니다.
function selectors(source){
  let depth=0,from=0;
  const parts=[];
  for(let i=0;i<source.length;i++){
    if(source[i]==='(')depth++;
    if(source[i]===')')depth--;
    if(depth!==0)continue;
    assert.doesNotMatch(source.slice(i,i+2),/^(?:[+~]|\|\|)/,'탭 밖 형제·열 결합자 금지');
    if(source[i]===','){parts.push(source.slice(from,i).trim());from=i+1;}
  }
  return [...parts,source.slice(from).trim()];
}
const allowed=new Set('background border border-color border-radius box-shadow padding padding-left padding-right margin-top margin-bottom margin-left margin-right width height min-height overflow content position left right bottom inset z-index font-size flex-wrap white-space grid-template-columns'.split(' '));
test('분할매수 체크 블록은 기존 모바일 여백 블록 바로 앞에 한 번만 둔다',()=>{
  assert.equal(css.split(start).length,2);
  assert.equal(css.split(end).length,2);
  assert.ok(css.indexOf(start)<css.indexOf(end)&&css.includes(end+'\n'+next)&&rules.length);
});
test('체크 상자 규칙은 분할매수 탭 안에만 적용한다',()=>{
  for(const {selector} of rules)for(const s of selectors(selector)){
    assert.match(s,/^(?::root\[data-theme=dark\] )?:where\(#buysView\)\s+/,s);
  }
});
test('체크 상자는 우선순위 강제와 글꼴 변경을 하지 않는다',()=>{
  assert.doesNotMatch(block,/!/);
  for(const {declarations} of rules)for(const [name] of declarations)assert.doesNotMatch(name,/^font(?:-family)?$/i);
});
test('체크 상자는 허용된 속성만 바꾼다',()=>{
  for(const {declarations} of rules)for(const [name] of declarations)assert.ok(allowed.has(name),name);
});
test('체크 상자에서 정한 글자 크기는 10px 이상이다',()=>{
  for(const {declarations} of rules)for(const [name,value] of declarations)if(name==='font-size'){
    assert.match(value,/^\d+(?:\.\d+)?px$/);
    assert.ok(parseFloat(value)>=10,value);
  }
});

test('휴대폰의 비BTC 달러 환산만 조건부 줄바꿈을 허용하고 열 최소 폭을 보존한다',()=>{
  const withConversion=':where(#buysView) .bp #purchaseTable:not(.btc) .stage-price:has(>.krw)';
  const price=withConversion+'>.price';
  const converted=':where(#buysView) .bp #purchaseTable:not(.btc) .stage-price>.krw';
  const mobileRule='@media(max-width:700px){'+withConversion+'{flex-wrap:wrap}'+price+'{font-size:12px}'+converted+'{font-size:10px}}';
  assert.equal(block.replace(/\s/g,'').split(mobileRule.replace(/\s/g,'')).length,2);
  assert.doesNotMatch(block,/grid-template-columns\s*:/);
});
