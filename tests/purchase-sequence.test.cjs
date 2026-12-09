const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

// 공개 계산을 DOM 없이 실행한다. 화면과 같은 회차 선택 및 남은 회차의 선행 관계를 검증한다.
const {purchaseAlertRules,purchaseLineRows,purchaseLineSelection,purchaseSummary,purchaseLineLevels,purchaseFill}=vm.runInThisContext(`(function(){${['ma-ladder.js','assets-calc.js'].map(f=>fs.readFileSync(path.join(__dirname,'../js',f),'utf8')).join('\n;\n')}
return {purchaseAlertRules,purchaseLineRows,purchaseLineSelection,purchaseSummary,purchaseLineLevels,purchaseFill};})()`);
const item=(id='a',ticker='111111',buyPlan=linePlan())=>({id,ticker,buyPlan});
const assets=(...items)=>({version:1,allocation:{groups:[{id:'test-group',items}]}});
// 목표가 없이 마지막 선까지 사면 마지막 선보다 위인 앞 선은 빠지므로, 앞 선 미도달·뒤 선 도달의 선행 관계는 목표가 계획으로 검증한다.
const linePlan=()=>({lines:{names:['42선','150주선'],startLine:'42선',end:13000,budget:100},notify:{stages:true}});
const quotes=(close=11000)=>({stocks:{'111111':{kind:'국내',asOf:'2026-01-02',close,ma:{'42선':12000,'150주선':10000}}}});
const chain=rules=>rules.map(r=>[r.id,r.after??null]);

