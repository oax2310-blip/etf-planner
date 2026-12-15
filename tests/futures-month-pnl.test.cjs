// 월초 설정·계산·검증은 실제 앱 함수에 합성 기록과 시세만 넣는다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=['ma-ladder','prices','data-validation','assets-calc','futures-holdings'].map(n=>fs.readFileSync(`${__dirname}/../js/${n}.js`,'utf8')).join('\n;\n');
const {futuresSummary,futuresPnlRaw:raw,futuresPnlCapture:capture,futuresMarginContribution:profit,
  futuresPnlAtStart:start,futuresPnlManualMonths:manual,setFuturesPnlManual:input,prepareFuturesWindow:windowInput,prepareFuturesWindowAverage,trackFuturesWindowOpening,futuresWindowRange,futuresCalendarSnapshot,externalData}=vm.runInNewContext(source+
  '\n;({futuresSummary,futuresPnlRaw,futuresPnlCapture,futuresMarginContribution,futuresPnlAtStart,futuresPnlManualMonths,setFuturesPnlManual,prepareFuturesWindow,prepareFuturesWindowAverage,trackFuturesWindowOpening,futuresWindowRange,futuresCalendarSnapshot,externalData})');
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


const windowLedger=(...years)=>({years});
const pnlYear=(year,values,extra={})=>({year,months:Object.entries(values).map(([m,futures])=>({m:Number(m),futures})),...extra});
const saveWindow=(f,amount,ledger,n=now,prices=quotes())=>{
  const result=windowInput(f,amount,ledger,prices,n);
  assert.ok(result.next,JSON.stringify(result));
  externalData.planner({plans:[],futures:result.next});
  return result.next;
};
const december=at('2026-12-31T03:00:00Z');
const recordBefore=()=>seed(saveWindow(holding,33000,null,december,null));
test('최근 12개월 이동: 빠진 달을 한 번만 더해 총손익과 실제 자산 배분 이번 달 손익 유지',()=>{
  const records=windowLedger(pnlYear(2026,{1:8000}));
  const before=recordBefore(),next=saveWindow(before,25000,records);
  assert.equal(next.baselinePnl,33000);
  assert.equal(next.baselinePnlWindow.carry,8000);
  assert.equal(next.baselinePnlWindow.start,'2026-02');
  assert.equal(next.baselinePnlWindow.asOf,'2027-01-03');
  assert.equal(next.baselinePnlWindow.months['2026-01'],8000);
  assert.equal(Object.hasOwn(next.baselinePnlWindow,'adjustment'),false);
  assert.equal(futuresSummary(next,1023).current,futuresSummary(before,1023).current);
  assert.equal(actual(next),90000);assert.equal(actual(next),actual(before));
  assert.equal(capture(before,next,now,quotes()),next);
  assert.equal(saveWindow(next,25000,records).baselinePnl,33000);
});
test('여러 달 건너뜀: 원장에 미확인 값이 있으면 거부하고 숫자 0·음수를 인정한다',()=>{
  const before=recordBefore(),clock=at('2028-04-05T04:00:00Z');
  const ledger=windowLedger(pnlYear(2026,Object.fromEntries(Array.from({length:12},(_,i)=>[i+1,i===0?-15:0]))),pnlYear(2027,{1:0,2:0,3:0,4:0}));
  const poison=(set)=>{const copy=JSON.parse(JSON.stringify(ledger));set(copy.years[0]);return copy;};
  for(const records of [poison(y=>y.futures=0),poison(y=>y.months[0].futures=""),poison(y=>y.months[0].futures=null)]){
    assert.equal(windowInput(before,1000,records,null,clock).missing,'2026-01');
  }
  const result=saveWindow(before,1000,ledger,clock,null),saved=result.baselinePnlWindow;
  assert.equal(result.baselinePnl,985);assert.equal(saved.months['2026-02'],0);
  assert.equal(Object.keys(saved.months).length,16);assert.equal(saved.start,'2027-05');
  const initial=saveWindow(holding,1000,null,clock,null);
  assert.equal(initial.baselinePnl,1000);assert.equal(initial.baselinePnlWindow.carry,0);
  assert.equal(initial.baselinePnlWindow.start,'2027-05');
});
test('빠진 달 정정은 총손익만 반영하고 기존 월초 확인과 당월 손익을 유지한다',()=>{
  const saved=saveWindow(recordBefore(),25000,windowLedger(pnlYear(2026,{1:8000})));
  const corrected=saveWindow(saved,25000,windowLedger(pnlYear(2026,{1:14000})));
  assert.equal(corrected.baselinePnl,39000);
  assert.equal(corrected.baselinePnlWindow.adjustment,6000);
  assert.equal(actual(corrected),actual(saved));
  assert.equal(capture(saved,corrected,now,quotes()),corrected);
});
test('월초 지난달 기준일: 기존 평균가 칸을 먼저 고쳐도 같은 정산가로 보정한다',()=>{
  const afterKstMidnight=at('2026-12-31T15:01:00Z'),before=recordBefore(),records=windowLedger(pnlYear(2026,{1:8000}));
  const q={...quotes(),updatedAt:new Date(afterKstMidnight).toISOString()};
  const updated=prepareFuturesWindowAverage(before,{...before,positions:[{...holding.positions[0],settlementPrice:1020}]},q,afterKstMidnight).next;
  const next=saveWindow(updated,325000,records,afterKstMidnight,q);
  assert.equal(next.baselinePnlWindow.asOf,'2026-12-31');
  assert.equal(next.baselinePnlWindow.adjustment,undefined);
  const amended=saveWindow(updated,331000,records,afterKstMidnight,q);
  assert.equal(amended.baselinePnlWindow.adjustment,6000);
  const recorded=capture(before,amended,now,quotes());
  assert.equal(actual(recorded),actual(before));
  assert.equal(windowInput(updated,331000,records,null,afterKstMidnight).error,'월초 정산가 대기');
  assert.equal(futuresWindowRange(at('2026-12-31T14:59:59Z')).start,'2026-01');
  assert.equal(futuresWindowRange(at('2026-12-31T14:59:59Z'),q).start,'2026-02','수집 시각으로 확인된 월 경계');
});
test('보정 없는 옛 월초 원값 JSON은 그대로이며 origin·직접 입력 출처·날짜를 검증한다',()=>{
  assert.equal(JSON.stringify(raw(holding)),JSON.stringify({baselinePnl:33000,lots:[{month:'202701',contracts:3,price:1010}]}));
  const valid=saveWindow(recordBefore(),25000,windowLedger(pnlYear(2026,{1:8000})));
  const mutate=update=>{const f=JSON.parse(JSON.stringify(valid));update(f.baselinePnlWindow,f);return f;};
  for(const update of [w=>w.origin='2026-01',w=>w.manual=true,w=>w.start='2025-12',w=>w.asOf='2027-01-32',
    w=>w.asOf='2027-02-05',w=>w.amount='12',w=>w.carry=Infinity,w=>w.carry=8001,w=>delete w.months,
    w=>w.months['2026-01']={amount:8000,source:'manual'},w=>w.adjustment=-Number.MAX_SAFE_INTEGER,w=>w.opening={month:'2027-02',lots:{unknown:[1,0]}},(_w,f)=>f.baselinePnl='33000']){
    assert.throws(()=>externalData.planner({plans:[],futures:mutate(update)}),/기록 형식이 맞지 않습니다/);
  }
});

