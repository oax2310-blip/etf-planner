// 가상 기록만 사용한다. 검증은 원본·옛 선택 필드·체결 기록을 변경하지 않아야 한다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const validate=vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../js/data-validation.js'),'utf8')+'\nexternalData');
const planner=()=>({plans:[{id:'example',stages:30,checked:[true,false],holdings:[{name:'예시',shares:12}],note:'기존 메모'}],futures:{positions:[]},actions:{}});

test('옛 숫자 문자열·부분 체결·미입력 필드·호환 데이터를 추가·삭제·변경 없이 검증한다',()=>{
  const data=planner();data.plans[0].stages='30';
  data.plans[0].fills={'0':{plannedQty:10,qty:3,price:100,execution:{group:true,qty:3,sourcePrice:100,rows:[{plannedQty:10,qty:3}]}}};
  data.futures.rolls=[{legacy:true}];data.futures.rebuy={steps:'10',cuts:[null,{contracts:2,price:100},{contracts:1,price:98,month:'202612',settlementPrice:101},{contracts:1,price:96,manual:true}],stages:[{name:'25분봉',price:null,buys:[null,{shares:1,execPrice:99},{contracts:1,price:97,month:'202612'},{contracts:1,price:96,manual:true}]}]};
  data.rebuy={items:[{id:'r',stages:[{name:'25일선',price:100}],cuts:[],oldField:{keep:true}}]};
  data.futureCompatibleField={keep:'보존'};
  const before=JSON.stringify(data);assert.equal(validate.planner(data),data);assert.equal(JSON.stringify(data),before);
  assert.equal(Object.hasOwn(data.plans[0],'startAuto'),false);
});

test('정상 문자열의 HTML 문자·한글 메모는 삭제하거나 이중 변환하지 않는다',()=>{
  const data=planner();data.plans[0].title='<img src=x onerror="synthetic()"> & 메모';
  assert.equal(validate.planner(data).plans[0].title,data.plans[0].title);
});

for(const stages of ['<img src=x onerror="synthetic()">','2" onmouseover="synthetic()','Infinity','1e309',0,-1,251,2.5,true,[],{},null,'']){
  test(`잘못된 회차 수 거부 (${typeof stages}:${JSON.stringify(stages).slice(0,16)})`,()=>{
    const data=planner();data.plans[0].stages=stages;const before=JSON.stringify(data);
    assert.throws(()=>validate.planner(data),/plans\[0\]\.stages/);assert.equal(JSON.stringify(data),before);
  });
}

test('회차 수의 기존 1회·상한 250회·누락된 옛 필드를 허용한다',()=>{
  for(const stages of [1,250,'250',undefined]){const data=planner();if(stages===undefined)delete data.plans[0].stages;else data.plans[0].stages=stages;assert.doesNotThrow(()=>validate.planner(data));}
});

test('중첩 목록·숫자·불리언 구조가 잘못된 입력과 예약된 프로토타입 필드를 거부한다',()=>{
  const invalid=[
    {...planner(),plans:[null]}, {...planner(),futures:[]}, {...planner(),rebuy:{items:'not-a-list'}},
    {...planner(),plans:[{stages:2,holdings:[[]]}]}, {...planner(),plans:[{stages:2,checked:['true']}]},
    {...planner(),futures:{targetPrice:'"><img src=x onerror="synthetic()">'}},
    {...planner(),alerts:{rules:[{period:401}]}},
    {...planner(),futures:{rebuy:{cuts:[{contracts:1,price:100,month:{}}]}}}, {...planner(),futures:{rebuy:{stages:[{name:'25일선',buys:[{contracts:1,price:100,month:['202612']}]}]}}},
    {...planner(),futures:{rebuy:{cuts:[{contracts:1,price:100,manual:'false'}]}}}, {...planner(),futures:{rebuy:{stages:[{name:'25일선',buys:[{contracts:1,price:100,manual:1}]}]}}},
    JSON.parse('{"plans":[],"futures":{},"actions":{},"__proto__":{"polluted":true}}'),
    {...planner(),legacy:{constructor:{prototype:{polluted:true}}}}
  ];
  for(const data of invalid)assert.throws(()=>validate.planner(data),/기존 기록은 변경하지 않았습니다/);
  assert.equal({}.polluted,undefined);
});

