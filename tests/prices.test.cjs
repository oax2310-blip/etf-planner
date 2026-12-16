const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require('node:path').join(__dirname, '../js/ma-ladder.js'), 'utf8') + '\n;\n' + fs.readFileSync(require('node:path').join(__dirname, '../js/prices.js'), 'utf8');
if (!source.includes('function fillPrices(')) throw Error('시세 채우기 구현을 찾지 못했습니다.');

// 종목 코드·가격은 모두 가짜 값.
const load = () => { const context = vm.createContext({}); vm.runInContext(source, context); return context; };
const plain = value => JSON.parse(JSON.stringify(value));
const AT = '2026-09-30T16:40:00+09:00';
const ma = extra => ({'25일선': 1401.234, '32일선': 1402, '42일선': 1403, '60일선': 1404, '80일선': 1405, '125일선': 1406, '150일선': null, '25개월선': null, ...extra});
const prices = () => ({updatedAt: AT, stocks: {
  AAA: {kind: '해외', asOf: '2026-09-29', close: 130.5, ma: {'60일선': 120.4567, '20주선': 110, '25개월선': 90.1}},
  '900001': {kind: '국내', asOf: '2026-09-30', close: 10234, ma: {'25일선': 10100.4, '60일선': 9900.6, '150일선': 9500, '25개월선': 8000.5}},
}, futures: {'202612': {kind: '달러선물', asOf: '2026-09-30', close: 1398.2, ma: ma()}}});

test('KS200은 국내 지수로 채우고 지수 소수값을 유지한다', () => {
  const ctx=load(), q=prices();
  q.stocks.KS200={kind:'국내',asOf:'2026-09-30',close:321.456,ma:{'25선':315.6789,'60일선':310.1234}};
  assert.equal(vm.runInContext('usTicker(" ks200 ")',ctx),false);
  assert.equal(vm.runInContext('usTicker("SPY")',ctx),true);
  const p={ticker:'KS200',currency:'KRW',startAuto:true,startLabel:'60일선',endLabel:'60일선'};
  const r={ticker:' ks200 ',stages:[{name:'25선',price:0},{name:'60일선',price:0}]};
  assert.equal(ctx.fillPrices({plans:[p],rebuy:{items:[r]}},q),true);
  assert.deepEqual([p.startPrice,p.endPrice,r.currentPrice,...r.stages.map(s=>s.price)],[310.12,310.12,321.46,315.68,310.12]);
  assert.equal(ctx.fillPrices({plans:[p],rebuy:{items:[r]}},q),false);
  const wrong={ticker:'KS200',currentPrice:7,stages:[]};
  q.stocks.KS200.kind='해외';
  assert.equal(ctx.fillPrices({rebuy:{items:[wrong]}},q),false);
  assert.equal(wrong.currentPrice,7);
});

test('기준선 이름을 시세 파일 이동평균 이름으로 바꾼다(데이터 저장소 수집 스크립트와 같은 규칙)', () => {
  const ctx = load();
  assert.deepEqual(['60일선', '25 개월선', '12달선', '20주선', '150일 선', '77.65달러', '25분봉', '일봉', '0일선', ''].map(ctx.maKey),
    ['60일선', '25개월선', '12개월선', '20주선', '150일선', '', '', '', '', '']);
});

test('분할매도: 통화가 맞는 계획만 종료 기준가를 채우고(시작 기준가는 직접 정하는 값이라 그대로), 달러는 센트·원화는 원 단위로 반올림한다', () => {
  const ctx = load();
  const data = {plans: [
    {ticker: ' aaa ', currency: 'USD', startLabel: '60일선', endLabel: '25개월선', startPrice: 100, endPrice: 80},
    {ticker: '900001', currency: 'KRW', startLabel: '25일선', endLabel: '25개월선', startPrice: 1, endPrice: 1},
    {ticker: '900001', currency: 'USD', startLabel: '60일선', endLabel: '25개월선', startPrice: 5, endPrice: 4},
    {ticker: 'AAA', currency: 'USD', startLabel: '77.65달러', endLabel: '20주선', startPrice: 77.65, endPrice: 70},
    {ticker: 'ZZZ', currency: 'USD', startLabel: '60일선', endLabel: '25개월선', startPrice: 3, endPrice: 2},
  ], futures: {positions: []}};
  assert.equal(ctx.fillPrices(data, prices()), true);
  assert.deepEqual(data.plans.map(p => plain([p.startPrice, p.endPrice, p.auto ?? 'auto 없음'])), [
    [100, 90.1, {at: AT, endPrice: 90.1}], // 시작 기준선이 60일선이어도 시작 기준가는 채우지 않는다
    [1, 8001, {at: AT, endPrice: 8001}],
    [5, 4, 'auto 없음'], // 국내 종목인데 달러 계획이면 채우지 않는다
    [77.65, 110, {at: AT, endPrice: 110}], // 이동평균이 아닌 기준선은 직접 입력한 값 그대로
    [3, 2, 'auto 없음'], // 시세 파일에 없는 종목은 새 필드도 만들지 않는다
  ]);
  assert.equal(ctx.fillPrices(data, prices()), false, '같은 시세로 다시 채우면 바뀌는 것이 없다');
});

