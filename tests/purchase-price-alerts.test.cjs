const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const {purchaseAlertRules,purchaseLineSelection}=vm.runInThisContext(`(function(){${['ma-ladder.js','assets-calc.js'].map(f=>fs.readFileSync(path.join(__dirname,'../js',f),'utf8')).join('\n;\n')}
return {purchaseAlertRules,purchaseLineSelection};})()`);
const entry=(close,ma)=>({kind:'국내',asOf:'2026-01-02',close,ma});
const fixture=(buys)=>({lines:{names:['25선','32일선','60개월선'],end:16000,budget:100},
  notify:{stages:true,keys:{'60개월선:0':false}},...(buys?{buys}:{})});
const beforeMA={'25선':12000,'32일선':14500,'60개월선':9000};
const rules=(plan,quote,quiet=true)=>purchaseAlertRules({allocation:{groups:[{id:'g',items:[{id:'a',ticker:'111111',buyPlan:plan}]}]}},{stocks:{'111111':quote}},quiet);
const key=r=>r.id.replace(/^trade:buy:a:/,'');

test('가입된 기준선 알림은 미체결 화면과 가격순이 같고 현재가를 바꿔도 숨기거나 한꺼번에 풀리지 않는다',()=>{
  const plan=fixture(),quote=entry(9500,beforeMA),initial=rules(plan,quote);
  assert.deepEqual(initial.map(key),purchaseLineSelection(plan,quote).rows.map(r=>r.key));
  assert.ok(initial.every(r=>!r.hidden&&!r.after));
  assert.equal(initial[0].notify,false);
  assert.equal(rules(plan,quote,false).some(r=>key(r)==='60개월선:0'),false);
  for(const [i,r] of initial.entries()){
    const next=rules(plan,entry(r.targetPrice,beforeMA));
    assert.deepEqual(next,initial);
    assert.equal(next.filter(x=>x.targetPrice<=r.targetPrice).length,i+1,'도달은 종가와 같은 가격축에서 하나씩 늘어난다');
  }
});
test('기록가 이하 미체결 회차는 숨김이고 보존한 부분 체결 및 이후 유효 후보의 선행 조건이 아니다',()=>{
  const plan=fixture({'25선:0':{price:12000,shares:1,plannedShares:3,plannedActual:3.6,actual:1.2,next:null}});
  const quote=entry(13000,beforeMA),initial=rules(plan,quote);
  const selected=purchaseLineSelection(plan,quote);
  assert.deepEqual(initial.filter(r=>r.hidden).map(key),selected.skipped.map(r=>r.key));
  assert.deepEqual(initial.filter(r=>!r.hidden).map(key),selected.rows.filter(r=>!r.done).map(r=>r.key));
  assert.equal(initial.find(r=>key(r)==='25선:0')?.targetPrice,12000);
  assert.ok(initial.every(r=>!r.after));
  assert.equal(initial.find(r=>key(r)==='60개월선:0')?.notify,false);
  assert.equal(rules(plan,entry(13000,{...beforeMA,'60개월선':12500})).find(r=>key(r)==='60개월선:0')?.hidden,undefined);
});
test('가격 순서가 바뀌어도 같은 1차는 같은 ID·revision이며 2차의 next 변화만 드러난다',()=>{
  const plan=fixture(),old=rules(plan,entry(9500,beforeMA)),next=rules(plan,entry(9500,{...beforeMA,'25선':14700}));
  const find=(list,k)=>list.find(r=>key(r)===k);
  assert.equal(find(old,'60개월선:0').revision,find(next,'60개월선:0').revision);
  assert.equal(find(old,'60개월선:1').id,find(next,'60개월선:1').id);
  assert.deepEqual(JSON.parse(find(old,'60개월선:1').revision),['60개월선',1,'25선']);
  assert.deepEqual(JSON.parse(find(next,'60개월선:1').revision),['60개월선',1,'32일선']);
  assert.ok(next.every(r=>!r.after));
});
