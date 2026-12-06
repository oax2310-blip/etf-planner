const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 재매수 종목 추가·수정 창의 '보유 종목에서 선택': 자산 배분(assetStore.doc.allocation) 항목만 읽고, 재매수에는 따로 목록을 저장하지 않는다.
// 가상 종목·수량만 사용한다(실제 보유 정보 없음). 화면은 DOM 없이 가짜 요소로 실행한다.
const read = f => fs.readFileSync(path.join(__dirname, '../js', f), 'utf8');
const source = ['ma-ladder.js', 'prices.js', 'assets-calc.js', 'item-search.js', 'rebuy.js'].map(read).join('\n;\n');
const plain = v => JSON.parse(JSON.stringify(v));

const allocation = () => ({groups: [
  {id: 'g1', name: '가상계좌A', items: [
    {id: 'i1', name: '가상국내ETF', ticker: '900001', shares: 120},
    {id: 'i2', name: '가상미국ETF', ticker: 'QQQQ', shares: 7},
    {id: 'i3', name: '가상코인', ticker: 'BTC-USD', shares: 0.5},
    {id: 'i4', name: '다 판 종목', ticker: '900002', shares: 0},
    {id: 'i5', name: '금액만 입력', ticker: '900003', amount: 300},
    {id: 'i6', name: '코드 없음', amount: 100},
  ]},
  {id: 'g2', name: '가상계좌B', items: [{id: 'i7', name: '가상국내ETF(B)', ticker: '900001', shares: 30}]},
]});

// real: 가짜 allocLink 대신 실제 alloc-link.js(계좌 고르는 창·손절/재매수 계좌)를 함께 실행한다.
function ui(state = {}, {alloc = allocation(), link = true, real = false, prices = null} = {}) {
  const els = {}, listeners = [], handlers = {}, writes = [];
  const el = id => els[id] ||= {id, value: '', textContent: '', innerHTML: '', hidden: undefined, focus() {}, reset() {}, showModal() { this.open = true; }, close() { this.open = false; },
    classList: {toggle() {}}, querySelectorAll: () => [], append() {}, setAttribute() {}, dataset: {}};
  const form = el('rebuyForm');
  form.elements = {name: {value: '', focus() {}}, ticker: {value: '', focus() {}}, holding: {value: ''}};
  form.reset = () => { form.elements.name.value = ''; form.elements.ticker.value = ''; form.elements.holding.value = ''; };
  // 검색 칸(item-search.js)이 만든 요소도 id로 찾는다.
  const document = {activeElement: null, body: {append() {}}, createElement() { const e = {value: '', dataset: {}, classList: {add() {}, remove() {}}, setAttribute() {}, append() {}, focus() {}}; Object.defineProperty(e, 'id', {get: () => e._id, set(v) { e._id = v; els[v] = e; }}); return e; }};
  let n = 0, stored = null;
  const assetStore = {doc: {allocation: alloc}, prices, saveSection: section => writes.push([section, plain(assetStore.doc)]), subscribe: fn => { listeners.push(fn); return () => {}; }};
  const ctx = vm.createContext({...require('./helpers/money-input.cjs'),
    state, save() {}, $: el, $$: () => [], onEdit: (sel, fn) => { handlers[sel] = fn; }, setTimeout: () => 0, clearTimeout() {}, id: () => `id-${++n}`, PENCIL: '', confirm: () => true, document,
    esc: v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])),
    money: v => `${v}원`, priceText: (v, c) => c === 'USD' ? `$${v}` : `${v}원`,
    usd: new Intl.NumberFormat('en-US'), won: new Intl.NumberFormat('ko-KR', {maximumFractionDigits: 8}), decimal: new Intl.NumberFormat('ko-KR', {maximumFractionDigits: 1}),
    shown: v => String(v), memoCount: () => '', stockEntry: () => null, priceData: null, priceStamp: () => '', priceWarning: () => '', assetStore,
    ...(link && !real ? {allocLink: {holding: ticker => { const s = linkSummaryOf(ctx, assetStore, ticker); return s; }, line: () => '', check() {}, uncheck() {}, forget() {}, rescale() {}}} : {}),
  });
  vm.runInContext(real ? `${['linked-records.js','split-adjust.js','alloc-link.js'].map(read).join('\n;\n')}\n;\n${source}` : source, ctx);
  ctx.renderRebuy();
  // 목록 행·'변경' 누르기: 가짜 요소의 onclick에 closest가 그 속성을 찾는 대상을 넘긴다.
  const click = (node, attr, dataset = {}) => node.onclick({target: {closest: sel => sel.split(',').includes(`[${attr}]`) ? {dataset} : null}});
  const pick = itemId => click(els.rebuyItemList, 'data-pick', {pick: itemId});
  const repick = () => click(els.rebuyPicked, 'data-repick');
  const rules = () => { els.rRules.onclick(); return els.rebuyRuleDialog.innerHTML; }; // 손절 기준 창(현재가·이탈 전 보유는 이 창에 읽기 전용)
  return {ctx, els, form, listeners, handlers, writes, assetStore, pick, repick, rules, items: () => ctx.state.rebuy?.items || []};
}
// alloc-link.js의 holding()과 같은 계산(linkSummary 사용) — 파일 자체는 DOM에 의존하므로 계산 함수만 그대로 부른다.
function linkSummaryOf(ctx, store, ticker) {
  const s = vm.runInContext('(a,p,t)=>linkSummary(a,p,t)', ctx)(store.doc.allocation, store.prices, ticker);
  if (!s) return null;
  return {shares: s.shares, value: Math.round(s.value * 10) / 10, fx: s.fx, text: `${s.rows.length > 1 ? `${s.rows.length}개 계좌` : s.rows[0].it.name} ${s.shares === null ? '' : `${s.shares}주`}`};
}

test('보유 종목 목록: 자산 배분에서 국내·미국 거래 코드이면서 보유가 있는 항목만 읽는다', () => {
  const {ctx} = ui();
  const ids = ctx.rebuyHoldingChoices(allocation()).map(c => c.it.id);
  assert.deepEqual(ids, ['i1', 'i2', 'i5', 'i7'], '코인·0주·코드 없음은 제외, 금액만 있는 종목은 포함');
  assert.deepEqual(plain(ctx.rebuyHoldingChoices(null)), []);
  assert.deepEqual(plain(ctx.rebuyHoldingChoices({})), []);
});

test('새 종목: 보유 종목을 검색해 고르면 이름·코드를 채우고 저장할 때 합계 수량을 이탈 전 보유로 채운다 (자산 데이터는 읽기만)', () => {
  const {ctx, els, form, items, assetStore, pick} = ui();
  const before = JSON.stringify(assetStore.doc);
  els.addRebuyBtn.onclick();
  const f = form.elements;
  assert.equal(els.rebuySearchBox.hidden, false); assert.equal(els.rebuyPicked.hidden, true);
  assert.match(els.rebuyItemList.innerHTML, /<strong>가상국내ETF<\/strong><small>가상계좌A · 900001 · 보유 120주<\/small>/);
  assert.doesNotMatch(els.rebuyItemList.innerHTML, /가상코인|다 판 종목/);
  els.rebuySearch.value = '계좌b'; els.rebuySearch.oninput();
  assert.equal((els.rebuyItemList.innerHTML.match(/data-pick=/g) || []).length, 1, '그룹 이름으로도 찾는다');
  els.rebuySearch.value = ''; els.rebuySearch.oninput();
  pick('i1');
  assert.deepEqual([f.name.value, f.ticker.value, f.holding.value, f.ticker.readOnly], ['가상국내ETF', '900001', 'i1', true]);
  assert.equal(els.rebuyPicked.hidden, false); assert.match(els.rebuyPicked.innerHTML, /data-repick/);
  assert.match(els.rebuyHoldingHint.textContent, /150주/, '같은 코드의 두 계좌 합계를 안내'); assert.equal(els.rebuyHoldingHint.hidden, false);
  form.onsubmit({preventDefault() {}});
  assert.deepEqual(plain(items()).map(r => [r.name, r.ticker, r.shares, r.amount]), [['가상국내ETF', '900001', 150, undefined]]);
  assert.equal(JSON.stringify(assetStore.doc), before, '자산 데이터는 바뀌지 않는다');
  els.addRebuyBtn.onclick();
  assert.match(els.rebuyItemList.innerHTML, /data-pick="i1"[^>]*>.*?<em>등록됨<\/em>/, '이미 등록한 종목을 표시');
});

test('새 종목: 미국 종목은 수량으로, 금액만 있는 종목은 금액 단위로 채운다', () => {
  const t = ui();
  t.els.addRebuyBtn.onclick(); t.pick('i2'); t.form.onsubmit({preventDefault() {}});
  assert.deepEqual([t.items()[0].ticker, t.items()[0].shares], ['QQQQ', 7]);
  t.els.addRebuyBtn.onclick(); t.els.rebuySearch.value = '금액만'; t.els.rebuySearch.oninput(); t.els.rebuySearch.onkeydown({key: 'Enter', preventDefault() {}}); t.form.onsubmit({preventDefault() {}});
  assert.deepEqual([t.items()[1].ticker, t.items()[1].amount, t.items()[1].shares], ['900003', 300, undefined]);
});

test('보유 종목이 없으면 목록에 안내를 보이고 검색어를 이름으로 넘기거나 이름·코드를 직접 입력해 저장한다', () => {
  for (const alloc of [null, {groups: []}]) {
    const {els, form, items} = ui({}, {alloc});
    els.addRebuyBtn.onclick();
    assert.match(els.rebuyItemList.innerHTML, /자산 배분에 보유 종목이 없습니다/);
    els.rebuySearch.value = '직접 입력 ETF'; els.rebuySearch.oninput();
    assert.match(els.rebuyItemList.innerHTML, /‘직접 입력 ETF’ 종목 이름으로 직접 입력/);
    els.rebuySearch.onkeydown({key: 'Enter', preventDefault() {}});
    assert.equal(form.elements.name.value, '직접 입력 ETF'); assert.equal(els.rebuySearch.value, '');
    form.elements.ticker.value = '900009';
    form.onsubmit({preventDefault() {}});
    assert.deepEqual(plain(items()).map(r => [r.name, r.ticker, r.shares, r.amount]), [['직접 입력 ETF', '900009', undefined, 0]]); // amount 0은 defaultRebuy의 기존 기본값
  }
});

test('고른 뒤 변경을 누르고 코드를 직접 바꾸면 보유를 채우지 않는다', () => {
  const {els, form, items, pick, repick} = ui();
  els.addRebuyBtn.onclick(); const f = form.elements;
  pick('i1'); repick();
  assert.deepEqual([f.holding.value, f.ticker.readOnly, f.ticker.value, els.rebuyHoldingHint.hidden], ['', false, '900001', true], '변경은 입력한 값을 지우지 않는다');
  f.ticker.value = '900099';
  form.onsubmit({preventDefault() {}});
  assert.deepEqual([items()[0].ticker, items()[0].shares, items()[0].amount], ['900099', undefined, 0], '보유는 기본값 그대로');
});

test('수정 창: 기록 전이면 저장할 때 이탈 전 보유를 자산 배분 보유로 맞추고, 손절 기록이 있으면 다른 종목을 골라도 보유를 바꾸지 않는다', () => {
  const state = {rebuy: {items: [{id: 'a', name: '가상국내ETF', ticker: '900001', lowPrice: 10000, shares: 80}]}};
  const {els, form, items} = ui(state), f = form.elements;
  els.rEdit.onclick();
  assert.equal(f.holding.value, '', '같은 코드가 두 계좌에 있어 자동으로 하나를 고르지 않는다');
  assert.equal(els.rebuySearchBox.hidden, false); assert.doesNotMatch(els.rebuyItemList.innerHTML, /등록됨/, '수정 중인 종목은 등록 표시에서 제외');
  f.name.value = '이름만 수정'; form.onsubmit({preventDefault() {}});
  assert.deepEqual([items()[0].name, items()[0].shares], ['이름만 수정', 150], '두 계좌 합계로 맞춘다');

  const locked = {rebuy: {items: [{id: 'b', name: '손절 중', ticker: '900009', lowPrice: 10000, shares: 80, cuts: [{shares: 5, price: 9900}]}]}};
  const t = ui(locked); t.els.rEdit.onclick();
  t.pick('i1'); t.form.onsubmit({preventDefault() {}});
  assert.deepEqual([t.items()[0].ticker, t.items()[0].shares, t.items()[0].cuts.length], ['900001', 80, 1], '이름·코드만 바뀌고 이탈 전 보유는 그대로');
});

test('수정 창: 코드가 한 항목에만 있으면 그 보유 종목을 고른 상태로 보여 주고 저장하면 그 보유로 맞춘다', () => {
  const alloc = allocation(); alloc.groups[1].items = [];
  const {els, form, items} = ui({rebuy: {items: [{id: 'a', name: 'x', ticker: '900001', shares: 80}]}}, {alloc});
  els.rEdit.onclick();
  assert.equal(form.elements.holding.value, 'i1'); assert.equal(form.elements.ticker.readOnly, true);
  assert.equal(els.rebuyPicked.hidden, false); assert.match(els.rebuyPicked.innerHTML, /가상국내ETF/);
  form.onsubmit({preventDefault() {}});
  assert.equal(items()[0].shares, 120);
});

test('수정 창: 기록 전에 다른 종목 코드로 바꾸면 이전 종목의 보유를 지우고 새 코드의 자산 배분 보유를 쓴다', () => {
  const t = ui({rebuy: {items: [{id: 'a', name: 'x', ticker: '900001', shares: 150}]}});
  t.els.rEdit.onclick(); t.form.elements.ticker.value = '900099'; t.form.onsubmit({preventDefault() {}});
  assert.deepEqual([t.items()[0].ticker, t.items()[0].shares, t.items()[0].amount], ['900099', undefined, undefined], '자산 배분에 없는 코드');
  t.els.rEdit.onclick(); t.form.elements.ticker.value = '900003'; t.form.onsubmit({preventDefault() {}});
  assert.deepEqual([t.items()[0].shares, t.items()[0].amount], [undefined, 300], '금액만 있는 종목은 금액');
});

test('기준 입력: 이탈 전 보유는 읽기 전용으로 자산 배분 보유를 따르고, 저장은 입력 때만, 첫 손절 기록부터 고정한다', () => {
  const state = {tab: 'rebuy', rebuy: {items: [{id: 'a', name: '가상국내ETF', ticker: '900001', lowPrice: 10000, shares: 80, stepPct: 1, sellPct: 1}]}};
  const {ctx, els, listeners, assetStore, items, rules} = ui(state);
  const hold = () => vm.runInContext('holdShares(rebuyPick())', ctx);
  assert.match(rules(), /이탈 전 보유<small class="auto-tag">\(자산 배분\)<\/small><\/span><input id="rHold" type="text" value="150주"[^>]*readonly/);
  assert.match(rules(), /자산 배분 보유\(2개 계좌 150주\)를 불러옵니다/);
  assert.match(els.rebuyMain.innerHTML, /<div class="fr-count" title="이탈 전 보유 150주"><b>150<\/b><span>\/ 150주<\/span>/, '보유 카드에 이탈 전 보유');
  assert.doesNotMatch(els.rebuyMain.innerHTML, /<span>이탈 전 /, '기준 줄에는 카드와 같은 이탈 전 보유를 다시 적지 않는다');
  assert.equal(hold(), 150, '계산도 자산 배분 보유');
  assert.equal(items()[0].shares, 80, '그리기만 해서는 저장하지 않는다');
  vm.runInContext('editRebuy()', ctx);
  assert.equal(items()[0].shares, 150, '입력 때 저장값을 맞춘다(수집 작업 알림용)');
  items()[0].cuts = [{shares: 2, price: 9900}];
  assetStore.doc.allocation.groups[1].items[0].shares = 28; // 손절이 자산 배분에 반영된 뒤
  listeners[0]('change');
  assert.equal(hold(), 150, '기록 뒤에는 저장한 값으로 고정');
  assert.match(rules(), /이탈 전 보유<small class="auto-tag">\(고정\)<\/small><\/span><input id="rHold" type="text" value="150주"/);
  assert.match(els.rebuyMain.innerHTML, /<div class="fr-count" title="이탈 전 보유 150주\(고정\)"><b>148<\/b><span>\/ 150주<\/span>/);
  vm.runInContext('editRebuy()', ctx);
  assert.equal(items()[0].shares, 150, '기록이 있으면 입력 때도 바꾸지 않는다');
  items()[0].cuts = [];
  assert.equal(hold(), 148, '기록을 모두 지우면 다시 자산 배분 보유를 따른다');
});