test('월초 평균가 보정은 전월 편집을 되감지 않고 당일 이어진 계약만 반영한다',()=>{
  const day=at('2027-01-01T04:00:00Z'),oldDay=at('2026-12-31T04:00:00Z'),seeded=recordBefore();
  const before={...seeded,baselinePnlWindow:{...seeded.baselinePnlWindow,asOf:'2026-12-28'}};
  const q={...quotes(),updatedAt:new Date(day).toISOString()},qOld={...q,updatedAt:new Date(oldDay).toISOString()};
  const ledger=windowLedger(pnlYear(2026,{1:8000}));
  const avg=(f,n,p=q,time=day)=>prepareFuturesWindowAverage(f,{...f,positions:f.positions.map((x,i)=>i?x:{...x,settlementPrice:n})},p,time).next;
  const dec=capture(before,avg(before,1020,qOld,oldDay),oldDay,qOld);
  assert.equal(Object.hasOwn(dec.baselinePnlWindow,'opening'),false,'전월 직접 수정은 월초 보정 근거를 만들지 않는다');
  const end=capture(dec,saveWindow(dec,25000,ledger,day,q),day,q);
  assert.equal(actual(end,q,day),90000);
  assert.equal(end.baselinePnlWindow.adjustment,undefined);
  assert.equal(end.baselinePnlWindow.opening.lots['202701'][0],3);
});
test('실제 체결 또는 수량 변경으로 이어지지 않은 월물과 새 월물은 정산 평균가 보정에서 분리한다',()=>{
  const day=at('2027-01-01T04:00:00Z'),after=at('2027-01-02T04:00:00Z');
  const q={...quotes(),updatedAt:new Date(day).toISOString()};
  const ledger=windowLedger(pnlYear(2026,{1:8000}));
  const original=recordBefore();
  const addPending=prepareFuturesWindowAverage(original,{...original,positions:[{...holding.positions[0],settlementPrice:1020}]},q,day).next;
  const started=capture(original,saveWindow(addPending,325000,ledger,day,q),day,q);
  const track=(a,b)=>capture(a,trackFuturesWindowOpening(a,b,q,day),day,q);
  const setQty=(f,index,n)=>track(f,{...f,positions:f.positions.map((p,i)=>i===index?{...p,contracts:n}:p)});
  const avg=(f,index,n,time=day)=>capture(f,prepareFuturesWindowAverage(f,{...f,positions:f.positions.map((p,i)=>i===index?{...p,settlementPrice:n}:p)},q,time).next,time,q);
  const fresh={...started,positions:[...started.positions,{month:'202702',contracts:0,settlementPrice:1}]};
  for(const x of [setQty(avg(fresh,1,1020),1,1),avg(setQty(fresh,1,1),1,1020)]){
    assert.equal(actual(x,q,day),120000);assert.equal(x.baselinePnlWindow.adjustment,undefined);
  }
  const qtyRoundtrip=setQty(setQty(started,0,2),0,3);
  assert.equal(qtyRoundtrip.baselinePnlWindow.opening.lots['202701'][0],0);
  assert.equal(avg(qtyRoundtrip,0,1021).baselinePnlWindow.adjustment,undefined);
  const roll=track(started,{...started,positions:[{month:'202702',contracts:3,settlementPrice:1020}],rolls:[{from:'202701',to:'202702',contracts:3}]});
  assert.equal(avg(roll,0,1021).baselinePnlWindow.adjustment,undefined);
  const trade=track(started,{...started,rebuy:{cuts:[{month:'202701',contracts:1,price:1019}],stages:[{month:'202701',done:true,contracts:1,execPrice:1020}]}});
  assert.equal(trade.baselinePnlWindow.opening.lots['202701'][0],0,'같은 수량의 손절·재매수도 그대로 이어진 월물이 아니다');
  assert.equal(avg(started,0,1021,after).baselinePnlWindow.adjustment,undefined,'다음 날의 평균가에는 전월 보정을 적용하지 않는다');
  assert.equal(avg(started,0,1021,after).baselinePnlWindow.opening.lots['202701'][1],0,'다음 날 보정 대기도 만들지 않는다');
  externalData.planner({plans:[],futures:roll});
});