test('목록 크기·중첩 깊이를 제한하며 값이 오류 메시지로 노출되지 않는다',()=>{
  const data=planner();data.plans[0].stages='synthetic-private-value';
  assert.throws(()=>validate.planner(data),error=>!error.message.includes('synthetic-private-value'));
  const deep=planner();let current=deep;for(let i=0;i<45;i++){current.extra={};current=current.extra;}
  assert.throws(()=>validate.planner(deep),/크기·구조/);
  const long=planner();long.extra=Array(10001).fill(0);assert.throws(()=>validate.planner(long),/목록 길이/);
});

test('자산 배분·분할매수·저축의 기존 필드와 체결을 그대로 보존한다',()=>{
  const data={version:1,allocation:{groups:[{id:'g',items:[{id:'i',target:'10',amount:20,buyPlan:{lines:{names:['25분봉'],startLine:'25분봉'},buys:{'25분봉:0':{shares:2,price:100}},stages:[{id:'s',amount:3}]}}]}],trades:{'buy:i:25분봉:0':{qty:2,items:[{id:'i',shares:2,exact:2.25}]}}},savings:{scenarios:[{name:'옛 계획',endAge:'60',stages:[{age:40,salary:200}]}]}};
  const before=JSON.stringify(data);assert.equal(validate.assets(data),data);assert.equal(JSON.stringify(data),before);
});

test('분할매수 execPrice는 숫자만 검증하고 재매수와 같은 기존 범위를 변경하지 않는다',()=>{
  for(const execPrice of [123.45,'123.45',0,-1,null,'',undefined]){
    const trade={price:100,...(execPrice===undefined?{}:{execPrice})};
    const data={allocation:{groups:[{items:[{ticker:'AAA',buyPlan:{buys:{end:{...trade}},stages:[{...trade,done:true}]}}]}]}};
    const before=JSON.stringify(data);assert.equal(validate.assets(data),data);assert.equal(JSON.stringify(data),before);
    const old=planner();old.rebuy={stages:[{name:'가상 회차',buys:[{...trade}]}]};
    const oldBefore=JSON.stringify(old);assert.equal(validate.planner(old),old);assert.equal(JSON.stringify(old),oldBefore);
  }
  for(const execPrice of ['문자',Infinity,{},true])for(const kind of ['buys','stages']){
    const buyPlan=kind==='buys'?{buys:{end:{execPrice}}}:{stages:[{done:true,execPrice}]};
    assert.throws(()=>validate.assets({allocation:{groups:[{items:[{buyPlan}]}]}}),/기록 형식이 맞지 않습니다/);
  }
});

test('평균매수가 avgFresh 표식은 불리언만 허용하고 없는 표식은 만들지 않는다',()=>{
  for(const avgFresh of [true,false,undefined]){
    const entry={id:'a',shares:3,execPrice:100,...(avgFresh===undefined?{}:{avgFresh})};
    const data={allocation:{trades:{'buy:a:end':{items:[entry]}}}},before=JSON.stringify(data);
    assert.equal(validate.assets(data),data);assert.equal(JSON.stringify(data),before);
  }
  for(const avgFresh of ['true',1,0,{},[]]){
    const data={allocation:{trades:{'buy:a:end':{items:[{shares:3,execPrice:100,avgFresh}]}}}};
    assert.throws(()=>validate.assets(data),/avgFresh/);
  }
});

test('자산 JSON의 중첩 구조와 표시되는 숫자 문자열을 검증한다',()=>{
  for(const data of [
    {allocation:{groups:[null]}}, {allocation:{groups:[{items:'not-a-list'}]}},
    {allocation:{groups:[{items:[{target:'"><img src=x onerror="synthetic()">'}]}]}},
    {allocation:{trades:{k:{items:[{id:'i',shares:0,exact:'<img src=x onerror="synthetic()">'}]}}}},
    {ledger:{years:[{year:'<img src=x onerror="synthetic()">'}]}},
    {savings:{scenarios:[{endAge:'<img src=x onerror="synthetic()">'}]}}
  ])assert.throws(()=>validate.assets(data),/기록 형식/);
});

