const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const read=name=>fs.readFileSync(path.join(__dirname,'../js',name),'utf8');
const source=['ma-ladder.js','prices.js','assets-calc.js','alloc-link.js'].map(read).join('\n;\n');
const ticker='900001';
function chosen(trades,prefer=['rebuy:fixture:']){
  const allocation={groups:[
    {id:'group-a',items:[{id:'a',ticker,shares:3}]},
    {id:'group-b',items:[{id:'b',ticker,shares:4}]},
  ],trades};
  const ctx=vm.createContext({assetStore:{doc:{allocation},prices:null}});
  vm.runInContext(source,ctx);
  const before=JSON.stringify(allocation);
  const pick=vm.runInContext('allocLink.account',ctx)({ticker,prefer});
  assert.equal(JSON.stringify(allocation),before,'계좌 추천은 저장 기록을 바꾸지 않는다');
  return {id:pick.it.id,by:pick.by,count:pick.count};
}
const trade=(id,at)=>({...(at===undefined?{}:{at}),items:[{id,shares:1}]});

test('최근 반영 계좌는 타임스탬프의 표기가 아니라 실제 최신 시각으로 고른다',()=>{
  assert.deepEqual(chosen({
    'rebuy:fixture:0':trade('a','2026-12-04T19:30:00+09:00'), // 10:30 UTC
    'rebuy:fixture:1':trade('b','2026-12-04T11:00:00.000Z'),
  }),{id:'b',by:0,count:2});
});
test('같은 순간은 시간대 표기와 관계없이 기존 원장 삽입 순서를 유지한다',()=>{
  assert.deepEqual(chosen({
    'rebuy:fixture:0':trade('a','2026-12-04T10:00:00.000Z'),
    'rebuy:fixture:1':trade('b','2026-12-04T19:00:00+09:00'),
  }),{id:'a',by:0,count:2});
});
test('유효한 체결 시각을 없거나 해석할 수 없는 시각보다 우선한다',()=>{
  for(const at of [undefined,'z-invalid','',null,9999]){
    for(const rows of [[trade('a','2026-12-04T10:00:00.000Z'),trade('b',at)],
                       [trade('b',at),trade('a','2026-12-04T10:00:00.000Z')]]){
      assert.deepEqual(chosen({'rebuy:fixture:0':rows[0],'rebuy:fixture:1':rows[1]}),{id:'a',by:0,count:2},String(at));
    }
  }
});
test('해석할 수 있는 시각이 없으면 첫 원장 기록, 여러 출처에서는 지정한 우선순위를 유지한다',()=>{
  assert.deepEqual(chosen({
    'rebuy:fixture:0':trade('a',''),
    'rebuy:fixture:1':trade('b','z-invalid'),
    'cut:fixture:0':trade('b','2026-12-04T10:00:00.000Z'),
  },['rebuy:fixture:','cut:fixture:']),{id:'a',by:0,count:2});
});