test('기준 입력: 자산 배분에 없는 종목은 저장된 보유로 계산하고 등록을 안내한다', () => {
  const {rules} = ui({rebuy: {items: [{id: 'a', name: '없는 종목', ticker: '900099', lowPrice: 10000, amount: 1000}]}});
  assert.match(rules(), /<input id="rHold" type="text" value="1,000만원 ≈ 1,000주"/);
  assert.match(rules(), /자산 배분에 이 종목 코드의 보유가 없어 저장된 보유로 계산합니다/);
  const none = ui({rebuy: {items: [{id: 'a', name: '없는 종목', ticker: '900099', lowPrice: 10000}]}});
  assert.match(none.rules(), /<input id="rHold" type="text" value="" placeholder="자산 배분 보유 없음"/);
  assert.match(none.els.rebuyMain.innerHTML, /손절 수량을 계산할 수 없습니다/, '보유가 없으면 본 화면 보유 카드에서도 안내');
});

test('자산 쪽 보유가 바뀌면 재매수 화면을 다시 그려 자산 배분 줄·이탈 전 보유에 바로 반영한다 (입력 중에는 건너뜀)', () => {
  const state = {tab: 'rebuy', rebuy: {items: [{id: 'a', name: '가상국내ETF', ticker: '900001', lowPrice: 10000, shares: 80}]}};
  const {ctx, els, listeners, assetStore} = ui(state);
  assert.equal(listeners.length, 1);
  assert.match(els.rebuyMain.innerHTML, /150주/, '두 계좌 합계 150주를 이탈 전 보유로');
  assetStore.doc.allocation.groups[1].items[0].shares = 50;
  listeners[0]('change');
  assert.match(els.rebuyMain.innerHTML, /170주/, '자산 변경이 바로 반영');
  assetStore.doc.allocation.groups[1].items[0].shares = 10;
  ctx.document.activeElement = {tagName: 'INPUT', type: 'number'};
  listeners[0]('change');
  assert.match(els.rebuyMain.innerHTML, /170주/, '입력 중에는 다시 그리지 않는다');
  ctx.document.activeElement = {tagName: 'INPUT', type: 'number', readOnly: true};
  listeners[0]('change');
  assert.match(els.rebuyMain.innerHTML, /130주/, '읽기 전용 칸을 눌러 둔 것은 입력 중이 아니다');
  assetStore.doc.allocation.groups[1].items[0].shares = 50;
  ctx.document.activeElement = null; ctx.state.tab = 'plans';
  listeners[0]('change');
  assert.match(els.rebuyMain.innerHTML, /130주/, '다른 탭이 열려 있으면 그리지 않는다');
  ctx.state.tab = 'rebuy';
  listeners[0]('sync');
  assert.match(els.rebuyMain.innerHTML, /130주/, '무관한 알림에는 다시 그리지 않는다');
  listeners[0]('change');
  assert.match(els.rebuyMain.innerHTML, /title="이탈 전 보유 170주"/);
});

test('가져오기 변환: 수량 합이 없으면 평가액(미국은 환율로 달러 환산), 값이 없으면 null', () => {
  const {ctx} = ui();
  const conv = (h, usd) => plain(ctx.rebuyHoldFromAlloc(h, usd));
  assert.deepEqual(conv({shares: 10, value: 5, fx: 1400}, false), {unit: 'shares', value: 10});
  assert.deepEqual(conv({shares: null, value: 300, fx: 1400}, false), {unit: 'amount', value: 300});
  assert.deepEqual(conv({shares: null, value: 140, fx: 1400}, true), {unit: 'amount', value: 1000});
  assert.equal(conv({shares: null, value: 0, fx: 1400}, false), null);
  assert.equal(conv(null, false), null);
  assert.equal(conv({shares: null, value: 100, fx: 0}, true), null, '환율이 없으면 달러 환산 불가');
});

// 가상 계좌 두 곳(가상계좌A 120주·가상계좌B 30주)에 같은 코드(900001)를 둔 재매수 종목. 손절 1회는 자산 배분 미반영, 2회는 B 계좌에 반영(보유 수량은 고정한 가상 값).
const accountFixture = () => {
  const alloc = allocation();
  alloc.trades = {'cut:a:1': {label: '가상국내ETF 손절 2회', at: '2026-01-02T00:00:00.000Z', qty: 3, price: 9800, value: null, items: [{id: 'i7', shares: -3}]}};
  const state = {tab: 'rebuy', rebuy: {items: [{id: 'a', name: '가상국내ETF', ticker: '900001', lowPrice: 10000, shares: 150, stepPct: 1, sellPct: 1, cuts: [{shares: 2, price: 9900}, {shares: 3, price: 9800}]}]}};
  return {alloc, state, prices: {stocks: {'900001': {kind: '국내', close: 10000, asOf: '2026-01-02'}}}};
};
const accountLine = (html, kind) => (html.match(new RegExp(`<div class="purchase-buy-target rebuy-account" data-rebuy-account="${kind}"[^>]*><span>[^<]*</span><div><div class="buy-target-name">.*?</div>(?:<small class="buy-target-info">.*?</small>)?</div></div>`)) || [''])[0];

test('손절·재매수 계좌: 1·2 표 위에 체크할 때 먼저 고를 계좌와 근거를, 회차 아래에 다른 계좌·미반영 기록을 보인다 (읽기만)', () => {
  const {alloc, state, prices} = accountFixture(), before = JSON.stringify([state, alloc]);
  const {els, ctx} = ui(state, {alloc, prices, real: true}), html = els.rebuyMain.innerHTML;
  const cut = accountLine(html, 'cut'), buy = accountLine(html, 'buy');
  assert.match(cut, /<span>손절 계좌<\/span><div><div class="buy-target-name"><b>가상국내ETF\(B\)<\/b><span class="buy-target-held">보유 30주<\/span><\/div><small class="buy-target-info"><span>가상계좌B<\/span><span> · <\/span><span class="cut">최근 손절 계좌<\/span><\/small>/, '최근 손절을 반영한 계좌');
  assert.match(cut, /title="같은 종목 코드 계좌 2개 중 체크하면 이 계좌가 먼저 선택됩니다"/);
  assert.match(buy, /<span>재매수 계좌<\/span><div><div class="buy-target-name"><b>가상국내ETF\(B\)<\/b><span class="buy-target-held">보유 30주<\/span><\/div><small class="buy-target-info"><span>가상계좌B<\/span><span> · <\/span><span class="cut">손절한 계좌<\/span><\/small>/, '재매수 기록이 없으면 손절한 계좌');
  assert.ok(html.indexOf(cut) < html.indexOf('id="rebuyCutRows"') && html.indexOf('id="rebuyBuyTable"') < html.indexOf(buy), '각 표 위');
  const rows = html.split('<div class="purchase-row').slice(1);
  assert.match(rows[0], /data-cut="0"[\s\S]*<div class="purchase-sub">자산 배분 미반영<\/div><\/div>/, '반영 기록이 없는 손절 회차');
  assert.doesNotMatch(rows[1], /purchase-sub/, '표 위 계좌와 같은 계좌에 반영한 회차는 반복하지 않는다');
  assert.doesNotMatch(rows[2], /purchase-sub/, '아직 체결하지 않은 회차에는 계좌 줄이 없다');
  assert.equal(JSON.stringify([state, alloc]), before, '그리기만 해서는 재매수·자산 기록을 바꾸지 않는다');

  // 체크하면 계좌 고르는 창도 같은 계좌를 먼저 고른다.
  vm.runInContext('applyRebuyCut(2,{shares:1,price:9700})', ctx);
  assert.equal(els.linkDialog.open, true);
  assert.match(els.linkRows.innerHTML, /<div class="link-row picked"><button[^>]*><strong>가상국내ETF\(B\)<\/strong>/);
  assert.doesNotMatch(els.linkRows.innerHTML, /<div class="link-row picked"><button[^>]*><strong>가상국내ETF<\/strong>/);
});

test('손절·재매수 계좌: 반영 기록이 없으면 평가액이 가장 큰 계좌, 재매수 기록이 있으면 그 계좌이며 다른 계좌에 반영한 회차는 계좌를 적는다', () => {
  const {alloc, state, prices} = accountFixture();
  delete alloc.trades;
  let t = ui(state, {alloc, prices, real: true});
  assert.match(accountLine(t.els.rebuyMain.innerHTML, 'cut'), /<b>가상국내ETF<\/b><span class="buy-target-held">보유 120주<\/span><\/div><small class="buy-target-info"><span>가상계좌A<\/span><span> · <\/span><span class="cut">평가액이 가장 큰 계좌<\/span><\/small>/);
  assert.equal((t.els.rebuyMain.innerHTML.match(/자산 배분 미반영/g) || []).length, 2, '두 손절 모두 미반영');

  alloc.trades = {'cut:a:0': {label: '손절 1회', at: '2026-01-01T00:00:00.000Z', qty: 2, price: 9900, items: [{id: 'i1', shares: -2}]},
    'cut:a:1': {label: '손절 2회', at: '2026-01-02T00:00:00.000Z', qty: 3, price: 9800, items: [{id: 'i7', shares: -3}]}};
  t = ui(state, {alloc, prices, real: true});
  const rows = t.els.rebuyMain.innerHTML.split('<div class="purchase-row').slice(1);
  assert.match(rows[0], /<div class="purchase-sub">가상국내ETF 2주<\/div>/, '표 위 계좌(B)와 다른 계좌(A)에 반영한 회차');
  const prefer = kind => vm.runInContext(`rebuyPrefer({id:'a'},'${kind}')`, t.ctx);
  const account = prefer => plain(vm.runInContext(`(()=>{const a=allocLink.account({ticker:'900001',prefer:${JSON.stringify(prefer)}});return a&&{id:a.it.id,by:a.by,count:a.count};})()`, t.ctx));
  assert.deepEqual(account(prefer('buy')), {id: 'i7', by: 1, count: 2});
  alloc.trades['rebuy:a:25선:0'] = {label: '25선 1차 재매수', at: '2026-01-03T00:00:00.000Z', qty: 1, price: 10100, items: [{id: 'i1', shares: 1}]};
  assert.deepEqual(account(prefer('buy')), {id: 'i1', by: 0, count: 2}, '최근 재매수 계좌');
  assert.deepEqual(account(prefer('cut')), {id: 'i7', by: 0, count: 2}, '손절은 재매수 기록과 무관하게 최근 손절 계좌');
  assert.equal(plain(vm.runInContext(`allocLink.account({ticker:'900099',prefer:[]})`, t.ctx)), null, '연결 계좌가 없으면 null');
  assert.deepEqual(plain(vm.runInContext(`allocLink.reflected('cut:a:9')`, t.ctx)), [], '반영 기록 없음');
  assert.deepEqual(plain(vm.runInContext(`allocLink.reflected('cut:a:1').map(x=>[x.g.name,x.it.id,x.shares])`, t.ctx)), [['가상계좌B', 'i7', -3]]);
});

test('손절·재매수 계좌: 누적 손절 체결을 고치면 이름 옆 현재 보유가 바뀌고 렌더는 기록을 바꾸지 않는다', () => {
  const {alloc, state, prices} = accountFixture(), t = ui(state, {alloc, prices, real: true});
  t.assetStore.saveSection = () => {};
  t.ctx.setTimeout = () => 1; t.ctx.clearTimeout = () => {};
  vm.runInContext('applyRebuyCut(1,{shares:4,price:9800})', t.ctx);
  assert.equal(alloc.groups[1].items[0].shares, 29);
  for(const kind of ['cut','buy'])assert.match(accountLine(t.els.rebuyMain.innerHTML, kind), /<b>가상국내ETF\(B\)<\/b><span class="buy-target-held">보유 29주<\/span>/);
  const before = JSON.stringify([state, t.assetStore.doc]);t.ctx.renderRebuy();
  assert.equal(JSON.stringify([state, t.assetStore.doc]), before);
});

test('손절·재매수 계좌: 수량 없는 금액 보유는 기존 소수 서식의 평가액을 이름 옆으로 옮긴다', () => {
  for(const shares of [null,undefined]){
    const {alloc, state, prices} = accountFixture();
    alloc.groups[1].items[0].shares = shares;alloc.groups[1].items[0].amount = 123.45;
    const before = JSON.stringify([state, alloc]), t = ui(state, {alloc, prices, real: true});
    for(const kind of ['cut','buy']){
      const line = accountLine(t.els.rebuyMain.innerHTML, kind);
      assert.match(line, /<b>가상국내ETF\(B\)<\/b><span class="buy-target-held">평가 123.5만원<\/span><\/div><small class="buy-target-info"><span>가상계좌B<\/span>/);
      assert.doesNotMatch(line, /주 보유/);
    }
    assert.equal(JSON.stringify([state, alloc]), before);
  }
});

test('손절 계좌: 빈 설명은 small·구분점을 생략하며 이름·그룹은 이스케이프한다', () => {
  const {alloc, state, prices} = accountFixture();alloc.groups = [alloc.groups[0]];alloc.groups[0].items = [alloc.groups[0].items[0]];
  delete alloc.trades;state.rebuy.items[0].cuts = [];alloc.groups[0].name = '';alloc.groups[0].items[0].name = '가상 <ETF>';
  const t = ui(state, {alloc, prices, real: true});let line = accountLine(t.els.rebuyMain.innerHTML,'cut');
  assert.match(line, /<b>가상 &lt;ETF&gt;<\/b><span class="buy-target-held">보유 120주<\/span>/);assert.doesNotMatch(line, /buy-target-info|<span> · <\/span>/);
  alloc.groups[0].name = '가상 <계좌>';const before = JSON.stringify([state, alloc]);t.ctx.renderRebuy();line = accountLine(t.els.rebuyMain.innerHTML,'cut');
  assert.match(line, /<small class="buy-target-info"><span>가상 &lt;계좌&gt;<\/span><\/small>/);assert.doesNotMatch(line, /class="cut"|<span> · <\/span>/);assert.equal(JSON.stringify([state, alloc]), before);
});

test('손절·재매수 계좌: 자산 배분에 연결 계좌가 없으면 계좌 줄·미반영 표시를 하지 않고, 수정 창은 같은 코드 계좌들을 안내한다', () => {
  const {alloc, state, prices} = accountFixture();
  state.rebuy.items[0].ticker = '900099';
  const t = ui(state, {alloc, prices, real: true});
  assert.doesNotMatch(t.els.rebuyMain.innerHTML, /rebuy-account|자산 배분 미반영/);

  const {alloc: a2, state: s2} = accountFixture();
  const u = ui(s2, {alloc: a2, prices, real: true});
  u.els.rEdit.onclick();
  assert.equal(u.form.elements.holding.value, '');
  assert.equal(u.els.rebuyHoldingHint.hidden, false);
  assert.match(u.els.rebuyHoldingHint.textContent, /같은 종목 코드의 자산 배분 계좌 2개\(가상국내ETF, 가상국내ETF\(B\)\)의 보유를 함께 봅니다/);
  u.pick('i1');
  assert.match(u.els.rebuyHoldingHint.textContent, /자산 배분 보유 \(같은 코드 계좌 2개 합계\) 150주를/);
});