test('월별 RP·달러 RP·환율은 누락된 옛 기록·빈 배열·null·허용 범위 숫자를 변경 없이 허용한다',()=>{
  for(const month of [{m:1,balances:['1200']},{m:1,rp:[]},{m:1,rp:[null,0,1200.5,null]},{m:1,rp:[0,1300],rpUsd:[0,1],rpFx:[null,1300.1234]}]){
    const data={ledger:{years:[{year:2026,months:[month]}]}};
    const before=JSON.stringify(data);assert.equal(validate.assets(data),data);assert.equal(JSON.stringify(data),before);
  }
  const month={m:1};validate.assets({ledger:{years:[{year:2026,months:[month]}]}});
  assert.equal(Object.hasOwn(month,'rp'),false);
});

test('월별 RP·달러 RP·환율의 잘못된 배열 형식과 음수·문자열·객체·유한하지 않은 원소를 거부한다',()=>{
  for(const key of ['rp','rpUsd','rpFx'])for(const rp of [null,0,'1200',{},[-1],['1200'],[{}],[[]],[true],[undefined],[NaN],[Infinity],Array(1)]){
    const data={ledger:{years:[{year:2026,months:[{m:1,[key]:rp}]}]}};
    assert.throws(()=>validate.assets(data),/기록 형식/,`${key}`);
  }
  assert.throws(()=>validate.assets({ledger:{years:[{year:2026,months:[{m:1,rpFx:[0]}]}]}}),/기록 형식/,'환율 0은 거부');
});

// 새 경계 검사는 정상·실패 모두 원본과 누락된 필드를 그대로 두어야 한다.
const assetsUnchanged=data=>{const before=structuredClone(data);assert.equal(validate.assets(data),data);assert.deepEqual(data,before);};
const assetsRejected=(data,field)=>{
  const before=structuredClone(data);
  assert.throws(()=>validate.assets(data),error=>error.message===`기록 형식이 맞지 않습니다 (${field}). 기존 기록은 변경하지 않았습니다.`);
  assert.deepEqual(data,before);
};
const ledgerYear=year=>({ledger:{years:[year]}});
const ledgerMonth=month=>ledgerYear({year:2026,months:[month]});

test('월별 잔액은 누락·null·빈 배열과 옛 숫자 문자열·빈칸·null 원소를 보존한다',()=>{
  for(const month of [{},{balances:undefined},{balances:null},{balances:[]},{balances:[null,undefined,'',0,-1200.5,'1200','-2.5',1e15]}])assetsUnchanged(ledgerMonth(month));
});

test('월별 잔액의 배열 형식과 각 원소의 숫자 타입을 검사한다',()=>{
  const field='자산.ledger.years[0].months[0].balances';
  for(const balances of ['',0,'1200',{},true])assetsRejected(ledgerMonth({balances}),field);
  for(const value of [{},[],true,false,'옛 형식 보존',' '])assetsRejected(ledgerMonth({balances:[value]}),`${field}.0`);
});

test('연도 선물손익·메모와 옛 대출 계좌 표시는 선택값과 타입을 보존한다',()=>{
  for(const futures of [undefined,null,'',0,-1200.5,'1200','-2.5',1e15])assetsUnchanged(ledgerYear({futures}));
  for(const note of [undefined,null,'','옛 메모 <예시>'])assetsUnchanged(ledgerYear({note}));
  for(const loan of [undefined,null,true,false])assetsUnchanged(ledgerYear({accounts:[{loan}]}));
  assetsUnchanged(ledgerYear({accounts:[{}],months:[{}]}));
});

test('연도 선물손익·메모와 계좌 loan의 잘못된 타입을 거부한다',()=>{
  for(const futures of [{},[],true,false,'synthetic-private-value',' '])assetsRejected(ledgerYear({futures}),'자산.ledger.years[0].futures');
  for(const note of [{},[],true,0])assetsRejected(ledgerYear({note}),'자산.ledger.years[0].note');
  for(const loan of ['',{},[],0,1,'false'])assetsRejected(ledgerYear({accounts:[{loan}]}),'자산.ledger.years[0].accounts[0].loan');
});

