const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 자산 배분 탭의 목표 대비(%p)·경고 색·매수중/매도중 표시. assets.js를 가상 DOM으로 불러 그리며 종목·금액은 모두 테스트용 가짜 값이다.
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const PLANNER_KEY = 'etf-exit-planner-standalone-v1';
function page(data, planner, hash = '#alloc', save = null, prices = null) {
  const nodes = new Map(), storage = new Map([[PLANNER_KEY, JSON.stringify(planner)]]);
  const node = id => { if (!nodes.has(id)) nodes.set(id, {dataset: {}, hidden: false, value: '', innerHTML: '', textContent: '', style: {}, classList: {toggle() {}}, querySelector: sel => node(`${id}:${sel}`), querySelectorAll: () => [], setAttribute() {}, getAttribute() {}, showModal() {}, close() {}}); return nodes.get(id); };
  const document = {hidden: false, activeElement: null, getElementById: node, querySelector: node, querySelectorAll: () => [], addEventListener() {}};
  const store = {doc: data, prices, status: {state: 'off'}, config: () => null, recovery: () => [], subscribe() {}, start() {}, absorbLocal() {}, saveSection(name) { if (!save) throw Error('조회만으로 저장하면 안 된다'); save(name); }};
  const ctx = vm.createContext({document, assetStore: store, splitNotices:{initialize(){}}, URLSearchParams, crypto: require('node:crypto').webcrypto,
    localStorage: {getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v))}, addEventListener() {}, setInterval() {}, setTimeout: fn => { fn(); return 1; },
    location: {hash}, history: {replaceState() {}}, scrollTo() {}});
  vm.runInContext(['js/ma-ladder.js', 'js/data-validation.js', 'js/assets-calc.js', 'js/member-link.js', 'js/ledger-benchmark.js', 'js/money-input.js','js/assets.js', 'js/assets-ledger.js', 'js/assets-savings.js', 'js/assets-installments.js', 'js/assets-start.js'].map(read).join('\n;\n'), ctx);
  const html = node(hash.slice(1) + 'View').innerHTML;
  // 종목 줄 하나: data-alloc-item부터 다음 종목 줄 또는 그룹 끝(＋ 종목 줄) 전까지.
  const row = id => { const start = html.indexOf(`data-alloc-item="${id}"`); assert.ok(start >= 0, id); const ends = ['class="asset-row', 'class="group-foot"'].map(k => html.indexOf(k, start)).filter(i => i >= 0); return html.slice(start, ends.length ? Math.min(...ends) : undefined); };
  return {html, row, gap: ctx.allocTargetGap, ctx, node};
}
const item = (id, amount, target, extra = {}) => ({id, name: `종목 ${id}`, ticker: id.toUpperCase(), amount, ...(target === null ? {} : {target}), ...extra});
const stages = done => ({stages: done.map((d, i) => ({id: `s${i}`, amount: 5, price: 100, ...(d ? {done: true} : {})}))});
const sell = (id, ticker, checked, extra = {}) => ({id, ticker, title: `${ticker} 매도`, stages: checked.length, checked, holdings: [], ...extra});
// 기준 총자산 1,000만원이라 금액(만원) ÷ 10 = 현재 비중(%).
function fixture() {
  const items = [
    item('over', 230, 20), item('edge', 110, 10), item('edgeup', 105, 9.45), item('edgedown', 90, 10), item('under', 100, 11.05), item('near', 100, 10.04),
    item('buy', 180, 20, {buyPlan: stages([true, false])}), item('bought', 50, 10, {buyPlan: stages([true, true])}),
    item('sell', 150, 10), item('sold', 150, 10), item('both', 40, 10, {buyPlan: {wait: {line: '25일선'}}}), item('notarget', 30, null),
    item('xss', 10, 1, {name: '<b>이름</b>'})
  ];
  // 연결 계좌: 목표는 기준 종목에만 있고 같은 기준 코드의 추종 ETF 계좌(목표 없음)를 함께 덮는다.
  const track = (id, ticker, amount, tradeTicker = '900001') => item(id, amount, null, {ticker, tradeTicker});
  const bond = [item('bnd', 70, 20, {ticker: 'BND', buyPlan: stages([false, false])}), track('bnd2', 'BND', 50), track('bnd3', 'BND', 50)];
  const lnk = [item('lnk', 40, 10, {ticker: 'LNK'}), track('lnk2', 'LNK', 40, '900002')];
  return {version: 1, allocation: {savedAt: '', total: 1000, cashFx: 1400, memo: '', classes: [{id: 'c1', region: '미국', name: '주식'}],
    groups: [{id: 'g', name: '그룹', classId: 'c1', items}, {id: 'gb', name: '채권', classId: 'c1', items: bond}, {id: 'gl', name: '연결', classId: 'c1', items: lnk},
      // 회색 판정: 매수중 +4.0% + 1.0%p 이내 종목들(+0.9·+0.8·+0.7) → 그룹 +6.4%여도 종목이 모두 회색.
      {id: 'gm', name: '모두회색', classId: 'c1', items: [item('m1', 140, 10, {buyPlan: stages([false])}), item('m2', 109, 10), item('m3', 108, 10), item('m4', 107, 10)]},
      // 목표 없는 보유(3%)는 어느 목표에도 들지 않아 그룹 차이로 남는다. 비중 0인 목표 없는 종목은 막지 않는다.
      {id: 'gn', name: '목표밖보유', classId: 'c1', items: [item('n1', 100, 10), item('n2', 30, null)]},
      {id: 'gz', name: '빈종목', classId: 'c1', items: [item('z1', 150, 10, {buyPlan: stages([false])}), item('z2', 0, null)]}], cash: []}};
}
const planner = {plans: [sell('p1', 'SELL', [true, false]), sell('p2', 'SOLD', [true, true]), sell('p3', 'BOTH', [false, false]), sell('p4', 'XSS', [false], {cardName: '<img src=x onerror=1>'})], rebuy: {items: [{id: 'r', ticker: 'OVER', name: '재매수'}]}};

