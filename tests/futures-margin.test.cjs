// KRX 조정일과 공용 JSON 경계. 합성 금액과 공개 일정만 사용한다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const code=['ma-ladder.js','data-validation.js','futures-holdings.js','assets-calc.js'].map(f=>fs.readFileSync(path.join(__dirname,'../js',f),'utf8')).join('\n;\n');
const api=vm.runInNewContext(code+'\n;({futuresMarginWarning, futuresCalendarSnapshot, externalData, mergeThreeWay});');
const {futuresMarginWarning:warn,futuresCalendarSnapshot,externalData,mergeThreeWay}=api;
const calendar=(...args)=>futuresCalendarSnapshot(...args).usdFuturesCalendar;
const iso=value=>new Date(value).toISOString(), when=value=>Date.parse(value), margin=value=>[5,iso(value)];

test('정기조정 경계는 KST 정규장 종료 시각: 직전·정각·직후와 확인 시각이 같은 날인 경우',()=>{
  const justBefore='2026-07-31T15:44:59.999+09:00',cutoff='2026-07-31T15:45:00+09:00',after='2026-07-31T15:45:00.001+09:00';
  const old=margin('2026-07-25T12:00:00+09:00');
  assert.equal(warn(old,null,when(justBefore)),'');
  assert.equal(warn(old,null,when(cutoff)),'증거금률 확인 필요(8월 정기조정)');
  assert.equal(warn(margin(justBefore),null,when(after)),'증거금률 확인 필요(8월 정기조정)');
  assert.equal(warn(margin(cutoff),null,when(after)),'');
  assert.equal(warn(margin(after),null,when('2026-08-03T05:00:00Z')),'');
});

test('거래소 달력: 조정 월요일·그 직전 금요일 휴장, 월말·연말, 달력 없는 경우 대조',()=>{
  const holidays={days:{'2025-12-31':false,'2026-01-01':false,'2026-01-02':false,'2026-01-05':false}};
  const monday=margin('2025-12-29T13:00:00+09:00');
  assert.equal(warn(monday,holidays,when('2025-12-30T15:45:00+09:00')),'증거금률 확인 필요(1월 정기조정)');
  assert.equal(warn(monday,null,when('2025-12-30T15:45:00+09:00')),'');
  assert.equal(warn(monday,null,when('2026-01-02T15:45:00+09:00')),'증거금률 확인 필요(1월 정기조정)');
  assert.equal(warn(margin('2025-12-30T16:00:00+09:00'),holidays,when('2026-01-06T10:00:00+09:00')),'');
  const leap=calendar({days:{'2026-02-30':false,'2026-03-02':false,'2026-03-03':'false'}},{days:{'2026-02-27':false,'2026-03-02':true,'2020-01-01':true}},'2026-03-04T09:00:00Z');
  assert.deepEqual({...leap.days},{'2026-02-27':false,'2026-03-02':false});
});

test('외부 검증과 병합: 선택 요율 없음은 유지, 잘못된 값은 거부, 동시에 다른 요율 변경은 한 쌍으로',()=>{
  const base={plans:[],futures:{positions:[],levels:[]}};
  externalData.planner(base);
  assert.equal(Object.hasOwn(base.futures,'marginRateRecord'),false);
  const local={...base,futures:{...base.futures,marginRateRecord:[5,'2026-03-01T12:00:00.000Z']}};
  const remote={...base,futures:{...base.futures,marginRateRecord:[9,'2026-04-02T12:00:00.000Z']}};
  for(const bad of [null,[],[0,local.futures.marginRateRecord[1]],['5',local.futures.marginRateRecord[1]],
    [101,local.futures.marginRateRecord[1]],[4,'2026-02-30T12:00:00.000Z'],[4,'2026-04-01']]){
    assert.throws(()=>externalData.planner({...base,futures:{...base.futures,marginRateRecord:bad}}),/futures\.marginRateRecord/);
  }
  externalData.planner(local);externalData.planner(remote);
  for(const [prefer,expected] of [[true,local],[false,remote]]){
    const merged=mergeThreeWay(local,remote,base,prefer);
    assert.deepEqual([...merged.value.futures.marginRateRecord],expected.futures.marginRateRecord);
    assert.deepEqual(Array.from(merged.conflicts,p=>[...p]),[['futures','marginRateRecord']]);
  }
  assert.deepEqual([...mergeThreeWay(local,base,base,false).value.futures.marginRateRecord],local.futures.marginRateRecord);
  assert.equal(Object.hasOwn(mergeThreeWay(base,local,local,true).value.futures,'marginRateRecord'),false);
});

test('1% 미만 스프레드 의심 안내와 정기조정 확인은 각각의 조건이 사라져야 없어진다',()=>{
  const low='스프레드 증거금률일 수 있습니다. KRX 위탁증거금률을 확인하세요';
  const now=when('2026-08-03T10:00:00+09:00'), before='2026-07-25T12:00:00+09:00', fresh='2026-08-03T09:00:00+09:00';
  for(const [rate,expectLow] of [[0.3,true],[0.99,true],[1,false],[4.89,false]]){
    assert.equal(warn([rate,iso(fresh)],null,now),expectLow?low:'');
  }
  const stale=warn([0.3,iso(before)],null,now);
  assert.ok(stale.includes(low));assert.match(stale,/증거금률 확인 필요\(8월 정기조정\)/);
  assert.equal(warn([1,iso(before)],null,now),'증거금률 확인 필요(8월 정기조정)');
  assert.equal(warn([0,iso(fresh)],null,now),'');
});
