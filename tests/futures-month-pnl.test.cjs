// 월초 설정·계산·검증은 실제 앱 함수에 합성 기록과 시세만 넣는다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=['ma-ladder','prices','data-validation','futures-holdings'].map(n=>fs.readFileSync(`${__dirname}/../js/${n}.js`,'utf8')).join('\n;\n');
const {futuresSummary,futuresPnlRaw:raw,futuresPnlCapture:capture,futuresMarginContribution:profit,
  futuresPnlAtStart:start,futuresPnlManualMonths:manual,setFuturesPnlManual:input,externalData}=vm.runInNewContext(source+
  '\n;({futuresSummary,futuresPnlRaw,futuresPnlCapture,futuresMarginContribution,futuresPnlAtStart,futuresPnlManualMonths,setFuturesPnlManual,externalData})');
const at=Date.parse;
const t0=at('2026-12-31T14:59:59.999Z'),t1=t0+1;
const now=at('2027-01-04T04:00:00Z');
const holding={positions:[{month:'202701',contracts:3,settlementPrice:1010}],baselinePnl:33000,levels:[]};
const seed=f=>({...f,marginRateRecord:[5,'2027-01-04T00:00:00.000Z'],
  monthPnlCheck:{month:'2026-12',raw:raw(f)}});
const quotes=(p=1023)=>({updatedAt:'2027-01-04T04:00:00Z',futures:Object.fromEntries(['202701','202702'].map(month=>
  [month,{kind:'달러선물',asOf:'2027-01-04',close:p,ma:{}}])),
  usdFuturesCalendar:{days:{'2026-12-30':true,'2026-12-31':false,'2027-01-01':false,'2027-01-04':true}},
  usdFuturesSettlements:{'2026-12-30':{'202701':1020,'202702':1021}}});
const set=(f,properties)=>({...f,...properties});
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-6,`${actual} ≈ ${expected}`);
const actual=(f,q=quotes(),n=now)=>profit(f,q,n).profit;