test('목표 대비는 현재 − 목표 비중(%p)을 소수 첫째 자리로 표시하고 표시 값 ±1.0%p까지는 기본 색이다', () => {
  const {gap} = page(fixture(), planner);
  const cases = [[23, 20, '+3.0%', 'over'], [18, 20, '-2.0%', 'under'], [11.000000000000002, 10, '+1.0%', ''], [9.000000000000002, 10, '-1.0%', ''],
    [10.5, 9.45, '+1.1%', 'over'], [10, 11.05, '-1.1%', 'under'], [10, 11.04, '-1.0%', ''], [11.04, 10, '+1.0%', ''], [10, 10.04, '0.0%', ''], [10, 10, '0.0%', ''], [0, 0.5, '-0.5%', ''], [10, 10.25, '-0.3%', ''], [10.25, 10, '+0.3%', '']];
  for (const [cur, target, text, state] of cases) {
    const g = gap(cur, target);
    assert.equal(g.text, text, `${cur} − ${target}`);assert.equal(g.state, state, `${cur} − ${target} 색`);assert.equal(g.muted, false);
  }
  assert.deepEqual({...gap(23, 20, true)}, {d: 3, text: '+3.0%', state: '', muted: true}, '진행 중인 매매는 경고 색 대신 muted');
  assert.deepEqual({...gap(10.5, 10, true)}, {d: 0.5, text: '+0.5%', state: '', muted: false}, '1.0%p 이내는 매매 여부와 관계없이 기본 색');
  for (const target of [null, undefined, '', 'x']) assert.equal(gap(10, target), null, `목표 없음: ${target}`);
});