test('분할매도: 시작 기준선을 일·주·개월선으로 고른 계획(startAuto)만 시작 기준가도 채운다', () => {
  const ctx = load();
  const auto = {ticker: 'AAA', currency: 'USD', startAuto: true, startLabel: '20주선', endLabel: '25개월선', startPrice: 1, endPrice: 1};
  const own = {ticker: 'AAA', currency: 'USD', startLabel: '60일선', endLabel: '25개월선', startPrice: 1, endPrice: 1, auto: {at: '2026-09-01T00:00:00+09:00', startPrice: 1}};
  assert.equal(ctx.fillPrices({plans: [auto, own]}, prices()), true);
  assert.deepEqual(plain([auto.startPrice, auto.endPrice, auto.auto]), [110, 90.1, {at: AT, startPrice: 110, endPrice: 90.1}]);
  assert.deepEqual([own.startPrice, own.endPrice], [1, 90.1], '직접(startAuto 없음)이면 옛 auto.startPrice가 있어도 채우지 않는다');
});

test('분할매도: 직접 고친 값은 시세가 그대로면 두고, 그 칸 시세가 바뀌면 덮어쓴다', () => {
  const ctx = load();
  const p = {ticker: 'AAA', currency: 'USD', startLabel: '60일선', endLabel: '25개월선', startPrice: 1, endPrice: 1};
  const data = {plans: [p]};
  ctx.fillPrices(data, prices());
  p.endPrice = 88;
  assert.equal(ctx.fillPrices(data, {...prices(), updatedAt: '2026-09-30T17:00:00+09:00'}), false);
  assert.equal(p.endPrice, 88);
  const next = prices(); next.updatedAt = '2026-10-01T06:40:00+09:00'; next.stocks.AAA.ma['25개월선'] = 91; next.stocks.AAA.ma['60일선'] = 121;
  assert.equal(ctx.fillPrices(data, next), true);
  assert.deepEqual(plain([p.startPrice, p.endPrice, p.auto]), [1, 91, {at: '2026-10-01T06:40:00+09:00', endPrice: 91}]);
  assert.equal(ctx.fillPrices(data, prices()), false, '채운 시각보다 오래된 시세로는 되돌리지 않는다');
  assert.equal(p.endPrice, 91);
});

const withFx = (doc = prices()) => ({...doc, fx: {USDKRW: {kind: '현물환율', asOf: '2026-09-30', close: 1388.456, ma: {}}}});

test('분할매도: 달러 계획은 현물 환율로 채우고, 원화 계획은 그대로 둔다', () => {
  const ctx = load();
  const usd = {ticker: 'AAA', currency: 'USD', startLabel: '60일선', endLabel: '25개월선', startPrice: 1, endPrice: 1, fx: 1354.91};
  const noQuote = {ticker: 'ZZZ', currency: 'USD', startLabel: '60일선', endLabel: '25개월선', startPrice: 3, endPrice: 2, fx: 1354.91};
  const krw = {ticker: '900001', currency: 'KRW', startLabel: '25일선', endLabel: '25개월선', startPrice: 1, endPrice: 1, fx: 1354.91};
  const futures = {positions: [{month: '202612', contracts: 1}]};
  assert.equal(ctx.fillPrices({plans: [usd, noQuote, krw], futures}, withFx()), true);
  assert.deepEqual(plain([usd.fx, usd.auto, noQuote.fx, noQuote.auto, krw.fx, 'fx' in krw.auto]), [
    1388.46, {at: AT, endPrice: 90.1, fx: 1388.46},
    1388.46, {at: AT, fx: 1388.46}, // 시세 파일에 없는 종목도 환율은 채운다
    1354.91, false]);
  usd.fx = 1400; // 직접 고친 환율은 현물 시세가 그대로면 둔다
  const futuresOnly = withFx(); futuresOnly.futures['202612'].close = 1500;
  assert.equal(ctx.fillPrices({plans: [usd], futures}, futuresOnly), false, '선물 종가가 바뀌어도 환율을 바꾸지 않는다');
  assert.equal(usd.fx, 1400);
  const next = withFx(); next.updatedAt = '2026-10-01T09:10:00+09:00'; next.fx.USDKRW.close = 1402.456;
  assert.equal(ctx.fillPrices({plans: [usd], futures}, next), true);
  assert.equal(usd.fx, 1402.46);
  const alone = {ticker: 'ZZZ', currency: 'USD', fx: 1354.91};
  assert.equal(ctx.fillPrices({plans: [alone], futures: {positions: []}}, withFx()), true, '달러선물 보유 월물이 없어도 현물 환율을 채운다');
  assert.deepEqual(plain([alone.fx, alone.auto]), [1388.46, {at: AT, fx: 1388.46}]);
  assert.equal(ctx.fillPrices({plans: [usd]}, withFx()), false, '늦게 읽은 옛 시세로 새 환율을 되돌리지 않는다');
  assert.equal(usd.fx, 1402.46);
});