test('그다음 월 첫 저장에서는 이전 월 확정 표식·자격과 새 월 후보를 섞지 않는다',()=>{
  const jan=at('2027-01-01T04:00:00Z'),feb=at('2027-02-01T04:00:00Z');
  const q={...quotes(),updatedAt:new Date(jan).toISOString()},ledger=windowLedger(pnlYear(2026,{1:8000,2:3000}));
  const base=recordBefore(),prior=saveWindow(base,25000,ledger,jan,q);
  assert.equal(prior.baselinePnlWindow.preserveMonth,true);
  const active={...prior,positions:[{month:'202702',contracts:2,settlementPrice:1020}]};
  const average=prepareFuturesWindowAverage(active,{...active,positions:[{...active.positions[0],settlementPrice:1021}]},null,feb).next;
  const quantity=trackFuturesWindowOpening(active,{...active,positions:[{...active.positions[0],contracts:1}]},null,feb);
  assert.equal(average.baselinePnlWindow.preserveMonth,undefined);
  assert.equal(quantity.baselinePnlWindow.preserveMonth,undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(average.baselinePnlWindow.opening)),{month:'2027-02',lots:{'202702':[2,-20000]}});
  assert.deepEqual(JSON.parse(JSON.stringify(quantity.baselinePnlWindow.opening)),{month:'2027-02',lots:{'202702':[0,0]}});
  for(const f of [average,quantity])externalData.planner({plans:[],futures:f});
});

test('월초 체결 근거는 월물별이고 계획 보관·빈 회차·기록 순서에는 영향받지 않는다',()=>{
  const day=at('2027-01-01T04:00:00Z'),q={...quotes(),updatedAt:new Date(day).toISOString()};
  const purchase={completed:true,price:1010,executionPrice:1010,month:'202702',mergedMonth:'202701'};
  const independent={...purchase,executionPrice:1012,mergedMonth:'202702'};
  const a={month:'202701',contracts:1,settlementPrice:1010},b={month:'202702',contracts:1,settlementPrice:1011};
  const f={...recordBefore(),positions:[...holding.positions,{month:b.month,contracts:2,settlementPrice:1011}],
    levels:[{tranches:[independent,purchase]}],rebuy:{cuts:[null,{...b,price:1009,contracts:2,legs:[a,b]}],
      stages:[{buys:[null,{month:b.month,contracts:1,price:1010}]}]}};
  const track=(x,y)=>trackFuturesWindowOpening(x,y,q,day);
  const lots=x=>structuredClone(x.baselinePnlWindow.opening?.lots);
  const archive={...f,levels:[],buyPlanArchive:[{rounds:[{mergedMonth:a.month,executionPrice:1010},{mergedMonth:b.month,executionPrice:1012}]}]};
  assert.equal(track(f,archive),archive,'보관은 체결 이동이 아니라 같은 보유 기록의 재배치');
  const sorted={...f,levels:[{tranches:[{...purchase,month:'202703',price:900},independent]}],
    rebuy:{...f.rebuy,cuts:[{...f.rebuy.cuts[1],legs:[b,a]},null]}};
  assert.equal(track(f,sorted),sorted,'회차 순서·시세 계획가·선택 월물은 실제 편입 체결 근거가 아니다');
  const first=track(f,{...f,levels:[{tranches:[{...purchase,executionPrice:1013},independent]}]});
  assert.deepEqual(lots(first),{'202701':[0,0],'202702':[2,0]},'선택 월물이 아닌 편입 월물만 해제');
  const mixed=track(f,{...f,levels:[{tranches:[{...purchase,executionPrice:1013},independent]}],
    positions:[f.positions[0],{...f.positions[1],contracts:1}]});
  assert.deepEqual(lots(mixed),{'202701':[0,0],'202702':[0,0]},'다른 월물의 수량 변경이 있어도 체결가 정정 월물을 누락하지 않는다');
  const split=track(f,{...f,rebuy:{...f.rebuy,cuts:[null,{...f.rebuy.cuts[1],settlementPrice:1012,legs:[{...a,settlementPrice:1013},b]}]}});
  assert.deepEqual(lots(split),{'202701':[0,0],'202702':[2,0]},'다중 월물 손절은 합산 평균 대신 해당 leg로 판정');
  const rebuy=track(f,{...f,rebuy:{...f.rebuy,stages:[{buys:[null,{month:b.month,contracts:1,price:1016}]}]}});
  assert.deepEqual(lots(rebuy),{'202701':[3,0],'202702':[0,0]},'재매수 가격 정정도 실제 월물만 해제');
  const pending={...f,baselinePnlWindow:{...f.baselinePnlWindow,opening:{month:'2027-01',lots:{'202701':[3,-30000],'202702':[2,-20000]}}}};
  assert.deepEqual(lots(track(pending,{...pending,levels:first.levels})),{'202701':[0,-30000],'202702':[2,-20000]},
    '체결가 정정은 앞서 직접 입력한 평균가 보정분까지 지우지 않는다');
  const unlinked={...f,levels:[{tranches:[purchase,independent,{completed:true,month:b.month,executionPrice:1010}]}]};
  assert.equal(track(f,unlinked),unlinked,'미편입 옛 체결은 독립 보유의 근거가 아니다');
});

test('월초 보유 0계약은 첫 실질 보유 변경 직전에 빈 후보로 확정하고 저장·읽기 뒤에도 보존한다',()=>{
  const day=at('2027-01-01T04:00:00Z'),q={...quotes(),updatedAt:new Date(day).toISOString()};
  const ledger=windowLedger(pnlYear(2026,{1:8000}));
  const before=seed({...recordBefore(),positions:[]});
  const placeholder={...before,positions:[{month:'202702',contracts:0,settlementPrice:1}]};
  assert.equal(trackFuturesWindowOpening(before,placeholder,q,day),placeholder,'0계약 행만 저장하면 새 근거를 기록하지 않는다');
  const newPosition={...placeholder,positions:[{...placeholder.positions[0],contracts:1}]};
  const initialized=trackFuturesWindowOpening(placeholder,newPosition,q,day);
  assert.deepEqual(structuredClone(initialized.baselinePnlWindow.opening),{month:'2027-01',lots:{}});
  assert.equal(initialized.baselinePnlWindow.preserveMonth,undefined,'후보 확정은 아직 #fpnl 월초 보정 반영이 아니다');
  const disk=JSON.parse(JSON.stringify(capture(placeholder,initialized,day,q)));
  externalData.planner({plans:[],futures:disk});
  const edit={...disk,positions:[{...disk.positions[0],settlementPrice:1020}]};
  const average=prepareFuturesWindowAverage(disk,edit,q,day);
  assert.equal(average.next,edit,'다시 읽어도 신규 월물의 평균가를 정산 보정에 넣지 않는다');
  const result=saveWindow(capture(disk,average.next,day,q),25000,ledger,day,q);
  assert.equal(result.baselinePnlWindow.adjustment,undefined);
  assert.deepEqual(structuredClone(result.baselinePnlWindow.opening.lots),{});
  assert.equal(actual(result,q,day),30000);

  const unproven=trackFuturesWindowOpening(placeholder,newPosition,null,at('2026-12-31T14:59:59Z'));
  assert.equal(unproven,newPosition,'KST 월초 전에 기준 후보를 새로 기록하지 않는다');
});