test('자산 배분 종목·그룹은 금액 대신 %p 차이를 표시하고 매수중·매도중 종목은 경고 색 없이 따로 표시한다', () => {
  const data = fixture(), before = JSON.stringify(data), plannerRaw = JSON.stringify(planner), {html, row} = page(data, planner);
  const gapOf = id => /<b class="target-gap([^"]*)"[^>]*>([^<]+)<\/b>/.exec(row(id))?.slice(1, 3);
  assert.deepEqual(gapOf('over'), [' over', '+3.0%'], '재매수만 있으면 경고 색');
  assert.deepEqual(gapOf('under'), [' under', '-1.1%']);
  assert.deepEqual(gapOf('edgeup'), [' over', '+1.1%']);
  for (const id of ['edge', 'edgedown', 'near']) assert.equal(gapOf(id)[0], '', `${id}: ±1.0%p 이내`);
  assert.equal(gapOf('near')[1], '0.0%');
  assert.match(row('over'), /<span>현재 23%<\/span><small>목표 20%<\/small><b class="target-gap over" title="목표 대비 \+3\.0%p \(현재 비중 − 목표 비중\) · 목표 초과">/);
  // 진행 중인 분할매수·분할매도: 차이가 커도 기본 색, 상태 꼬리표는 매수·매도 색이 따로. 꼬리표 설명은 플래너 카드처럼 종목·계획 이름.
  assert.deepEqual(gapOf('buy'), ['', '-2.0%']);assert.match(row('buy'), /<span class="trade-state buy" title="분할매수 진행 중 · 종목 buy">매수중<\/span>/);assert.doesNotMatch(row('buy'), /trade-state sell/);
  assert.match(row('buy'), /title="[^"]*매수중·매도중 종목이라 경고 색을 쓰지 않습니다"/);
  assert.deepEqual(gapOf('sell'), ['', '+5.0%']);assert.match(row('sell'), /<span class="trade-state sell" title="분할매도 진행 중 · SELL 매도">매도중<\/span>/);assert.doesNotMatch(row('sell'), /trade-state buy/);
  assert.deepEqual(gapOf('both'), ['', '-6.0%']);assert.match(row('both'), /종목 both<span class="trade-state buy"[^>]*>매수중<\/span><span class="trade-state sell"[^>]*>매도중<\/span><\/strong>/, '매수대기와 분할매도가 함께 있으면 둘 다');
  // 끝난 계획은 매수중·매도중이 아니므로 경고 색을 쓴다. 편입 칩은 그대로 둔다.
  assert.deepEqual(gapOf('bought'), [' under', '-5.0%']);assert.doesNotMatch(row('bought'), /trade-state/);assert.match(row('bought'), /alloc-chip on buy(?: guess)?"[^>]*>.*분할매수/);
  assert.deepEqual(gapOf('sold'), [' over', '+5.0%']);assert.doesNotMatch(row('sold'), /trade-state/);assert.match(row('sold'), /alloc-chip on sell(?: guess)?"[^>]*>.*분할매도/);assert.doesNotMatch(row('sold'), /class="alloc-chip [^"]*\bbuy\b/);
  assert.equal(gapOf('notarget'), undefined, '목표가 없으면 차이를 표시하지 않는다');
  // 편입 칩은 편입된 탭만 보이고, 어느 탭에도 없으면 칩 묶음을 두지 않는다(미편입은 '플래너 편입 점검'에서 확인).
  assert.match(row('over'), /alloc-chip on buy(?: guess)?"[^>]*>.*재매수/);assert.doesNotMatch(row('over'), /미편입|alloc-chip off|>분할매수</);assert.doesNotMatch(row('notarget'), /alloc-links|alloc-chip/);
  assert.match(row('xss'), /&lt;b&gt;이름&lt;\/b&gt;<span class="trade-state sell" title="분할매도 진행 중 · &lt;img src=x onerror=1&gt;">매도중/);assert.doesNotMatch(html, /<img|<b>이름<\/b>/);
  // 그룹: 합계 1,345만원(134.5%) / 종목 목표 합 131.54% → +3.0%p. 그룹은 매수중·매도중 종목이 있어도 경고 색.
  assert.match(html, /<p><b>1,345만원<\/b> · 134\.5% \/ 목표 131\.5% · <span class="group-gap">목표 대비 <b class="target-gap over"[^>]*>\+3\.0%<\/b><\/span><\/p><div class="group-sub"><small class="group-target">목표 금액 1,315\.4만원 · 하위 합산<\/small><\/div>/);
  assert.doesNotMatch(html, /목표까지|목표 초과 [\d,.]+만원|목표 도달|class="gap /, '자산 배분 탭에는 금액 차이를 표시하지 않는다');
  assert.equal(JSON.stringify(data), before, '자산 배분 계산·기록을 바꾸지 않는다');assert.equal(JSON.stringify(planner), plannerRaw);
});

test('투자구성 탭의 분류 줄은 기존 목표까지·목표 초과 금액을 유지한다', () => {
  const {html} = page(fixture(), planner, '#strategy');
  assert.match(html, /<span class="gap (?:up|over|ok)">(?:목표까지 \+|목표 초과 |목표 도달)/);
  assert.doesNotMatch(html, /target-gap|trade-state/);
});

test('모든 종목이 매수중·매도중인 그룹은 기본 색이고, 연결 계좌까지 덮는 종목 목표는 연결 계좌 합계와 비교한다', () => {
  const data = fixture(), before = JSON.stringify(data), {html, row} = page(data, planner);
  const head = name => { const i = html.indexOf(`<span>${name}</span>`); return html.slice(i, html.indexOf('</p>', i)); };
  // 채권: 기준 종목 7% + 추종 계좌 5%·5% = 17% / 목표 20%. 세 계좌 모두 같은 분할매수에 편입돼 매수중.
  for (const id of ['bnd', 'bnd2', 'bnd3']) assert.match(row(id), /trade-state buy[^>]*>매수중/, id);
  assert.match(head('채권'), /목표 대비 <b class="target-gap" title="목표 대비 -3\.0%p \(현재 비중 − 목표 비중\) · 종목마다 1\.0%p 이내이거나 매수중·매도중이라 경고 색을 쓰지 않습니다">-3\.0%<\/b>/);
  assert.match(row('bnd'), /<span>현재 7%<\/span><small>목표 20%<\/small><span class="gap-line"><small>합계 17%<\/small><b class="target-gap" title="목표 대비 -3\.0%p \(연결 계좌 3개 합계 17% − 목표 20%\) · 매수중·매도중 종목이라 경고 색을 쓰지 않습니다">-3\.0%<\/b><\/span>/, '혼자 비교한 -13.0%가 아니다');
  for (const id of ['bnd2', 'bnd3']) assert.doesNotMatch(row(id), /target-gap/, '목표 없는 추종 계좌는 차이를 표시하지 않는다');
  // 연결: 매매가 없으면 연결 합계 8% / 목표 10% → 미달 파랑. 그룹도 일부만(또는 전혀) 매매 중이면 경고 색.
  assert.match(row('lnk'), /<span class="gap-line"><small>합계 8%<\/small><b class="target-gap under" title="목표 대비 -2\.0%p \(연결 계좌 2개 합계 8% − 목표 10%\) · 목표 미달">-2\.0%<\/b><\/span>/);
  assert.match(head('연결'), /목표 대비 <b class="target-gap under"[^>]*>-2\.0%<\/b>/);
  assert.match(head('그룹'), /목표 대비 <b class="target-gap over"[^>]*>\+3\.0%<\/b>/, '매매 중인 종목이 일부뿐인 그룹');
  assert.equal(JSON.stringify(data), before);
});

test('그룹 차이가 1.0%p를 넘어도 종목이 모두 회색(1.0%p 이내 또는 매수중·매도중)이면 그룹도 회색이다', () => {
  const data = fixture(), before = JSON.stringify(data), {html, row} = page(data, planner);
  const head = name => { const i = html.indexOf(`<span>${name}</span>`); return html.slice(i, html.indexOf('</p>', i)); };
  const gapOf = id => /<b class="target-gap([^"]*)"[^>]*>([^<]+)<\/b>/.exec(row(id))?.slice(1, 3);
  assert.deepEqual(['m1', 'm2', 'm3', 'm4'].map(gapOf), [['', '+4.0%'], ['', '+0.9%'], ['', '+0.8%'], ['', '+0.7%']]);
  assert.match(head('모두회색'), /목표 대비 <b class="target-gap" title="[^"]*종목마다 1\.0%p 이내이거나 매수중·매도중이라 경고 색을 쓰지 않습니다">\+6\.4%<\/b>/, '작은 차이가 쌓인 그룹');
  assert.match(head('목표밖보유'), /<b class="target-gap over"[^>]*>\+3\.0%<\/b>/, '목표 없는 3% 보유는 회색으로 보지 않는다');
  assert.equal(gapOf('n1')[0], '');assert.doesNotMatch(row('n2'), /target-gap/);
  assert.match(head('빈종목'), /<b class="target-gap"[^>]*>\+5\.0%<\/b>/, '비중 0%인 목표 없는 종목은 그룹 회색을 막지 않는다');
  assert.match(head('그룹'), /<b class="target-gap over"[^>]*>\+3\.0%<\/b>/, '빨강·파랑 종목이 하나라도 있으면 그룹도 경고 색');
  assert.equal(JSON.stringify(data), before);
});

test('현금 합계는 한 분류에만 더한다: 다른 분류에 체크하면 옮긴다고 알리고 저장할 때 원래 분류의 체크를 푼다', () => {
  const data = fixture(), a = data.allocation, saved = [];
  a.classes.push({id: 'k1', region: '현금', name: '현금', cash: true}, {id: 'k2', region: '현금', name: '달러'});
  a.cash = [{id: 'w', name: '예금', amount: 1000000}];
  const {ctx, node} = page(data, planner, '#alloc', name => saved.push(name)), f = node('classForm'), hint = node('classCashHint');
  Object.assign(f, {name: {value: ''}, region: {value: ''}, target: {value: '', disabled: false}, cash: {checked: false}});
  vm.runInContext('openClass("k2")', ctx);
  assert.equal(hint.hidden, true, '체크 전에는 안내를 숨김');assert.match(hint.textContent, /'현금' 분류에 더하던 현금 합계를 이 분류로/);
  f.cash.checked = true; f.cash.onchange(); assert.equal(hint.hidden, false);
  f.onsubmit({preventDefault() {}});
  assert.deepEqual(a.classes.filter(c => c.cash).map(c => c.id), ['k2'], '현금 체크는 새 분류 하나만');assert.deepEqual(saved, ['allocation']);
  const s = vm.runInContext('allocationSummary', ctx)(a, null);
  assert.equal(s.regions.find(r => r.name === '현금').value, 100, '지역 합계에 현금 100만원이 한 번만');
  vm.runInContext('openClass("c1")', ctx); assert.equal(f.cash.checked, false); assert.equal(hint.hidden, true);
});

test('소분류 투자구성 분류: 그룹 수정 창에서 지정·해제하고 카드 소분류 표시·투자구성 합산·분류 삭제 차단에 반영한다', () => {
  const data = {
    version: 1,
    allocation: {
      savedAt: '', total: 1000, cashFx: 1400, memo: '',
      classes: [
        {id: 'c-btc', region: '외화·원자재', name: '디지털자산'},
        {id: 'c-raw', region: '외화·원자재', name: '원자재'},
      ],
      groups: [
        {
          id: 'g-alt', name: '대체자산', classId: 'c-btc',
          sections: [{name: '가상 코인', target: 10}, {name: '금(골드)', target: 5}],
          items: [
            {id: 'i1', name: '가상 코인 ETF', section: '가상 코인', amount: 100, target: 10},
            {id: 'i2', name: '가상 골드 ETF', section: '금(골드)', amount: 50, target: 5},
          ],
        },
        {id: 'g-other', name: '원자재 전용', classId: 'c-raw', items: [{id: 'i3', name: '가상 은 ETF', amount: 30, target: 3}]},
      ],
      cash: [],
    },
  };
  const saved = [], alerts = [];
  const {ctx, node} = page(data, planner, '#alloc', name => saved.push(name));
  ctx.alert = msg => alerts.push(msg);
  const gf = node('groupForm'), st = node('sectionTargets');
  Object.assign(gf, {name: {value: ''}, classId: {innerHTML: '', value: ''}, target: {value: '', disabled: false, placeholder: ''}, note: {value: ''}});
  vm.runInContext('openGroup("g-alt")', ctx);
  assert.match(st.innerHTML, /<option value="">그룹 분류 따름<\/option>/, '첫 선택지는 그룹 분류 따름');
  assert.match(st.innerHTML, /<option value="c-raw">외화·원자재 · 원자재<\/option>/, '분류 목록 표시');
  assert.match(st.innerHTML, />해외 · 중국<\/option>/, '중국 임시 분류 포함');
  const cnId = /<option value="([^"]+)">해외 · 중국<\/option>/.exec(st.innerHTML)?.[1];
  assert.ok(cnId, '중국 임시 분류 id');

  // 금(골드) 소분류를 원자재(c-raw)로 지정해 저장
  const secInputs = {0: { value: '10', disabled: true }, 1: { value: '5', disabled: true }};
  const secSelects = {0: { value: '' }, 1: { value: 'c-raw' }};
  gf.querySelector = sel => {
    const mSec = /^\[data-sec="(\d+)"\]$/.exec(sel);
    if (mSec) return secInputs[mSec[1]];
    const mCls = /^\[data-sec-class="(\d+)"\]$/.exec(sel);
    if (mCls) return secSelects[mCls[1]];
    return node(`groupForm:${sel}`);
  };
  gf.onsubmit({preventDefault() {}});
  assert.equal(Object.hasOwn(data.allocation.groups[0].sections[0], 'classId'), false, '그룹 분류 따름은 classId를 만들지 않는다');
  assert.equal(data.allocation.groups[0].sections[1].classId, 'c-raw', '다를 때만 classId 저장');

  // 자산 배분 카드: 소분류 제목에 투자구성 표시가 붙고 카드 순서(대체자산 → 원자재 전용)는 그룹 분류 기준 그대로 유지
  const allocHtml = node('allocView').innerHTML;
  assert.match(allocHtml, /<div class="sub-head"><b>금\(골드\)<\/b><span>50만원 · 5% \/ 목표 5% · 종목 합산<\/span><small class="sub-class">투자구성 · 외화·원자재 · 원자재<\/small><\/div>/);
  assert.doesNotMatch(allocHtml, /<b>가상 코인<\/b>[^<]*<span>[^<]*<\/span><small class="sub-class">/);
  assert.ok(allocHtml.indexOf('<span>대체자산</span>') < allocHtml.indexOf('<span>원자재 전용</span>'), '카드 위치·순서는 그룹 분류 기준 유지');

  // 투자구성 탭: 디지털자산은 100만원(목표 10%), 원자재는 50+30=80만원(목표 8%)으로 합산
  const {html: stratHtml} = page(data, planner, '#strategy');
  assert.match(stratHtml, /<span class="class-name">디지털자산<\/span><span class="class-val">100만원<\/span><span class="class-pct">10%<small>목표 10% · 합산<\/small><\/span>/);
  assert.match(stratHtml, /<span class="class-name">원자재<\/span><span class="class-val">80만원<\/span><span class="class-pct">8%<small>목표 8% · 합산<\/small><\/span>/);

  // 분류 삭제 검사: 소분류가 가리키는 분류(c-raw)는 그룹을 비워도 삭제를 막고 안내한다
  data.allocation.groups[1].classId = 'c-btc';
  const cf = node('classForm'), cDel = node('classDelete');
  Object.assign(cf, {name: {value: ''}, region: {value: ''}, target: {value: '', disabled: false}, cash: {checked: false}});
  vm.runInContext('openClass("c-raw")', ctx);
  cDel.onclick();
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /소분류 1개/);
  assert.equal(data.allocation.classes.some(c => c.id === 'c-raw'), true, '소분류가 쓰면 삭제 차단');

  // 중국 임시 분류를 소분류 분류로 고르면 a.classes에 추가되고, 다시 그룹 분류와 같게 고르면 classId를 delete한다
  vm.runInContext('openGroup("g-alt")', ctx);
  const nextCnId = /<option value="([^"]+)">해외 · 중국<\/option>/.exec(st.innerHTML)?.[1];
  secSelects[0].value = nextCnId;
  secSelects[1].value = 'c-btc';
  gf.onsubmit({preventDefault() {}});
  assert.equal(data.allocation.classes.some(c => c.id === nextCnId && c.name === '중국'), true, '임시 분류 선택 시 classes에 추가');
  assert.equal(data.allocation.groups[0].sections[0].classId, nextCnId);
  assert.equal(Object.hasOwn(data.allocation.groups[0].sections[1], 'classId'), false, '그룹 분류와 같아지면 delete');
});

