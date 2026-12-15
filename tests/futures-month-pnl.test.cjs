// 월초 설정·계산·검증은 실제 앱 함수에 합성 기록과 시세만 넣는다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=['ma-ladder','prices','data-validation','assets-calc','futures-holdings'].map(n=>fs.readFileSync(`${__dirname}/../js/${n}.js`,'utf8')).join('\n;\n');
const {futuresSummary,futuresPnlRaw:raw,futuresPnlCapture:capture,futuresMarginContribution:profit,
  futuresPnlAtStart:start,futuresPnlManualMonths:manual,setFuturesPnlManual:input,prepareFuturesWindow:windowInput,futuresWindowRange,futuresWindowEstimate,externalData}=vm.runInNewContext(source+
  '\n;({futuresSummary,futuresPnlRaw,futuresPnlCapture,futuresMarginContribution,futuresPnlAtStart,futuresPnlManualMonths,setFuturesPnlManual,prepareFuturesWindow,futuresWindowRange,futuresWindowEstimate,externalData})');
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
const saveWindow=(f,origin,amount,ledger,n=now,position=f.positions,prices=quotes())=>{
  const result=windowInput(f,{origin,amount,positions:position},ledger,prices,n);
  assert.ok(result.next,JSON.stringify(result));
  externalData.planner({plans:[],futures:result.next});
  return result.next;
};
test('최근 12개월 이동: 빠진 달을 한 번만 더해 총손익과 실제 자산 배분 이번 달 손익 유지',()=>{
  const origin='2026-01',records=windowLedger(pnlYear(2026,{1:8000}));
  const old=saveWindow(holding,origin,33000,records,at('2026-12-31T03:00:00Z'));
  const before=seed(old),next=saveWindow(before,origin,25000,records);
  assert.equal(next.baselinePnl,33000);
  assert.equal(next.baselinePnlWindow.carry,8000);
  assert.equal(next.baselinePnlWindow.start,'2026-02');
  assert.equal(next.baselinePnlWindow.asOf,'2027-01-03');
  assert.equal(Object.hasOwn(next.baselinePnlWindow,'adjustment'),false);
  assert.equal(futuresSummary(next,1023).current,futuresSummary(before,1023).current);
  assert.equal(actual(next),90000);assert.equal(actual(next),actual(before));
  assert.equal(raw(next).baselinePnl,33000);
  assert.equal(capture(before,next,now,quotes()),next,'월초 원값을 불필요하게 새로 기록하지 않는다');
  assert.equal(saveWindow(next,origin,25000,records).baselinePnl,33000,'같은 기간 재저장에서 이중 이월하지 않는다');
});
test('여러 달 건너뜀과 12개월 넘는 공백: 빈칸만 묻고 0·음수 인정, 연도 금액과 이전 매매 제외',()=>{
  const records=windowLedger(pnlYear(2025,{12:10000}),pnlYear(2026,{1:999,2:222},{futures:0}));
  const origin='2026-02',clock=at('2028-04-05T04:00:00Z');
  const first=windowInput(holding,{origin,amount:1000},records,quotes(),clock);
  assert.equal(first.missing[0],'2026-02');assert.equal(first.missing.at(-1),'2027-04');
  assert.equal(first.missing.length,15);
  const manual=Object.fromEntries(first.missing.map((m,i)=>[m,i===0?-15:0]));
  const result=windowInput(holding,{origin,amount:1000,manual},records,quotes(),clock);
  assert.equal(result.next.baselinePnl,985);assert.equal(result.next.baselinePnlWindow.months['2026-03'].amount,0);
  assert.equal(result.next.baselinePnlWindow.months['2026-02'].source,'manual');
  externalData.planner({plans:[],futures:result.next});
  const before=JSON.stringify(records);
  const next=saveWindow(result.next,origin,1000,records,clock);
  assert.equal(next.baselinePnl,985);assert.equal(JSON.stringify(records),before);
  const normal=windowLedger(pnlYear(2027,{1:0,2:111,3:null}));
  assert.equal(futuresWindowEstimate(normal,{start:'2027-01',month:'2027-03'},121),10);
  assert.equal(futuresWindowEstimate(normal,{start:'2027-01',month:'2027-04'},121),null);
  const capStart=windowInput(holding,{origin:'2021-01',amount:0},null,quotes(),clock);
  const sum=capStart.missing.length;
  const cap=windowInput(holding,{origin:'2021-01',amount:0,manual:Object.fromEntries(capStart.missing.map(m=>[m,1]))},null,quotes(),clock).next;
  assert.equal(cap.baselinePnl,sum);assert.equal(Object.keys(cap.baselinePnlWindow.months).length,36);
  externalData.planner({plans:[],futures:cap});
  assert.equal(saveWindow(cap,'2021-01',0,null,clock).baselinePnl,sum);
});
test('빠진 달 정정과 매매 시작 달 변경은 총손익만 반영하고 월초 분쟁이나 당월 손익을 만들지 않는다',()=>{
  const origin='2026-01',ledger1=windowLedger(pnlYear(2026,{1:8000}));
  const saved=seed(saveWindow(holding,origin,25000,ledger1));
  const corrected=saveWindow(saved,origin,25000,windowLedger(pnlYear(2026,{1:14000})));
  assert.equal(corrected.baselinePnl,39000);
  assert.equal(corrected.baselinePnlWindow.adjustment,6000);
  assert.equal(actual(corrected),actual(saved));
  assert.equal(capture(saved,corrected,now,quotes()),corrected);
  const newOrigin=saveWindow(corrected,'2026-03',12000,null);
  assert.equal(newOrigin.baselinePnl,12000);assert.equal(newOrigin.baselinePnlWindow.carry,0);
  assert.equal(Object.hasOwn(newOrigin.baselinePnlWindow,'months'),false);
  assert.equal(raw(newOrigin).baselinePnl,33000);
  assert.equal(actual(newOrigin),actual(saved));
});
test('월초 지난달 기준일: 같은 월초 정산가로 평가하고 다음달 기준을 바꾸지 않는다',()=>{
  const afterKstMidnight=at('2026-12-31T15:01:00Z'),origin='2026-03',before=seed(holding);
  const next=saveWindow(before,origin,333000,null,afterKstMidnight,[{...holding.positions[0],settlementPrice:1020}]);
  assert.equal(next.baselinePnlWindow.asOf,'2026-12-31');
  assert.equal(next.baselinePnlWindow.adjustment,undefined,'정산총액과 단순평균가가 정확히 맞으면 보정할 차이가 없다');
  const amended=saveWindow(before,origin,339000,null,afterKstMidnight,[{...holding.positions[0],settlementPrice:1020}]);
  assert.equal(amended.baselinePnlWindow.adjustment,6000);
  const recorded=capture(before,amended,now,quotes());
  assert.equal(actual(recorded),actual(before));
  const waiting=windowInput(before,{origin,amount:339000,positions:[{...holding.positions[0],settlementPrice:1020}]},null,null,afterKstMidnight);
  assert.equal(waiting.error,'월초 정산가 대기');
  assert.equal(futuresWindowRange('2026-01',at('2026-12-31T14:59:59Z')).start,'2026-01');
  assert.equal(futuresWindowRange('2026-01',afterKstMidnight).start,'2026-02');
});
test('보정값 없는 옛 기록의 월초 원값 JSON은 변화 없고 새 창 잘못된 입력은 저장·복원에서 거절',()=>{
  assert.equal(JSON.stringify(raw(holding)),JSON.stringify({baselinePnl:33000,lots:[{month:'202701',contracts:3,price:1010}]}));
  const valid=saveWindow(holding,'2026-01',25000,windowLedger(pnlYear(2026,{1:8000})));
  const mutate=update=>{const f=JSON.parse(JSON.stringify(valid));update(f.baselinePnlWindow,f);return f;};
  for(const update of [w=>w.origin='2026-03',w=>w.start='2025-12',w=>w.asOf='2027-01-32',
    w=>w.asOf='2027-02-05',w=>w.amount='12',w=>w.carry=Infinity,w=>w.carry=8001,w=>delete w.months,
    w=>w.months['2026-01'].source='unknown',w=>w.adjustment=-Number.MAX_SAFE_INTEGER,(_w,f)=>f.baselinePnl='33000']){
    assert.throws(()=>externalData.planner({plans:[],futures:mutate(update)}),/기록 형식이 맞지 않습니다/);
  }
});
