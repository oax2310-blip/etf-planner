const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

const css=readFileSync(join(__dirname,'../css/purchases.css'),'utf8').replace(/\r\n/g,'\n');
const label='분할매수 테두리 연하게·카드 외곽선 없앰';
const start='/* '+label+': 시작 */',end='/* '+label+': 끝 */';
const approvedBlock=css.slice(css.indexOf(start),css.indexOf(end)+end.length);
const block=approvedBlock.slice(start.length,-end.length).replace(/\/\*[\s\S]*?\*\//g,'');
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
test('분할매수 테두리는 승인된 CSS 블록과 그대로 일치한다',()=>{
  // CSS 문법을 흉내 내지 않는다. 사용자가 새 시안을 승인하고 블록 전체를 검토했을 때만 갱신한다.
  // 시작·끝 표식을 포함한 UTF-8 본문을 비교하며 줄 끝(CRLF/LF)만 정규화한다.
  assert.equal(createHash('sha256').update(approvedBlock,'utf8').digest('hex'),
    '16d7d4451c63fd13cf279ceadf50b7e4b0e3708e38eadbb339fb12ab9efce797','승인된 분할매수 테두리 CSS 블록 내용이 달라졌습니다');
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