test('그룹 수정 창은 처음부터 목록에 없는 분류 ID에만 빈 선택을 보이고 저장을 막으며 막힌 뒤 선택지를 갱신한다', () => {
  const base = () => ({
    version: 1,
    allocation: {
      savedAt: '', total: 1000, cashFx: 1400, memo: '',
      classes: [{id: 'c-btc', region: '외화·원자재', name: '디지털자산'}, {id: 'c-raw', region: '외화·원자재', name: '원자재'}],
      groups: [
        {id: 'g-ok', name: '정상 그룹', classId: 'c-btc', sections: [{name: '가상 코인', target: 10}], items: [{id: 'i1', name: '가상 코인 ETF', section: '가상 코인', amount: 100}]},
        {id: 'g-miss', name: '누락 그룹', classId: 'missing-id', items: [{id: 'i2', name: '가상 종목', section: '사라질 소분류', amount: 50}]},
      ],
      cash: [],
    },
  });
  const saved = [], alerts = [];
  const data = base(), before = JSON.stringify(data);
  const {ctx, node} = page(data, planner, '#alloc', name => saved.push(name));
  ctx.alert = msg => alerts.push(msg);
  const gf = node('groupForm'), st = node('sectionTargets');
  Object.assign(gf, {name: {value: ''}, classId: {innerHTML: '', value: ''}, target: {value: '', disabled: false, placeholder: ''}, note: {value: ''}});
  const secInputs = {0: {value: '', disabled: false}}, secSelects = {0: {value: '', innerHTML: ''}};
  gf.querySelector = sel => {
    const mSec = /^\[data-sec="(\d+)"\]$/.exec(sel);
    if (mSec) return secInputs[mSec[1]];
    const mCls = /^\[data-sec-class="(\d+)"\]$/.exec(sel);
    if (mCls) return secSelects[mCls[1]];
    return node(`groupForm:${sel}`);
  };
  // 정상 그룹에는 빈 선택을 보이지 않는다.
  vm.runInContext('openGroup("g-ok")', ctx);
  assert.equal(gf.classId.value, 'c-btc');
  assert.doesNotMatch(gf.classId.innerHTML, /분류 없음 · 다시 고르세요|<option value=""/);
  assert.equal(st.innerHTML.includes('c-raw'), true);

  // 누락 분류 ID 그룹은 열기만 해서는 기록을 바꾸지 않고 빈 선택을 보여 선택해 둔다.
  vm.runInContext('openGroup("g-miss")', ctx);
  assert.equal(JSON.stringify(data), before);
  assert.equal(saved.length, 0);
  assert.equal(gf.classId.value, '');
  assert.match(gf.classId.innerHTML, /^<option value="">분류 없음 · 다시 고르세요<\/option>/);

  // 빈 선택으로 저장을 누르면 막고, 다른 탭 변경(사라진 소분류 + 새 분류 추가)이 반영된다.
  const next = base();
  next.allocation.classes.push({id: 'c-new', region: '국내', name: '가상 새 분류'});
  delete next.allocation.groups[1].items[0].section;
  ctx.assetStore.doc = next;
  vm.runInContext('doc=assetStore.doc;render()', ctx);
  const beforeNext = JSON.stringify(next);
  gf.name.value = '가상 이름 유지';
  gf.onsubmit({preventDefault() {}});
  assert.equal(JSON.stringify(next), beforeNext);
  assert.equal(saved.length, 0);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /큰 분류를 고르세요/);
  assert.equal(gf.name.value, '가상 이름 유지');
  assert.equal(gf.classId.value, '');
  assert.match(gf.classId.innerHTML, /value="c-new">국내 · 가상 새 분류<\/option>/);
  assert.match(secSelects[0].innerHTML, /value="c-new">국내 · 가상 새 분류<\/option>/);

  // 새 분류를 고르고 저장하면 없어진 소분류는 다시 만들지 않고 저장된다.
  gf.classId.value = 'c-new';
  gf.onsubmit({preventDefault() {}});
  assert.deepEqual(saved, ['allocation']);
  assert.equal(next.allocation.groups[1].classId, 'c-new');
  assert.equal(Object.hasOwn(next.allocation.groups[1], 'sections'), false);
});