test('현물 환율이 없거나 잘못됐으면 마지막 환율을 유지하고 선물 종가로 대체하지 않는다', () => {
  const ctx = load();
  const p = {ticker: 'ZZZ', currency: 'USD', fx: 1354.91, auto: {at: AT, fx: 1398.2}};
  for (const entry of [null, {error: '조회 실패'}, ...[0, -1, NaN, Infinity, ''].map(close => ({...withFx().fx.USDKRW, close})),
    {...withFx().fx.USDKRW, kind: '달러선물'}, {...withFx().fx.USDKRW, asOf: ''}]) {
    const doc = prices(); doc.fx = {USDKRW: entry};
    assert.equal(ctx.fillPrices({plans: [p], futures: {positions: [{month: '202612', contracts: 1}]}}, doc), false);
    assert.deepEqual(plain(p), {ticker: 'ZZZ', currency: 'USD', fx: 1354.91, auto: {at: AT, fx: 1398.2}});
  }
  assert.equal(ctx.fillPrices({plans: [p]}, withFx()), true, '기존 선물 환율 기록도 현물 값으로 바뀐다');
  assert.equal(p.fx, 1388.46);
  const stale = withFx(); stale.fx.USDKRW.stale = true;
  assert.equal(ctx.fillPrices({plans: [p]}, stale), false, '조회 실패 시 보관한 현물 값은 그대로 쓴다');
});

test('달러선물: 현물 이동평균으로 N일선 구간 기준가와 안 산 계약 매수가를 채운다', () => {
  const ctx = load();
  const tranche = (completed, price) => ({price, completed, executionPrice: completed ? price : null});
  const f = {positions: [{month: '202703', contracts: 1}, {month: '202612', contracts: 2}, {month: '202611', contracts: 0}],
    auto: {at: AT, "25일선": 1390}, levels: [{days: 25, price: 1390, contracts: 2, tranches: [tranche(true, 1390), tranche(false, 1390)]},
      {days: 150, price: 1350, contracts: 1, tranches: [tranche(false, 1350)]},
      {days: 0, label: '추가 매수 1', price: 1300, contracts: 1, tranches: [tranche(false, 1300)]}]};
  assert.equal(vm.runInContext('priceMonth', ctx)(f), '202612');
  const q=withFx();q.fx.USDKRW.ma["25일선"]=1401.234;
  assert.equal(ctx.fillPrices({plans: [], futures: f}, q), true);
  assert.deepEqual(plain(f.levels.map(l => [l.price, l.tranches.map(t => [t.price, t.completed, t.executionPrice])])), [
    [1401.23, [[1390, true, 1390], [1401.23, false, null]]], // 체크한 계약은 그대로
    [1350, [[1350, false, null]]], // 봉이 모자라 이동평균이 없으면(null) 그대로
    [1300, [[1300, false, null]]], // 직접 추가한 구간은 채우지 않는다
  ]);
  assert.deepEqual(plain(f.auto), {at: AT, '25일선': 1401.23});
  assert.equal(ctx.fillPrices({futures: {...f,positions:[]}}, q), false, '보유 월물이 없어도 같은 현물 값은 다시 쓰지 않는다');
});

test('재매수: 종목 코드를 넣었을 때만 현재가와 N일선 단계 기준가를 채운다(국내는 원, 미국은 달러 센트까지)', () => {
  const ctx = load();
  const stages = () => [{name: '25분봉', price: 0}, {name: '25일선', price: 0}, {name: '150일선', price: 1, done: true}];
  const r = {name: '테스트 ETF', ticker: '900001', currentPrice: 0, stages: stages()};
  assert.equal(ctx.fillPrices({plans: [], rebuy: r}, prices()), true);
  assert.deepEqual(plain([r.currentPrice, r.stages.map(x => x.price), r.auto]), [10234, [0, 10100, 9500], {at: AT, currentPrice: 10234, '25일선': 10100, '150일선': 9500}]);
  const us = {ticker: 'AAA', currentPrice: 0, stages: stages()}, none = {currentPrice: 7, stages: stages()};
  assert.equal(ctx.fillPrices({plans: [], rebuy: us}, prices()), true, '미국 종목은 달러 시세로');
  assert.deepEqual(plain([us.currentPrice, us.stages.map(x => x.price), us.auto]), [130.5, [0, 0, 1], {at: AT, currentPrice: 130.5}]);
  const wrong = {ticker: 'AAA', currentPrice: 0, stages: stages()}, q = prices();
  q.stocks.AAA.kind = '국내';
  assert.equal(ctx.fillPrices({plans: [], rebuy: wrong}, q), false, '코드 종류와 시세 종류가 다르면 채우지 않는다');
  assert.equal(ctx.fillPrices({plans: [], rebuy: none}, prices()), false);
  assert.equal(ctx.fillPrices({plans: []}, prices()), false, '재매수 기록이 없으면 만들지 않는다');
  assert.deepEqual(['auto' in none, none.currentPrice], [false, 7]);
});