for(const field of ['broker','label','currency','fxBasis','fxAt'])test(`손익 상세 ${field}는 선택 문자열을 보존하고 다른 타입을 거부한다`,()=>{
  const entry=value=>ledgerMonth({pnlEntries:[{[field]:value}]});
  for(const value of [undefined,null,'','예시 <img src=x> & 기록'])assetsUnchanged(entry(value));
  for(const value of [{},[],true,0])assetsRejected(entry(value),`자산.ledger.years[0].months[0].pnlEntries[0].${field}`);
});

for(const field of ['amount','krw','fx'])test(`손익 상세 ${field}는 옛 숫자 문자열·null을 보존하고 다른 타입을 거부한다`,()=>{
  const entry=value=>ledgerMonth({pnlEntries:[{[field]:value}]});
  for(const value of [undefined,null,'',0,-2.5,'1200','-2.5',1e15])assetsUnchanged(entry(value));
  for(const value of [{},[],true,false,'synthetic-private-value',' '])assetsRejected(entry(value),`자산.ledger.years[0].months[0].pnlEntries[0].${field}`);
});

test('손익 상세 목록·항목 구조를 검사하고 없는 필드와 알 수 없는 필드를 보존한다',()=>{
  for(const pnlEntries of [undefined,null,[],[{}],[{broker:'예시',amount:'0',legacy:{keep:true}}]])assetsUnchanged(ledgerMonth({pnlEntries}));
  for(const pnlEntries of ['',{},true,1])assetsRejected(ledgerMonth({pnlEntries}),'자산.ledger.years[0].months[0].pnlEntries');
  for(const value of [null,[],true,1,''])assetsRejected(ledgerMonth({pnlEntries:[value]}),'자산.ledger.years[0].months[0].pnlEntries[0]');
});

for(const field of ['price','returnRate','netAssets','years','firstMonth'])test(`할부 ${field}는 숫자 타입만 검사하며 옛 선택값과 계산 전 범위를 보존한다`,()=>{
  for(const value of [undefined,null,'',0,-2.5,'1200','-2.5',1e15])assetsUnchanged({installments:{[field]:value}});
  for(const value of [{},[],true,false,'synthetic-private-value',' '])assetsRejected({installments:{[field]:value}},`자산.installments.${field}`);
});

for(const field of ['startYm','savedAt'])test(`할부 ${field}는 선택 문자열을 보존하고 다른 타입을 거부한다`,()=>{
  for(const value of [undefined,null,'','2026-01','옛 문자열 <예시>'])assetsUnchanged({installments:{[field]:value}});
  for(const value of [{},[],true,0])assetsRejected({installments:{[field]:value}},`자산.installments.${field}`);
});

for(const field of ['months','fee','discountRate','discountCap'])test(`할부 방식 ${field}는 옛 숫자 문자열·null을 보존하고 다른 타입을 거부한다`,()=>{
  for(const id of ['once','m12','m36','futureMethod']){
    for(const value of [undefined,null,'',0,-2.5,'1200','-2.5',1e15])assetsUnchanged({installments:{methods:{[id]:{[field]:value}}}});
    for(const value of [{},[],true,false,'synthetic-private-value',' '])assetsRejected({installments:{methods:{[id]:{[field]:value}}}},`자산.installments.methods.${field}`);
  }
});

test('할부 방식 discountEnabled는 선택 boolean만 허용한다',()=>{
  for(const id of ['once','m12','m36','futureMethod']){
    for(const discountEnabled of [undefined,null,true,false])assetsUnchanged({installments:{methods:{[id]:{discountEnabled}}}});
    for(const discountEnabled of ['',{},[],0,1,'false'])assetsRejected({installments:{methods:{[id]:{discountEnabled}}}},'자산.installments.methods.discountEnabled');
  }
});

test('할부와 방식별 객체 구조를 검사하고 누락·null 및 쓰지 않는 옛 필드를 보존한다',()=>{
  for(const data of [{},{installments:undefined},{installments:null},{installments:{}},{installments:{methods:undefined}},{installments:{methods:null}},{installments:{methods:{}}},{installments:{methods:{once:null,m12:{},m36:{},futureMethod:{keep:['옛 자료']}}}}])assetsUnchanged(data);
  const legacy={installments:{oldField:{keep:true},methods:{once:{fixedDiscount:{keep:true},rewardRate:'옛 형식',rewardCap:[1],rewardsEnabled:'이전 선택',cashback:{keep:true}},m12:{months:'18',fee:'0'},m36:{discountEnabled:false,discountRate:null,discountCap:''}}}};
  assetsUnchanged(legacy);
  for(const installments of ['',[],true,1])assetsRejected({installments},'자산.installments');
  for(const methods of ['',[],true,1])assetsRejected({installments:{methods}},'자산.installments.methods');
  for(const method of ['',[],true,1])assetsRejected({installments:{methods:{m12:method}}},'자산.installments.methods');
});