test('투자구성 분류 줄을 누르면 이 분류에 합산되는 그룹·종목·현금을 펼치고, 자산 배분에서 보기는 그 그룹 카드를 펼쳐 이동한다', () => {
  const data = {version: 1, allocation: {savedAt: '', total: 1000, cashFx: 1400, memo: '',
    classes: [{id: 'c-btc', region: '외화·원자재', name: '디지털자산'}, {id: 'c-raw', region: '외화·원자재', name: '원자재'}, {id: 'c-cash', region: '현금', name: '현금', cash: true}, {id: 'c-none', region: '미국', name: '빈 분류'}],
    groups: [
      {id: 'g-alt', name: '대체자산', classId: 'c-btc', sections: [{name: '가상 코인'}, {name: '금(골드)', classId: 'c-raw'}],
        items: [{id: 'i1', name: '가상 코인 ETF', section: '가상 코인', amount: 100, target: 10}, {id: 'i2', name: '<b>가상 골드</b>', section: '금(골드)', amount: 50}]},
      {id: 'g-raw', name: '원자재 전용', classId: 'c-raw', items: [{id: 'i3', name: '가상 은 ETF', amount: 30, target: 3}]},
      {id: 'g-empty', name: '빈 그룹', classId: 'c-btc', items: []}],
    cash: [{id: 'w', place: '가상은행', name: '예금', amount: 1000000}, {id: 'm', name: '증거금', amount: 200000, minus: true}]}};
  const before = JSON.stringify(data), {html, ctx, node} = page(data, planner, '#strategy');
  const panel = id => { const i = html.indexOf(`id="classMembers-${id}"`); assert.ok(i >= 0, id); return html.slice(i, html.indexOf('class-members-foot', i)); };
  assert.match(html, /<button class="class-row" type="button" data-class-toggle="c-raw" aria-expanded="false" aria-controls="classMembers-c-raw"/);
  assert.match(html, /id="classMembers-c-raw" role="region" aria-label="원자재 분류 편입 목록" hidden>/, '처음에는 접혀 있다');
  // 원자재: 소분류만 지정된 대체자산(일부 소분류, 50만원) + 원자재 전용(30만원). 이름은 이스케이프.
  const raw = panel('c-raw');
  assert.match(raw, /<b>대체자산<\/b><small class="class-member-part"[^>]*>일부 소분류<\/small><span>50만원 · 5%<\/span>/);
  assert.match(raw, /<span class="class-member-name" title="&lt;b&gt;가상 골드&lt;\/b&gt; · 금\(골드\)"><span class="class-member-label">&lt;b&gt;가상 골드&lt;\/b&gt;<\/span><small>금\(골드\)<\/small><\/span><span class="class-member-val">50만원<\/span><span class="class-member-pct">5%<\/span>/);
  assert.match(raw, /<b>원자재 전용<\/b><span>30만원 · 3%<\/span>.*가상 은 ETF.*<span class="class-member-pct">3% <small>\/ 목표 3%<\/small><\/span>/s);
  assert.ok(raw.indexOf('대체자산') < raw.indexOf('원자재 전용'), '자산 배분 기록 순서');
  // 디지털자산: 금(골드) 종목은 빠지고, 종목 없는 그룹도 보인다.
  const btc = panel('c-btc');
  assert.match(btc, /<b>대체자산<\/b><small class="class-member-part"/);assert.match(btc, /가상 코인 ETF/);assert.doesNotMatch(btc, /가상 골드/);
  assert.match(btc, /<b>빈 그룹<\/b><span>0만원 · 0%<\/span><\/div><p class="class-member-empty">종목 없음<\/p>/);
  // 현금 분류: 현금 항목(빼는 항목은 − 표시)과 합계
  const cash = panel('c-cash');
  assert.match(cash, /<b>현금<\/b><span>80만원 · 8%<\/span>/);assert.match(cash, /예금<\/span><small>가상은행<\/small><\/span><span class="class-member-val">100만원/);assert.match(cash, /증거금<\/span><small>차감<\/small><\/span><span class="class-member-val">−20만원<\/span><span class="class-member-pct">−2%<\/span>/);
  assert.match(html, /<span>그룹 2개 · 종목 2개<\/span><button class="btn mini" type="button" data-class-go="c-raw" aria-label="원자재 분류를 자산 배분에서 보기">자산 배분에서 보기<\/button><button class="btn mini ghost" type="button" data-class="c-raw" aria-label="원자재 분류 수정">분류 수정<\/button>/);
  assert.match(html, /<span>현금 2개<\/span><button[^>]*data-class-go="c-cash"/);
  // 편입이 없는 분류는 안내만 두고 이동 버튼은 숨긴다(분류 수정은 유지).
  const none = html.slice(html.indexOf('id="classMembers-c-none"'));
  assert.match(none, /편입된 그룹·종목이 없습니다/);assert.match(none, /<span><\/span><button class="btn mini ghost" type="button" data-class="c-none"/);
  // 자산 배분에서 보기: 탭을 바꾸고 그룹 카드를 펼치며 검색어를 비운다. 기록은 바꾸지 않는다.
  const card = top => ({getBoundingClientRect: () => ({top}), closest: () => null, querySelector: () => null});
  node(`allocGroup-g-alt`).closest = () => card(300);node(`allocGroup-g-raw`).closest = () => card(100);
  node('.top').offsetHeight = 50;ctx.getComputedStyle = () => ({top: '0px'});ctx.scrollY = 0;
  let scrolled = null;ctx.scrollTo = (x, y) => { scrolled = y; };
  vm.runInContext('allocQuery="은"; showClassInAlloc("c-raw")', ctx);
  assert.equal(vm.runInContext('ui.tab', ctx), 'alloc');assert.equal(vm.runInContext('allocQuery', ctx), '');
  assert.equal(vm.runInContext('[...allocOpenCards].join()', ctx), 'group:g-alt,group:g-raw');
  assert.equal(scrolled, 100 - 50 - 12, '화면에서 가장 위 카드로, 윗줄 높이만큼 띄워 이동');
  assert.match(node('allocView').innerHTML, /<div class="alloc-class" data-class-block="c-raw">/);
  assert.equal(JSON.stringify(data), before);
});