function averageRebuy(shares=0,averagePrice=8000){
  const ticker='111111',item={id:'asset-example',name:'가상 ETF',ticker,shares,averagePrice};
  if(shares===undefined)delete item.shares;
  if(averagePrice===null)delete item.averagePrice;
  const alloc={groups:[{id:'example',name:'가상 계좌',items:[item]}]};
  const card={id:'example-rebuy',name:'가상 ETF',ticker,lowPrice:11000,currentPrice:9000,shares:40,
    steps:4,sellPct:25,cuts:[{shares:10,price:10000}],stages:[{name:'25선',price:9000}]};
  const h=ui({rebuy:{items:[card]}},{real:true,alloc,prices:{stocks:{[ticker]:{kind:'국내',close:9000}}}});
  const input=(selector,key,value)=>h.handlers[selector](String(value),{value:String(value),dataset:{[key]:'0:0'},setCustomValidity(){},getAttribute:()=>null});
  const key='rebuy:example-rebuy:25선:0';
  return {...h,item,card,alloc,key,api:vm.runInContext('allocLink',h.ctx),
    fill:n=>input('[data-tranche-qty]','trancheQty',n),
    price:n=>input('[data-tranche-exec]','trancheExec',n),
    entry:()=>alloc.trades?.[key]?.items[0]};
}

function averageRebuyWithBasis(shares,price){
  const h=averageRebuy(0,null),initial='buy:asset-example:start';
  h.api.check({key:initial,ticker:h.item.ticker,label:'가상 최초 매수',picks:[{id:h.item.id,unit:'shares',n:shares}],
    trade:{sign:1,qty:shares,price,currency:'KRW',ticker:h.item.ticker},commit:()=>initial});
  assert.equal(h.alloc.trades[initial].items[0].avgFresh,true);
  h.alloc.trades[initial].at='2026-12-04T09:00:00Z';
  return {...h,initial};
}

test('재매수: 0주에서 새 체결가를 쓰고 취소 뒤 남은 값은 다음 분할매수·재매수에 쓰이지 않는다',()=>{
  for(const previous of [8000,12000]){
    const h=averageRebuy(0,previous);h.fill(1);
    assert.equal(h.item.shares,1);assert.equal(h.item.averagePrice,9000);
    assert.deepEqual(plain(h.entry()),{id:h.item.id,shares:1,execPrice:9000});
    h.price(8800);assert.equal(h.item.averagePrice,8800);
    h.fill(0);
    assert.equal(h.item.shares,0);assert.equal(h.item.averagePrice,8800,'취소 뒤 0주에 값이 남아도 새 저장 필드 없음');
    assert.equal(h.entry(),undefined);assert.equal(h.api.holdingProfitLine(h.item),'','플래너에서도 0주의 평단을 보이지 않음');
    h.api.check({ticker:h.item.ticker,key:'buy:asset-example:end',label:'분할매수 가상 회차',
      trade:{sign:1,qty:2,price:8500,currency:'KRW'},commit:()=> 'buy:asset-example:end'});
    assert.equal(h.item.shares,2);assert.equal(h.item.averagePrice,8500,'분할매수는 0주 때 남은 값 대신 새 체결가 사용');
    h.api.uncheck('buy:asset-example:end',{currency:'KRW'});
    assert.equal(h.item.shares,0);assert.equal(h.item.averagePrice,8500);
    h.fill(1);assert.equal(h.item.averagePrice,9000,'재매수 역시 새 체결가 사용');
    assert.equal(h.writes.at(-1)[1].allocation.groups[0].items[0].averagePrice,9000);
  }
});

test('재매수: 가중평균, 수량·가격 정정, 취소, 처음 기록한 avgFresh 규칙을 유지한다',()=>{
  const h=averageRebuy(2,12000);h.fill(1);
  assert.equal(h.item.shares,3);assert.equal(h.item.averagePrice,11000);
  h.fill(2);assert.equal(h.item.shares,4);assert.equal(h.item.averagePrice,10500);
  h.price(8000);assert.equal(h.item.shares,4);assert.equal(h.item.averagePrice,10000);
  assert.equal(h.entry().execPrice,8000);
  h.fill(0);assert.equal(h.item.shares,2);assert.equal(h.item.averagePrice,12000);
  const fresh=averageRebuy(0,null);fresh.fill(1);assert.equal(fresh.entry().avgFresh,true);
  fresh.fill(0);assert.equal(fresh.item.shares,0);assert.equal(Object.hasOwn(fresh.item,'averagePrice'),false);
});

test('재매수: execPrice 표시 없는 옛 반영, 통화 불일치, 금액 계좌, 손절 반영·취소는 평균가를 건드리지 않는다',()=>{
  const old=averageRebuy(0,8000);old.fill(1);
  delete old.entry().execPrice;old.item.averagePrice=8000;
  old.price(8500);old.fill(2);
  assert.equal(old.item.averagePrice,8000);assert.equal(Object.hasOwn(old.entry(),'execPrice'),false);
  old.fill(0);assert.equal(old.item.averagePrice,8000);
  for(const mode of ['mismatched','amount','cut']){
    const h=averageRebuy(2,12000),key=mode==='cut'?'cut:example-rebuy:0':h.key;
    if(mode==='amount'){delete h.item.shares;h.item.amount=10;}
    h.api.check({ticker:h.item.ticker,key,label:'가상 체결',trade:{sign:mode==='cut'?-1:1,qty:1,price:9000,currency:mode==='mismatched'?'USD':'KRW'},commit:()=>key});
    assert.ok(h.alloc.trades[key]);
    assert.equal(h.item.averagePrice,12000);assert.equal(Object.hasOwn(h.alloc.trades[key].items[0],'execPrice'),false);
    h.api.uncheck(key,{currency:'KRW',ticker:h.item.ticker});
    assert.equal(h.item.averagePrice,12000);assert.equal(h.alloc.trades?.[key],undefined);
  }
});

test('초기화에서 반영 되돌리기는 재매수 평균가도 되돌리고 유지 선택은 그대로 둔다',()=>{
  for(const revert of [false,true]){
    const h=averageRebuyWithBasis(4,12000);
    h.card.cuts=[];
    h.ctx.applyRebuyCut(0,{shares:2,price:10000});
    h.alloc.trades['cut:example-rebuy:0'].at='2026-12-04T10:00:00Z';
    assert.equal(h.item.shares,2);assert.equal(h.item.averagePrice,12000);
    h.fill(1);assert.equal(h.item.shares,3);assert.equal(h.item.averagePrice,11000);
    const confirms=[true,revert];
    h.ctx.confirm=()=>confirms.shift();
    h.els.rReset.onclick();
    assert.deepEqual(confirms,[]);
    assert.deepEqual(Object.keys(h.alloc.trades),[h.initial]);
    assert.deepEqual([h.item.shares,h.item.averagePrice],revert?[4,12000]:[3,11000]);
  }
});

test('전량 손절 뒤 재매수: 평단을 알 수 없는 취소·손절 정정·초기화는 양쪽 저장을 막는다',()=>{
  for(const action of ['buy-undo','cut-undo','cut-edit','reset']){
    const h=averageRebuy(4,12000);
    h.card.cuts=[];
    h.ctx.applyRebuyCut(0,{shares:4,price:10000});
    assert.deepEqual([h.item.shares,h.item.averagePrice],[0,12000]);
    h.fill(1);
    assert.deepEqual([h.item.shares,h.item.averagePrice],[1,9000]);
    const snapshot=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    if(action==='buy-undo')h.fill(0);
    if(action==='cut-undo')h.ctx.applyRebuyCut(0,null);
    if(action==='cut-edit')h.ctx.applyRebuyCut(0,{shares:3,price:10000});
    if(action==='reset')h.els.rReset.onclick();
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),snapshot,action);
    assert.equal(h.writes.length,writes,action);
    const confirms=[true,false];
    h.ctx.confirm=()=>confirms.shift();
    h.els.rReset.onclick();
    assert.equal(h.alloc.trades,undefined,'보유량 유지 선택은 여전히 가능');
    assert.deepEqual([h.item.shares,h.item.averagePrice],[1,9000]);
  }
});

test('부분 손절 뒤 재매수: 앞선 손절만 취소·정정하지 않고 정상 순서 취소를 허용한다',()=>{
  for(const action of ['undo','decrease','increase']){
    const h=averageRebuyWithBasis(4,12000);h.card.cuts=[];
    h.ctx.applyRebuyCut(0,{shares:2,price:10000});
    const cut='cut:example-rebuy:0';
    h.alloc.trades[cut].at='2026-12-04T10:00:00Z';
    h.fill(1);
    assert.deepEqual([h.item.shares,h.item.averagePrice],[3,11000]);
    const snapshot=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    h.ctx.applyRebuyCut(0,action==='undo'?null:{shares:action==='increase'?3:1,price:10000});
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),snapshot,action);
    assert.equal(h.writes.length,writes);
    h.fill(0);h.ctx.applyRebuyCut(0,null);
    assert.deepEqual([h.item.shares,h.item.averagePrice],[4,12000]);
  }
});

test('전량 손절 뒤 두 번 재매수했으면 새 평단 증거를 남기는 일부 매수 취소는 가능하다',()=>{
  const h=averageRebuy(4,12000);h.card.cuts=[];
  h.ctx.applyRebuyCut(0,{shares:4,price:10000});
  h.alloc.trades['cut:example-rebuy:0'].at='2026-12-04T10:00:00Z';
  h.fill(1);
  const later='rebuy:example-rebuy:25선:1';
  h.ctx.applyRebuyBuy(0,1,{shares:1,price:8000});
  assert.deepEqual([h.item.shares,h.item.averagePrice],[2,8500]);
  assert.ok(h.alloc.trades[later]);
  h.ctx.applyRebuyBuy(0,1,null);
  assert.equal(h.alloc.trades[later],undefined);
  assert.deepEqual([h.item.shares,h.item.averagePrice],[1,9000]);
  const snapshot=JSON.stringify([h.ctx.state,h.alloc]);
  h.fill(0);h.ctx.applyRebuyCut(0,null);
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),snapshot,'마지막 증거를 지우거나 옛 수량을 복원하는 동작은 계속 차단');
});

test('전량 손절 기준을 볼 때 같은 계좌에 나중에 더한 분할매수도 포함한다',()=>{
  const h=averageRebuy(4,12000);h.card.cuts=[];
  h.ctx.applyRebuyCut(0,{shares:4,price:10000});
  h.alloc.trades['cut:example-rebuy:0'].at='2026-12-04T10:00:00Z';
  h.fill(1);
  const key='buy:asset-example:end';
  h.api.check({ticker:h.item.ticker,key,label:'가상 분할매수',
    trade:{sign:1,qty:1,price:7000,currency:'KRW'},commit:()=>key});
  assert.deepEqual([h.item.shares,h.item.averagePrice],[2,8000]);
  const snapshot=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
  h.fill(0);h.ctx.applyRebuyCut(0,null);h.els.rReset.onclick();
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),snapshot);
  assert.equal(h.writes.length,writes);
});

test('재매수 뒤 부분 매도 기록이 남으면 매수 취소·정정으로 남은 계좌 평단을 역산하지 않는다',()=>{
  const h=averageRebuy(4,12000);h.fill(2);
  h.alloc.trades[h.key].at='2026-12-04T10:00:00Z';
  const key='sell:example:0';
  h.api.check({ticker:h.item.ticker,key,label:'가상 분할매도',
    trade:{sign:-1,qty:2,price:9000,currency:'KRW'},commit:()=>key});
  assert.deepEqual([h.item.shares,h.item.averagePrice],[4,11000]);
  const snapshot=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
  h.fill(0);h.price(8500);h.fill(3);
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),snapshot);
  assert.equal(h.writes.length,writes);
  h.api.uncheck(key,{currency:'KRW',ticker:h.item.ticker});
  assert.equal(h.item.shares,6,'뒤의 매도를 먼저 되돌리는 건 안전하다');
  h.fill(0);
  assert.deepEqual([h.item.shares,h.item.averagePrice],[4,12000]);
});

test('저장된 보유량이나 평단으로 이전 재매수 원가를 역산할 수 없으면 양쪽 변경을 막는다',()=>{
  for(const edit of ['low-average','unset-average','zero-shares','unset-shares']){
    const h=averageRebuy(2,12000);h.fill(1);
    if(edit==='low-average')h.item.averagePrice=2000;
    if(edit==='unset-average')delete h.item.averagePrice;
    if(edit==='zero-shares')h.item.shares=0;
    if(edit==='unset-shares')delete h.item.shares;
    const snapshot=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    h.price(8000);h.fill(2);h.fill(0);h.els.rReset.onclick();
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),snapshot,edit);
    assert.equal(h.writes.length,writes,edit);
  }
});

test('재매수 뒤 전량 손절하고 일반 분할매수로 새 평단을 만든 경우 옛 손절을 자동 복원하지 않는다',()=>{
  for(const ordinaryCanceled of [false,true]){
    const h=averageRebuy(4,12000);
    h.fill(2);
    h.alloc.trades[h.key].at='2026-12-04T10:00:00Z';
    h.ctx.applyRebuyCut(1,{shares:6,price:10000});
    h.alloc.trades['cut:example-rebuy:1'].at='2026-12-04T11:00:00Z';
    assert.deepEqual([h.item.shares,h.item.averagePrice],[0,11000]);
    const key='buy:asset-example:end';
    h.api.check({ticker:h.item.ticker,key,label:'가상 분할매수',
      trade:{sign:1,qty:1,price:7000,currency:'KRW'},commit:()=>key});
    assert.deepEqual([h.item.shares,h.item.averagePrice],[1,7000]);
    if(ordinaryCanceled){
      h.api.uncheck(key,{currency:'KRW',ticker:h.item.ticker});
      assert.deepEqual([h.item.shares,h.item.averagePrice],[0,7000]);
    }
    const snapshot=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    h.ctx.applyRebuyCut(1,null);h.els.rReset.onclick();
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),snapshot);
    assert.equal(h.writes.length,writes);
  }
});

test('일반 분할매도로 전량 매도한 뒤에는 옛 평단을 잃은 마지막 재매수 취소부터 막는다',()=>{
  const h=averageRebuy(4,12000),get=h.ctx.$;
  h.ctx.$=key=>{const el=get(key);el.addEventListener??=()=>{};el.querySelector??=sel=>sel.includes("close")?{addEventListener(){}}:null;return el;};
  h.ctx.addEventListener=()=>{};
  vm.runInContext(read('plans.js'),h.ctx);
  const p={id:'external-example',title:'가상 일반 분할매도',ticker:h.item.ticker,currency:'KRW',holdings:[{shares:4}],
    stages:1,startPrice:10000,endPrice:10000,checked:[false]};
  h.ctx.state.plans=[p];
  h.ctx.recordPlanFill(p,0,4,()=>{});
  const sale='sell:external-example:0';
  h.alloc.trades[sale].at='2026-12-04T10:00:00Z';
  assert.deepEqual([h.item.shares,h.item.averagePrice],[0,12000]);
  h.fill(1);
  Object.assign(h.item,{shares:2,averagePrice:9500});
  const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
  h.fill(0);h.ctx.recordPlanFill(p,0,0,()=>{});
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before);
  assert.equal(h.writes.length,writes);
});