test('재매수 N선(60분봉 이동평균): 시세 파일 ma의 N선으로 채우고(옛 이름 N분봉도), 값이 없으면 직접 넣은 가격을 둔다', () => {
  const ctx = load();
  assert.deepEqual(['25선', ' 150 선', '25분봉', '0선', '25일선', '60분 25선', '1000선', ''].map(ctx.hourKey),
    ['25선', '150선', '25선', '', '', '', '', '']);
  const q = prices();
  Object.assign(q.stocks['900001'].ma, {'25선': 10180.26, '150선': null});
  q.fx=withFx().fx;q.fx.USDKRW.ma['25선']=1399.456;
  const r = {ticker: '900001', currentPrice: 0, stages: [{name: '25분봉', price: 0}, {name: '150선', price: 9999}, {name: '25일선', price: 0}]};
  const f = {positions: [{month: '202612', contracts: 1}], levels: [], rebuy: {stages: [{name: '25선', price: 0}, {name: '32선', price: 1390}]}};
  assert.equal(ctx.fillPrices({plans: [], rebuy: {items: [r]}, futures: f}, q), true);
  assert.deepEqual(plain(r.stages.map(x => x.price)), [10180, 9999, 10100], '150선은 아직 봉이 모자라 직접 넣은 값 그대로');
  assert.deepEqual(plain(r.auto), {at: AT, currentPrice: 10234, '25선': 10180, '25일선': 10100}, '옛 이름 25분봉도 25선으로 표시');
  assert.deepEqual(plain(f.rebuy.stages.map(x => x.price)), [1399.46, 1390]);
  assert.deepEqual([ctx.maValue(q.stocks['900001'], '25선'), ctx.maValue(q.stocks['900001'], '150선'), ctx.maValue(q.stocks['900001'], '25분봉')], [10180.26, null, 10180.26]);
});

test('재매수 종목 목록(rebuy.items): 종목마다 자기 종목 코드 시세로 채운다', () => {
  const ctx = load();
  const stages = () => [{name: '25분봉', price: 0}, {name: '25일선', price: 0}];
  const a = {id: 'a', ticker: '900001', currentPrice: 0, stages: stages()}, b = {id: 'b', currentPrice: 7, stages: stages()}, c = {id: 'c', ticker: 'AAA', currentPrice: 0, stages: stages()};
  assert.equal(ctx.fillPrices({plans: [], rebuy: {items: [a, b, c, null]}}, prices()), true);
  assert.deepEqual(plain([a.currentPrice, a.stages.map(x => x.price), a.auto]), [10234, [0, 10100], {at: AT, currentPrice: 10234, '25일선': 10100}]);
  assert.deepEqual(['auto' in b, b.currentPrice, c.currentPrice], [false, 7, 130.5], '코드 없는 종목은 그대로, 미국 종목은 달러로');
  assert.equal(ctx.fillPrices({plans: [], rebuy: {items: [a]}}, prices()), false, '같은 시세로 다시 채우면 바뀌는 칸이 없다');
  assert.equal(ctx.fillPrices({plans: [], rebuy: {items: []}}, prices()), false);
});

test('동기화 기록(JSON)에 채운 결과는 같은 기록을 직접 채운 것과 같고, 바꿀 것이 없으면 받은 문자열 그대로다', () => {
  const ctx = load();
  const data = {plans: [{ticker: 'AAA', currency: 'USD', startLabel: '60일선', endLabel: '25개월선', startPrice: 1, endPrice: 1}], futures: {positions: []}, actions: {}};
  const json = JSON.stringify(data);
  const filled = ctx.pricedSnapshot(json, prices());
  ctx.fillPrices(data, prices());
  assert.equal(filled, JSON.stringify(data));
  assert.equal(ctx.pricedSnapshot(filled, prices()), filled);
  assert.equal(ctx.pricedSnapshot(json, null), json);
  assert.equal(ctx.pricedSnapshot(null, prices()), null);
});