const screenPlan=()=>({lines:{names:['25일선','32일선','60개월선'],end:14000,budget:100},notify:{stages:true}});
const screenQuote=(close=11000)=>({kind:'국내',asOf:'2026-01-02',close,ma:{'25일선':12000,'32일선':13000,'60개월선':10000}});
const keys=rows=>rows.map(r=>r.key);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} ≠ ${b}`);

test('가격으로 빠진 회차는 ON·OFF 모두 숨김 규칙으로 남고 시세가 올라도 서명을 바꾸지 않는다',()=>{
  for(const on of [false,true]){
    const plan={lines:{names:['150일선','25주선','32주선'],budget:100},notify:{stages:on},buys:{
      '150일선:0':{plannedShares:4,shares:4,plannedActual:4.8,actual:4.8,price:12000}
    }};
    const entry={kind:'국내',asOf:'2026-01-02',close:11000,ma:{'150일선':12000,'25주선':10000,'32주선':13000}};
    const doc=assets(item('a','111111',plan)),prices={stocks:{'111111':entry}},before=JSON.stringify({doc,prices});
    const screen=purchaseLineSelection(plan,entry),rules=purchaseAlertRules(doc,prices,true);
    assert.deepEqual(keys(screen.skipped),['25주선:0','25주선:1','25주선:2']);
    assert.deepEqual(rules.filter(r=>r.hidden).map(r=>r.id),keys(screen.skipped).map(k=>`trade:buy:a:${k}`));
    assert.deepEqual(rules.filter(r=>!r.hidden).map(r=>r.id),screen.rows.filter(r=>!r.done).map(r=>`trade:buy:a:${r.key}`));
    assert.ok(rules.every(r=>r.after===undefined));
    assert.deepEqual(purchaseAlertRules(doc,{stocks:{'111111':{...entry,close:14000}}},true),rules);
    assert.deepEqual(purchaseAlertRules(doc,prices),on?rules:[]);
    assert.equal(JSON.stringify({doc,prices}),before);
  }
});

test('예산 소진 또는 고정 잔량 예약으로 새 예산이 0이면 숨김 규칙을 내보내지 않는다',()=>{
  const entry={kind:'국내',asOf:'2026-01-02',close:12000,ma:{'25일선':10000,'50일선':12000}};
  const prices={stocks:{'111111':entry}};
  for(const partial of [false,true]){
    const plan={lines:{names:['25일선','50일선'],budget:100},notify:{stages:true},buys:{
      '50일선:0':{price:12000,...(partial?{shares:50,plannedShares:100,actual:50,plannedActual:100}:{shares:83,plannedShares:83,actual:100})}
    }};
    const doc=assets(item('a','111111',plan)),before=JSON.stringify(doc);
    assert.deepEqual(keys(purchaseLineSelection(plan,entry).skipped),[]);
    const expected=partial?[['trade:buy:a:50일선:0',false]]:[];
    for(const quiet of [false,true])
      assert.deepEqual(purchaseAlertRules(doc,prices,quiet).map(r=>[r.id,!!r.hidden]),expected);
    assert.equal(JSON.stringify(doc),before);
  }
});

test('8자리 원장 잔액의 부동소수점 오차는 완료로, 실제 한 단위의 잔액은 미완료로 계산한다',()=>{
  const plan={lines:{names:['25일선','50일선'],end:7000,budget:.8},notify:{stages:true},buys:{
    '25일선:0':{price:1000,shares:1,actual:.1},end:{price:7000,shares:1,actual:.7}
  }};
  const entry={kind:'국내',asOf:'2026-01-02',close:7000,ma:{'25일선':1000,'50일선':5000}};
  const stats=()=>purchaseLineSelection(plan,entry);
  assert.equal(stats().left,0);
  assert.deepEqual(stats().skipped,[]);
  plan.lines.budget=.80000001;
  assert.equal(stats().left,.00000001);
  assert.ok(stats().skipped.length>0);
});

const progressPlan=()=>({lines:{names:['60선','80선','80일선','100일선'],budget:1,end:200},notify:{stages:true}});
const progressQuote=()=>({kind:'국내',asOf:'2026-01-02',close:150,ma:{'60선':100,'80선':100.008,'80일선':140,'100일선':170}});

test('시·일·주·월 선택선은 이름이 아닌 가격 순서로, 다음 선까지 ⅓·⅔ 지점을 만든다',()=>{
  const plan=screenPlan(), before=JSON.stringify(plan);
  const expected=[
    ['60개월선:0',10000,null],['60개월선:1',10666.666666666666,'25일선'],['60개월선:2',11333.333333333334,'25일선'],
    ['25일선:0',12000,null],['25일선:1',12333.333333333334,'32일선'],['25일선:2',12666.666666666666,'32일선'],['32일선:0',13000,null],['end',14000,null]
  ];
  for(const close of [undefined,null,0,9500,10000,11000,13500,15000]){
    const entry=screenQuote(close);if(close===undefined)delete entry.close;
    entry.ma['42선']=9000;
    const selected=purchaseLineSelection(plan,entry);
    assert.deepEqual(keys(selected.rows),expected.map(r=>r[0]));
    selected.rows.forEach((r,i)=>{near(r.price,expected[i][1]);assert.equal(r.next,expected[i][2]);});
    assert.deepEqual(selected.skipped,[]);
    near(selected.rows.reduce((sum,r)=>sum+r.amount,0),100);
    assert.deepEqual(purchaseLineRows(plan,entry),selected.rows);
  }
  assert.equal(JSON.stringify(plan),before);
});

test('동가 구간은 1차만, 값 없는 중간선과 선택 밖 선은 빼고 다음 값 있는 선과 잇는다',()=>{
  const lines={names:['25선','32일선','42주선','60개월선','80개월선'],startLine:'25선',end:125};
  const entry={ma:{'25선':100,'42주선':100,'60개월선':100,'80개월선':130,'60일선':101}};
  assert.deepEqual(purchaseLineLevels(lines,entry).map(r=>[r.key,r.price,r.next]),[
    ['25선:0',100,null],['42주선:0',100,null],['60개월선:0',100,null],
    ['60개월선:1',110,'80개월선'],['60개월선:2',120,'80개월선'],['end',125,null]
  ]);
  assert.deepEqual(purchaseLineLevels(lines,{ma:{...entry.ma,'25선':null}}),[]);
  const noEnd={...lines};delete noEnd.end;
  assert.deepEqual(purchaseLineLevels(noEnd,{ma:{...entry.ma,'80개월선':0}}),[]);
});

test('최고 체결가 이하의 미체결은 제외하고 가격이 다시 위면 편입한다. 부분·범위 밖·옛 기록은 그대로',()=>{
  const plan=screenPlan();plan.buys={
    '25일선:1':{plannedShares:10,shares:4,plannedActual:12,actual:4.8,price:12000,next:'32일선'},
    '42주선:0':{shares:2,actual:1,price:12100},
    '32달선:0':{shares:1,actual:.1},
    '60개월선:0':{shares:1,actual:.1,price:1000},
  };
  const entry=screenQuote(),before=JSON.stringify({plan,entry}),selected=purchaseLineSelection(plan,entry);
  assert.deepEqual(keys(selected.rows),['60개월선:0','25일선:1','42주선:0','25일선:2','32일선:0','32달선:0','end']);
  assert.deepEqual(keys(selected.skipped),['60개월선:1','60개월선:2','25일선:0']);
  const partial=selected.rows[1];assert.deepEqual([partial.price,partial.shares,partial.remainingShares,partial.done,partial.next],[12000,4,6,false,'32일선']);
  near(partial.amount,7.2);
  near(selected.rows.reduce((sum,r)=>sum+(r.actual||0)+(r.done?0:r.amount),0),100);
  assert.equal(purchaseSummary(plan,entry).count,selected.rows.length);
  assert.equal(JSON.stringify({plan,entry}),before);
  const later={...entry,ma:{...entry.ma,'25일선':12000}};
  assert.ok(keys(purchaseLineSelection(plan,later).skipped).includes('25일선:0'),'같은 가격이면 유지 제외');
  later.ma['25일선']=12000.01;
  assert.ok(keys(purchaseLineRows(plan,later)).includes('25일선:0'),'표시 단위 미만이라도 기준가가 오르면 저장 없이 다시 편입');
});

test('목표가 이하 진도·예산 0·가격 없는 옛 체결과 완료 목표가의 맨 끝 자리를 보존한다',()=>{
  const plan=screenPlan(),entry=screenQuote();
  plan.lines.end=10500;plan.buys={'25주선:0':{actual:100,price:10500}};
  let selection=purchaseLineSelection(plan,entry);
  assert.deepEqual(keys(selection.rows),['25주선:0']);
  assert.deepEqual(keys(selection.skipped),[],'예산을 소진하면 지난 회차도 끝낸다');
  plan.buys={end:{actual:.5,price:9000},'25주선:0':{actual:.1}};
  selection=purchaseLineSelection(plan,entry);
  assert.deepEqual(keys(selection.rows),['60개월선:0','25주선:0','end']);
  assert.equal(selection.rows.at(-1).price,9000);
});

test('기본 체결을 앞에서부터 입력하면 적은 예산에서도 남은 회차의 가격·간격이 그대로다',()=>{
  const names=['25일선','32일선','42일선','60일선','80일선'];
  const plan={lines:{names,budget:154.98,end:400000},buys:{}};
  const entry={ma:Object.fromEntries(names.map((name,i)=>[name,[168389,381578,397535,268843,174929][i]]))};
  const original=purchaseLineRows(plan,entry);
  assert.deepEqual(keys(original),['25일선:0','80일선:0','60일선:1','32일선:1','end']);
  for(let i=0;i<original.length-1;i++){
    const row=purchaseLineRows(plan,entry).find(r=>!r.done), fill=purchaseFill(row,'KRW',null);
    assert.ok(fill.shares>0);
    plan.buys[row.key]={...fill,plannedShares:fill.shares,plannedActual:row.amount,next:row.next};
    const pending=purchaseLineRows(plan,entry).filter(r=>!r.done);
    assert.deepEqual(pending.map(r=>[r.key,r.price]),original.slice(i+1).map(r=>[r.key,r.price]));
    near(pending.reduce((sum,r)=>sum+r.amount,0)+Object.values(plan.buys).reduce((sum,r)=>sum+r.actual,0),154.98);
  }
});

test('이동평균 회차 알림은 같은 선을 움직여도 시세 조건 외의 필드를 읽거나 저장하지 않는다',()=>{
  const doc=assets(item()),prices=quotes(9000),before=JSON.stringify({doc,prices});
  const rules=purchaseAlertRules(doc,prices);
  assert.deepEqual(rules.map(r=>r.id),['trade:buy:a:150주선:0','trade:buy:a:150주선:1','trade:buy:a:150주선:2','trade:buy:a:42선:0','trade:buy:a:end']);
  for(const close of [13000,9000,null]){
    const next=quotes(close);
    if(close===null)delete next.stocks['111111'].close;
    assert.deepEqual(purchaseAlertRules(doc,next),rules);
  }
  assert.equal(JSON.stringify({doc,prices}),before);
  prices.stocks['111111'].ma={'42선':12500,'150주선':10500};
  const moved=purchaseAlertRules(doc,prices);
  assert.deepEqual(moved.map(r=>r.revision),rules.map(r=>r.revision));
  assert.ok(moved.every(r=>!r.hidden&&!r.after));
});

test('직접 입력 상승·하락 계획도 완료 회차를 건너뛰고 OFF·부분 체결 회차를 같은 순서로 잇는다',()=>{
  for(const [prices,condition] of [[[10000,11000,12000,13000],'up'],[[13000,12000,11000,10000],'down']]){
    const plan={notify:{stages:true},stages:[
      {id:'done',price:prices[0],amount:10,done:true},
      {id:'partial',price:prices[1],amount:10,plannedShares:8,shares:3,actual:3,partial:true,notify:false},
      {id:'next',price:prices[2],amount:10},
      {id:'last',price:prices[3],amount:10}
    ]};
    const doc=assets(item('a','111111',plan)),before=JSON.stringify(doc),rules=purchaseAlertRules(doc,null,true);
    assert.deepEqual(chain(rules),[['trade:buy:a:partial',null],['trade:buy:a:next','trade:buy:a:partial'],['trade:buy:a:last','trade:buy:a:next']]);
    assert.ok(rules.every(r=>r.condition===condition));
    assert.deepEqual(rules.map(r=>r.revision),prices.slice(1).map(price=>JSON.stringify([price,condition])));
    assert.equal(rules[0].notify,false);
    assert.deepEqual(purchaseAlertRules(doc,null),rules.slice(1),'일반 알림 목록에서도 OFF 선행을 건너뛰지 않는다');
    assert.equal(JSON.stringify(doc),before);
  }
});

test('가격 없는 미완료 직접 입력 회차 뒤는 없는 선행 규칙을 참조하여 조기 도달을 막는다',()=>{
  const plan={notify:{stages:true},stages:[{id:'missing',amount:10},{id:'next',price:10000,amount:10}]};
  const doc=assets(item('a','111111',plan)),before=JSON.stringify(doc);
  assert.deepEqual(chain(purchaseAlertRules(doc,null,true)),[['trade:buy:a:next','trade:buy:a:missing']]);
  assert.equal(JSON.stringify(doc),before);
  plan.stages[0].done=true;
  assert.deepEqual(chain(purchaseAlertRules(doc,null,true)),[['trade:buy:a:next',null]],'완료한 회차는 가격을 기다리지 않는다');
});

test('1주를 살 수 없는 이동평균 회차는 선행·알림에서 제외하되 이미 체결한 회차 잔량은 보존한다',()=>{
  const plan=linePlan();plan.lines.budget=0.5;
  const doc=assets(item('a','111111',plan)),prices=quotes();
  assert.deepEqual(purchaseAlertRules(doc,prices,true),[],'1주 최소 매수액보다 예산이 작으면 0주 알림을 만들지 않는다');
  plan.buys={'42선:0':{plannedShares:10,shares:4,plannedActual:12,actual:4.8,price:12000}};
  assert.deepEqual(chain(purchaseAlertRules(doc,prices,true).filter(r=>!r.hidden)),[['trade:buy:a:42선:0',null]],'예산을 낮춰도 고정된 부분 체결 잔량은 알림에 남는다');
});

test('계획마다 선행 관계를 새로 시작하고 체결 없는 매수대기에는 after를 붙이지 않는다',()=>{
  const doc=assets(
    item('a','111111'),
    item('b','222222',{notify:{stages:true},stages:[{id:'first',price:12000,amount:10},{id:'last',price:10000,amount:10}]}),
    item('wait','111111',{wait:{line:'150주선'},notify:{stages:true}})
  );
  const prices=quotes(9000),before=JSON.stringify({doc,prices}),rules=purchaseAlertRules(doc,prices,true);
  assert.deepEqual(chain(rules),[
    ['trade:buy:a:150주선:0',null],['trade:buy:a:150주선:1',null],['trade:buy:a:150주선:2',null],['trade:buy:a:42선:0',null],['trade:buy:a:end',null],
    ['trade:buy:b:first',null],['trade:buy:b:last','trade:buy:b:first'],['trade:buy:wait:wait',null]
  ]);
  const wait=rules.at(-1);
  assert.equal(wait.condition,'down');assert.equal(wait.revision,'["wait","150주선","down"]');
  assert.equal(JSON.stringify({doc,prices}),before);
});

test('목표가 없이 마지막 선을 고수하고 앞 선이 같거나 위면 해당 선을 빼고 다시 잇는다',()=>{
  const plan={lines:{names:['25일선','32일선','42일선','60주선','60개월선'],startLine:'25일선',budget:100}};
  const quote=(ma={})=>({kind:'국내',asOf:'2026-01-02',close:98,ma:{'25일선':106,'32일선':99,'42일선':112,'60주선':96,'60개월선':100,...ma}});
  const entry=quote(),before=JSON.stringify({plan,entry}),rows=purchaseLineRows(plan,entry);
  assert.deepEqual(rows.map(r=>[r.key,Number(r.price.toFixed(4))]),[
    ['60주선:0',96],['60주선:1',97],['60주선:2',98],['32일선:0',99],['32일선:1',99.3333],['32일선:2',99.6667],['60개월선:0',100]]);
  near(rows.reduce((sum,r)=>sum+r.amount,0),100);
  assert.deepEqual(keys(purchaseLineRows(plan,quote({'42일선':100}))),keys(rows));
  assert.ok(keys(purchaseLineRows(plan,quote({'42일선':97}))).includes('42일선:0'));
  assert.deepEqual(keys(purchaseLineRows(plan,quote({'25일선':120,'32일선':101,'60주선':130}))),['60개월선:0']);
  assert.equal(JSON.stringify({plan,entry}),before);
  plan.buys={'42일선:0':{shares:1,actual:1.12,price:112}};
  const recorded=purchaseLineSelection(plan,entry);
  assert.deepEqual(keys(recorded.rows),['42일선:0']);
  assert.deepEqual(keys(recorded.skipped),keys(rows));
  delete plan.buys;plan.lines.end=150;
  assert.ok(['25일선:0','42일선:0'].every(key=>keys(purchaseLineRows(plan,entry)).includes(key)));
});

test('현재 범위 밖의 옛 체결은 표시와 금액에는 남아도 새 회차와 알림을 숨기지 않는다',()=>{
  const plan={lines:{names:['25일선','32일선','42일선'],end:15000,budget:1000},notify:{stages:true},buys:{
    '25일선:0':{price:10000,shares:1,actual:1}
  }};
  const entry={kind:'국내',asOf:'2026-01-02',close:11500,ma:{'25일선':10000,'32일선':11000,'42일선':13000}};
  const current=purchaseLineSelection(plan,entry);
  plan.buys['25선:0']={price:12000,shares:1,actual:1.2};
  const saved=JSON.stringify(plan), result=purchaseLineSelection(plan,entry);
  assert.deepEqual(keys(result.skipped),[]);
  assert.deepEqual(keys(result.rows.filter(r=>!r.done&&r.price<=entry.close)),['25일선:1','25일선:2','32일선:0']);
  assert.deepEqual(keys(result.rows.filter(r=>!r.done)),keys(current.rows.filter(r=>!r.done)));
  assert.equal(result.rows.find(r=>r.key==='25선:0').actual,1.2);
  near(current.left-result.left,1.2);
  const prices={stocks:{'111111':entry}},doc=assets(item('a','111111',plan));
  const rules=purchaseAlertRules(doc,prices,true);
  for(const key of ['25일선:1','25일선:2','32일선:0','32일선:1']) {
    const rule=rules.find(r=>r.id===`trade:buy:a:${key}`);
    assert.ok(rule,key);
    assert.equal(rule.hidden,undefined,key);
  }
  assert.equal(JSON.stringify(plan),saved);
});