test('48번 #fpnl 저장: 36개월을 넘겨도 빠진 달 전체를 이월하고 최근 근거만 보관한다',()=>{
  const ledger=windowLedger(...Array.from({length:5},(_,y)=>pnlYear(2026+y,
    Object.fromEntries(Array.from({length:12},(_,m)=>[m+1,(y*12+m+1)*(m%2?-7:11)])))));
  let f=holding,carry=0;
  const evidence=[];
  for(let i=0;i<48;i++){
    const date=Date.UTC(2026,11+i,15),amount=50000-i*100;
    if(i){
      const fallen=new Date(Date.UTC(2026,i-1,1)).toISOString().slice(0,7);
      const value=i*((i-1)%12%2?-7:11);
      carry+=value;evidence.push([fallen,value]);
    }
    f=saveWindow(JSON.parse(JSON.stringify(f)),amount,ledger,date,null);
    assert.equal(f.baselinePnlWindow.carry,carry,`저장 #${i+1}`);
    assert.deepEqual(Object.entries(f.baselinePnlWindow.months??{}),evidence.slice(-36));
    assert.equal(f.baselinePnl,amount+carry);
  }
});

const lateWindowFixture=(lastDay='2027-04-30')=>{
  const time=at('2027-05-03T04:00:00Z');
  const q={updatedAt:new Date(time).toISOString(),
    futures:{'202706':{kind:'달러선물',asOf:'2027-05-03',close:1023,ma:{}}},
    usdFuturesCalendar:{days:{'2027-04-30':true,'2027-05-03':true}},
    usdFuturesSettlements:{[lastDay]:{'202706':1020}}};
  const before={...saveWindow({...holding,positions:[{month:'202706',contracts:3,settlementPrice:1020}]},
    1000,null,at('2027-04-30T04:00:00Z'),null),marginRateRecord:[5,'2027-04-30T04:00:00.000Z']};
  before.monthPnlCheck={month:'2027-04',raw:raw(before)};
  return {time,q,before,ledger:windowLedger(pnlYear(2026,{5:100}))};
};
test('월초 첫 거래일이 3일: 지난달 정산차금과 같은 날 재입력은 5월 손익에서 제외한다',()=>{
  const {time,q,before,ledger}=lateWindowFixture();
  const first=capture(before,saveWindow(before,1200,ledger,time,q),time,q);
  assert.equal(first.baselinePnl,1300);
  assert.equal(first.baselinePnlWindow.adjustment,300);
  assert.equal(actual(first,q,time),90000);
  const again=capture(first,saveWindow(first,1250,ledger,time,q),time,q);
  assert.equal(again.baselinePnlWindow.adjustment,350);
  assert.equal(actual(again,q,time),90000);
  const later=at('2027-05-04T04:00:00Z');
  const next=capture(again,saveWindow(again,1270,ledger,later,q),later,q);
  assert.equal(actual(next,q,later),90020,'월 안의 증가는 보정하지 않는다');
});

test('월초 거래가 지난 뒤: 원장 12개월이 대조될 때만 전월 몫을 분리한다',()=>{
  const {q,before,ledger}=lateWindowFixture();
  const time=at('2027-05-05T04:00:00Z');
  const complete=windowLedger(pnlYear(2026,{5:100,6:0,7:0,8:0,9:0,10:0,11:0,12:0}),
    pnlYear(2027,{1:0,2:0,3:0,4:1200}));
  const proved=capture(before,saveWindow(before,1250,complete,time,q),time,q);
  assert.equal(actual(proved,q,time),90050,'전월 마감 합계 1300, 직전 입력 1000, 당월 50');
  assert.equal(proved.baselinePnlWindow.adjustment,300);
  const unknown=capture(before,saveWindow(before,1250,ledger,time,q),time,q);
  assert.equal(unknown.baselinePnl,1350);
  assert.equal(profit(unknown,q,time).profit,undefined);
  assert.equal(profit(unknown,q,time).reason,'월 경계 정산손익 확인 필요');
  const reread=JSON.parse(JSON.stringify(unknown));
  const next=saveWindow(reread,1260,complete,time,q);
  assert.equal(next.baselinePnlWindow.unresolvedMonth,'2027-05');
  assert.equal(profit(next,q,time).profit,undefined,'근거를 잃은 뒤에는 같은 달 재저장으로 숫자를 추측하지 않는다');
});

test('월초 늦은 입력의 이월 원장 정정과 전월 정산차금을 중복 보정하지 않는다',()=>{
  const {time,q,before}=lateWindowFixture();
  const old={...before,baselinePnl:1025,baselinePnlWindow:{...before.baselinePnlWindow,carry:25,months:{'2026-04':25}}};
  old.monthPnlCheck={month:'2027-04',raw:raw(old)};
  const ledger=windowLedger(pnlYear(2026,{4:45,5:100}));
  const next=saveWindow(old,1200,ledger,time,q);
  assert.equal(next.baselinePnlWindow.adjustment,320,'원장 정정 20 + 지난달 정산 300');
  assert.equal(actual(next,q,time),90000);
});
test('불확실성 표식은 해당 조회 기준 달에만 유효하며 월초 예비 입력으로 덮지 않는다',()=>{
  const {time,q,before,ledger}=lateWindowFixture();
  const noCalendar={...q,usdFuturesCalendar:null};
  const unknown=capture(before,saveWindow(before,1200,ledger,time,noCalendar),time,noCalendar);
  assert.equal(unknown.baselinePnlWindow.unresolvedMonth,'2027-05');
  const afternoon=at('2027-05-03T08:00:00Z'),manualPrices={...q,usdFuturesSettlements:{}};
  const {unresolvedMonth,...window}=unknown.baselinePnlWindow;
  assert.equal(manual({...unknown,baselinePnlWindow:window},manualPrices,afternoon).length,1);
  assert.equal(manual(unknown,manualPrices,afternoon).length,0);
  for(const value of ['2027-04','2027-06',null,202705]){
    const other={...unknown,baselinePnlWindow:{...unknown.baselinePnlWindow,unresolvedMonth:value}};
    assert.throws(()=>externalData.planner({plans:[],futures:other}),/baselinePnlWindow/);
  }
  const june=at('2027-06-01T03:00:00Z');
  const next=saveWindow(unknown,1200,windowLedger(pnlYear(2026,{5:100,6:0})),june,null);
  assert.equal(next.baselinePnlWindow.unresolvedMonth,undefined);
});