test('시세 파일에서 채우기·표시에 쓰는 값만 남기고, 형식이 다르면 오류', () => {
  const ctx = load();
  const slim = plain(ctx.slimPrices({updatedAt: AT, columns: [], stocks: {AAA: {kind: '해외', market: 'NAS', asOf: '2026-09-29', close: 1, ma: {'60일선': 1}, daily: [[1]], monthly: [[1]]},
    BAD: {error: '조회 실패'}, OLD: {kind: '국내', asOf: '2026-09-01', close: 2, ma: {}, stale: true, error: 'x'}}}));
  assert.deepEqual(slim, {format: 7, updatedAt: AT, stocks: {AAA: {kind: '해외', asOf: '2026-09-29', close: 1, ma: {'60일선': 1}}, BAD: {}, OLD: {kind: '국내', asOf: '2026-09-01', close: 2, ma: {}, stale: true}}, futures: {}, fx: {}});
  assert.equal(vm.runInContext('stockEntry', ctx)(slim, 'bad'), null, '기준일 없는 항목(조회만 실패)은 쓰지 않는다');
  assert.throws(() => ctx.slimPrices({plans: []}), /형식/);
});

test('현물 환율은 기준일·가격·조회 실패 표시를 캐시에 보관한다', () => {
  const ctx = load();
  const doc = withFx(); doc.fx.USDKRW.stale = true; doc.fx.USDKRW.error = '조회 실패';
  const slim = plain(ctx.slimPrices(doc));
  assert.deepEqual(slim.fx.USDKRW, {kind: '현물환율', asOf: '2026-09-30', close: 1388.456, ma: {}, stale: true});
  assert.equal(vm.runInContext('fxEntry', ctx)(slim).close, 1388.456);
});

// 현물 환율 월봉(수집기 배당용 연속 월봉): 지난 달은 월초 날짜, 이번 달은 기준일 날짜. 값은 모두 가짜.
const fxMonths = (n, endYear, endMonth, close = i => 1400 + i) => Array.from({length: n}, (_, i) => {
  const k = endYear * 12 + endMonth - 1 - (n - 1 - i), y = Math.floor(k / 12), m = k % 12 + 1;
  return [`${y}-${String(m).padStart(2, '0')}-01`, null, null, null, close(i), null];
});

test('현물 환율 월봉은 기준일 달에서 끝나는 연속 월봉 종가만 남기고 이번 달은 현재가로 맞춘다', () => {
  const ctx = load(), slimFx = fx => plain(ctx.slimPrices({updatedAt: AT, columns: COLUMNS, stocks: {}, fx: {USDKRW: fx}})).fx.USDKRW;
  const base = {kind: '현물환율', asOf: '2026-09-30', close: 1388.5, ma: {'125개월선': 1350}};
  const monthly = fxMonths(30, 2026, 9);
  assert.deepEqual(slimFx({...base, monthly, maAsOf: '2026-09-30'}).closes.M, [...monthly.slice(0, -1).map(b => b[4]), 1388.5]);
  assert.equal(slimFx({...base, monthly: fxMonths(30, 2026, 8), maStale: true}).closes, undefined, '월봉 조회 실패로 지난 달에서 끝나면 버린다');
  const gap = monthly.filter((_, i) => i !== 20);
  assert.equal(slimFx({...base, monthly: gap}).closes.M.length, 9, '빈 달 뒤의 연속 월봉만');
  assert.equal(slimFx({...base, monthly: [...monthly.slice(0, -1), ['2026-09-30', null, null, null, 'x', null]]}).closes, undefined, '이번 달 봉이 잘못되면 쓰지 않는다');
  assert.equal(slimFx(base).closes, undefined);
});

test('분할매수 이동평균 종료선은 현물 봉만 쓰고, 보유 월물이 없어도 계산한다', () => {
  const ctx = load(), value = vm.runInContext('futureEndLineValue', ctx);
  const raw = {updatedAt: AT, columns: COLUMNS, stocks: {}, futures: {'202612': {kind: '달러선물', asOf: '2026-09-30', close: 1398.2, ma: ma(),
    monthly: fxMonths(12, 2026, 9, () => 1300)}}, fx: {USDKRW: {kind: '현물환율', asOf: '2026-09-30', close: 1450, ma: {'25일선': 1401.234}, monthly: fxMonths(125, 2026, 9, i => 1300 + i)}}};
  const q = ctx.slimPrices(raw), fe = q.futures['202612'];
  const spot25 = Math.round(([...Array(24)].reduce((n, _, i) => n + 1300 + 100 + i, 0) + 1450) / 25 * 1e4) / 1e4;
  assert.deepEqual(plain(value(q, fe, '25개월선')), {value: spot25, spot: true});
  assert.notEqual(value(q, fe, '12개월선').value,1300,'보유 근월물이 제공하는 값으로 대체하지 않는다');
  assert.deepEqual(plain(value(q, fe, '25일선')), {value: 1401.234, spot: true});
  assert.equal(value(q, fe, '60주선'), null, '일선·주선은 현물로 채우지 않는다');
  assert.equal(value(q, fe, '126개월선'), null, '현물 월봉도 모자라면 없음');
  assert.deepEqual(plain(value(q, null, '25개월선')), {value: spot25,spot:true});
  assert.equal(value({...q, fx: {}}, fe, '25개월선'), null);
  // 서버(buildTradeAlertRules)처럼 원본 시세를 줄인 뒤 채워도 같은 종료가로 남은 계약을 배분한다.
  const f = {positions: [{month: '202612', contracts: 1, settlementPrice: 1390}], levels: [{days: 25, unit: '일선', price: 0, contracts: 0, tranches: []}],
    buyPlan: {startLine: '25일선', endLine: '25개월선', endPrice: 0, contracts: 3, units: ['일선']}};
  assert.equal(ctx.fillPrices({futures: f}, q), true);
  assert.equal(f.buyPlan.endPrice, Math.round(spot25 * 100) / 100);
  assert.equal(f.auto['buyPlanEnd:25개월선'], f.buyPlan.endPrice);
  assert.equal(f.levels.find(l => l.planEnd).price, f.buyPlan.endPrice);
  assert.equal(f.levels.reduce((n, l) => n + l.tranches.length, 0), 3);
  assert.equal(ctx.fillPrices({futures: f}, q), false, '같은 시세로 다시 채우지 않는다');
});