test('KST 월 경계와 옛 기록: 12월은 자동 생성하지 않고 넣어 준 시작점만 사용',()=>{
  const f=seed(holding);
  const changed=set(f,{baselinePnl:35000});
  const collected=t=>({updatedAt:new Date(t).toISOString()});
  assert.equal(capture(f,changed,t0,collected(t0)).monthPnlStarts,undefined);
  assert.equal(capture(f,changed,t1,collected(t1)).monthPnlStarts['2027-01'].raw.baselinePnl,33000);
  // 수집 시각의 KST 달 경계도 같은 기준이다. 12월 마지막 순간의 수집은 1월 시작의 증거가 아니다.
  const unproven=capture(f,changed,t1,collected(t0));
  assert.equal(unproven.monthPnlStarts,undefined);
  assert.equal(unproven.monthPnlCheck.month,'2027-01');
  assert.equal(unproven.monthPnlCheck.blocked,true);
  assert.equal(start(f,quotes(),t0).reason,'이번 달 기준 없음');
  const january=capture(f,changed,now,quotes());
  assert.equal(start(january,quotes(),now).value,333000);
  const migrated=set(f,{monthPnlStarts:{'2026-12':{at:'2026-12-01T01:00:00.000Z',raw:raw(f),confirmed:true,settlements:{'202701':1000}}}});
  externalData.planner({plans:[],futures:migrated});
  assert.equal(start(migrated,null,t0).value,-267000);
  delete migrated.monthPnlStarts['2026-12'].confirmed;
  assert.equal(start(migrated,null,t0).reason,'이번 달 기준 없음');
  assert.equal(migrated.monthPnlStarts['2026-12'].confirmed,undefined);
});
test('2026년 12월은 11월의 일치하는 보유 확인만 있어도 확정된 월초가 없으면 손익을 제외한다',()=>{
  const f={...holding,positions:[{...holding.positions[0],month:'202612'}],marginRateRecord:[5,'2026-12-01T00:00:00.000Z']};
  f.monthPnlCheck={month:'2026-11',raw:raw(f)};
  const december=at('2026-12-04T06:45:00Z'),p={updatedAt:new Date(december).toISOString(),
    futures:{'202612':{kind:'달러선물',asOf:'2026-12-04',close:1023,ma:{}}},
    usdFuturesCalendar:{days:{'2026-11-30':true,'2026-12-01':true}},
    usdFuturesSettlements:{'2026-11-30':{'202612':1020}}};
  externalData.planner({plans:[],futures:f});
  assert.equal(start(f,p,december).reason,'이번 달 기준 없음');
  const excluded=profit(f,p,december);
  assert.equal(excluded.reason,'이번 달 기준 없음');
  assert.equal(excluded.profit,undefined);
});
test('순서가 바뀌어도 같은 확인 값이며, 바뀐 옛 앱 저장·확인 값 누락은 틀린 숫자 대신 제외',()=>{
  const f=seed(holding),p=quotes();
  assert.equal(actual(f,p),90000);
  for(const old of [set(f,{baselinePnl:34000}),holding,set(f,{monthPnlCheck:undefined})]){
    assert.equal(start(old,p,now).reason,'이번 달 기준 없음');
    const edit=capture(old,set(old,{baselinePnl:35000}),now);
    assert.equal(edit.monthPnlStarts,undefined);
    assert.equal(start(edit,p,now).reason,'이번 달 기준 없음');
  }
  const repr=set(f,{positions:[{...f.positions[0],contracts:'3',month:202701}]});
  assert.equal(actual(repr,p),90000);
});
test('전월 말 휴장·일봉 종가·거래일 불명과 예비 입력 경계, 공식 값 우선',()=>{
  const f=seed(holding),p=quotes();
  p.usdFuturesSettlements={'2026-12-29':{'202701':987},'2026-12-31':{'202701':1001}};
  const cutoff=at('2027-01-04T16:30:00+09:00');
  assert.equal(start(f,p,now).reason,'월초 정산가 대기');
  p.usdFuturesCalendar.days['2027-01-02']=true; // 잘못 들어온 주말 표식도 거래일 근거가 아님
  p.updatedAt=new Date(cutoff).toISOString(); // 첫 정규장이 끝난 뒤 수집한 파일
  assert.equal(manual(f,p,cutoff-1).length,0);
  assert.deepEqual([...manual(f,p,cutoff)],['202701']);
  // 시작점이 없으면 입력이 새 월초를 확정한다. 기기 시계 대신 수집 시각이 첫 정규장 종료 뒤여야 한다.
  assert.equal(manual(f,{...p,updatedAt:new Date(cutoff-1).toISOString()},cutoff).length,0,'첫 정규장 종료 전 수집본');
  assert.equal(manual(f,{...p,updatedAt:'2026-12-31T12:40:00.000Z'},cutoff).length,0,'전월 수집본(기기 시계가 앞섰을 수 있음)');
  assert.equal(manual(f,{...p,updatedAt:'2027-02-01T00:20:00.000Z'},cutoff).length,0,'기기 달보다 뒤인 수집본');
  assert.equal(input(f,{...p,updatedAt:undefined},'202701',1022,cutoff),false,'수집 시각 없음');
  assert.equal(f.monthPnlStarts,undefined);
  assert.equal(input(f,p,'202702',1100,cutoff),false);
  assert.equal(input(f,p,'202701',0,cutoff),false);
  assert.equal(input(f,p,'202701',1022,cutoff),true);
  assert.equal(actual(f,p),30000);
  assert.deepEqual([...manual(f,{...p,updatedAt:undefined},cutoff)],['202701'],'확정된 시작점의 정산가 수정은 새 월초를 만들지 않음');
  assert.equal(input(f,p,'202701',null,cutoff),true);
  assert.equal(f.monthPnlStarts['2027-01'].settlements,undefined);
  assert.equal(f.monthPnlStarts['2027-01'].confirmed,true);
  assert.equal(start(f,p,cutoff).reason,'월초 정산가 대기');
  input(f,p,'202701',1022,cutoff);
  assert.equal(actual(f,quotes()),90000);
  assert.equal(manual(f,quotes(),cutoff).length,0);
  p.usdFuturesCalendar={days:{'2026-12-30':true,'2027-01-04':true}};
  assert.equal(manual(f,p,cutoff).length,0,'12/31과 1/1 거래 여부 불명');
});
test('월초 월물 밖 옛 매수는 자기 월물 공식 정산가만 쓰며 월물 불명은 제외',()=>{
  const filling=(month)=>seed(set(holding,{levels:[{price:1000,step:0,tranches:[{completed:true,executionPrice:1000,month}]}]}));
  assert.equal(actual(filling('202702')),110000);
  assert.equal(start(filling(undefined),quotes(),now).reason,'이번 달 기준 없음');
});
test('한 달: 매일 정산가·장중 반복 평균가 수정·롤오버·부분 매도의 T 보존과 정산차금 합',()=>{
  const open=seed(holding);
  let f=open,prev=1020,total=0;
  const edit=(month,contracts,average,quote,t)=>{
    const before=futuresSummary(f,quote).current;
    const after=set(f,{positions:[{month,contracts,settlementPrice:average}],baselinePnl:before-(quote-average)*contracts*10000});
    f=capture(f,after,t,quotes(quote));
    near(futuresSummary(f,quote).current,before);
    assert.equal(f.monthPnlStarts['2027-01'].at,new Date(now).toISOString());
    assert.deepEqual(f.monthPnlStarts['2027-01'].raw,raw(open));
  };
  total+=(1023-prev)*3*10000;prev=1023;
  near(actual(f),total);
  edit('202701',3,1023,1023,now);near(actual(f),total);
  edit('202701',3,1021,1023,now+60e3);near(actual(f),total);
  total+=(1028-prev)*3*10000;prev=1028;
  edit('202702',3,1028,1028,now+864e5);near(actual(f,quotes(1028)),total);
  edit('202702',2,1028,1028,now+865e5);near(actual(f,quotes(1028)),total);
  total+=(1031-prev)*2*10000;
  near(actual(f,quotes(1031)),total);
  assert.equal(profit(f,quotes(1031),now).cost,2*1028*10000*0.05);
});
test('기록 검증: 형식·범위 밖 가격/계약, 큰 목록·엉뚱한 월물 거부, 옛 기록 안 바꿈',()=>{
  externalData.planner({plans:[],futures:holding});
  const f=capture(seed(holding),set(seed(holding),{baselinePnl:33333}),now,quotes());
  externalData.planner({plans:[],futures:f});
  const malformed=structuredClone(f);malformed.monthPnlStarts['2027-01'].at='2026-12-31T00:00:00.000Z';
  assert.equal(start(malformed,quotes(),now).reason,'이번 달 기준 없음','손상된 기기 캐시는 JSON 가져오기처럼 거절');
  for(const mutate of [x=>x.monthPnlCheck.raw.lots[0].contracts=1.5,x=>x.monthPnlCheck.raw.lots[0].contracts=10001,
    x=>x.monthPnlCheck.raw.lots[0].price=0,x=>x.monthPnlCheck.raw.lots[0].month='202713',
    x=>x.monthPnlCheck.raw.lots=Array(251).fill(x.monthPnlCheck.raw.lots[0]),
    x=>x.monthPnlStarts['2027-01'].settlements={'202702':1234},
    x=>x.monthPnlStarts['2027-00']=x.monthPnlStarts['2027-01']]){
    const bad=structuredClone(f);mutate(bad);
    assert.throws(()=>externalData.planner({plans:[],futures:bad}),/futures\.monthPnl/);
  }
});