test('이미 1일에 전월 마지막 날까지 입력했으면 다음 입력에서 불필요하게 다시 대조하지 않는다',()=>{
  const {q,before,ledger}=lateWindowFixture();
  const first=at('2027-05-01T04:00:00Z'),time=at('2027-05-05T04:00:00Z');
  const firstQuotes={...q,updatedAt:new Date(first).toISOString()};
  const opening=capture(before,saveWindow(before,1200,ledger,first,firstQuotes),first,firstQuotes);
  const unknownCalendar={...q,usdFuturesCalendar:null};
  const next=saveWindow(opening,1250,ledger,time,unknownCalendar);
  assert.equal(next.baselinePnlWindow.unresolvedMonth,undefined);
  assert.equal(next.baselinePnlWindow.adjustment,300);
});

test('같은 날 달력이 빠져도 이미 확인한 월초 범위에서 재입력하고 복구 뒤 손익을 유지한다',()=>{
  const {time,q,before,ledger}=lateWindowFixture();
  const first=capture(before,saveWindow(before,1200,ledger,time,q),time,q);
  const noCalendar={...q,usdFuturesCalendar:null};
  const reread=JSON.parse(JSON.stringify(first));
  const again=capture(reread,saveWindow(reread,1250,ledger,time,noCalendar),time,noCalendar);
  assert.equal(again.baselinePnl,1350);
  assert.equal(again.baselinePnlWindow.adjustment,350);
  assert.equal(actual(again,q,time),90000);
  assert.equal(again.baselinePnlWindow.unresolvedMonth,undefined);
});

test('한 달 이상 입력을 건너뛰어도 당월 거래 전 정산은 당월 손익에서 제외한다',()=>{
  const {time,q,before}=lateWindowFixture();
  const march=saveWindow({...before,baselinePnlWindow:undefined},1000,null,at('2027-03-31T04:00:00Z'),null);
  march.monthPnlCheck={month:'2027-03',raw:raw(march)};
  const ledger=windowLedger(pnlYear(2026,{4:100,5:200}));
  const next=capture(march,saveWindow(march,1100,ledger,time,q),time,q);
  assert.equal(next.baselinePnl,1400);
  assert.equal(next.baselinePnlWindow.adjustment,400);
  assert.equal(actual(next,q,time),90000);
  const unknown=capture(march,saveWindow(march,1100,ledger,time,{...q,usdFuturesCalendar:null}),time,q);
  assert.equal(unknown.baselinePnl,1400);
  assert.equal(profit(unknown,q,time).reason,'월 경계 정산손익 확인 필요');
});

test('재입력 근거는 같은 기준일에만 쓰며 새 개장 증거·분쟁·보유 변경으로 확정할 수 없으면 제외한다',()=>{
  const {time,q,before,ledger}=lateWindowFixture();
  const first=capture(before,saveWindow(before,1200,ledger,time,q),time,q);
  assert.equal(first.baselinePnlWindow.beforeFirstSession.first,'2027-05-03');
  const after=at('2027-05-04T04:00:00Z');
  const normal=capture(first,saveWindow(first,1250,ledger,after,{...q,usdFuturesCalendar:null}),after,q);
  assert.equal(normal.baselinePnlWindow.adjustment,300);
  assert.equal(normal.baselinePnlWindow.beforeFirstSession?.through,'2027-05-02');
  assert.equal(actual(normal,q,after),90050);
  for(const [record,prices] of [
    [first,{...q,usdFuturesCalendar:{days:{'2027-05-02':true}}}],
    [first,{...q,usdFuturesCalendar:null,usdCalendarDisputedDays:['2027-05-02']}],
    [{...first,positions:[{...first.positions[0],settlementPrice:1021}]},{...q,usdFuturesCalendar:null}],
    [{...first,baselinePnl:first.baselinePnl-10},{...q,usdFuturesCalendar:null}]
  ]){
    const next=capture(record,saveWindow(record,1250,ledger,time,prices),time,prices);
    assert.equal(next.baselinePnl,1350);
    assert.equal(next.baselinePnlWindow.unresolvedMonth,'2027-05');
    assert.equal(next.baselinePnlWindow.beforeFirstSession,undefined);
    assert.equal(profit(next,q,time).reason,'월 경계 정산손익 확인 필요');
  }
  for(const edits of [{beforeFirstSession:false},{beforeFirstSession:"true"},{unresolvedMonth:"2027-05"},
    {preserveMonth:true},{opening:{month:"2027-06",lots:{}}}]){
    const bad={...first,baselinePnlWindow:{...first.baselinePnlWindow,...edits}};
    assert.throws(()=>externalData.planner({plans:[],futures:bad}),/baselinePnlWindow/);
  }
});