test('후속 매수와 평단이 같아도 같은 수량 단위의 입증된 부분 손절은 복원한다',()=>{
  const h=averageRebuyWithBasis(4,12000);h.card.cuts=[];
  h.ctx.applyRebuyCut(0,{shares:2,price:13000});
  h.alloc.trades['cut:example-rebuy:0'].at='2026-12-04T10:00:00Z';
  h.fill(1);h.price(12000);
  assert.deepEqual([h.item.shares,h.item.averagePrice],[3,12000]);
  h.els.rReset.onclick();
  assert.deepEqual(Object.keys(h.alloc.trades),[h.initial]);
  assert.deepEqual([h.item.shares,h.item.averagePrice],[4,12000]);
});

test('여러 계좌라도 기존 최초 평단 표식과 계좌 수량으로 증명 가능한 부분 손절은 복원한다',()=>{
  const h=averageRebuy(0,null),other={id:'asset-other',name:'가상 계좌 B',ticker:h.item.ticker,shares:5,averagePrice:15000};
  h.alloc.groups[0].items.push(other);h.card.shares=9;
  const initial='buy:asset-example:start',cut='cut:example-rebuy:0';
  const pick=(key,sign,qty,price,commit)=>h.api.check({key,ticker:h.item.ticker,label:'가상 회차',
    picks:[{id:h.item.id,unit:'shares',n:qty}],trade:{sign,qty,price,currency:'KRW',ticker:h.item.ticker},commit});
  pick(initial,1,4,12000,()=>initial);
  assert.equal(h.alloc.trades[initial].items[0].avgFresh,true);
  h.alloc.trades[initial].at='2026-12-04T09:00:00Z';
  pick(cut,-1,2,10000,()=>{h.card.cuts=[{shares:2,price:10000}];return cut;});
  h.alloc.trades[cut].at='2026-12-04T10:00:00Z';
  pick(h.key,1,1,9000,()=>{h.card.stages[0].buys=[{shares:1,price:9000}];return h.key;});
  assert.deepEqual([h.item.shares,h.item.averagePrice],[3,11000]);
  h.els.rReset.onclick();
  assert.deepEqual(Object.keys(h.alloc.trades),[initial]);
  assert.deepEqual([h.item.shares,h.item.averagePrice,other.shares,other.averagePrice],[4,12000,5,15000]);
});

test('첫 재매수가 새 평단을 만든 계좌는 뒤 부분 손절 후에도 입증된 체결을 정정·취소한다',()=>{
  for(const amend of [false,true]){
    const h=averageRebuy(0,null);
    h.fill(2);
    assert.deepEqual([h.item.shares,h.item.averagePrice],[2,9000]);
    assert.equal(h.entry().avgFresh,true);
    h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
    const cut='cut:example-rebuy:1';
    h.ctx.applyRebuyCut(1,{shares:1,price:9000});
    h.alloc.trades[cut].at='2026-12-04T10:00:00Z';
    const later='rebuy:example-rebuy:25선:1';
    h.ctx.applyRebuyBuy(0,1,{shares:1,price:7000});
    assert.deepEqual([h.item.shares,h.item.averagePrice],[2,8000]);
    if(amend){
      h.handlers['[data-tranche-exec]']('8000',{value:'8000',dataset:{trancheExec:'0:1'},setCustomValidity(){},getAttribute:()=>null});
      assert.equal(h.alloc.trades[later].items[0].execPrice,8000);
      assert.deepEqual([h.item.shares,h.item.averagePrice],[2,8500]);
    }else{
      h.ctx.applyRebuyBuy(0,1,null);
      assert.equal(h.alloc.trades[later],undefined);
      assert.deepEqual([h.item.shares,h.item.averagePrice],[1,9000]);
    }
    assert.ok(h.alloc.trades[cut]);
  }
});

test('첫 평단 표식 뒤 수동 0주를 거쳐 수량 장부만 일치하면 원가 불일치로 복원을 막는다',()=>{
  for(const multiple of [false,true]){
    const h=averageRebuy(0,null),other={id:'asset-other',name:'가상 계좌 B',ticker:h.item.ticker,shares:5,averagePrice:15000};
    if(multiple)h.alloc.groups[0].items.push(other);
    h.card.shares=multiple?9:4;
    const initial='buy:asset-example:start',cut='cut:example-rebuy:0';
    const pick=(key,sign,qty,price,commit)=>h.api.check({key,ticker:h.item.ticker,label:'가상 회차',
      picks:[{id:h.item.id,unit:'shares',n:qty}],trade:{sign,qty,price,currency:'KRW',ticker:h.item.ticker},commit});
    pick(initial,1,4,12000,()=>initial);
    assert.equal(h.alloc.trades[initial].items[0].avgFresh,true);
    h.alloc.trades[initial].at='2026-12-04T09:00:00Z';
    pick(cut,-1,2,10000,()=>{h.card.cuts=[{shares:2,price:10000}];return cut;});
    h.alloc.trades[cut].at='2026-12-04T10:00:00Z';
    h.item.shares=0;
    pick(h.key,1,1,9000,()=>{h.card.stages[0].buys=[{shares:1,price:9000}];return h.key;});
    assert.deepEqual([h.item.shares,h.item.averagePrice],[1,9000]);
    h.item.shares=3; // 장부상 4-2+1과 같아도 장부로 계산한 평단(11,000원)은 아니다.
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    h.price(8000);h.fill(2);h.els.rReset.onclick();
    h.fill(0);
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,multiple?'다계좌':'단일 계좌 fallback도 금지');
    assert.equal(h.writes.length,writes);
    pick('rebuy:example-rebuy:25선:1',1,1,7000,()=>{
      h.card.stages[0].buys[1]={shares:1,price:7000};return 'rebuy:example-rebuy:25선:1';
    });
    assert.equal(h.item.shares,4);
    const withTwo=JSON.stringify([h.ctx.state,h.alloc]),writesWithTwo=h.writes.length;
    h.fill(0);
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),withTwo,'장부가 맞지 않으면 표식이 남아도 일부 취소 금지');
    assert.equal(h.writes.length,writesWithTwo);
  }
});

test('첫 평단 표식이 없으면 수량 장부만 맞아도 재매수 정정·취소·초기화를 보류한다',()=>{
  const h=averageRebuy(4,12000);h.card.cuts=[];
  h.ctx.applyRebuyCut(0,{shares:2,price:10000});
  h.alloc.trades['cut:example-rebuy:0'].at='2026-12-04T10:00:00Z';
  h.item.shares=0;h.fill(1);h.item.shares=3;
  const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
  h.price(8000);h.fill(2);h.fill(0);h.els.rReset.onclick();
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before);
  assert.equal(h.writes.length,writes);
});

test('매도 기록이 없어도 최초 평단 표식 이후 원가가 원장과 다르면 재매수 정정과 취소를 막는다',()=>{
  const h=averageRebuyWithBasis(4,12000);
  h.item.shares=0;h.fill(1);h.item.shares=5;
  const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
  h.price(8000);h.fill(2);h.fill(0);h.els.rReset.onclick();
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before);
  assert.equal(h.writes.length,writes);
});

test('매도 이후 확인된 새 매수가 현재 보유 전부면 옛 평단은 복원하지 않고 체결가만 정정한다',()=>{
  const h=averageRebuy(4,12000);h.card.cuts=[];
  h.ctx.applyRebuyCut(0,{shares:4,price:10000});
  h.alloc.trades['cut:example-rebuy:0'].at='2026-12-04T10:00:00Z';
  h.fill(1);h.price(8000);
  assert.deepEqual([h.item.shares,h.item.averagePrice],[1,8000]);
  assert.equal(h.entry().execPrice,8000);
  const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
  h.els.rReset.onclick();
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before);
  assert.equal(h.writes.length,writes);
});

test('전량 손절·재매수 뒤 수동으로 수량만 늘려도 옛 평단이 입증되지는 않는다',()=>{
  for(const change of ['qty','price','another-buy']){
    const h=averageRebuy(4,12000);h.card.cuts=[];
    h.ctx.applyRebuyCut(0,{shares:4,price:10000});
    assert.equal(h.card.shares,4,'첫 실제 손절 때 이탈 전 보유량이 계획에 고정된다');
    h.alloc.trades['cut:example-rebuy:0'].at='2026-12-04T10:00:00Z';
    h.fill(1);
    assert.deepEqual([h.item.shares,h.item.averagePrice],[1,9000]);
    h.item.shares=2;
    if(change==='price')h.item.averagePrice=9500;
    if(change==='another-buy')h.ctx.applyRebuyBuy(0,1,{shares:1,price:7000});
    const snapshot=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    h.ctx.applyRebuyCut(0,null);h.els.rReset.onclick();
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),snapshot,change);
    assert.equal(h.writes.length,writes,change);
    h.fill(0);
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),snapshot,'원가를 확인할 수 없으면 일부 취소도 하지 않음');
    assert.equal(h.writes.length,writes);
  }
});

test('카드의 여러 계좌 중 한 계좌만 전량 손절했다면 수동 보유 불일치에 한해 복원을 보류한다',()=>{
  const h=averageRebuy(4,12000),other={id:'asset-other',name:'가상 계좌 B',ticker:h.item.ticker,shares:5,averagePrice:12000};
  h.alloc.groups[0].items.push(other);h.card.shares=9;
  const cut='cut:example-rebuy:0';
  h.api.check({key:cut,ticker:h.item.ticker,picks:[{id:h.item.id,unit:'shares',n:4}],
    trade:{sign:-1,qty:4,price:10000,currency:'KRW'},commit:()=>{h.card.cuts=[{shares:4,price:10000}];return cut;}});
  h.alloc.trades[cut].at='2026-12-04T10:00:00Z';
  h.api.check({key:h.key,ticker:h.item.ticker,picks:[{id:h.item.id,unit:'shares',n:1}],
    trade:{sign:1,qty:1,price:9000,currency:'KRW',ticker:h.item.ticker},
    commit:()=>{h.card.stages[0].buys=[{shares:1,price:9000}];return h.key;}});
  Object.assign(h.item,{shares:2,averagePrice:9500});
  const snapshot=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
  h.els.rReset.onclick();h.fill(0);
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),snapshot);
  assert.equal(h.writes.length,writes);
});

test('여러 계좌의 재매수를 줄여 실제 반영이 0주가 되어도 옛 전량 손절 복원을 막는다',()=>{
  const h=averageRebuy(4,12000),other={id:'asset-other',name:'가상 계좌 B',ticker:h.item.ticker,shares:5,averagePrice:12000};
  h.alloc.groups[0].items.push(other);
  const cut='cut:example-rebuy:0';
  h.api.check({key:cut,ticker:h.item.ticker,label:'가상 전량 손절',
    picks:[{id:h.item.id,unit:'shares',n:4}],trade:{sign:-1,qty:4,price:10000,currency:'KRW'},
    commit:()=>{h.card.cuts=[{shares:4,price:10000}];return cut;}});
  h.alloc.trades[cut].at='2026-12-04T10:00:00Z';
  assert.deepEqual([h.item.shares,other.shares],[0,5]);
  h.api.check({ticker:h.item.ticker,key:h.key,label:'가상 재매수',
    picks:[{id:h.item.id,unit:'shares',n:1},{id:other.id,unit:'shares',n:2}],
    trade:{sign:1,qty:3,price:9000,currency:'KRW',ticker:h.item.ticker},
    commit:()=>{h.card.stages[0].buys=[{shares:3,price:9000}];return h.key;}});
  assert.deepEqual([h.item.shares,other.shares],[1,7]);
  h.fill(1);
  assert.deepEqual([h.item.shares,other.shares],[0,6]);
  const row=h.alloc.trades[h.key].items.find(e=>e.id===h.item.id);
  assert.equal(row.shares,0);assert.equal(row.execPrice,9000);assert.ok(row.exact>0);
  for(const shares of [0,1]){
    h.item.shares=shares; // 수동 수량 증가도 반올림 전 체결의 옛 평단을 다시 만들지는 않는다.
    const snapshot=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    h.ctx.applyRebuyCut(0,null);
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),snapshot,shares);
    assert.equal(h.writes.length,writes);
  }
});

test('옛 체결을 섞어 두 가지 초기화 순서의 보유량이 다르면 양쪽 기록을 보존한다',()=>{
  const h=averageRebuy(4,12000);
  h.fill(1);
  h.alloc.trades[h.key].at='2026-12-04T10:00:00Z';
  h.ctx.applyRebuyCut(1,{shares:3,price:10000});
  h.alloc.trades['cut:example-rebuy:1'].at='2026-12-04T11:00:00Z';
  h.ctx.applyRebuyBuy(0,1,{shares:2,price:9500});
  const legacy=h.alloc.trades['rebuy:example-rebuy:25선:1'];
  legacy.at='2026-12-04T12:00:00Z';
  delete legacy.items[0].execPrice;
  Object.assign(h.item,{shares:1,averagePrice:11400});
  const snapshot=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
  h.els.rReset.onclick();
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),snapshot);
  assert.equal(h.writes.length,writes);
  // 평단 표식은 A에만 있고, B의 옛 기록은 두 복원 순서 사이에 수량이 달라진다.
  const mixed=averageRebuy(2,12000);
  mixed.fill(1);
  mixed.alloc.trades[mixed.key].at='2026-12-04T10:00:00Z';
  const other={id:'asset-other',name:'가상 계좌 B',ticker:mixed.item.ticker,shares:1,averagePrice:15000};
  mixed.alloc.groups[0].items.push(other);
  mixed.card.cuts[1]={shares:3,price:10000};
  mixed.card.stages[0].buys[1]={shares:2,price:9500};
  mixed.alloc.trades['cut:example-rebuy:1']={label:'가상 옛 손절',at:'2026-12-04T11:00:00Z',qty:3,price:10000,items:[{id:other.id,shares:-3}]};
  mixed.alloc.trades['rebuy:example-rebuy:25선:1']={label:'가상 옛 재매수',at:'2026-12-04T12:00:00Z',qty:2,price:9500,items:[{id:other.id,shares:2}]};
  const before=JSON.stringify([mixed.ctx.state,mixed.alloc]),saved=mixed.writes.length;
  mixed.els.rReset.onclick();
  assert.equal(JSON.stringify([mixed.ctx.state,mixed.alloc]),before,'다른 계좌에서만 순서 차이가 생겨도 양쪽을 보존');
  assert.equal(mixed.writes.length,saved);
});

test('같은 명목 주수라도 환산 손절가가 실제 계좌 수량을 바꾸면 늦은 정정을 막는다',()=>{
  const h=averageRebuy(4,12000),cut='cut:example-rebuy:0';
  h.item.ticker='222222';h.item.tradeTicker='111111';
  h.api.check({ticker:'222222',key:cut,label:'가상 환산 손절',
    picks:[{id:h.item.id,unit:'shares',n:2}],
    trade:{sign:-1,qty:2,price:10000,currency:'KRW'},commit:()=>{h.card.cuts=[{shares:2,price:10000}];return cut;}});
  assert.equal(h.alloc.trades[cut].items[0].converted,true);
  h.alloc.trades[cut].at='2026-12-04T10:00:00Z';
  h.fill(1);
  assert.deepEqual([h.item.shares,h.item.averagePrice],[3,11000]);
  const price=value=>h.handlers["[data-cut-price]"](value,{value,dataset:{cutPrice:"0"},setCustomValidity(){},getAttribute:()=>null});
  price("10100");
  assert.equal(h.card.cuts[0].price,10100,"반올림 뒤 실제 매도 수량이 같으면 가격 정정을 허용");
  assert.deepEqual([h.item.shares,h.item.averagePrice],[3,11000]);
  assert.equal(h.alloc.trades[cut].items[0].shares,-2);
  const snapshot=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
  price("15000");
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),snapshot);
  assert.equal(h.writes.length,writes);
});