const compositionRows = html => html.match(/<div class="class-member">.*?<\/div>/g) || [];
const composition = items => ({version: 1, allocation: {savedAt: '가상 저장 시각', total: 1000, memo: '', classes: [{id: 'c', region: '미국', name: '가상 분류'}], groups: [{id: 'g', name: '가상 그룹', classId: 'c', items}], cash: []}});

test('투자구성은 같은 거래 종목의 계좌를 합산하고 계좌명·원본 개수 대신 종목별 한 줄을 보인다', () => {
  const names = ['가상 반도체 ETF(ISA)', '가상 반도체 ETF (퇴직금)', '가상 반도체 ETF (개인 ISA)'];
  const data = composition([
    {id: 'a', name: names[0], ticker: 'AAA', tradeTicker: 'A900001', section: '가상 소분류', amount: 20, target: 2},
    {id: 'b', name: names[1], ticker: 'aaa', tradeTicker: '900001', section: '가상 소분류', amount: 30},
    {id: 'c', name: names[2], ticker: 'AAA', tradeTicker: '900001', section: '가상 소분류', amount: 10, target: 1},
    {id: 'd', name: 'AAA', ticker: 'AAA', amount: 40}
  ]);
  const before = JSON.stringify(data), {html} = page(data, {}, '#strategy'), rows = compositionRows(html);
  assert.equal(rows.length, 2, '추종 ETF 3계좌를 한 줄로, 기준 ETF는 별도');
  assert.match(rows[0], /title="가상 반도체 ETF · 가상 소분류"/);
  assert.match(rows[0], /class="class-member-label">가상 반도체 ETF<\/span><small>가상 소분류<\/small>/);
  assert.match(rows[0], /class="class-member-val">60만원<\/span><span class="class-member-pct">6% <small>\/ 목표 3%<\/small>/);
  assert.match(rows[1], /class="class-member-label">AAA<\/span>/, '첫 등장 순서 유지');
  assert.match(html, /그룹 1개 · 종목 2개/);
  assert.doesNotMatch(html, /\(ISA\)|\(퇴직금\)|\(개인 ISA\)|class-member-suffix/);
  const alloc = page(data, {}, '#alloc').html;
  for (const [i, id] of ['a', 'b', 'c'].entries()) {
    assert.ok(alloc.includes(`data-alloc-item="${id}"`), '자산 배분은 계좌별 항목 유지');
    assert.ok(alloc.includes(names[i]), '자산 배분은 저장된 계좌 이름 유지');
  }
  assert.equal(JSON.stringify(data), before, '이름·필드·금액·저장 시각을 고치지 않는 표시 변경');
});

test('투자구성 계좌 합산은 이름이 같아도 실제 거래 코드가 다르면 따로 보인다', () => {
  const data = composition([
    {id: 'a', name: '가상 ETF(ISA)', ticker: 'AAA', tradeTicker: '900001', amount: 10},
    {id: 'b', name: '가상 ETF(IRP)', ticker: 'AAA', tradeTicker: '900002', amount: 20},
    {id: 'c', name: '가상 ETF(연저펀)', ticker: 'AAA', amount: 30},
    {id: 'd', name: '가상 ETF(일반계좌)', amount: 40},
    {id: 'e', name: '가상 ETF (위탁계좌)', amount: 50}
  ]);
  const before = JSON.stringify(data), rows = compositionRows(page(data, {}, '#strategy').html);
  assert.equal(rows.length, 4, '코드 없는 두 옛 항목만 이름으로 합산');
  for (const [i, amount] of [10, 20, 30, 90].entries()) assert.ok(rows[i].includes(`class="class-member-val">${amount}만원</span>`));
  assert.equal(JSON.stringify(data), before);
});

test('투자구성은 상품 구분 괄호와 실제 코드 없는 옛 추종 ETF의 이름을 보존한다', () => {
  const names = ['가상 ETF(H)(ISA)', '가상 ETF(H) (퇴직연금)', '가상 ETF(합성)(연금저축펀드)', '가상 ETF(괄호(중첩))', 'AAA', '가상 (중간) ETF', '가상 ETF（개인 isa）'];
  const data = composition(names.map((name, i) => ({id: `i${i}`, name, ticker: 'AAA', amount: 10})));
  const before = JSON.stringify(data), {html} = page(data, {}, '#strategy'), rows = compositionRows(html);
  assert.equal(rows.length, 6, '이름까지 같은 두 H 상품 계좌만 합산');
  for (const name of ['가상 ETF(H)', '가상 ETF(합성)', '가상 ETF(괄호(중첩))', 'AAA', '가상 (중간) ETF', '가상 ETF']) assert.ok(rows.some(row => row.includes(`class="class-member-label">${name}</span>`)), name);
  assert.match(rows[0], /class="class-member-val">20만원/);
  assert.doesNotMatch(html, /ISA|isa|퇴직연금|연금저축펀드/);
  assert.equal(JSON.stringify(data), before);
});