test('월초 표식은 누락 또는 true만 허용하며 검증만으로 확정되지 않는다',()=>{
  const f=capture(seed(holding),set(seed(holding),{baselinePnl:33333}),now,quotes());
  for(const mark of [undefined,true,false,null,0,1,"true",[],{}]){
    const candidate=structuredClone(f);
    candidate.monthPnlStarts['2027-01'].confirmed=mark;
    if(mark===undefined||mark===true){
      externalData.planner({plans:[],futures:candidate});
      assert.equal(candidate.monthPnlStarts['2027-01'].confirmed,mark);
      assert.equal(start(candidate,quotes(),now).reason,mark===true?undefined:'이번 달 기준 없음');
    }else assert.throws(()=>externalData.planner({plans:[],futures:candidate}),/futures\.monthPnlStarts/);
  }
});

test('월초 disputed는 true만 허용하며 confirmed와 양립할 수 없다',()=>{
  const f=capture(seed(holding),set(seed(holding),{baselinePnl:33333}),now,quotes());
  const point=f.monthPnlStarts['2027-01'];
  delete point.confirmed;
  point.disputed=true;
  externalData.planner({plans:[],futures:f});
  assert.equal(point.disputed,true);
  assert.equal(start(f,quotes(),now).reason,'이번 달 기준 없음');
  assert.deepEqual([...manual(f,quotes(),now)],[]);
  assert.throws(()=>externalData.planner({plans:[],futures:{...f,monthPnlStarts:{
    '2027-01':{...point,confirmed:true}
  }}}),/futures\.monthPnlStarts/);
  for(const disputed of [false,null,0,1,"true",[],{}]){
    assert.throws(()=>externalData.planner({plans:[],futures:{...f,monthPnlStarts:{
      '2027-01':{...point,disputed}
    }}}),/futures\.monthPnlStarts/);
  }
});