test('이동평균 종료 설정은 변경 없이 불러오고 잘못된 필드 형식은 거부한다',()=>{
  const data=planner();data.futures.buyPlan={startLine:'32일선',endLine:'19일선',endPrice:1370,manualEndPrice:1380,contracts:7,units:['일선']};
  const before=JSON.stringify(data);assert.equal(validate.planner(data),data);assert.equal(JSON.stringify(data),before);
  data.futures.buyPlan.endLine={};assert.throws(()=>validate.planner(data),/endLine/);
  data.futures.buyPlan.endLine='19일선';data.futures.buyPlan.manualEndPrice='잘못된 값';assert.throws(()=>validate.planner(data),/manualEndPrice/);
});

test('달러선물 목표 환율 기준선은 변경 없이 불러오고 문자열이 아니면 거부한다',()=>{
  const data=planner();data.futures.targetPrice=1451.2;data.futures.targetLine='25일선';
  const before=JSON.stringify(data);assert.equal(validate.planner(data),data);assert.equal(JSON.stringify(data),before);
  for(const bad of [{},['25일선'],1,true]){data.futures.targetLine=bad;assert.throws(()=>validate.planner(data),/futures\.targetLine/);}
  delete data.futures.targetLine;assert.equal(validate.planner(data),data);
});

test('달러선물 손절 하단선은 변경 없이 불러오고 문자열이 아니면 거부한다',()=>{
  const data=planner();data.futures.rebuy={lowPrice:1400,floorLine:'20개월선',floorPrice:1310.46,auto:{at:'2026-10-04T00:00:00Z',floorPrice:1310.46}};
  const before=JSON.stringify(data);assert.equal(validate.planner(data),data);assert.equal(JSON.stringify(data),before);
  data.futures.rebuy.floorLine=20;assert.throws(()=>validate.planner(data),/floorLine/);
});

test('달러선물 이어서 새 손절 시작 위치(cutRestart)는 변경 없이 불러오고 잘못된 형식은 거부한다',()=>{
  const data=planner();data.futures.rebuy={lowPrice:1350,floorPrice:1280,cuts:[{contracts:2,price:1399.5,targetPrice:1400}],cutRestart:{at:1,rebought:0}};
  const before=JSON.stringify(data);assert.equal(validate.planner(data),data);assert.equal(JSON.stringify(data),before);
  data.futures.rebuy.cutRestart.prior=0;
  for(const bad of [{at:-1},{at:1.5},{at:'x'},{rebought:-2},{rebought:20000},{prior:-1},{prior:0.5}]){
    const next=structuredClone(data);Object.assign(next.futures.rebuy.cutRestart,bad);assert.throws(()=>validate.planner(next),/cutRestart/,JSON.stringify(bad));
  }
  const next=structuredClone(data);next.futures.rebuy.cutRestart=3;assert.throws(()=>validate.planner(next),/cutRestart/);
});

test('여러 월물에서 판 손절의 월물별 내역(legs)은 기록·계약·평균가 형식만 받고 그대로 둔다',()=>{
  const data=planner();data.futures.rebuy={cuts:[{contracts:3,price:1300,month:'202612',settlementPrice:1446.67,legs:[{month:'202611',contracts:1,settlementPrice:1440},{month:'202612',contracts:2,settlementPrice:1450}]}]};
  const before=JSON.stringify(data);validate.planner(data);assert.equal(JSON.stringify(data),before);
  for(const legs of ['202611',[null],[{month:{},contracts:1,settlementPrice:1440}],[{month:'202611',contracts:'x',settlementPrice:1440}],[{month:'202611',contracts:1,settlementPrice:[1440]}]]){
    const bad=planner();bad.futures.rebuy={cuts:[{contracts:1,price:1300,month:'202611',settlementPrice:1440,legs}]};
    assert.throws(()=>validate.planner(bad),/legs/,JSON.stringify(legs));
  }
});