test('재매수 앞뒤에 손절이 있어도 뒤 손절 복원을 포함하면 가능한 일괄 초기화를 허용한다',()=>{
  const h=averageRebuyWithBasis(8,12000);h.card.cuts=[];
  h.ctx.applyRebuyCut(0,{shares:2,price:10000});
  h.alloc.trades['cut:example-rebuy:0'].at='2026-12-04T10:00:00Z';
  h.fill(2);
  h.alloc.trades[h.key].at='2026-12-04T11:00:00Z';
  h.ctx.applyRebuyCut(1,{shares:7,price:10000});
  assert.deepEqual([h.item.shares,h.item.averagePrice],[1,11250]);
  h.els.rReset.onclick();
  assert.deepEqual(Object.keys(h.alloc.trades),[h.initial]);
  assert.deepEqual([h.item.shares,h.item.averagePrice],[8,12000]);
});

test('초기화는 뒤의 손절을 먼저 풀면 원가가 복원되는 정상 사례를 막지 않는다',()=>{
  const h=averageRebuy(4,12000);
  h.fill(2);
  h.alloc.trades[h.key].at='2026-12-04T10:00:00Z';
  h.ctx.applyRebuyCut(1,{shares:5,price:10000});
  assert.deepEqual([h.item.shares,h.item.averagePrice],[1,11000]);
  h.els.rReset.onclick();
  assert.equal(h.alloc.trades,undefined);
  assert.deepEqual([h.item.shares,h.item.averagePrice],[4,12000]);
});

test('재매수 한 회차를 여러 계좌에 반영해도 최초 평균가를 맞추지 않은 계좌는 뒤늦게 맞추지 않는다',()=>{
  for(const existing of ['unmeasured','later-manual']){
    const h=averageRebuy(2,12000),other={id:'asset-other',name:'가상 계좌 B',ticker:h.item.ticker};
    if(existing==='unmeasured')other.averagePrice=15000;
    else other.shares=3;
    h.alloc.groups[0].items.push(other);
    h.api.check({ticker:h.item.ticker,key:h.key,label:'가상 재매수',
      picks:[{id:h.item.id,unit:'shares',n:1},{id:other.id,unit:'shares',n:1}],
      trade:{sign:1,qty:2,price:9000,currency:'KRW',ticker:h.item.ticker},
      commit:()=>{h.card.stages[0].buys=[{shares:2,price:9000}];return h.key;}});
    assert.equal(h.item.averagePrice,11000);
    const row=()=>h.alloc.trades[h.key].items.find(e=>e.id===other.id);
    assert.equal(Object.hasOwn(row(),'execPrice'),false);
    assert.equal(other.averagePrice,existing==='unmeasured'?15000:undefined);
    if(existing==='later-manual')other.averagePrice=15000;
    h.price(8000);
    assert.equal(h.item.averagePrice,10666.6666667);
    assert.equal(other.averagePrice,15000);
    assert.equal(Object.hasOwn(row(),'execPrice'),false);
    h.fill(0);
    assert.ok(Math.abs(h.item.averagePrice-12000)<1e-6);
    assert.equal(other.averagePrice,15000);
  }
});

test('초기화 시 보유가 모자라 평단을 역산할 수 없으면 양쪽 기록을 보존한다',()=>{
  const h=averageRebuy(4,12000);
  h.card.cuts=[];
  h.ctx.applyRebuyCut(0,{shares:2,price:10000});
  h.fill(1);
  h.item.shares=0;
  const snapshot=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
  h.els.rReset.onclick();
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),snapshot);
  assert.equal(h.writes.length,writes);
});

test('재매수 취소·정정: 선택 분할의 계좌 단위를 기록만으로 알 수 없으면 보류한다',()=>{
  for(const selection of ['both','holding','trade','planner']){
    const h=averageRebuy(2,12000);h.fill(1);
    const run=vm.runInContext(`(planner, assets, options, selection)=>{
      const groups={};
      if(selection==="trade"||selection==="planner")groups.allocation=false;
      if(selection==="holding"||selection==="planner")groups.trades=false;
      const step=applySplit(planner,assets,splitPreview(planner,assets,options),{groups});
      return {...step,plannerData:appendSplitLog(step.plannerData,{...options,id:"example-split",
        appliedAt:options.exDate+"T10:00:00Z",planner:step.plannerChanged,assets:step.assetsChanged,
        plannerTrades:step.plannerTrades,assetsTrades:step.assetsTrades})};
    }`,h.ctx);
    const options={ticker:'111111',from:1,to:2,exDate:'2026-12-05'};
    h.alloc.trades[h.key].at='2026-12-04T10:00:00Z';
    const next=run(h.ctx.state,h.assetStore.doc,options,selection);
    const item=next.assetsDoc.allocation.groups[0].items[0];
    const expected={both:[6,5500,2,4500],holding:[6,5500,1,9000],trade:[3,11000,2,4500],planner:[3,11000,1,9000]};
    const entry=next.assetsDoc.allocation.trades[h.key].items[0];
    assert.deepEqual([item.shares,item.averagePrice,entry.shares,entry.execPrice],expected[selection],selection);
    h.ctx.state=next.plannerData;h.assetStore.doc=next.assetsDoc;h.ctx.renderRebuy();
    const snapshot=JSON.stringify([h.ctx.state,h.assetStore.doc]),writes=h.writes.length;
    if(selection==='planner'){
      h.fill(0);
      assert.deepEqual([item.shares,item.averagePrice],[2,12000],'플래너 단측 분할은 계좌와 반영량 동시 단위 유지');
    }else{
      h.price(8000);h.fill(3);h.fill(0);h.els.rReset.onclick();
      h.api.check({ticker:item.ticker,key:h.key,label:'가상 재반영',
        trade:{sign:1,qty:2,price:9000,currency:'KRW',ticker:item.ticker},
        commit:()=>assert.fail('기존 반영을 덮어쓰기 전에 보류')});
      assert.equal(JSON.stringify([h.ctx.state,h.assetStore.doc]),snapshot,selection);
      assert.equal(h.writes.length,writes,selection);
    }
  }
});

test('계좌 또는 재매수 카드 종목을 바꾸면 옛 체결가 정정이 다른 종목 평단을 오염시키지 않는다',()=>{
  for(const changed of ['account','card']){
    const h=averageRebuy(2,12000);
    h.fill(1);assert.equal(h.item.averagePrice,11000);
    if(changed==='account'){h.item.ticker='111112';h.item.averagePrice=15000;}
    else h.card.ticker='111112';
    const average=h.item.averagePrice;
    h.price(8000);
    assert.equal(h.item.averagePrice,average);
    assert.equal(h.entry().execPrice,9000);
    h.fill(0);assert.equal(h.item.averagePrice,average);
  }
});

test('재매수: 수량 미입력 계좌의 기존 평균가를 0주로 해석해 덮어쓰지 않는다',()=>{
  const h=averageRebuy(0,12000);
  delete h.item.shares;
  h.fill(1);
  assert.equal(h.item.shares,1);
  assert.equal(h.item.averagePrice,12000);
  assert.equal(Object.hasOwn(h.entry(),'execPrice'),false,'기존 평단에 합산하지 않은 회차');
  h.price(8500);h.fill(2);
  assert.equal(h.item.averagePrice,12000);
  h.fill(0);
  assert.equal(Object.hasOwn(h.item,'shares'),false);
  assert.equal(h.item.averagePrice,12000,'수량 미입력 복귀 뒤 최초 입력값만 남김');
});

test('매도 없는 첫 재매수 자체의 원가 표식과 실제 계좌가 다르면 양쪽을 유지한다',()=>{
  for(const op of ['price','qty','cancel','reset']){
    const h=averageRebuy(0,null);h.fill(2);
    assert.equal(h.entry().avgFresh,true);
    h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
    Object.assign(h.item,{shares:0}); // 사용자에 의한 기존 보유 정리
    Object.assign(h.item,{shares:2,averagePrice:11000});
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    if(op==='price')h.price(8000);
    if(op==='qty')h.fill(3);
    if(op==='cancel')h.fill(0);
    if(op==='reset')h.els.rReset.onclick();
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,op);
    assert.equal(h.writes.length,writes,op);
  }
});

test('매도 없이 재매수 배정이 0주로 반올림돼도 다음 수량 정정 전에 해당 계좌 원가를 대조한다',()=>{
  for(const correct of [false,true]){
    const h=averageRebuyWithBasis(4,12000),other={id:'asset-rounding',name:'가상 계좌 B',ticker:h.item.ticker,shares:8,averagePrice:12000};
    h.alloc.groups[0].items.push(other);
    h.api.check({ticker:h.item.ticker,key:h.key,label:'가상 재매수',
      picks:[{id:h.item.id,unit:'shares',n:1},{id:other.id,unit:'shares',n:2}],
      trade:{sign:1,qty:3,price:9000,currency:'KRW',ticker:h.item.ticker},
      commit:()=>{h.card.stages[0].buys=[{shares:3,price:9000}];return h.key;}});
    h.alloc.trades[h.key].at='2026-12-04T10:00:00Z';
    h.fill(1);
    assert.deepEqual([h.item.shares,h.item.averagePrice,other.shares],[4,12000,9]);
    assert.equal(h.entry().shares,0);assert.equal(h.entry().execPrice,9000);assert.ok(h.entry().exact>0);
    if(!correct)h.item.averagePrice=10000;
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    h.fill(3);
    if(correct)assert.deepEqual([h.item.shares,h.item.averagePrice,other.shares],[5,11400,10]);
    else{
      assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before);
      assert.equal(h.writes.length,writes);
    }
  }
});

test('새 최초 평단보다 오래된 비선택 전량 매도는 입증된 뒤 재매수의 정정과 취소를 막지 않는다',()=>{
  for(const [amend,valid] of [[false,true],[true,true],[false,false],[true,false]]){
    const h=averageRebuy(4,null),sale='sell:pre-rebuy:0',cut='cut:example-rebuy:1';
    h.api.check({key:sale,ticker:h.item.ticker,trade:{sign:-1,qty:4,price:10000,currency:'KRW'},commit:()=>sale});
    h.alloc.trades[sale].at='2026-12-04T08:00:00Z';
    assert.equal(h.item.shares,0);
    h.fill(2);
    assert.equal(h.entry().avgFresh,true);
    h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
    h.ctx.applyRebuyCut(1,{shares:1,price:9000});
    h.alloc.trades[cut].at='2026-12-04T10:00:00Z';
    const later='rebuy:example-rebuy:25선:1';
    h.ctx.applyRebuyBuy(0,1,{shares:1,price:7000});
    h.alloc.trades[later].at='2026-12-04T11:00:00Z';
    assert.deepEqual([h.item.shares,h.item.averagePrice],[2,8000]);
    const saleBefore=JSON.stringify(h.alloc.trades[sale]);
    if(!valid)h.item.averagePrice=8500;
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    if(amend){
      h.handlers['[data-tranche-exec]']('8000',{value:'8000',dataset:{trancheExec:'0:1'},setCustomValidity(){},getAttribute:()=>null});
      if(valid){
        assert.equal(h.alloc.trades[later].items[0].execPrice,8000);
        assert.deepEqual([h.item.shares,h.item.averagePrice],[2,8500]);
      }
    }else{
      h.ctx.applyRebuyBuy(0,1,null);
      if(valid){
        assert.equal(h.alloc.trades[later],undefined);
        assert.deepEqual([h.item.shares,h.item.averagePrice],[1,9000]);
      }
    }
    if(!valid){
      assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before);
      assert.equal(h.writes.length,writes);
    }
    assert.equal(JSON.stringify(h.alloc.trades[sale]),saleBefore);
    assert.ok(h.alloc.trades[cut]);
  }
});

test('오래된 비선택 전량 매도가 유일해도 새 시작점의 실제 원가 불일치를 건너뛰지 않는다',()=>{
  const h=averageRebuy(4,null),sale='sell:pre-rebuy:0',later='rebuy:example-rebuy:25선:1';
  h.api.check({key:sale,ticker:h.item.ticker,trade:{sign:-1,qty:4,price:10000,currency:'KRW'},commit:()=>sale});
  h.alloc.trades[sale].at='2026-12-04T08:00:00Z';
  h.fill(2);
  assert.equal(h.entry().avgFresh,true);
  h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
  h.ctx.applyRebuyBuy(0,1,{shares:1,price:7000});
  h.alloc.trades[later].at='2026-12-04T10:00:00Z';
  assert.equal(h.item.shares,3);
  h.item.averagePrice=8500; // 2주@9,000원 + 1주@7,000원과 다르다.
  const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
  h.ctx.applyRebuyBuy(0,1,null);
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before);
  assert.equal(h.writes.length,writes);
});

test('이전 전량 매도가 두 번이어도 현재 시작점이 남는 자체 가격·수량 정정을 허용한다',()=>{
  for(const [mode,valid] of [['price',true],['qty',true],['price',false],['qty',false],['cancel',true]]){
    const h=averageRebuy(4,null),first='sell:old:0',buy='buy:old:start',second='sell:old:1';
    const reflect=(key,sign,qty,price,hour)=>{
      h.api.check({key,ticker:h.item.ticker,trade:{sign,qty,price,currency:'KRW'},commit:()=>key});
      h.alloc.trades[key].at=`2026-12-04T${hour}:00:00Z`;
    };
    reflect(first,-1,4,10000,'06');reflect(buy,1,2,12000,'07');reflect(second,-1,2,10000,'08');
    assert.deepEqual([h.item.shares,h.item.averagePrice],[0,12000]);
    delete h.item.averagePrice; // 0주 실제 수정 창의 평균가 공란 저장 결과
    h.fill(1);
    h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
    assert.deepEqual([h.item.shares,h.item.averagePrice,h.entry().avgFresh],[1,9000,true]);
    if(!valid)h.item.averagePrice=10000;
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    const history=JSON.stringify([first,buy,second].map(k=>h.alloc.trades[k]));
    if(mode==='price')h.price(8000);
    if(mode==='qty')h.fill(2);
    if(mode==='cancel')h.fill(0);
    if(valid&&mode!=='cancel'){
      assert.deepEqual([h.item.shares,h.item.averagePrice,h.entry().avgFresh],mode==='price'?[1,8000,true]:[2,9000,true]);
      assert.equal(JSON.stringify([first,buy,second].map(k=>h.alloc.trades[k])),history);
    }else{
      assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before);
      assert.equal(h.writes.length,writes);
    }
  }
});

test('현재 회차가 자체 시작점이면 양수 정정이라도 계좌 배정이 0주가 될 때 이전 매도를 건너뛰지 않는다',()=>{
  const h=averageRebuy(4,null);
  for(const [key,sign,qty,hour] of [['sell:old:0',-1,4,'06'],['buy:old:start',1,2,'07'],['sell:old:1',-1,2,'08']]){
    h.api.check({key,ticker:h.item.ticker,trade:{sign,qty,price:12000,currency:'KRW'},commit:()=>key});
    h.alloc.trades[key].at=`2026-12-04T${hour}:00:00Z`;
  }
  assert.equal(h.item.shares,0);
  delete h.item.averagePrice;
  const other={id:'asset-rounding',name:'가상 계좌 B',ticker:h.item.ticker,shares:8,averagePrice:12000};
  h.alloc.groups[0].items.push(other);
  h.api.check({key:h.key,ticker:h.item.ticker,trade:{sign:1,qty:3,price:9000,currency:'KRW',ticker:h.item.ticker},
    picks:[{id:h.item.id,unit:'shares',n:1},{id:other.id,unit:'shares',n:2}],
    commit:()=>{h.card.stages[0].buys=[{shares:3,price:9000}];return h.key;}});
  h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
  assert.equal(h.entry().avgFresh,true);
  const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
  h.fill(1);
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before);
  assert.equal(h.writes.length,writes);
  h.fill(2); // 반올림 뒤 첫 계좌의 1주가 남는 정정은 정상이다.
  assert.deepEqual([h.card.stages[0].buys[0].shares,h.item.shares,other.shares],[2,1,9]);
});