test('투자구성 계좌 합산은 입력 금액 대신 기존 평가액을 더하고 목표 0%·목표 없음과 반올림을 구분한다', () => {
  const data = composition([
    {id: 'a', name: '가상 평가 ETF(ISA)', ticker: 'AAA', tradeTicker: '900001', shares: 1, amount: 999, target: 0},
    {id: 'b', name: '가상 평가 ETF(IRP)', ticker: 'AAA', tradeTicker: '900001', shares: 2, amount: 999},
    {id: 'c', name: '가상 소액(ISA)', amount: 0.04}, {id: 'd', name: '가상 소액(IRP)', amount: 0.04}
  ]);
  const prices = {stocks: {'900001': {kind: '국내', asOf: '2026-01-02', close: 100000}}};
  const before = JSON.stringify(data), rows = compositionRows(page(data, {}, '#strategy', null, prices).html);
  assert.equal(rows.length, 2);
  assert.match(rows[0], /class="class-member-val">30만원<\/span><span class="class-member-pct">3% <small>\/ 목표 0%<\/small>/);
  assert.match(rows[1], /class="class-member-val">0.1만원<\/span><span class="class-member-pct">0.01%<\/span>/, '0.04+0.04를 반올림 전에 합하고 현재 비중도 합산액으로 계산');
  assert.doesNotMatch(rows[1], /목표/);
  assert.equal(JSON.stringify(data), before);
});

test('투자구성 계좌 합산은 분류·그룹 경계를 지키며 소분류가 다른 분류로 빠진 금액을 중복하지 않는다', () => {
  const data = composition([{id: 'a', name: '가상 ETF(ISA)', ticker: 'AAA', amount: 10}, {id: 'b', name: '가상 ETF(IRP)', ticker: 'AAA', amount: 20, section: '가상 지정'}]);
  data.allocation.classes.push({id: 'other', region: '국내', name: '가상 별도'});
  data.allocation.groups[0].sections = [{name: '가상 지정', classId: 'other'}];
  data.allocation.groups.push({id: 'g2', name: '가상 두번째 그룹', classId: 'c', items: [{id: 'c', name: '가상 ETF(연금)', ticker: 'AAA', amount: 30}]});
  const before = JSON.stringify(data), {html} = page(data, {}, '#strategy');
  const main = compositionRows(html.slice(html.indexOf('id="classMembers-c"'), html.indexOf('id="classMembers-other"'))), other = compositionRows(html.slice(html.indexOf('id="classMembers-other"')));
  assert.equal(main.length, 2, '각 그룹 안에서 합산');
  assert.match(main[0], /class="class-member-val">10만원/);
  assert.match(main[1], /class="class-member-val">30만원/);
  assert.equal(other.length, 1);
  assert.match(other[0], /class="class-member-val">20만원/);
  assert.equal(JSON.stringify(data), before);
});

test('투자구성의 합산 이름과 전체 이름 설명도 외부 문자열을 이스케이프한다', () => {
  const data = {version: 1, allocation: {savedAt: '', total: 1000, classes: [{id: 'c', region: '미국', name: '가상 분류', cash: true}],
    groups: [{id: 'g', name: '가상 그룹', classId: 'c', items: [{id: 'i', name: '가상 "ETF" (<img src=x>)', section: '<b>가상 소분류</b>', amount: 10}]}],
    cash: [{id: 'w', name: '가상 "예금"', place: '<b>가상 은행</b>', amount: 10000}, {id: 'm', name: '가상 차감', minus: true, amount: 1000}]}};
  const before = JSON.stringify(data), {html} = page(data, {}, '#strategy');
  assert.match(html, /title="가상 &quot;ETF&quot; \(&lt;img src=x&gt;\) · &lt;b&gt;가상 소분류&lt;\/b&gt;"/);
  assert.match(html, /class="class-member-label">가상 &quot;ETF&quot; \(&lt;img src=x&gt;\)<\/span>/);
  assert.match(html, /title="가상 &quot;예금&quot; · &lt;b&gt;가상 은행&lt;\/b&gt;"/);
  assert.match(html, /class="class-member-val">−0.1만원<\/span>/, '현금 차감 계산·부호 유지');
  assert.doesNotMatch(html, /<img|<b>가상 소분류|<b>가상 은행/);
  assert.equal(JSON.stringify(data), before);
});

test('투자구성 편입 행은 이름만 말줄임하고 합산 금액·비중을 한 줄로 유지한다', () => {
  const css = read('css/assets.css');
  const rule = selector => {
    const start = css.indexOf(`${selector}{`);
    assert.ok(start >= 0, `${selector} 규칙`);
    return css.slice(start + selector.length + 1, css.indexOf('}', start));
  };
  assert.match(rule('.class-member'), /grid-template-columns:minmax\(0,1fr\) auto minmax\(50px,auto\)/, '남은 너비만 이름에 배정');
  assert.match(rule('.class-member-name'), /display:flex/);
  assert.match(rule('.class-member-name'), /white-space:nowrap/);
  for (const selector of ['.class-member-name', '.class-member-label']) {
    assert.match(rule(selector), /min-width:0/);
    assert.match(rule(selector), /overflow:hidden/);
  }
  assert.match(rule('.class-member-label'), /text-overflow:ellipsis/);
  for (const selector of ['.class-member-val', '.class-member-pct']) assert.match(rule(selector), /white-space:nowrap/);
});