test('backupFileDay는 입력 시각을 Asia/Seoul 기준 YYYY-MM-DD로 바꾸고 잘못된 값은 빈 문자열을 돌려준다',()=>{
  const backupFileDay=vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../js/data-validation.js'),'utf8')+'\nbackupFileDay');
  assert.equal(backupFileDay('2026-11-07T22:00:00Z'),'2026-11-08');
  assert.equal(backupFileDay('2026-11-08T14:59:59Z'),'2026-11-08');
  assert.equal(backupFileDay('2026-11-08T15:00:00Z'),'2026-11-09');
  assert.equal(backupFileDay(new Date('2026-11-07T22:00:00Z')),'2026-11-08');
  assert.equal(backupFileDay(Date.parse('2026-11-07T22:00:00Z')),'2026-11-08');
  for(const bad of ['','abc',undefined,null,NaN])assert.equal(backupFileDay(bad),'');
});

test('소분류 sections[].classId는 선택 문자열만 허용하고 다른 타입을 거부한다',()=>{
  const sec=classId=>({allocation:{groups:[{sections:[{name:'금(골드)',...(classId===undefined?{}:{classId})}]}]}});
  for(const classId of [undefined,null,'','c-raw'])assetsUnchanged(sec(classId));
  for(const classId of [123,true,false,{},['c-raw']])assetsRejected(sec(classId),'자산.allocation.groups[0].sections[0].classId');
});

test('달러선물 보유 계약은 음수면 거부하고 0·양수·숫자 문자열·빈 값은 그대로 통과한다',()=>{
  for(const contracts of [-1,'-2',-0.5]){
    const data=planner();data.futures.positions=[{month:'202612',contracts,settlementPrice:1400}];const before=JSON.stringify(data);
    assert.throws(()=>validate.planner(data),/futures\.positions\[0\]\.contracts/,String(contracts));assert.equal(JSON.stringify(data),before);
  }
  for(const contracts of [0,3,'3',null,undefined,'']){
    const data=planner();data.futures.positions=[{month:'202612',contracts,settlementPrice:1400}];const before=JSON.stringify(data);
    assert.equal(validate.planner(data),data,String(contracts));assert.equal(JSON.stringify(data),before);
  }
  const data=planner();data.futures.positions=[{month:'202612',settlementPrice:1400}];
  data.futures.levels=[{days:25,contracts:0,tranches:[]}];data.futures.rebuy={cuts:[{contracts:1,price:1400,legs:[{month:'202612',contracts:1,settlementPrice:1450}]}]};
  assert.equal(validate.planner(data),data,'계약 필드가 없는 보유와 다른 위치의 contracts는 기존대로');
});

test('선택적 onAt은 다섯 종류의 외부 기록에서 유효한 시간대·길이·달력 날짜를 검사한다',()=>{
  const onAt='2026-10-06T12:34:56.789+09:00',data=planner();
  data.futures.rebuy={};data.rebuy={items:[{}]};
  const targets=[data.plans[0],data.futures,data.futures.rebuy,data.rebuy.items[0]];
  const buyPlan={},assets={allocation:{groups:[{items:[{buyPlan}]}]}};
  for(const [plan,check] of [...targets.map(plan=>[plan,()=>validate.planner(data)]),[buyPlan,()=>validate.assets(assets)]]){
    assert.doesNotThrow(check);assert.equal(plan.notify,undefined);
    plan.notify={onAt};assert.doesNotThrow(check);assert.equal(plan.notify.onAt,onAt);
    for(const value of [true,'2026-10-06T12:34:56','2026-02-31T12:34:56Z',onAt+'0'.repeat(25)]){
      plan.notify.onAt=value;assert.throws(check,/notify\.onAt/);
    }
    plan.notify.onAt=onAt;
  }
});