test('여러 달 뒤 새 달 거래분은 중간 달 원장까지 모두 확인할 때만 분리한다',()=>{
  const {q,before}=lateWindowFixture();
  const time=at('2027-05-05T04:00:00Z');
  const march=saveWindow({...before,baselinePnlWindow:undefined},1000,null,at('2027-03-31T04:00:00Z'),null);
  march.monthPnlCheck={month:'2027-03',raw:raw(march)};
  const ledger=windowLedger(pnlYear(2026,{4:100,5:200,6:0,7:0,8:0,9:0,10:0,11:0,12:0}),
    pnlYear(2027,{1:0,2:0,3:800,4:300}));
  const next=capture(march,saveWindow(march,1150,ledger,time,q),time,q);
  assert.equal(next.baselinePnl,1450);
  assert.equal(next.baselinePnlWindow.adjustment,400);
  assert.equal(actual(next,q,time),90050);
  delete ledger.years[1].months.at(-1).futures;
  const unknown=capture(march,saveWindow(march,1150,ledger,time,q),time,q);
  assert.equal(unknown.baselinePnl,1450);
  assert.equal(profit(unknown,q,time).reason,'월 경계 정산손익 확인 필요');
});

test('확인된 첫 거래일까지 날짜가 하루 지나고 달력이 빠져도 이전 달 몫을 유지한다',()=>{
  const {before,ledger,q}=lateWindowFixture();
  const scheduled={...q,usdFuturesCalendar:{days:{'2027-04-30':true,'2027-05-03':false,'2027-05-04':false,'2027-05-05':true}}};
  const day4=at('2027-05-04T04:00:00Z'),day5=at('2027-05-05T04:00:00Z');
  const first=capture(before,saveWindow(before,1200,ledger,day4,scheduled),day4,scheduled);
  const lost={...scheduled,usdFuturesCalendar:null};
  const second=capture(first,saveWindow(first,1250,ledger,day5,lost),day5,lost);
  assert.equal(second.baselinePnl,1350);
  assert.equal(second.baselinePnlWindow.adjustment,350);
  assert.equal(actual(second,scheduled,day5),90000);
});

test('이전 기준일까지의 개장 정정·분쟁은 입력 없이도, 기준일이 달라진 재입력에도 월 손익을 제외한다',()=>{
  const {before,ledger,q}=lateWindowFixture(),day4=at('2027-05-04T04:00:00Z'),day5=at('2027-05-05T04:00:00Z');
  const closed={...q,usdFuturesCalendar:{days:{'2027-04-30':true,'2027-05-03':false,'2027-05-04':true}}};
  const first=capture(before,saveWindow(before,1200,ledger,day4,closed),day4,closed);
  assert.equal(actual(first,closed,day4),90000);
  const afternoon=at('2027-05-05T08:00:00Z');
  const withoutSettlement={...closed,updatedAt:new Date(afternoon).toISOString(),usdFuturesSettlements:{}};
  assert.equal(manual(first,withoutSettlement,afternoon).length,1);
  for(const restored of [
    {...closed,usdFuturesCalendar:{days:{...closed.usdFuturesCalendar.days,'2027-05-03':true}}},
    {...closed,usdCalendarDisputedDays:['2027-05-03']}
  ]){
    assert.equal(profit(first,restored,day5).reason,'월 경계 정산손익 확인 필요','시세 갱신만으로 제외');
    assert.equal(manual(first,{...withoutSettlement,usdFuturesCalendar:restored.usdFuturesCalendar,
      usdCalendarDisputedDays:restored.usdCalendarDisputedDays},afternoon).length,0);
    const second=capture(first,saveWindow(first,1250,ledger,day5,restored),day5,restored);
    assert.equal(second.baselinePnl,1350);
    assert.equal(second.baselinePnlWindow.unresolvedMonth,'2027-05');
    assert.equal(profit(second,closed,day5).reason,'월 경계 정산손익 확인 필요');
  }
});

test('월중 정상 입력 뒤에도 이미 보정한 날짜만 달력 정정과 대조하고 옛 표식의 범위를 확대하지 않는다',()=>{
  const {before,ledger,q}=lateWindowFixture(),day4=at('2027-05-04T04:00:00Z'),day6=at('2027-05-06T04:00:00Z');
  const known={...q,usdFuturesCalendar:{days:{'2027-04-30':true,'2027-05-03':false,'2027-05-04':true}}};
  const first=capture(before,saveWindow(before,1200,ledger,day4,known),day4,known);
  const normal=capture(first,saveWindow(first,1250,ledger,day6,known),day6,known);
  assert.equal(normal.baselinePnl,1350);
  assert.equal(normal.baselinePnlWindow.adjustment,300);
  assert.equal(normal.baselinePnlWindow.beforeFirstSession?.through,'2027-05-03');
  assert.equal(actual(normal,known,day6),90050);
  const disputed={...known,usdCalendarDisputedDays:['2027-05-03']};
  assert.equal(profit(normal,disputed,day6).reason,'월 경계 정산손익 확인 필요');
  const anotherOpening={...known,usdFuturesCalendar:{days:{...known.usdFuturesCalendar.days,'2027-05-05':true}},
    usdCalendarDisputedDays:['2027-05-04']};
  assert.equal(actual(normal,anotherOpening,day6),90050,'저장 기준일까지 다른 개장이 확인되면 귀속이 유지된다');
  const legacy={...first,baselinePnlWindow:{...first.baselinePnlWindow,beforeFirstSession:true}};
  externalData.planner({plans:[],futures:legacy});
  const lost={...known,usdFuturesCalendar:null};
  const unknown=saveWindow(legacy,1250,ledger,day6,lost);
  assert.equal(unknown.baselinePnl,1350);
  assert.equal(unknown.baselinePnlWindow.unresolvedMonth,'2027-05');
  for(const beforeFirstSession of [
    {through:'2027-05-07',first:'2027-05-08'},
    {through:'2027-05-03',first:'2027-05-03'},
    {through:'2027-05-03',first:'2027-06-01'},
    {through:'2027-04-30',first:'2027-05-04'},
    {through:'2027-05-03',extra:true},{first:'2027-05-04'},null
  ]){
    const bad={...normal,baselinePnlWindow:{...normal.baselinePnlWindow,beforeFirstSession}};
    assert.throws(()=>externalData.planner({plans:[],futures:bad}),/baselinePnlWindow/);
  }
});