function emptySectionPage(legacy=false){
  const entries=[{name:'두 번째'},{name:'삭제할 분류',target:12,classId:'alt',note:'설정 메모'},{name:'첫 번째'},
    {name:'빈 흔적'},{name:'목표 0',target:0},{name:'분류만',classId:'alt'},{name:'메모만',note:'보존'}];
  const group={id:'sample',name:'테스트 그룹',classId:'primary',...(legacy?{}:{sections:entries}),
    items:[item('synthetic1',100,null,{section:'첫 번째'}),item('synthetic2',200,null,{section:'두 번째'})]};
  const doc={version:1,allocation:{classes:[{id:'primary',region:'국내',name:'기본'},{id:'alt',region:'해외',name:'다른 분류'}],groups:[group],cash:[]}};
  const saves=[],alerts=[],original=JSON.stringify(doc);
  const h=page(doc,{plans:[]},'#alloc',s=>saves.push(s));
  const form=h.node('groupForm');
  Object.assign(form,{name:{},note:{},classId:{},target:{}});
  h.ctx.alert=m=>alerts.push(m);
  const control=(kind,i)=>form.querySelector('[data-sec-'+kind+'="'+i+'"]');
  return {...h,group,doc,form,saves,alerts,original,control,
    open:()=>vm.runInContext('openGroup("sample")',h.ctx),
    save:()=>form.onsubmit({preventDefault(){}})};
}

test('그룹 수정 창에서 빈 소분류만 삭제 예약하고 취소·저장과 카드 제목을 구분한다',()=>{
  const h=emptySectionPage();
  assert.match(h.html,/<b>삭제할 분류<\/b>/);
  h.open();
  assert.match(h.node('sectionTargets').innerHTML,/종목의 소분류를 먼저 바꾸세요\./);
  assert.match(h.node('sectionTargets').innerHTML,/data-sec-remove="0"[^>]* disabled/);
  assert.equal(h.control('remove',0).disabled,true,'렌더 뒤 실제 버튼 속성도 비활성이다');
  h.control('remove',0).onclick(); // disabled 버튼을 직접 시도해도 삭제 예약을 하지 않는다.
  assert.equal(h.control('remove',0).textContent,'삭제','보유 종목이 있는 줄은 예약되지 않는다');
  h.control('remove',1).onclick();
  assert.equal(h.control('remove',1).textContent,'삭제 취소');
  assert.equal(JSON.stringify(h.doc),h.original);
  h.node('groupDialog').close();
  h.open();
  assert.equal(JSON.stringify(h.doc),h.original,'창 취소와 재열기는 저장하지 않는다');
  h.control('remove',1).onclick();
  h.save();
  assert.deepEqual(Array.from(h.group.sections,s=>s.name),['두 번째','첫 번째','목표 0','분류만','메모만']);
  assert.deepEqual(JSON.parse(JSON.stringify(h.group.sections.slice(0,2))),[{name:'두 번째'},{name:'첫 번째'}],'종목이 있는 이름 전용 항목과 순서를 유지한다');
  assert.equal(h.group.sections[2].target,0);
  assert.equal(h.group.sections[3].classId,'alt');
  assert.equal(h.group.sections[4].note,'보존');
  assert.doesNotMatch(h.node('allocView').innerHTML,/<b>(삭제할 분류|빈 흔적)<\/b>/);
  assert.match(h.node('allocView').innerHTML,/<b>두 번째<\/b>[\s\S]*<b>첫 번째<\/b>/);
  assert.equal(h.saves.length,1);
});

test('정상 그룹 저장은 빈 메타만 정리하고 목표·큰 분류를 다른 입력과 함께 수정한다',()=>{
  const h=emptySectionPage();
  h.open();
  h.form.querySelector('[data-sec="1"]').value='17.5';
  h.control('class',1).value='';
  h.save();
  assert.equal(h.group.sections.find(s=>s.name==='삭제할 분류').target,17.5);
  assert.equal(h.group.sections.find(s=>s.name==='삭제할 분류').classId,undefined);
  assert.equal(h.group.sections.find(s=>s.name==='삭제할 분류').note,'설정 메모');
  assert.equal(h.group.sections.some(s=>s.name==='빈 흔적'),false);
});

test('삭제 예약 뒤 다른 탭에서 종목이 들어오면 그룹 이름까지 저장하지 않는다',()=>{
  const h=emptySectionPage();h.open();h.control('remove',1).onclick();
  h.group.items.push(item('synthetic3',100,null,{section:'삭제할 분류'}));
  h.form.name.value='저장 금지';
  const latest=JSON.stringify(h.doc);
  h.save();
  assert.equal(JSON.stringify(h.doc),latest);
  assert.equal(h.saves.length,0);
  assert.match(h.alerts[0],/추가되어 저장하지 않았습니다/);
  assert.equal(h.control('remove',1).disabled,true);
});

test('sections가 없는 옛 기록은 읽기와 창 열기에서 그대로이고 저장 시 종목 순서는 유지한다',()=>{
  const h=emptySectionPage(true);h.open();
  assert.equal(JSON.stringify(h.doc),h.original);
  h.save();
  assert.deepEqual(Array.from(h.group.sections,s=>s.name),['첫 번째','두 번째']);
});


test('연결된 오프라인의 그룹 편집은 자동 정리를 미루고 기기에서 바로 저장한다',async()=>{
  const h=emptySectionPage();
  h.ctx.navigator={onLine:false};
  h.ctx.assetStore.config=()=>({repo:'synthetic/records'});
  let preflight=0;
  h.ctx.assetStore.saveGroupSectionEdit=async()=>{preflight++;throw Error('offline');};
  h.open();
  h.form.name.value='오프라인 그룹 편집';
  h.form.querySelector('[data-sec="1"]').value='17.5';
  await h.save();
  assert.equal(preflight,0,'자동 정리가 일반 오프라인 저장을 원격 조회로 보내지 않는다');
  assert.equal(h.saves.length,1);
  assert.equal(h.group.name,'오프라인 그룹 편집');
  assert.equal(h.group.sections.find(s=>s.name==='삭제할 분류').target,17.5);
  assert.ok(h.group.sections.some(s=>s.name==='빈 흔적'));
  assert.equal(h.form.inert,false);
});

test('연결되지 않은 오프라인 그룹 저장은 자동 정리하고, 연결된 기기의 직접 삭제는 보류한다',async()=>{
  const h=emptySectionPage();
  h.ctx.navigator={onLine:false};
  h.open();
  h.save();
  assert.equal(h.group.sections.some(s=>s.name==='빈 흔적'),false);
  h.ctx.assetStore.config=()=>({repo:'synthetic/records'});
  h.node('groupDialog').open=true;
  h.ctx.assetStore.saveGroupSectionEdit=async()=>{throw Error('offline');};
  h.open();
  h.control('remove',1).onclick();
  h.form.name.value='저장 금지';
  const prior=JSON.stringify(h.doc);
  await h.save();
  assert.equal(JSON.stringify(h.doc),prior);
  assert.equal(h.saves.length,1);
  assert.match(h.alerts[0],/온라인에서 다시/);
  assert.equal(h.form.inert,false);
});