// 봉: 시세 파일 columns(date·open·high·low·close·volume) 순서. 9/14·9/21·9/28이 있는 주(월~일)로 주봉을 만든다.
const COLUMNS = ['date', 'open', 'high', 'low', 'close', 'volume'];
const bar = (date, close) => [date, 1, 1, 1, close, 100];
const daily = [bar('2026-09-17', 10), bar('2026-09-18', 11), bar('2026-09-21', 12), bar('2026-09-25', 13), bar('2026-09-28', 14), bar('2026-09-30', 15)];
const monthly = [bar('2026-08-31', 20), bar('2026-09-30', 30)];

test('시세 파일 봉 기록에서 종목 종가만 남기고, 주봉이 없으면 일봉을 주마다 묶어 만든다', () => {
  const ctx = load();
  const slim = plain(ctx.slimPrices({updatedAt: AT, columns: COLUMNS, stocks: {
    AAA: {kind: '해외', asOf: '2026-09-30', close: 15, ma: {}, daily, monthly},
    BBB: {kind: '국내', asOf: '2026-09-30', close: 15, ma: {}, daily, weekly: [bar('2026-09-21', 7), bar('2026-09-28', 8)]},
  }, futures: {'202612': {kind: '달러선물', asOf: '2026-09-30', close: 1398.2, ma: {}, daily}}}));
  assert.deepEqual(slim.stocks.AAA.closes, {D: [10, 11, 12, 13, 14, 15], W: [11, 13, 15], M: [20, 30]});
  assert.deepEqual(slim.stocks.BBB.closes, {D: [10, 11, 12, 13, 14, 15], W: [7, 8]}, '시세 파일 주봉이 있으면 그대로 쓴다');
  assert.deepEqual(slim.futures['202612'].closes, {D:[10,11,12,13,14,15],W:[11,13,15]}, '달러선물도 주선·월선 fallback 계산에 종가를 보관한다');
  const moved = plain(ctx.slimPrices({updatedAt: AT, columns: ['close', 'date'], stocks: {AAA: {kind: '해외', asOf: '2026-09-30', close: 15, ma: {}, daily: [[10, '2026-09-29'], [15, '2026-09-30']]}}}));
  assert.deepEqual(moved.stocks.AAA.closes, {D: [10, 15], W: [15]}, 'columns 순서를 따른다');
});

test('이동평균: 시세 파일 ma에 있으면 그 값, 없으면 보관한 종가로 계산하고 봉이 모자라면 비운다', () => {
  const ctx = load();
  const e = plain(ctx.slimPrices({updatedAt: AT, columns: COLUMNS, stocks: {AAA: {kind: '해외', asOf: '2026-09-30', close: 15, ma: {'3일선': 99, '4일선': null}, daily, monthly}}})).stocks.AAA;
  assert.deepEqual(['3일선', '2일선', '4일선', '2주선', '3 주선', '2개월선', '1달선', '3개월선', '7일선', '25분봉'].map(label => ctx.maValue(e, label)),
    [99, 14.5, 13.5, 14, 13, 25, 30, null, null, null]);
  assert.equal(ctx.maValue({kind: '국내', asOf: '2026-09-30', close: 1, ma: {'60일선': 5}}, '60일선'), 5, '종가가 없는 옛 시세도 ma는 쓴다');
});