const disputeFirstFixture=()=>{
  const {before,ledger,q}=lateWindowFixture();
  const d4=at('2027-05-04T04:00:00Z'),d5=at('2027-05-05T04:00:00Z'),d6=at('2027-05-06T04:00:00Z');
  const initial={...q,updatedAt:new Date(d4).toISOString(),
    usdFuturesCalendar:{days:{'2027-04-30':true,'2027-05-03':false,'2027-05-04':false,'2027-05-05':true}}};
  const first=capture(before,saveWindow(before,1200,ledger,d4,initial),d4,initial);
  const update=(previous,days,now,disputed=[])=>{
    const updatedAt=new Date(now).toISOString();
    return {...previous,updatedAt,...futuresCalendarSnapshot({days},previous.usdFuturesCalendar,updatedAt,disputed,null,previous)};
  };
  const disputed=update(initial,{'2027-05-06':true},d6,['2027-05-05']);
  const resolved=update(disputed,{'2027-05-05':false,'2027-05-06':true},d6+60e3);
  return {d4,d5,d6,first,initial,disputed,resolved,ledger,update};
};
test('첫 거래일 자체가 분쟁 중이면 기존 보정은 유지하고 그 날짜를 포함한 새 입력만 확정하지 않는다',()=>{
  const {d6,first,disputed,resolved,ledger}=disputeFirstFixture();
  assert.equal(disputed.usdFuturesCalendar.days['2027-05-05'],undefined);
  assert.ok(disputed.usdCalendarDisputedDays.includes('2027-05-05'));
  assert.equal(first.baselinePnlWindow.beforeFirstSession.through,'2027-05-03');
  assert.equal(first.baselinePnlWindow.beforeFirstSession.first,'2027-05-05');
  assert.equal(actual(first,disputed,d6),90000,'5/3까지의 과거 보정은 5/5 분쟁에 영향받지 않는다');
  const uncertain=capture(first,saveWindow(first,1250,ledger,d6,disputed),d6,disputed);
  assert.equal(uncertain.baselinePnl,1350);
  assert.equal(uncertain.baselinePnlWindow.adjustment,300);
  assert.equal(uncertain.baselinePnlWindow.unresolvedMonth,'2027-05');
  assert.equal(profit(uncertain,resolved,d6).reason,'월 경계 정산손익 확인 필요','해소된 달력으로 섞인 금액을 소급 추측하지 않는다');
  const direct=saveWindow(first,1250,ledger,d6,resolved);
  assert.equal(direct.baselinePnlWindow.adjustment,350);
  assert.equal(actual(direct,resolved,d6),90000);
});

test('신규 귀속은 첫 거래일의 단순 누락·명시 휴장·분쟁을 구분하고 이미 확인한 휴장 범위만 재사용한다',()=>{
  const {d5,d6,first,initial,disputed,ledger,update}=disputeFirstFixture();
  const partial={...initial,updatedAt:new Date(d6).toISOString(),usdFuturesCalendar:{days:{'2027-04-30':true,'2027-05-04':false}}};
  const ordinary=capture(first,saveWindow(first,1250,ledger,d6,partial),d6,partial);
  assert.equal(ordinary.baselinePnlWindow.adjustment,300,'단순 누락은 확인한 5/5 개장을 지우지 않는다');
  assert.equal(ordinary.baselinePnlWindow.beforeFirstSession.first,'2027-05-05');
  assert.equal(actual(ordinary,partial,d6),90050);

  const earlyDispute=update(initial,{},d5,['2027-05-05']);
  const early=saveWindow(first,1250,ledger,d5,earlyDispute);
  assert.equal(early.baselinePnlWindow.adjustment,350,'기준일 뒤 분쟁은 과거 휴장 범위의 귀속을 방해하지 않는다');
  assert.equal(early.baselinePnlWindow.beforeFirstSession?.through,'2027-05-04');
  assert.equal(early.baselinePnlWindow.beforeFirstSession?.first,undefined,'분쟁 중인 첫 거래일을 새 근거로 남기지 않는다');
  const laterUnknown=saveWindow(early,1300,ledger,d6,{...partial,usdFuturesCalendar:null});
  assert.equal(laterUnknown.baselinePnl,1400);
  assert.equal(laterUnknown.baselinePnlWindow.unresolvedMonth,'2027-05');

  const closedWithoutFirst=update(initial,{'2027-05-05':false},d6);
  const closed=saveWindow(first,1250,ledger,d6,closedWithoutFirst);
  assert.equal(closed.baselinePnlWindow.adjustment,350,'5/5 휴장 정정은 이전의 5/5 개장보다 우선한다');
  assert.equal(closed.baselinePnlWindow.beforeFirstSession?.first,undefined,'나중 첫 거래일을 만들어내지 않는다');
  assert.equal(actual(closed,closedWithoutFirst,d6),90000);
  const stale=update(disputed,{'2027-05-05':false},d6-1);
  assert.ok(stale.usdCalendarDisputedDays.includes('2027-05-05'));
  assert.equal(saveWindow(first,1250,ledger,d6,stale).baselinePnlWindow.unresolvedMonth,'2027-05');
  const confirmedOther=update(initial,{'2027-05-06':true},d6,['2027-05-06']);
  assert.equal(saveWindow(first,1250,ledger,d6,confirmedOther).baselinePnlWindow.adjustment,300);
  assert.equal(saveWindow(first,1250,ledger,d6,confirmedOther).baselinePnlWindow.unresolvedMonth,undefined,'이미 확인된 개장이 있으면 그 뒤 분쟁은 무관하다');
});