test('달러선물 보관·세대는 구조를 검증하되 정상 기록·옛 백업은 읽을 때 고치지 않는다',()=>{
  const round={line:'25일선',slot:0,executionPrice:1300,mergedMonth:'202612'};
  const sample=()=>({id:'sample',archivedAt:'2026-12-08T08:30:00Z',buyPlan:{startLine:'25일선',endPrice:1340,contracts:4,units:['일선']},rounds:[{...round}]});
  const old=planner();validate.planner(old);assert.equal(Object.hasOwn(old.futures,'buyPlanArchive'),false);
  const data=planner();Object.assign(data.futures,{buyPlanEpoch:'sample',buyPlanArchive:[sample()]});
  const before=JSON.stringify(data);assert.equal(validate.planner(data),data);assert.equal(JSON.stringify(data),before);
  for(const mutate of [
    f=>f.buyPlanEpoch='other',f=>f.buyPlanEpoch='a:epoch:b',f=>delete f.buyPlanArchive,
    f=>f.buyPlanArchive.push(sample()),f=>f.buyPlanArchive[0].archivedAt='2026-02-30T08:30:00Z',
    f=>f.buyPlanArchive[0].rounds[0].mergedMonth='202613',f=>f.buyPlanArchive[0].rounds[0].executionPrice='1300',
    f=>f.buyPlanArchive[0].rounds[0].slot=3,f=>f.buyPlanArchive[0].rounds[0].line=' ',
    f=>f.buyPlanArchive[0].rounds=Array(8001).fill(round),
    f=>f.buyPlanArchive=Array.from({length:101},(_,i)=>({...sample(),id:i?String(i):'sample'})),
  ]){
    const copy=JSON.parse(before);mutate(copy.futures);
    const original=JSON.stringify(copy);
    assert.throws(()=>validate.planner(copy),/futures\.buyPlan(?:Archive|Epoch)/);
    assert.equal(JSON.stringify(copy),original);
  }
});

test('분할매수 확인 대기 표시는 두 회차 형식에서 선택 불리언만 허용한다',()=>{
  for(const stages of [false,true]){
    const fill={price:100,shares:2,execPending:true};
    const buyPlan=stages?{stages:[{id:'s',done:true,...fill}]}:{buys:{end:fill}};
    const data={allocation:{groups:[{items:[{buyPlan}]}]}};
    const candidate=stages?buyPlan.stages[0]:fill;
    for(const value of [true,false]){candidate.execPending=value;assert.equal(validate.assets(data),data);}
    for(const value of ['true',1,{},[],null]){candidate.execPending=value;assert.throws(()=>validate.assets(data),/execPending/);}
    delete candidate.execPending;
    assert.equal(validate.assets(data),data);
    assert.equal(Object.hasOwn(candidate,'execPending'),false);
  }
});

test('달러선물 연도별 정산 필드는 선택적이며 연도·금액·중복 범위를 엄격히 검증한다',()=>{
  const c=vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../js/data-validation.js'),'utf8')+'\nexternalData');
  const accept=fields=>c.planner({plans:[],futures:{baselinePnl:0,...fields}});
  assert.equal(Object.hasOwn(accept({}).futures,'baselinePnlYear'),false);
  const valid={baselinePnlYear:2027,priorBaselinePnl:{'1990':0,'2026':-240},baselinePnlRollover:{year:2027,amount:-240}};
  const before=JSON.stringify(valid);accept(valid);assert.equal(JSON.stringify(valid),before);
  for(const fields of [
    {baselinePnlYear:1989},{baselinePnlYear:2027.5},{baselinePnlYear:'2027'},
    {priorBaselinePnl:{'1989':0}},{priorBaselinePnl:{'2026':'1'}},{priorBaselinePnl:{'9999':Infinity}},
    {priorBaselinePnl:[]},{priorBaselinePnl:new Date()},{...valid,priorBaselinePnl:{'2027':1}},
    {priorBaselinePnl:Object.fromEntries(Array.from({length:51},(_,i)=>[1990+i,1]))},
    {priorBaselinePnl:{'2023':Number.MAX_SAFE_INTEGER,'2024':1}},
    {baselinePnl:1,priorBaselinePnl:{'2023':Number.MAX_SAFE_INTEGER}},
    {...valid,baselinePnlRollover:{year:2028,amount:0}},
    {baselinePnlRollover:{year:2027,amount:NaN}},
    {baselinePnl:1,baselinePnlRollover:{year:2027,amount:Number.MAX_SAFE_INTEGER}},
  ])assert.throws(()=>accept(fields),/기록 형식/);
});