const annual=vm.runInNewContext(source+'\n;({closeFuturesBaselineYear,futuresMonthPnlBaseline,futuresActiveBaselineYear,futuresPnlRestore})');
const annualClose=(f,y,value)=>{const next=annual.closeFuturesBaselineYear(f,y,value);assert.notEqual(next.ok,false,next.error);return next;};
function annualFixture(baselinePnl=5000000){
  return seed({...holding,baselinePnl,positions:[{month:'202701',contracts:3,settlementPrice:1400}]});
}
function annualQuotes(y=2027,m='01'){
  if(y===2027&&m==='01'){
    const q=quotes(1425);q.usdFuturesSettlements['2026-12-30']['202701']=1420;return q;
  }
  const prior=m==='01'?`${y-1}-12-30`:`${y}-01-29`,day=`${y}-${m}-04`,month=`${y}${m}`;
  return {updatedAt:day+'T04:00:00Z',futures:{[month]:{kind:'달러선물',asOf:day,close:1425,ma:{}}},
    usdFuturesCalendar:{days:{[prior]:true,[m==='01'?`${y-1}-12-31`:`${y}-01-30`]:false,...(m==='02'?{[`${y}-01-31`]:false}:{}),[day]:true}},
    usdFuturesSettlements:{[prior]:{[month]:1420}}};
}
test('연도 마감은 12월과 1월의 월간 손익을 1원도 바꾸지 않는다: 이익과 손실',()=>{
  for(const baseline of [5000000,-5000000]){
    const f=annualFixture(baseline);f.monthPnlStarts={'2026-12':{at:'2026-12-07T04:00:00.000Z',raw:raw(f),confirmed:true,settlements:{'202701':1410}}};
    const previous=JSON.stringify(f),closed=annualClose(f,2027);
    assert.equal(JSON.stringify(f),previous);
    assert.equal(closed.baselinePnl,0);assert.equal(closed.priorBaselinePnl['2026'],baseline);
    assert.equal(annual.futuresMonthPnlBaseline(closed),baseline);
    assert.equal(raw(closed).baselinePnl,baseline);
    assert.equal(actual(f,annualQuotes()),150000);assert.equal(actual(closed,annualQuotes()),150000);
    const decQuotes=quotes(1422);decQuotes.futures['202701'].asOf='2026-12-30';
    assert.equal(actual(f,decQuotes,t0),360000);assert.equal(actual(closed,decQuotes,t0),360000);
    assert.equal(capture(f,closed,t0,decQuotes),closed,'12월에 미리 마감해도 월초 근거는 수정하지 않음');
    assert.equal(annual.closeFuturesBaselineYear(closed,2027).ok,false);
  }
});
test('연속 마감과 과거 연도 오타 정정은 1월·2월 및 다음 해 월간 손익에 들어가지 않는다',()=>{
  const f=annualClose(annualFixture(),2027);
  for(const prior of [{'2026':5000000,'2025':-400},{'2026':5000000,'2025':9000},{'2026':9000000},undefined]){
    const edited={...f};if(prior)edited.priorBaselinePnl=prior;else delete edited.priorBaselinePnl;
    assert.equal(actual(edited,annualQuotes()),150000);
    const feb={...edited,positions:[{month:'202702',contracts:3,settlementPrice:1400}]};
    feb.monthPnlCheck={month:'2027-01',raw:raw(feb)};
    assert.equal(actual(feb,annualQuotes(2027,'02'),at('2027-02-04T04:00:00Z')),150000);
    assert.equal(annual.futuresPnlRestore(f,edited,now).monthPnlCheck,f.monthPnlCheck);
    assert.equal(annual.futuresPnlRestore(f,{...edited,baselinePnlRollover:{year:2027,amount:10}},now).monthPnlCheck,undefined);
  }
  const outgoing={...f,baselinePnl:-200000,positions:[{month:'202801',contracts:3,settlementPrice:1400}]};
  outgoing.monthPnlCheck={month:'2027-12',raw:raw(outgoing)};
  const second=annualClose(outgoing,2028);
  assert.equal(annual.futuresMonthPnlBaseline(second),4800000);
  assert.equal(second.priorBaselinePnl['2027'],-200000);
  assert.equal(actual(second,annualQuotes(2028),at('2028-01-04T04:00:00Z')),150000);
});
test('보유가 없던 기기의 새해 신규 매수에는 이전 해 정산손익의 가짜 손실이 없다',()=>{
  const f=seed({...holding,baselinePnl:5000000,positions:[]});
  const closed=annualClose(f,2027);
  const purchased=capture(closed,{...closed,positions:[{month:'202701',contracts:3,settlementPrice:1420}]},now,annualQuotes());
  assert.equal(purchased.monthPnlStarts['2027-01'].raw.baselinePnl,5000000);
  assert.equal(actual(purchased,annualQuotes()),150000);
});
test('연도 추정 읽기 순서와 마감 검증은 원본에 기록하지 않는다',()=>{
  const f=annualFixture();
  assert.equal(annual.futuresActiveBaselineYear(f,now),2026);
  assert.equal(annual.futuresActiveBaselineYear({},now),2027);
  assert.equal(Object.hasOwn(f,'baselinePnlYear'),false);
  assert.equal(annual.closeFuturesBaselineYear({...f,priorBaselinePnl:{'2026':1}},2027).ok,false);
  assert.equal(annual.closeFuturesBaselineYear({...f,baselinePnlRollover:{year:2026,amount:Number.MAX_SAFE_INTEGER}},2027).ok,false);
  assert.equal(annual.closeFuturesBaselineYear(f,10000).ok,false);
  assert.equal(Object.hasOwn(annualClose({...f,baselinePnl:0},2027),'baselinePnlRollover'),false);
});

test('과거 연도 정산액이 안전 범위 상한에 가까워도 소수 시세의 월간 손익은 정확히 동일하다',()=>{
  const f=annualClose(annualFixture(0),2027);
  const q=annualQuotes();q.futures['202701'].close=1425.00001;
  const higher={...f,priorBaselinePnl:{'2025':Number.MAX_SAFE_INTEGER-1000000}};
  assert.equal(actual(higher,q),actual(f,q));
});