function separateRebuyOrigins({withSales=false,ordinary=false}={}){
  const h=averageRebuy(withSales?4:0,null),later=ordinary?'buy:current:new':'rebuy:example-rebuy:25선:1';
  if(withSales){
    const rows=[['sell:old:0',-1,4,'06'],['buy:old:start',1,2,'07'],['sell:old:1',-1,2,'08']];
    for(const [key,sign,qty,hour] of rows.slice(0,withSales==='once'?1:3)){
      h.api.check({key,ticker:h.item.ticker,trade:{sign,qty,price:12000,currency:'KRW'},commit:()=>key});
      h.alloc.trades[key].at=`2026-12-04T${hour}:00:00Z`;
    }
    delete h.item.averagePrice; // 0주 상태에서 수정 창의 평균가 공란 저장 결과.
  }
  h.fill(2);
  assert.deepEqual([h.item.shares,h.item.averagePrice,h.entry().avgFresh],[2,9000,true]);
  h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
  h.item.shares=0;delete h.item.averagePrice;
  if(ordinary){
    h.api.check({key:later,ticker:h.item.ticker,trade:{sign:1,qty:1,price:9000,currency:'KRW'},commit:()=>later});
  }else h.ctx.applyRebuyBuy(0,1,{shares:1,price:9000});
  h.alloc.trades[later].at='2026-12-04T10:00:00Z';
  assert.deepEqual([h.item.shares,h.item.averagePrice,h.alloc.trades[later].items[0].avgFresh],[1,9000,true]);
  return {...h,later};
}

test('새 평단 이후 옛 재매수 체결은 같은 수량·단가를 맞춰도 양쪽 기록을 바꾸지 않는다',()=>{
  const modes=['price','qty','cancel','reset'];
  for(const withSales of [false,'once',true])for(const ordinary of [false,true])for(const mode of modes){
    const h=separateRebuyOrigins({withSales,ordinary});
    h.item.shares=3;
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    if(mode==='price')h.price(8000);
    if(mode==='qty')h.fill(3);
    if(mode==='cancel')h.fill(0);
    if(mode==='reset')h.els.rReset.onclick();
    const label=JSON.stringify({withSales,ordinary,mode});
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,label);
    assert.equal(h.writes.length,writes,label);
  }
});

test('이전 시작점이 있어도 현재 시작점의 정상 가격·수량 정정 및 보유량 유지 초기화는 가능하다',()=>{
  for(const withSales of [false,true])for(const mode of ['price','qty','keep']){
    const h=separateRebuyOrigins({withSales}),old=JSON.stringify(h.alloc.trades[h.key]);
    if(mode==='keep'){
      const choice=[true,false];h.ctx.confirm=()=>choice.shift();
      h.els.rReset.onclick();
      assert.equal(h.alloc.trades?.[h.key],undefined);
      assert.deepEqual([h.item.shares,h.item.averagePrice],[1,9000]);
    }else{
      if(mode==='price')h.handlers['[data-tranche-exec]']('8000',{value:'8000',dataset:{trancheExec:'0:1'},setCustomValidity(){},getAttribute:()=>null});
      else h.ctx.applyRebuyBuy(0,1,{shares:2,price:9000});
      assert.deepEqual([h.item.shares,h.item.averagePrice],mode==='price'?[1,8000]:[2,9000]);
      assert.equal(JSON.stringify(h.alloc.trades[h.key]),old);
    }
  }
});

test('초기화는 재매수 이전의 손절을 복원할 때 새 평단 표식을 옛 매수의 연속으로 취급하지 않는다',()=>{
  const h=averageRebuyWithBasis(4,9000),cut='cut:example-rebuy:0';
  h.card.cuts=[];
  h.ctx.applyRebuyCut(0,{shares:2,price:10000});
  h.alloc.trades[cut].at='2026-12-04T10:00:00Z';
  assert.deepEqual([h.item.shares,h.item.averagePrice],[2,9000]);
  h.item.shares=0;delete h.item.averagePrice;
  h.fill(1);h.alloc.trades[h.key].at='2026-12-04T11:00:00Z';
  assert.deepEqual([h.item.shares,h.item.averagePrice,h.entry().avgFresh],[1,9000,true]);
  h.item.shares=3;
  const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
  h.els.rReset.onclick();
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before);
  assert.equal(h.writes.length,writes);
});

test('새 평단을 만들었던 계좌 배정이 나중에 0주로 반올림돼도 옛 평단과 합치지 않는다',()=>{
  const h=averageRebuy(0,null),later='rebuy:example-rebuy:25선:1';
  h.fill(2);h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
  h.item.shares=0;delete h.item.averagePrice;
  const other={id:'asset-rounding',name:'가상 계좌 B',ticker:h.item.ticker,shares:8,averagePrice:12000};
  h.alloc.groups[0].items.push(other);
  h.api.check({key:later,ticker:h.item.ticker,trade:{sign:1,qty:3,price:9000,currency:'KRW',ticker:h.item.ticker},
    picks:[{id:h.item.id,unit:'shares',n:1},{id:other.id,unit:'shares',n:2}],
    commit:()=>{h.card.stages[0].buys[1]={shares:3,price:9000};return later;}});
  h.alloc.trades[later].at='2026-12-04T10:00:00Z';
  h.ctx.applyRebuyBuy(0,1,{shares:1,price:9000});
  const row=h.alloc.trades[later].items.find(x=>x.id===h.item.id);
  assert.deepEqual([row.shares,row.avgFresh,other.shares],[0,true,9]);
  assert.ok(row.exact>0);
  Object.assign(h.item,{shares:2,averagePrice:9000});
  const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
  h.price(8000);h.fill(0);
  assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before);
  assert.equal(h.writes.length,writes);
});

test('평균가 표식 없는 옛 재매수도 새 시작점 뒤 수량과 양쪽 원본을 바꾸지 않는다',()=>{
  for(const ordinary of [false,true])for(const mode of ['qty','cancel','reset']){
    const h=separateRebuyOrigins({ordinary});
    delete h.entry().execPrice;delete h.entry().avgFresh;
    h.item.shares=3;
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    if(mode==='qty')h.fill(3);
    if(mode==='cancel')h.fill(0);
    if(mode==='reset')h.els.rReset.onclick();
    const label=JSON.stringify({ordinary,mode});
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,label);
    assert.equal(h.writes.length,writes,label);
  }
});

test('이전 매도를 취소하거나 수량을 바꿔도 평단이 다시 시작된 계좌의 현재 수량은 보존한다',()=>{
  for(const mode of ['resize','cancel','only-price']){
    const h=averageRebuy(4,9000),sale='sell:old:0',fresh='buy:current:start';
    const t={sign:-1,qty:4,price:10000,currency:'KRW'};
    h.api.check({key:sale,ticker:h.item.ticker,trade:t,commit:()=>sale});
    h.alloc.trades[sale].at='2026-12-04T09:00:00Z';
    assert.equal(h.item.shares,0);delete h.item.averagePrice;
    h.api.check({key:fresh,ticker:h.item.ticker,trade:{sign:1,qty:1,price:9000,currency:'KRW'},commit:()=>fresh});
    h.alloc.trades[fresh].at='2026-12-04T10:00:00Z';
    assert.deepEqual([h.item.shares,h.item.averagePrice,h.alloc.trades[fresh].items[0].avgFresh],[1,9000,true]);
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    if(mode==='resize')h.api.rescale(sale,{...t,qty:3});
    if(mode==='cancel')h.api.uncheck(sale,t);
    if(mode==='only-price'){
      h.api.rescale(sale,{...t,price:11000});
      assert.deepEqual([h.item.shares,h.item.averagePrice,h.alloc.trades[sale].price],[1,9000,11000]);
    }else{
      assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,mode);
      assert.equal(h.writes.length,writes,mode);
    }
  }
});

test('전량 매도 뒤 현재 보유가 최신 체결로 입증되면 더 오래된 매도 때문에 정정을 막지 않는다',()=>{
  for(const mode of ['price','qty','inconsistent','unproved','ambiguous','same-buys','mixed-before','prior','cancel']){
    const h=averageRebuyWithBasis(4,12000),first='sell:old:0',cut='cut:example-rebuy:1',later='rebuy:example-rebuy:25선:1';
    h.alloc.trades[h.initial].at='2026-12-04T07:00:00Z';
    h.api.check({key:first,ticker:h.item.ticker,trade:{sign:-1,qty:2,price:10000,currency:'KRW'},commit:()=>first});
    h.alloc.trades[first].at='2026-12-04T08:00:00Z';
    h.fill(2);h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
    assert.deepEqual([h.item.shares,h.item.averagePrice],[4,10500]);
    if(mode==='same-buys'){
      const same='buy:also-same:0';
      h.api.check({key:same,ticker:h.item.ticker,trade:{sign:1,qty:1,price:10500,currency:'KRW'},commit:()=>same});
      h.alloc.trades[same].at='2026-12-04T09:00:00Z';
    }
    if(mode==='mixed-before'){
      const same='sell:previous-same:0';
      h.api.check({key:same,ticker:h.item.ticker,trade:{sign:-1,qty:3,price:9000,currency:'KRW'},commit:()=>same});
      h.alloc.trades[same].at='2026-12-04T09:00:00Z';
    }
    h.ctx.applyRebuyCut(1,{shares:mode==='same-buys'?5:mode==='mixed-before'?1:4,price:9000});
    h.alloc.trades[cut].at='2026-12-04T10:00:00Z';
    assert.deepEqual([h.item.shares,h.item.averagePrice],[0,10500]);
    h.ctx.applyRebuyBuy(0,1,{shares:1,price:9000});
    h.alloc.trades[later].at='2026-12-04T11:00:00Z';
    assert.deepEqual([h.item.shares,h.item.averagePrice,h.alloc.trades[later].items[0].avgFresh],[1,9000,undefined]);
    const history=JSON.stringify([first,h.key,cut].map(k=>h.alloc.trades[k]));
    if(mode==='inconsistent')h.item.averagePrice=9500;
    if(mode==='unproved')delete h.alloc.trades[h.initial];
    if(mode==='ambiguous'){
      const sameAt='sell:ambiguous:0';
      h.api.check({key:sameAt,ticker:h.item.ticker,trade:{sign:-1,qty:1,price:9000,currency:'KRW'},commit:()=>sameAt});
      h.alloc.trades[sameAt].at='2026-12-04T10:00:00Z';
      Object.assign(h.item,{shares:1,averagePrice:9000});
    }
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    const price=()=>h.handlers['[data-tranche-exec]']('8000',{value:'8000',dataset:{trancheExec:'0:1'},setCustomValidity(){},getAttribute:()=>null});
    if(mode==='price'||mode==='inconsistent'||mode==='unproved'||mode==='ambiguous'||mode==='same-buys'||mode==='mixed-before')price();
    if(mode==='qty')h.ctx.applyRebuyBuy(0,1,{shares:2,price:9000});
    if(mode==='prior')h.price(8000);
    if(mode==='cancel')h.ctx.applyRebuyBuy(0,1,null);
    if(mode==='price'||mode==='qty'||mode==='same-buys'){
      assert.deepEqual([h.item.shares,h.item.averagePrice],mode==='qty'?[2,9000]:[1,8000]);
      assert.equal(JSON.stringify([first,h.key,cut].map(k=>h.alloc.trades[k])),history);
    }else{
      assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,mode);
      assert.equal(h.writes.length,writes,mode);
    }
  }
});

test('환산으로 0주인 옛 손절은 새 평단 뒤 실제 매도량이 생기는 가격 정정만 막는다',()=>{
  for(const mode of ['fresh','ordinary','rebuy','no-intervening-record','new-no-price']){
    const h=averageRebuy(4,12000),cut='cut:example-rebuy:0';
    const fresh=mode==='ordinary'?'buy:current:new':mode==='rebuy'?'rebuy:current:25선:0':'buy:current:new';
    h.item.ticker='222222';h.item.tradeTicker='111111';
    h.api.check({ticker:'222222',key:cut,label:'가상 환산 손절',
      picks:[{id:h.item.id,unit:'shares',n:1}],
      trade:{sign:-1,qty:1,price:10000,currency:'KRW'},commit:()=>{h.card.cuts=[{shares:1,price:10000}];return cut;}});
    h.alloc.trades[cut].at='2026-12-04T09:00:00Z';
    const price=value=>h.handlers["[data-cut-price]"](value,{value,dataset:{cutPrice:"0"},setCustomValidity(){},getAttribute:()=>null});
    price("5000");
    assert.deepEqual([h.alloc.trades[cut].items[0].shares,h.alloc.trades[cut].items[0].exact],[0,-0.5]);
    if(mode==='fresh'){h.item.shares=0;delete h.item.averagePrice;}
    else if(mode==='no-intervening-record')h.item.shares=0; // 기존 평균가가 남은 수동 보유 초기화.
    else{
      const sale='sell:separate:0';
      h.api.check({key:sale,ticker:'111111',trade:{sign:-1,qty:4,price:10000,currency:'KRW'},commit:()=>sale});
      h.alloc.trades[sale].at='2026-12-04T09:30:00Z';
      assert.deepEqual([h.item.shares,h.item.averagePrice],[0,12000],mode);
    }
    if(mode==='new-no-price'){h.item.shares=1;delete h.item.averagePrice;}
    const quantity=mode==='new-no-price'?2:1,average=mode==='new-no-price'?undefined:9000;
    h.api.check({key:fresh,ticker:'111111',trade:{sign:1,qty:1,price:9000,currency:'KRW'},commit:()=>fresh});
    h.alloc.trades[fresh].at='2026-12-04T10:00:00Z';
    assert.deepEqual([h.item.shares,h.item.averagePrice,h.alloc.trades[fresh].items[0].avgFresh],[quantity,average,mode==='fresh'?true:undefined],mode);
    price("6000");
    assert.deepEqual([h.alloc.trades[cut].items[0].shares,h.alloc.trades[cut].items[0].exact,h.card.cuts[0].price],[0,-0.6,6000]);
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    price("15000");
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,mode);
    assert.equal(h.writes.length,writes);
    h.ctx.applyRebuyCut(0,null);
    assert.equal(h.alloc.trades[cut],undefined);
    assert.deepEqual([h.item.shares,h.item.averagePrice],[quantity,average],"수량 영향 없는 0주 반영 취소는 정상");
  }
});