test('저장한 당월 귀속은 입력 없이도 해당 기준일까지의 개장 근거가 사라지면 제외한다',()=>{
  const {d6,first,initial,disputed,resolved,ledger,update}=disputeFirstFixture();
  const saved=capture(first,saveWindow(first,1250,ledger,d6,initial),d6,initial);
  assert.equal(saved.baselinePnl,1350);
  assert.equal(saved.baselinePnlWindow.adjustment,300);
  assert.equal(actual(saved,initial,d6),90050);
  const bytes=JSON.stringify(saved);
  for(const prices of [disputed,resolved]){
    assert.equal(profit(saved,prices,d6).reason,'월 경계 정산손익 확인 필요');
    assert.equal(JSON.stringify(saved),bytes,'시세 갱신에서 플래너 기록은 변경하지 않는다');
  }
  const partial={...initial,usdFuturesCalendar:{days:{'2027-04-30':true,'2027-05-04':false}}};
  assert.equal(actual(saved,partial,d6),90050,'단순 누락은 저장한 개장 기록을 지우지 않는다');
  const unrelated=update(initial,{},d6,['2027-05-06']);
  assert.equal(actual(saved,unrelated,d6),90050,'저장 기준일 이후 분쟁은 기존 당월 귀속에 무관하다');
  const next=capture(saved,saveWindow(saved,1300,ledger,d6,resolved),d6,resolved);
  assert.equal(next.baselinePnl,1400);
  assert.equal(next.baselinePnlWindow.unresolvedMonth,'2027-05','확인할 수 없는 상태에서 다시 입력해도 월별 숫자를 추정하지 않는다');
  const restored=update(disputed,{'2027-05-05':true},d6+60e3);
  assert.equal(actual(saved,restored,d6),90050,'같은 기준일까지 개장이 복구되면 월간 손익도 복구');
  assert.equal(profit(next,restored,d6).reason,'월 경계 정산손익 확인 필요','새 원값을 섞어 저장한 뒤에는 복구된 달력만으로 역추정하지 않는다');
  const direct=saveWindow(first,1250,ledger,d6,resolved);
  assert.equal(direct.baselinePnlWindow.adjustment,350);
  assert.equal(actual(direct,resolved,d6),90000);
});

test('여러 차례 당월 입력 뒤 달력 정정은 최초 귀속 날짜를 나중 개장으로 대체할 수 없다',()=>{
  const {d6,first,initial,resolved,ledger,update}=disputeFirstFixture();
  const d7=at('2027-05-07T04:00:00Z');
  const twoOpen=update(initial,{'2027-05-06':true},d6);
  const second=capture(first,saveWindow(first,1250,ledger,d6,twoOpen),d6,twoOpen);
  const third=capture(second,saveWindow(second,1300,ledger,d7,twoOpen),d7,twoOpen);
  const disputed=update(twoOpen,{},d7,['2027-05-05']);
  const closed=update(disputed,{'2027-05-05':false},d7+1000);
  assert.equal(third.baselinePnl,1400);
  assert.equal(actual(third,twoOpen,d7),90100);
  for(const prices of [disputed,closed]){
    assert.equal(profit(third,prices,d7).reason,'월 경계 정산손익 확인 필요');
  }
  assert.equal(third.baselinePnlWindow.beforeFirstSession.attributedThrough,'2027-05-05');
  assert.equal(third.baselinePnlWindow.asOf,'2027-05-06');
  const correctedSecond=capture(first,saveWindow(first,1250,ledger,d6,resolved),d6,resolved);
  const correctedThird=capture(correctedSecond,saveWindow(correctedSecond,1300,ledger,d7,closed),d7,closed);
  assert.equal(correctedThird.baselinePnl,1400);
  assert.equal(correctedThird.baselinePnlWindow.adjustment,350);
  assert.equal(actual(correctedThird,closed,d7),90050);
});

test('유효한 대체 개장이 있을 때는 저장된 당월 귀속과 같은 기준일 재입력이 일치한다',()=>{
  const {first,initial,ledger,update}=disputeFirstFixture(),d7=at('2027-05-07T04:00:00Z');
  const twoOpen=update(initial,{'2027-05-06':true},d7);
  const previous=capture(first,saveWindow(first,1250,ledger,d7,twoOpen),d7,twoOpen);
  const disputed=update(twoOpen,{},d7,['2027-05-05']);
  assert.equal(actual(previous,disputed,d7),90050);
  const next=capture(previous,saveWindow(previous,1300,ledger,d7,disputed),d7,disputed);
  assert.equal(next.baselinePnl,1400);
  assert.equal(next.baselinePnlWindow.adjustment,300);
  assert.equal(next.baselinePnlWindow.unresolvedMonth,undefined);
  assert.equal(actual(next,disputed,d7),90100);
  const closed=update(disputed,{'2027-05-05':false},d7+1000);
  assert.equal(actual(next,closed,d7),90100);
});

test('귀속 기준일은 반복 입력에서 움직이지 않고 형식 또는 인과관계가 맞지 않는 날짜는 검증에서 거부한다',()=>{
  const {first,initial,ledger,update}=disputeFirstFixture(),d7=at('2027-05-07T04:00:00Z');
  const q=update(initial,{'2027-05-06':true},d7);
  let next=capture(first,saveWindow(first,1250,ledger,d7,q),d7,q);
  assert.equal(next.baselinePnlWindow.beforeFirstSession.attributedThrough,'2027-05-06');
  for(const [i,amount] of [1300,1350,1400].entries()){
    const clock=d7+(i+1)*864e5;
    const reread=JSON.parse(JSON.stringify(next));
    next=capture(reread,saveWindow(reread,amount,ledger,clock,q),clock,q);
    assert.equal(next.baselinePnlWindow.beforeFirstSession.attributedThrough,'2027-05-06');
    assert.equal(next.baselinePnl,amount+100);
  }
  const legacy=JSON.parse(JSON.stringify(next));
  delete legacy.baselinePnlWindow.beforeFirstSession.attributedThrough;
  externalData.planner({plans:[],futures:legacy});
  const historical=JSON.stringify(legacy);
  assert.equal(actual(legacy,q,d7),90200);
  assert.equal(JSON.stringify(legacy),historical,'읽기·검증에서 옛 기록을 변경하지 않는다');
  const lostOpening=update(q,{},d7,['2027-05-05']);
  assert.equal(profit(legacy,lostOpening,d7).reason,'월 경계 정산손익 확인 필요','옛 기록의 상한을 최신 입력일로 추정하지 않는다');
  for(const dates of [{attributedThrough:'2027-05-04'},{attributedThrough:'2027-05-11'},
    {attributedThrough:'2027-06-06'},{attributedThrough:null},{first:undefined}]){
    const bad=structuredClone(next);Object.assign(bad.baselinePnlWindow.beforeFirstSession,dates);
    assert.throws(()=>externalData.planner({plans:[],futures:bad}),/baselinePnlWindow/);
  }
});
