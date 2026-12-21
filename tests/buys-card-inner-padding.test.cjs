const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

const css=readFileSync(join(__dirname,'../css/purchases.css'),'utf8').replace(/\r\n/g,'\n');
const label='분할매수 휴대폰 상자 안 좌우 여백 15px';
const start='/* '+label+': 시작 */',end='/* '+label+': 끝 */';
const from=css.indexOf(start),to=css.indexOf(end);
const approvedBlock=css.slice(from,to+end.length);
const body=css.slice(from+start.length,to).trim();
const mobile=/^@media\(max-width:700px\)\{([^{}]+)\{([^{}]+)\}\}$/.exec(body);

// :is()와 :where() 안의 쉼표는 선택자 목록을 나누지 않는다.
function splitSelectors(list){
  let depth=0,begin=0;
  const parts=[];
  for(let i=0;i<list.length;i++){
    if(list[i]==='(')depth++;
    if(list[i]===')')depth--;
    if(list[i]===','&&depth===0){parts.push(list.slice(begin,i).trim());begin=i+1;}
  }
  return [...parts,list.slice(begin).trim()];
}

test('모바일 여백 블록은 기존 모바일 규칙과 테두리 블록 사이에 한 번만 둔다',()=>{
  assert.equal(css.split(start).length,2);
  assert.equal(css.split(end).length,2);
  const previous=css.indexOf('@media(max-width:700px){.bp .card.bp-sum{padding-left:16px;padding-right:16px}');
  const next=css.indexOf('/* 분할매수 테두리 연하게·카드 외곽선 없앰: 시작 */');
  assert.ok(previous>=0&&previous<from&&from<to&&to<next);
});

test('모바일 여백 규칙은 700px 이하 분할매수 탭에만 적용한다',()=>{
  assert.ok(mobile,'블록은 700px 이하 미디어 쿼리 하나와 규칙 하나만 포함해야 합니다');
  for(const selector of splitSelectors(mobile[1])){
    assert.ok(selector.startsWith(':where(#buysView) '),selector);
  }
});

test('모바일 여백은 좌우 패딩을 각각 14px로만 바꾼다',()=>{
  assert.ok(mobile);
  assert.deepEqual(mobile[2].split(';').map(decl=>decl.trim()).filter(Boolean).sort(),
    ['padding-left:14px','padding-right:14px']);
});

test('모바일 여백 블록은 줄 끝을 제외하고 사용자 승인 원문과 같다',()=>{
  assert.equal(createHash('sha256').update(approvedBlock,'utf8').digest('hex'),
    '46d39d841887dbb63b22dc1c349d9b8ef27bc3d63ccdeb859af9da2360285289');
});