test('표식 없이 최신 매도 뒤 매수만 입증된 다계좌는 0주가 되는 예외를 열지 않는다',()=>{
  for(const mode of ['would-zero','keeps-one','price-at-zero','would-reopen','single-sale-reopen']){
    const h=averageRebuyWithBasis(4,12000),first='sell:old:0',cut='cut:example-rebuy:1',later='rebuy:example-rebuy:25선:1';
    h.alloc.trades[h.initial].at='2026-12-04T07:00:00Z';
    h.api.check({key:first,ticker:h.item.ticker,trade:{sign:-1,qty:2,price:10000,currency:'KRW'},commit:()=>first});
    h.alloc.trades[first].at='2026-12-04T08:00:00Z';
    h.fill(2);h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
    h.ctx.applyRebuyCut(1,{shares:4,price:9000});h.alloc.trades[cut].at='2026-12-04T10:00:00Z';
    const b={id:'asset-b',name:'가상 계좌 B',ticker:h.item.ticker,shares:8,averagePrice:12000};
    h.alloc.groups[0].items.push(b);
    h.api.check({key:later,ticker:h.item.ticker,trade:{sign:1,qty:3,price:9000,currency:'KRW',ticker:h.item.ticker},
      picks:[{id:h.item.id,unit:'shares',n:1},{id:b.id,unit:'shares',n:2}],
      commit:()=>{h.card.stages[0].buys[1]={shares:3,price:9000};return later;}});
    h.alloc.trades[later].at='2026-12-04T11:00:00Z';
    assert.deepEqual([h.item.shares,h.item.averagePrice,h.alloc.trades[later].items[0].avgFresh],[1,9000,undefined]);
    if(mode==='price-at-zero'||mode==='would-reopen'||mode==='single-sale-reopen'){
      const removed=h.alloc.trades[first],basis=h.alloc.trades[h.initial];
      delete h.alloc.trades[first];delete h.alloc.trades[h.initial];
      h.ctx.applyRebuyBuy(0,1,{shares:1,price:9000});
      Object.assign(h.alloc.trades,{[first]:removed,[h.initial]:basis}); // 이전 버전에서 0주 배정이 이미 저장된 경우.
      assert.equal(h.alloc.trades[later].items[0].shares,0);
      assert.equal(h.item.shares,0);
    }
    if(mode==='would-reopen'||mode==='single-sale-reopen'){
      if(mode==='single-sale-reopen'){delete h.alloc.trades[first];delete h.alloc.trades[h.initial];}
      const next='buy:current:new';
      h.api.check({key:next,ticker:h.item.ticker,targetId:h.item.id,trade:{sign:1,qty:1,price:8000,currency:'KRW'},commit:()=>next});
      h.alloc.trades[next].at='2026-12-04T12:00:00Z';
    }
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    if(mode==='would-zero')h.ctx.applyRebuyBuy(0,1,{shares:1,price:9000});
    if(mode==='would-reopen'||mode==='single-sale-reopen')h.ctx.applyRebuyBuy(0,1,{shares:2,price:9500});
    if(mode==='would-zero'||mode==='would-reopen'||mode==='single-sale-reopen'){
      assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,mode);
      assert.equal(h.writes.length,writes,mode);
    }else if(mode==='keeps-one'){
      h.ctx.applyRebuyBuy(0,1,{shares:2,price:9000});
      assert.deepEqual([h.item.shares,b.shares,h.card.stages[0].buys[1].shares],[1,9,2]);
    }else{
      h.handlers['[data-tranche-exec]']('8000',{value:'8000',dataset:{trancheExec:'0:1'},setCustomValidity(){},getAttribute:()=>null});
      assert.deepEqual([h.item.shares,b.shares,h.card.stages[0].buys[1].price],[0,9,8000]);
      assert.equal(h.alloc.trades[later].items[0].shares,0);
    }
  }
});

test('새 최초 체결의 반올림 0주에서 exact가 정리돼도 그 시작점 이전의 평단은 되살리지 않는다',()=>{
  for(const [size,originalFresh] of [[500000,true],[2000000,true],[2,false]]){
    const h=originalFresh?averageRebuy(0,null):averageRebuy(2,12000),later='rebuy:example-rebuy:25선:1';
    h.fill(2);h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
    const {shares,averagePrice}=h.item;
    assert.equal(h.entry().avgFresh===true,originalFresh);
    h.item.shares=0;delete h.item.averagePrice;
    const other={id:'asset-large',name:'가상 계좌 B',ticker:h.item.ticker,shares:8,averagePrice:12000};
    h.alloc.groups[0].items.push(other);
    h.api.check({key:later,ticker:h.item.ticker,trade:{sign:1,qty:size+1,price:2000,currency:'KRW',ticker:h.item.ticker},
      picks:[{id:h.item.id,unit:'shares',n:1},{id:other.id,unit:'shares',n:size}],
      commit:()=>{h.card.stages[0].buys[1]={shares:size+1,price:2000};return later;}});
    h.alloc.trades[later].at='2026-12-04T10:00:00Z';
    h.ctx.applyRebuyBuy(0,1,{shares:1,price:2000});
    const first=h.alloc.trades[later].items.find(row=>row.id===h.item.id);
    assert.deepEqual([first.shares,first.avgFresh,first.execPrice],[0,true,2000]);
    assert.equal(Object.hasOwn(first,'exact'),size!==2000000);
    Object.assign(h.item,{shares,averagePrice});
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    h.ctx.applyRebuyBuy(0,1,null);
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,`0주 경계 취소 ${size}`);
    h.price(8000);
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,size);
    assert.equal(h.writes.length,writes,size);
    delete h.alloc.trades[h.key]; // 같은 계좌에 보호해야 할 앞선 반영이 더는 없다.
    h.ctx.applyRebuyBuy(0,1,null);
    assert.equal(h.alloc.trades?.[later],undefined);
    assert.deepEqual([h.item.shares,h.item.averagePrice],[shares,averagePrice]);
  }
});

test('양수인 새 최초 체결의 취소도 현재 보유를 설명하는 경계를 없애지 않는다',()=>{
  for(const withPrior of [true,false]){
    const h=withPrior?averageRebuy(2,12000):averageRebuy(0,null);
    if(withPrior){
      h.fill(2);h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
      assert.deepEqual([h.item.shares,h.item.averagePrice,h.entry().avgFresh],[4,10500,undefined]);
      h.item.shares=0;delete h.item.averagePrice;
    }
    const origin='rebuy:example-rebuy:25선:1',next='buy:current:next';
    h.ctx.applyRebuyBuy(0,1,{shares:1,price:9000});
    h.alloc.trades[origin].at='2026-12-04T10:00:00Z';
    assert.equal(h.alloc.trades[origin].items[0].avgFresh,true);
    h.api.check({key:next,ticker:h.item.ticker,trade:{sign:1,qty:2,price:9000,currency:'KRW'},commit:()=>next});
    h.alloc.trades[next].at='2026-12-04T11:00:00Z';
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    h.ctx.applyRebuyBuy(0,1,null);
    if(withPrior){
      h.price(8000);
      assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before);
      assert.equal(h.writes.length,writes);
    }else{
      assert.equal(h.alloc.trades[origin],undefined);
      assert.deepEqual([h.item.shares,h.item.averagePrice],[2,9000]);
    }
  }
});

test('최신 손절이 부분 거래라면 후속 매수 합계와 수동 보유가 같아도 정정을 허용하지 않는다',()=>{
  for(const [withOldSale,mode] of [[true,'price'],[true,'qty'],[false,'price'],[false,'qty'],[true,'cancel'],[false,'cancel'],[false,'tie'],[false,'mixed-tie']]){
    const h=averageRebuyWithBasis(4,12000),old='sell:old:0',cut='cut:example-rebuy:1',later='rebuy:example-rebuy:25선:1';
    h.alloc.trades[h.initial].at='2026-12-04T07:00:00Z';
    if(withOldSale){
      h.api.check({key:old,ticker:h.item.ticker,trade:{sign:-1,qty:2,price:10000,currency:'KRW'},commit:()=>old});
      h.alloc.trades[old].at='2026-12-04T08:00:00Z';
    }
    h.fill(1);h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
    if(mode==='tie'||mode==='mixed-tie'){
      const same='buy:same-time:0';
      h.api.check({key:same,ticker:h.item.ticker,trade:{sign:1,qty:1,price:9000,currency:'KRW'},commit:()=>same});
      h.alloc.trades[same].at='2026-12-04T09:00:00Z';
      if(mode==='mixed-tie'){
        const sell='sell:same-time:0';
        h.api.check({key:sell,ticker:h.item.ticker,trade:{sign:-1,qty:1,price:9000,currency:'KRW'},commit:()=>sell});
        h.alloc.trades[sell].at='2026-12-04T09:00:00Z';
      }
    }
    h.ctx.applyRebuyCut(1,{shares:2,price:9000});
    h.alloc.trades[cut].at='2026-12-04T10:00:00Z';
    h.ctx.applyRebuyBuy(0,1,{shares:1,price:9000});
    h.alloc.trades[later].at='2026-12-04T11:00:00Z';
    assert.equal(h.alloc.trades[later].items[0].avgFresh,undefined);
    assert.equal(h.item.shares,withOldSale?2:mode==='tie'?5:4);
    if(mode==='cancel'){
      h.ctx.applyRebuyBuy(0,2,{shares:1,price:9000});
      h.alloc.trades['rebuy:example-rebuy:25선:2'].at='2026-12-04T12:00:00Z';
    }
    Object.assign(h.item,{shares:mode==='cancel'?2:1,averagePrice:9000});
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    if(mode==='price'||mode==='tie'||mode==='mixed-tie')h.handlers['[data-tranche-exec]']('8000',{value:'8000',dataset:{trancheExec:'0:1'},setCustomValidity(){},getAttribute:()=>null});
    else if(mode==='qty')h.ctx.applyRebuyBuy(0,1,{shares:2,price:9000});
    else h.ctx.applyRebuyBuy(0,1,null);
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,JSON.stringify({withOldSale,mode}));
    assert.equal(h.writes.length,writes);
  }
});

test('최초 평단 표식 없는 옛 매도가 둘이면 후속 매수 합계만으로 정정·취소하지 않는다',()=>{
  for(const [sameTime,mode] of [[false,'price'],[false,'qty'],[false,'cancel'],[true,'price'],[true,'qty'],[true,'cancel'],[null,'price'],[null,'qty']]){
    const h=averageRebuy(4,12000);
    const sale=(i,qty,at)=>{
      const key='sell:example:'+i;
      h.api.check({key,ticker:h.item.ticker,trade:{sign:-1,qty,price:10000,currency:'KRW'},commit:()=>key});
      h.alloc.trades[key].at=at;
    };
    sale(0,sameTime===null?4:1,'2026-12-04T08:00:00Z');
    if(sameTime!==null)sale(1,1,sameTime?'2026-12-04T08:00:00Z':'2026-12-04T09:00:00Z');
    h.fill(1);h.alloc.trades[h.key].at='2026-12-04T10:00:00Z';
    assert.equal(h.entry().avgFresh,undefined);
    if(sameTime!==null){
      assert.deepEqual([h.item.shares,h.item.averagePrice],[3,11000]);
      if(mode==='cancel'){
        h.ctx.applyRebuyBuy(0,1,{shares:1,price:9000});
        h.alloc.trades['rebuy:example-rebuy:25선:1'].at='2026-12-04T11:00:00Z';
      }
      Object.assign(h.item,{shares:mode==='cancel'?2:1,averagePrice:9000});
    }
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    if(mode==='price')h.price(8000);
    if(mode==='qty')h.fill(3);
    if(mode==='cancel')h.fill(0);
    if(sameTime===null)assert.deepEqual([h.item.shares,h.item.averagePrice],mode==='price'?[1,8000]:[3,9000]);
    else{
      assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,JSON.stringify({sameTime,mode}));
      assert.equal(h.writes.length,writes);
    }
  }
});

test('평단 표식 없이 반영한 재매수도 두 부분 매도 뒤 수량이 바뀌면 양쪽을 보존한다',()=>{
  for(const mode of ['qty','cancel','reset','reset-linked','both','other-only','price','keep','no-sale','no-average','no-average-cancel']){
    const h=averageRebuy(4,null);
    const multi=mode==='both'||mode==='other-only';
    const b={id:'asset-b',name:'가상 계좌 B',ticker:h.item.ticker,shares:8,averagePrice:12000};
    if(multi)h.alloc.groups[0].items.push(b);
    for(const i of mode==='no-sale'?[]:[0,1]){
      const linked=mode==='reset-linked',key=(linked?'cut:example-rebuy:':'sell:example:')+i;
      if(linked){
        if(!i)h.card.cuts=[];
        h.ctx.applyRebuyCut(i,{shares:1,price:10000});
      }else h.api.check({key,ticker:h.item.ticker,trade:{sign:-1,qty:1,price:10000,currency:'KRW'},
        picks:[{id:h.item.id,unit:'shares',n:1}],commit:()=>key});
      h.alloc.trades[key].at='2026-12-04T0'+(8+i)+':00:00Z';
    }
    if(multi){
      h.api.check({key:h.key,ticker:h.item.ticker,trade:{sign:1,qty:3,price:9000,currency:'KRW'},
        picks:[{id:h.item.id,unit:'shares',n:1},{id:b.id,unit:'shares',n:2}],
        commit:()=>{h.card.stages[0].buys=[{shares:3,price:9000}];return h.key;}});
    }else h.fill(1);
    h.alloc.trades[h.key].at='2026-12-04T10:00:00Z';
    assert.equal(h.entry().execPrice,undefined,mode);
    assert.equal(h.item.shares,mode==='no-sale'?5:3,mode);
    if(multi)assert.equal(h.alloc.trades[h.key].items[1].execPrice,9000,mode);
    if(!mode.startsWith("no-average"))Object.assign(h.item,{shares:1,averagePrice:9000});
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    if(mode==='qty'||mode==='no-sale'||mode==='no-average')h.fill(3);
    if(mode==='cancel'||mode==='no-average-cancel')h.fill(0);
    if(mode==='reset'||mode==='reset-linked')h.els.rReset.onclick();
    if(mode==='both')h.fill(6);
    if(mode==='other-only')h.fill(4);
    if(mode==='price')h.price(8000);
    if(mode==='keep'){
      const choice=[true,false];h.ctx.confirm=()=>choice.shift();
      h.els.rReset.onclick();
    }
    if(['qty','cancel','reset','reset-linked','both'].includes(mode)){
      assert.deepEqual([h.item.shares,h.item.averagePrice],[1,9000],mode);
      assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,mode);
      assert.equal(h.writes.length,writes,mode);
    }else if(mode==='other-only'){
      assert.deepEqual([h.item.shares,h.item.averagePrice,b.shares,h.card.stages[0].buys[0].shares],[1,9000,11,4],mode);
    }else if(mode==='keep'){
      assert.equal(h.alloc.trades[h.key],undefined,mode);
      assert.deepEqual([h.item.shares,h.item.averagePrice],[1,9000],mode);
    }else if(mode==='no-average'){
      assert.deepEqual([h.item.shares,h.item.averagePrice,h.card.stages[0].buys[0].shares],[5,undefined,3],mode);
    }else if(mode==='no-average-cancel'){
      assert.deepEqual([h.item.shares,h.item.averagePrice,h.alloc.trades[h.key]],[2,undefined,undefined],mode);
    }else if(mode==='no-sale'){
      assert.deepEqual([h.item.shares,h.item.averagePrice,h.card.stages[0].buys[0].shares],[3,9000,3],mode);
    }else{
      assert.deepEqual([h.item.shares,h.item.averagePrice,h.card.stages[0].buys[0].price],[1,9000,8000],mode);
    }
  }
});