test('분할매도: 새로 고른 기준선(시세 파일 ma에 아직 없음)도 보관한 종가로 바로 채운다', () => {
  const ctx = load();
  const slim = ctx.slimPrices({updatedAt: AT, columns: COLUMNS, stocks: {AAA: {kind: '해외', asOf: '2026-09-30', close: 15, ma: {'60일선': 120.4567}, daily, monthly}}});
  const p = {ticker: 'AAA', currency: 'USD', startLabel: '60일선', endLabel: '2주선', startPrice: 1, endPrice: 1};
  assert.equal(ctx.fillPrices({plans: [p]}, slim), true);
  assert.deepEqual(plain([p.startPrice, p.endPrice, p.auto]), [1, 14, {at: AT, endPrice: 14}]);
  p.endLabel = '12개월선'; // 월봉이 모자라면 그대로(다음 수집 때 스크립트가 채움)
  assert.equal(ctx.fillPrices({plans: [p]}, slim), false);
  assert.equal(p.endPrice, 14);
});

test('시세 기준일은 작게 표시하고, 3일 넘게 지났으면 경고한다', () => {
  const ctx = load();
  const now = new Date(2026, 9, 2, 9, 0); // 2026-10-02(금) 이 기기 시각
  const entry = asOf => ({kind: '국내', asOf, close: 1, ma: {}});
  assert.equal(ctx.priceAge('2026-09-29', now), 3);
  assert.equal(ctx.priceStamp(entry('2026-09-29'), now), '<small class="price-date" title="시세 기준일 2026-09-29">시세 9/29 기준</small>');
  assert.equal(ctx.priceWarning(entry('2026-09-29'), 'AAA', now), '', '3일까지는 경고하지 않는다(금요일 시세를 월요일에 봐도 정상)');
  assert.match(ctx.priceStamp(entry('2026-09-28'), now), /class="price-date old".*시세 9\/28 기준 · 4일 전/);
  assert.match(ctx.priceWarning(entry('2026-09-28'), 'AAA', now), /^<div class="warning price-warn">AAA 시세 기준일이 2026-09-28로 4일 지났습니다/);
  assert.match(ctx.priceStamp({...entry('2026-10-02'), stale: true}, now), /class="price-date old".*조회 실패/);
  assert.equal(ctx.priceStamp(null, now), '');
});

test('비트코인 시세는 달러 분할매도의 자동 기준가를 채우고 원화 계획·재매수는 그대로 둔다', () => {
  const ctx = load();
  const btc = {kind: '코인', market: 'Coinbase', asOf: '2026-09-30', close: 65432.1, ma: {'60일선': 60000, '25개월선': 50000}};
  const data = {plans: [
    {ticker: ' btc-usd ', currency: 'USD', startAuto: true, startLabel: '60일선', endLabel: '25개월선', startPrice: 3, endPrice: 2},
    {ticker: '비트코인', currency: 'USD', startLabel: '60일선', endLabel: '25개월선', startPrice: 3, endPrice: 2},
    {ticker: 'BTC-USD', currency: 'KRW', startLabel: '60일선', endLabel: '25개월선', startPrice: 3, endPrice: 2},
    {ticker: 'BTC', currency: 'USD', startLabel: '60일선', endLabel: '25개월선', startPrice: 3, endPrice: 2},
  ],
    rebuy: {items: [{ticker: 'BTC-USD', stages: [{name: '60일선', price: 1}]}]}, futures: {positions: []}};
  const before = plain(data);
  const doc = {...prices(), stocks: {...prices().stocks, 'BTC-USD': btc}};
  assert.equal(ctx.fillPrices(data, doc), true);
  assert.deepEqual(plain(data.plans.slice(0, 2).map(p => [p.startPrice, p.endPrice, p.auto])), [
    [60000, 50000, {at: AT, startPrice: 60000, endPrice: 50000}],
    [3, 50000, {at: AT, endPrice: 50000}],
  ]);
  assert.equal(data.plans[1].ticker, '비트코인', '시세 채우기만으로 저장된 코드를 바꾸지 않는다');
  assert.deepEqual(plain(data.plans.slice(2)), before.plans.slice(2));
  assert.deepEqual(plain(data.rebuy), before.rebuy);
  assert.equal(ctx.fillPrices(data, doc), false, '같은 시세로 다시 채우면 변경되지 않는다');
  data.plans[0].endPrice = 49000;
  assert.equal(ctx.fillPrices(data, doc), false);
  assert.equal(data.plans[0].endPrice, 49000, '직접 고친 기준가는 해당 시세가 바뀔 때까지 유지한다');
  doc.updatedAt = '2026-10-01T00:00:00Z';doc.stocks['BTC-USD'].ma['25개월선'] = 50123.4567;
  assert.equal(ctx.fillPrices(data, doc), true);
  assert.equal(data.plans[0].endPrice, 50123.46);
  const btcEntry = vm.runInContext('btcEntry', ctx), quoteCurrency = vm.runInContext('quoteCurrency', ctx);
  assert.equal(btcEntry({stocks: {'BTC-USD': btc}}).close, 65432.1);
  for (const bad of [{...btc, kind: '해외'}, {...btc, close: 0}, {...btc, asOf: '9/30'}, undefined])
    assert.equal(btcEntry({stocks: {'BTC-USD': bad}}), null);
  assert.deepEqual([{kind: '코인'}, {kind: '해외'}, {kind: '국내'}, null].map(quoteCurrency), ['USD', 'USD', 'KRW', 'KRW']);
});

