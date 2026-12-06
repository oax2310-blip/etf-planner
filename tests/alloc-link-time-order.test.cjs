const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const buy='rebuy:fixture:25선:0',cut='cut:fixture:1';
const read=f=>fs.readFileSync(path.join(__dirname,'../js',f),'utf8');

function reverseAverage(buyAt,cutAt){
  const toasts=[], ctx=vm.createContext({assetStore:{prices:null},clearTimeout(){},setTimeout(){},
    document:{body:{append(){}},createElement:()=>({setAttribute(){},classList:{add(){}},set textContent(text){toasts.push(text);}})}});
  vm.runInContext(['ma-ladder.js','prices.js','assets-calc.js'].map(read).join('\n;\n'),ctx);
  // Expose the real closure helper, without replacing its calculations.
  const exposed=read('alloc-link.js').replace('return {prepareTrade,','return {reverseRebuyAverage,prepareTrade,');
  vm.runInContext(exposed,ctx);
  const a={groups:[{items:[{id:'item',ticker:'900001',shares:1,averagePrice:11000}]}],trades:{
    [buy]:{at:buyAt,items:[{id:'item',shares:2,execPrice:9000}]},
    [cut]:{at:cutAt,items:[{id:'item',shares:-5}]},
  }};
  const before=JSON.stringify(a);
  const result=vm.runInContext('allocLink.reverseRebuyAverage',ctx)(a,[cut,buy],{ticker:'900001',currency:'KRW'});
  assert.equal(JSON.stringify(a),before,'평단 재계산용 사본만 변경한다');
  return {result,toasts};
}

test('배치 재매수 평단 복원은 표기 시간대 대신 실제 시각이 늦은 손절부터 되돌린다',()=>{
  const {result,toasts}=reverseAverage('2026-12-04T19:00:00+09:00','2026-12-04T11:00:00Z');
  assert.notEqual(result,false,toasts.join(" · "));
  assert.deepEqual(toasts,[]);
  assert.equal(result.get('item').shares,4);
  assert.equal(result.get('item').averagePrice,12000);
});

test('동일한 실제 체결 시각은 표기가 달라도 원장의 역삽입 순서로 되돌린다',()=>{
  const {result,toasts}=reverseAverage('2026-12-04T19:00:00+09:00','2026-12-04T10:00:00.000Z');
  assert.notEqual(result,false,toasts.join(" · "));
  assert.deepEqual(toasts,[]);
  assert.equal(result.get('item').shares,4);
  assert.equal(result.get('item').averagePrice,12000);
});

test('시각이 무효인 반영이 섞이면 보유량과 평균가를 추측하지 않는다',()=>{
  for(const at of ['not-a-timestamp','2026-13-04T11:00:00Z','   ','',null,undefined]){
    const {result,toasts}=reverseAverage('2026-12-04T10:00:00Z',at);
    assert.equal(result,false,String(at));
    assert.match(toasts[0],/체결 시각/);
  }
});

test('실제 배치 초기화는 서로 다른 시간대의 체결을 되돌리고 최초 보유와 평균가를 복원한다',()=>{
  const ticker='900001', original='buy:fixture:origin', firstCut='cut:fixture:0';
  const item={id:'item',ticker,shares:1,averagePrice:11250};
  const alloc={groups:[{items:[item]}],trades:{
    [original]:{at:'2026-12-04T09:00:00Z',items:[{id:item.id,shares:8,execPrice:12000,avgFresh:true}]},
    [firstCut]:{at:'2026-12-04T10:00:00Z',items:[{id:item.id,shares:-2}]},
    [buy]:{at:'2026-12-04T20:00:00+09:00',items:[{id:item.id,shares:2,execPrice:9000}]},
    [cut]:{at:'2026-12-04T12:00:00Z',items:[{id:item.id,shares:-7}]},
  }};
  const messages=[], persisted=[];
  const ctx=vm.createContext({assetStore:{doc:{allocation:alloc},prices:null,saveSection:section=>persisted.push(section)},
    confirm:()=>true,clearTimeout(){},setTimeout(){},
    document:{body:{append(){}},createElement:()=>({setAttribute(){},classList:{add(){}},set textContent(text){messages.push(text);}})}});
  vm.runInContext(['ma-ladder.js','prices.js','assets-calc.js','alloc-link.js'].map(read).join('\n;\n'),ctx);
  let commits=0;
  const outcome=vm.runInContext('allocLink.forget',ctx)(
    [firstCut,buy,cut],'가상 체결',()=>{commits++;return true;},{ticker,currency:'KRW'});
  assert.equal(outcome,true,messages.join(' · '));
  assert.equal(commits,1);
  assert.deepEqual(persisted,['allocation']);
  assert.deepEqual([item.shares,item.averagePrice],[8,12000]);
  assert.deepEqual(Object.keys(alloc.trades),[original]);
});