test('실제 새 매수 수량이 들어온 뒤에는 표식이 없어도 옛 전량 매도 수량을 되돌리지 않는다',()=>{
  for(const newer of ['rebuy','buy'])for(const mode of ['cut-qty','cut-cancel','cut-price','reset','keep','sale-qty','sale-cancel','sale-price','ledger-blank']){
    if(newer==='buy'&&mode==='keep')continue;
    const cut=mode.startsWith('sale-')?'sell:example:0':'cut:example-rebuy:0';
    const h=mode==='ledger-blank'?averageRebuyWithBasis(4,12000):averageRebuy(4,12000);
    h.card.cuts=[];
    if(mode.startsWith('sale-')){
      h.api.check({key:cut,ticker:h.item.ticker,trade:{sign:-1,qty:4,price:10000,currency:'KRW'},commit:()=>cut});
      h.card.cuts=[{shares:4,price:10000}]; // 해당 종목의 이후 재매수 기록에 쓸 합성 손절.
    }else{
      h.ctx.applyRebuyCut(0,{shares:4,price:10000});
    }
    if(mode==='ledger-blank')h.alloc.trades[h.initial].at='2026-12-04T07:00:00Z';
    h.alloc.trades[cut].at='2026-12-04T08:00:00Z';
    assert.deepEqual([h.item.shares,h.item.averagePrice],[0,12000],mode);
    if(newer==="rebuy"){h.item.shares=1;delete h.item.averagePrice;}
    const holdQty=newer==="buy"?1:2;
    const next=newer==='buy'?'buy:asset-example:newer':h.key;
    if(newer==='buy')h.api.check({key:next,ticker:h.item.ticker,trade:{sign:1,qty:1,price:8000,currency:'KRW'},commit:()=>next});
    else h.ctx.applyRebuyBuy(0,0,{shares:1,price:8000});
    const item=h.alloc.trades[next].items[0];
    h.alloc.trades[next].at='2026-12-04T09:00:00Z';
    assert.deepEqual([h.item.shares,item.execPrice,item.avgFresh],[holdQty,newer==="buy"?8000:undefined,undefined],mode);
    const average=mode==='ledger-blank'?undefined:8000;
    if(average!==undefined)h.item.averagePrice=average;else delete h.item.averagePrice;
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    if(mode==='cut-qty')h.ctx.applyRebuyCut(0,{shares:3,price:10000});
    if(mode==='cut-cancel'||mode==='ledger-blank')h.ctx.applyRebuyCut(0,null);
    if(mode==='cut-price')h.ctx.applyRebuyCut(0,{shares:4,price:9900});
    if(mode==='sale-qty'||mode==='sale-price'){
      h.api.rescale(cut,{sign:-1,qty:mode==='sale-qty'?3:4,price:9900,currency:'KRW'});
    }
    if(mode==='sale-cancel')h.api.uncheck(cut);
    if(mode==='reset'||mode==='keep'){
      if(mode==='keep'){const choice=[true,false];h.ctx.confirm=()=>choice.shift();}
      h.els.rReset.onclick();
    }
    if(mode==='keep'){
      assert.equal(h.alloc.trades?.[cut],undefined,mode);
      assert.equal(h.alloc.trades?.[h.key],undefined,mode);
      assert.deepEqual([h.item.shares,h.item.averagePrice],[holdQty,average],mode);
    }else if(mode.endsWith('-price')){
      assert.equal(h.alloc.trades[cut].price,9900,mode);
      assert.deepEqual([h.item.shares,h.item.averagePrice],[holdQty,average],mode);
    }else{
      assert.deepEqual([h.item.shares,h.item.averagePrice],[holdQty,average],mode);
      assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,mode);
      assert.equal(h.writes.length,writes,mode);
    }
  }
});

test('과거 통합매도에 새 계좌를 넣거나 0주 행을 늘려도 뒤 매수 수량을 가져오지 않는다',()=>{
  for(const mode of ['later-rebuy','manual-zero','zero-row','no-later']){
    const h=averageRebuy(4,12000),sale='sell:grp:0',at='2026-12-04T09:00:00Z',buy='rebuy:b:25선:0';
    const b={id:'b',name:'가상 계좌 B',ticker:h.item.ticker,shares:2,averagePrice:15000};
    h.alloc.groups[0].items.push(b);
    const sell=(picks,commit=()=>sale)=>h.api.check({key:sale,group:true,ticker:h.item.ticker,picks,
      trade:{sign:-1,qty:picks.reduce((n,p)=>n+p.n,0),price:12000,currency:'KRW'},commit});
    const first={id:h.item.id,unit:'shares',qty:1,n:1};
    sell([first]);h.alloc.trades[sale].at=at;
    if(mode==='zero-row')h.alloc.trades[sale].items.push({id:'b',shares:0,qty:1});
    if(mode==='manual-zero'||mode==='zero-row')b.shares=0;
    if(mode!=='no-later'){
      h.api.check({key:buy,ticker:b.ticker,picks:[{id:'b',unit:'shares',n:1}],
        trade:{sign:1,qty:1,price:9000,currency:'KRW'},commit:()=>buy});
      h.alloc.trades[buy].at='2026-12-04T10:00:00Z';
      assert.equal(h.alloc.trades[buy].items[0].avgFresh,undefined);
    }
    const before=JSON.stringify(h.alloc);let commits=0;
    const result=sell([{...first,preserve:true},{id:'b',unit:'shares',qty:1,n:1}],()=>{commits++;return sale;});
    assert.equal(result,mode==='no-later',mode);
    assert.equal(commits,mode==='no-later'?1:0);
    if(mode==='no-later')assert.equal(b.shares,1);
    else assert.equal(JSON.stringify(h.alloc),before,mode);
  }
});

test('평단 공란 새 보유가 있으면 전량 매도 이전의 실제 매수·매도를 정정하지 않는다',()=>{
  for(const kind of ['cut','sell','rebuy'])for(const mode of ['resize','cancel','price-only']){
    const h=averageRebuy(5,null),old=kind+':older:0',close='sell:separate:0',next='buy:new:0';
    h.item.tradeTicker='111111';h.item.ticker='222222';
    const reflect=(key,sign,n,ticker,hour,type='00')=>{
      h.api.check({key,ticker,picks:[{id:h.item.id,unit:'shares',n}],trade:{sign,qty:n,price:9000,currency:'KRW'},commit:()=>key});
      h.alloc.trades[key].at='2026-12-04T'+hour+':'+type+':00Z';
    };
    reflect(old,kind==='rebuy'?1:-1,1,'222222','09');
    reflect(close,-1,kind==='rebuy'?6:4,'111111','09','30');
    reflect(next,1,1,'222222','10');
    assert.equal(h.item.shares,1);
    assert.equal(h.item.averagePrice,undefined);
    assert.equal(h.alloc.trades[next].items[0].converted,true);
    const before=JSON.stringify(h.alloc),writes=h.writes.length;let commits=0;
    const commit=()=>{commits++;return old;};
    const trade={sign:kind==='rebuy'?1:-1,qty:mode==='price-only'?1:2,price:9100,currency:'KRW'};
    const ok=mode==='cancel'?h.api.uncheck(old,trade,false,commit):h.api.rescale(old,trade,false,commit);
    if(mode==='price-only')assert.equal(h.item.shares,1);
    else{
      assert.equal(ok,false,JSON.stringify({kind,mode}));
      assert.equal(commits,0);
      assert.equal(JSON.stringify(h.alloc),before);
      assert.equal(h.writes.length,writes);
    }
  }
});

test('최초 원장 없는 단일 전량 손절 뒤 환산 새 보유가 있으면 실제 재매수 원본도 보존한다',()=>{
  for(const mode of ['resize','cancel','price-only']){
    const h=averageRebuy(4,null),old='cut:example-rebuy:0',newer='buy:new:0';
    h.item.ticker='222222';h.item.tradeTicker='111111';
    h.card.cuts=[];
    h.ctx.applyRebuyCut(0,{shares:4,price:10000});
    h.alloc.trades[old].at='2026-12-04T09:00:00Z';
    assert.equal(h.item.shares,0);
    h.api.check({key:newer,ticker:'222222',picks:[{id:h.item.id,unit:'shares',n:1}],
      trade:{sign:1,qty:1,price:9000,currency:'KRW'},commit:()=>newer});
    h.alloc.trades[newer].at='2026-12-04T10:00:00Z';
    assert.equal(h.item.shares,1);
    assert.equal(h.item.averagePrice,undefined);
    assert.equal(h.alloc.trades[newer].items[0].converted,true);
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    h.ctx.applyRebuyCut(0,mode==='cancel'?null:{shares:mode==='price-only'?4:3,price:9900});
    if(mode==='price-only'){
      assert.equal(h.item.shares,1);
      assert.equal(h.card.cuts[0].price,9900);
    }else{
      assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,mode);
      assert.equal(h.writes.length,writes);
    }
  }
});

test('일괄 초기화도 전량 손절 뒤 원가를 알 수 없는 보유를 옛 수량과 합치지 않는다',()=>{
  for(const preserve of [false,true]){
    const h=averageRebuyWithBasis(4,12000),cut='cut:example-rebuy:0';
    h.card.cuts=[];
    h.alloc.trades[h.initial].at='2026-12-04T07:00:00Z';
    h.ctx.applyRebuyCut(0,{shares:4,price:10000});
    h.alloc.trades[cut].at='2026-12-04T08:00:00Z';
    assert.equal(h.item.shares,0);
    h.item.shares=1;delete h.item.averagePrice; // 자산 수정 창에서 0주를 양수로 고치고 평단을 입력하지 않은 저장 결과.
    h.ctx.applyRebuyBuy(0,0,{shares:1,price:8000});
    h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
    assert.deepEqual([h.item.shares,h.item.averagePrice,h.entry().execPrice],[2,undefined,undefined]);
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    const choices=[true,!preserve];h.ctx.confirm=()=>choices.shift();
    h.els.rReset.onclick();
    assert.deepEqual(choices,[]);
    assert.deepEqual([h.item.shares,h.item.averagePrice],[2,undefined]);
    if(preserve){
      assert.equal(h.card.cuts.length,0);
      assert.equal(h.alloc.trades[cut],undefined);
      assert.equal(h.alloc.trades[h.key],undefined);
    }else{
      assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before);
      assert.equal(h.writes.length,writes);
    }
  }
});

test('새 주식 보유의 평단은 금액 전용 옛 체결을 정상 정정할 때 그대로다',()=>{
  const h=averageRebuy(4,null),next='buy:example:new';
  delete h.item.shares;
  h.item.amount=30;
  h.fill(1);
  h.alloc.trades[h.key].at='2026-12-04T09:00:00Z';
  assert.equal(h.entry().amount,0.9);
  assert.equal(h.entry().shares,undefined);
  h.item.shares=0; // 자산 수정 창에서 금액 종목을 0주로 바꾼 저장 결과.
  h.api.check({key:next,ticker:h.item.ticker,targetId:h.item.id,
    trade:{sign:1,qty:1,price:8000,currency:'KRW'},commit:()=>next});
  h.alloc.trades[next].at='2026-12-04T10:00:00Z';
  assert.equal(h.alloc.trades[next].items[0].avgFresh,true);
  h.fill(2);
  assert.deepEqual([h.item.shares,h.item.averagePrice,h.item.amount],[1,8000,31.8]);
  assert.equal(h.entry().amount,1.8);
  assert.equal(h.card.stages[0].buys[0].shares,2);
});

test('숫자 시각이 있는 옛 손절이나 뒤 매수의 순서를 추정해 현재 보유를 되돌리지 않는다',()=>{
  for(const bad of ['cut','buy','both'])for(const edit of ['resize','cancel','price-only']){
    const h=averageRebuy(4,null),cut='cut:example-rebuy:0';
    h.card.cuts=[];
    h.ctx.applyRebuyCut(0,{shares:4,price:10000});
    h.alloc.trades[cut].at=bad!=='buy'?0:'2026-12-04T09:00:00Z';
    h.item.shares=1;delete h.item.averagePrice;
    h.ctx.applyRebuyBuy(0,0,{shares:1,price:8000});
    h.alloc.trades[h.key].at=bad!=='cut'?9999:'2026-12-04T10:00:00Z';
    h.item.averagePrice=8000;
    assert.equal(h.alloc.trades[h.key].items[0].avgFresh,undefined);
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    h.ctx.applyRebuyCut(0,edit==='cancel'?null:{shares:edit==='resize'?3:4,price:9900});
    assert.deepEqual([h.item.shares,h.item.averagePrice],[2,8000],bad+'/'+edit);
    if(edit==='price-only')assert.equal(h.card.cuts[0].price,9900);
    else{
      assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,bad+'/'+edit);
      assert.equal(h.writes.length,writes,bad+'/'+edit);
    }
  }
});

test('전량 손절 양쪽의 시각이 불명이면 옛 분할매수 원장의 정정과 취소를 보류한다',()=>{
  for(const bad of ['old-buy','sale','later-buy'])for(const edit of ['resize','cancel','price']){
    const h=averageRebuy(5,12000),old='buy:asset-example:end',cut='cut:example-rebuy:0',ticker=h.item.ticker;
    const trade={sign:1,qty:2,price:9000,currency:'KRW',ticker};
    assert.equal(h.api.check({key:old,ticker,trade,picks:[{id:h.item.id,unit:'shares',n:2}],commit:()=>old}),true);
    h.alloc.trades[old].at=bad==='old-buy'?0:'2026-12-04T09:00:00Z';
    h.card.cuts=[];h.ctx.applyRebuyCut(0,{shares:7,price:10000});
    h.alloc.trades[cut].at=bad==='sale'?'legacy-invalid':'2026-12-04T09:30:00Z';
    h.item.shares=1;delete h.item.averagePrice;
    h.ctx.applyRebuyBuy(0,0,{shares:1,price:8000});
    h.alloc.trades[h.key].at=bad==='later-buy'?9999:'2026-12-04T10:00:00Z';
    h.item.averagePrice=8000;
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    let commits=0;const commit=()=>{commits++;return old;};
    const result=edit==='price'?h.api.reprice(old,{...trade,price:7000,execPrice:7000},commit)
      :edit==='resize'?h.api.rescale(old,{...trade,qty:1},true,commit):h.api.uncheck(old,trade,true,commit);
    assert.equal(result,false,bad+'/'+edit);
    assert.equal(commits,0,bad+'/'+edit);
    assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before,bad+'/'+edit);
    assert.equal(h.writes.length,writes,bad+'/'+edit);
  }
});

for(const bad of ['cut','buy','both','none'])for(const edit of ['resize','cancel']){
  test(`평단 공란이며 잔여 보유가 충분한 손절의 순서 보호: ${bad}/${edit}`,()=>{
    const h=averageRebuy(8,null),cut='cut:example-rebuy:0';
    h.card.cuts=[];
    h.ctx.applyRebuyCut(0,{shares:4,price:10000});
    h.alloc.trades[cut].at=bad==='cut'||bad==='both'?0:'2026-12-04T09:00:00Z';
    h.ctx.applyRebuyBuy(0,0,{shares:1,price:8000});
    const buy=h.alloc.trades[h.key];
    buy.at=bad==='buy'||bad==='both'?9999:'2026-12-04T10:00:00Z';
    // 평단·전량 매도·부족한 잔량에 기대지 않고 순서 불명 분기만 검증한다.
    assert.equal(h.item.averagePrice,undefined);
    assert.equal(buy.items[0].avgFresh,undefined);
    assert.equal(h.item.shares,5);
    assert.equal(buy.items[0].shares,1);
    assert.ok(h.item.shares>buy.items[0].shares);
    const before=JSON.stringify([h.ctx.state,h.alloc]),writes=h.writes.length;
    h.ctx.applyRebuyCut(0,edit==='cancel'?null:{shares:3,price:10000});
    if(bad==='none'){
      assert.equal(h.item.shares,edit==='cancel'?9:6,'유효한 시각이면 옛 부분 손절의 정상 변경을 허용');
      assert.equal(h.card.cuts[0]?.shares,edit==='cancel'?undefined:3);
    }else{
      assert.equal(h.item.shares,5);
      assert.equal(JSON.stringify([h.ctx.state,h.alloc]),before);
      assert.equal(h.writes.length,writes);
    }
  });
}