test('비트코인 분할매도의 새 주·개월선도 종가 캐시에서 계산한다', () => {
  const ctx = load(), doc = ctx.slimPrices({updatedAt: AT, columns: COLUMNS, stocks: {
    'BTC-USD': {kind: '코인', asOf: '2026-09-30', close: 15, ma: {}, daily, monthly},
  }}), p = {ticker: 'BTC-USD', currency: 'USD', startAuto: true, startLabel: '2주선', endLabel: '2개월선', startPrice: 1, endPrice: 1};
  assert.equal(ctx.fillPrices({plans: [p]}, doc), true);
  assert.deepEqual([p.startPrice, p.endPrice], [14, 25]);
});

test('현물 150주선·150월선은 150개 연속 봉만 사용한다. 월물이 달라도 체결가와 보유는 유지한다',()=>{
  const ctx=load(),q=withFx();
  const row=(date,v)=>[date,null,null,null,v,null];
  const dates=n=>Array.from({length:n},(_,i)=>new Date(Date.parse('2026-09-30')-(n-1-i)*6048e5).toISOString().slice(0,10));
  const doc=(n,gap=false)=>ctx.slimPrices({...q,fx:{USDKRW:{...q.fx.USDKRW,
    weekly: dates(n).filter((_,i)=>!gap||i!==12).map(d=>row(d,1300)),monthly: fxMonths(n,2026,9,()=>1350)}}});
  const f={positions:[{month:'202612',contracts:3,settlementPrice:1310}],
    auto:{at:AT,'150주선':1240,'150개월선':1280},levels:[
      {days:150,unit:'주선',price:1240,contracts:2,tranches:[{price:1240,executionPrice:1330,completed:true},{price:1240,priceOverride:1340}]},
      {days:150,unit:'개월선',price:1280},{days:149,unit:'개월선',price:1300}],
    rebuy:{lowPrice:1520,currentPrice:1440,floorLine:'150개월선',floorPrice:1300,stages:[{name:'150주선',price:0}]}
  };
  assert.equal(ctx.futureSpotLine(ctx.futureDecisionEntry(doc(149)),'150주선'),null);
  assert.equal(ctx.futureSpotLine(ctx.futureDecisionEntry(doc(149)),'150개월선'),null);
  assert.equal(ctx.futureSpotLine(ctx.futureDecisionEntry(doc(150,true)),'150주선'),null);
  assert.equal(ctx.fillPrices({futures:f},doc(150)),true);
  assert.deepEqual(plain(f.levels.map(l=>l.price)),[1300.59,1350.26,1300]);
  assert.deepEqual(plain(f.levels[0].tranches.map(t=>[t.price,t.executionPrice,t.priceOverride])),[[1240,1330,null],[1340,null,1340]]);
  assert.deepEqual(f.positions,[{month:'202612',contracts:3,settlementPrice:1310}]);
  assert.equal(f.rebuy.currentPrice,1388.46);
  assert.equal(f.rebuy.floorPrice,1350.26);
  assert.equal(f.rebuy.lowPrice,1520);
  assert.equal(ctx.fillPrices({futures:f},doc(149)),true,'옛 자동값은 봉이 부족하면 비우되 직접 가격은 보존한다');
  assert.deepEqual(plain(f.levels.map(l=>l.price)),[0,0,1300]);
  assert.equal(f.levels[0].tranches[0].executionPrice,1330);
  assert.equal(ctx.fillPrices({futures:f},doc(150)),true,'연속 봉을 다시 받으면 자동 값은 복구한다');
  assert.equal(ctx.fillPrices({futures:f},doc(150)),false,'같은 현물에서 재실행해도 저장이 바뀌지 않는다');
});
test('게시 시각보다 현물 자체 날짜가 역행하면 달러 계획에 옛 환율을 채우지 않는다',()=>{
  const ctx=load(),p={ticker:'ZZZ',currency:'USD'},older=withFx(),newer=withFx();
  newer.fx.USDKRW.asOf='2026-10-01';newer.fx.USDKRW.close=1410;
  ctx.fillPrices({plans:[p]},newer);
  older.updatedAt='2026-10-02T08:00:00+09:00';
  const gap=ctx.keepNewerFx({...newer,fx:{}},newer);
  assert.equal(ctx.futureDecisionEntry(gap),null,"현물이 없는 응답의 수동 환율 편집은 막지 않는다");
  const defended=ctx.keepNewerFx(older,gap);
  assert.equal(defended.fx.USDKRW.asOf,'2026-10-01');
  assert.equal(ctx.fillPrices({plans:[p]},defended),false);
  assert.equal(p.fx,1410);
  assert.equal(vm.runInContext("futureSignalPrice",ctx)(defended),null);
});
