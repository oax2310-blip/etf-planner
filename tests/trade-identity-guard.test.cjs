const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {MessageChannel} = require('node:worker_threads');

const root = path.join(__dirname, '..');
const loadFile = name => fs.readFileSync(path.join(root, 'js', name), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));

function makeEl(id = '', tag = 'div') {
  const listeners = new Map();
  const classes = new Set();
  const attrs = new Map();
  const el = {
    id, tagName: tag.toUpperCase(), value: '', defaultValue: '', textContent: '', innerHTML: '', placeholder: '',
    hidden: false, disabled: false, readOnly: false, required: false, checked: false, open: false,
    dataset: {}, style: {setProperty() {}},
    classList: {
      add: (...xs) => xs.forEach(x => classes.add(x)),
      remove: (...xs) => xs.forEach(x => classes.delete(x)),
      toggle: (x, on) => on === undefined ? (classes.has(x) ? (classes.delete(x), false) : (classes.add(x), true)) : (on ? classes.add(x) : classes.delete(x), !!on),
      contains: x => classes.has(x),
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute(k) { return attrs.has(k); },
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    dispatch(type, ev = {}) {
      ev.currentTarget = el; ev.target = ev.target || el;
      ev.preventDefault = ev.preventDefault || (() => { ev.defaultPrevented = true; });
      if (type === 'submit' && typeof el.onsubmit === 'function') el.onsubmit(ev);
      if (type === 'click' && typeof el.onclick === 'function') el.onclick(ev);
      if (type === 'change' && typeof el.onchange === 'function') el.onchange(ev);
      for (const fn of listeners.get(type) || []) fn(ev);
      return ev;
    },
    showModal() { el.open = true; },
    close() { el.open = false; for (const fn of listeners.get('close') || []) fn({target: el}); },
    focus() {}, select() {}, blur() {}, scrollIntoView() {},
    setCustomValidity(m) { el._validity = m; },
    checkValidity() { return !el._validity; },
    reportValidity() { return !el._validity; },
    closest() { return null; },
    contains() { return false; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getClientRects() { return []; },
    append() {}, replaceChildren() {}, remove() {},
  };
  return el;
}

// 브라우저처럼 같은 이름의 잠금만 대기한다. 체결·게시와 시세 순서는 서로 다른 잠금이다.
function makeRecordLocks(){
  const queues=new Map();
  return {request(name,options,change){
    if(typeof options==="function"){change=options;options={};}
    const waiting=queues.get(name);
    if(waiting&&options.ifAvailable)return change(null);
    const queue=waiting||[];
    const release=()=>{
      const next=queue.shift();if(next)next();else queues.delete(name);
    };
    const execute=()=>{
      try{
        const result=change({name});
        if(result?.then)return Promise.resolve(result).finally(release);
        release();return result;
      }catch(error){release();throw error;}
    };
    if(waiting)return new Promise((resolve,reject)=>queue.push(()=>{
      try{resolve(execute());}catch(error){reject(error);}
    }));
    queues.set(name,queue);
    return execute();
  }};
}

function makeStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    locks: makeRecordLocks(),
    getItem: k => map.has(k) ? map.get(k) : null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}

function parseAttr(tag, name) {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return m ? m[1] : undefined;
}

function makePlanHarness({plans = [], alloc = null, prices = null, rebuy = null, realStorage = false, storage = makeStorage(), realLeave = false} = {}) {
  const alerts = [], confirms = [], toasts = [];
  let confirmAnswer = true;
  const nodes = {};
  const getNode = id => (nodes[id] ||= makeEl(id));
  for (const id of [
    'planList', 'planMain', 'planDialog', 'planForm', 'dialogTitle', 'deletePlanBtn',
    'addPlanBtn', 'planItemSearch', 'planAllocPickerHint', 'planAllocHold', 'endLineName',
    'startNote', 'endNote', 'sharesLabel', 'tickerNote', 'worthNote', 'saleNote',
    'nameDialog', 'nameForm', 'nameTitle',
    'linkDialog', 'linkForm', 'linkWhat', 'linkHint', 'linkRows', 'linkSkip',
    'rebuyList', 'rebuyMain', 'addRebuyBtn', 'rebuyDialog', 'rebuyForm', 'rebuyTitle',
    'deleteRebuyBtn', 'rebuyItemSearch', 'rebuyHoldingHint', 'rebuyRuleDialog', 'rebuyRuleError',
    'syncStatus', 'syncSummary', 'syncBtn', 'localSaveWarning', 'plannerLocalSaveWarning',
    'assetLocalSaveWarning', 'plannerLocalSaveMessage', 'assetLocalSaveMessage',
    'conflictDialog', 'recoveryNotice',
  ]) getNode(id);

  // Plan form fields
  const planFieldNames = ['ticker', 'title', 'cardName', 'currency', 'startLabel', 'startPrice', 'endLabel', 'endPrice', 'stages', 'valueKrw', 'fx', 'shares', 'salePct', 'startN', 'startUnit', 'endN', 'endUnit'];
  nodes.planForm.elements = {};
  for (const name of planFieldNames) {
    const f = makeEl(`pf_${name}`, 'input'); f.name = name;
    nodes.planForm.elements[name] = f;
  }
  nodes.planForm.reset = () => {
    for (const f of Object.values(nodes.planForm.elements)) { f.value = ''; f.disabled = false; f.hidden = false; f.readOnly = false; }
    nodes.planForm.elements.currency.value = 'KRW';
    nodes.planForm.elements.stages.value = '2';
    nodes.planForm.elements.salePct.value = '100';
  };
  nodes.planForm.reportValidity = () => true;
  nodes.planDialog.querySelectorAll = sel => sel === '[data-close-plan]' ? [] : [];

  // Name form fields
  nodes.nameForm.elements = {cardName: makeEl('nf_cardName', 'input')};
  nodes.nameDialog.querySelector = sel => sel === '[data-close-name]' ? makeEl('closeName', 'button') : null;

  // Rebuy form fields
  const rebuyFieldNames = ['name', 'ticker', 'holding'];
  nodes.rebuyForm.elements = {};
  for (const name of rebuyFieldNames) {
    const f = makeEl(`rf_${name}`, 'input'); f.name = name;
    nodes.rebuyForm.elements[name] = f;
  }
  nodes.rebuyForm.reset = () => { for (const f of Object.values(nodes.rebuyForm.elements)) { f.value = ''; f.readOnly = false; } };
  nodes.rebuyDialog.querySelectorAll = () => [];
  nodes.rebuyRuleDialog.querySelectorAll = () => [];
  const rebuyRuleForm = makeEl('rebuyRuleForm', 'form');
  rebuyRuleForm.elements = {};
  for (const name of ['lowPrice', 'stepPct', 'sellPct', 'steps']) {
    const f = makeEl(`rrf_${name}`, 'input'); f.name = name;
    rebuyRuleForm.elements[name] = f;
  }
  nodes.rebuyRuleForm = rebuyRuleForm;
  nodes.linkDialog.querySelectorAll = () => [];

  // Parse planList buttons and rebuyList / card switch buttons dynamically
  let planButtons = [], planRenameButtons = [], tradeSwitchButtons = [], linkPickInputs = [], rebuyPrices = [], saleFillInputs = [];
  Object.defineProperty(nodes.planList, 'innerHTML', {
    get() { return this._html || ''; },
    set(v) {
      this._html = String(v);
      planButtons = [...this._html.matchAll(/<button class="plan-item[^"]*"[^>]*>/g)].map(m => {
        const b = makeEl('', 'button');
        b.dataset.plan = parseAttr(m[0], 'data-plan');
        const idx = parseAttr(m[0], 'data-plan-index');
        if (idx !== undefined) b.dataset.planIndex = idx;
        return b;
      });
      planRenameButtons = [...this._html.matchAll(/<button class="plan-rename"[^>]*>/g)].map(m => {
        const b = makeEl('', 'button');
        b.dataset.rename = parseAttr(m[0], 'data-rename');
        const idx = parseAttr(m[0], 'data-rename-index');
        if (idx !== undefined) b.dataset.renameIndex = idx;
        return b;
      });
    },
  });
  Object.defineProperty(nodes.linkRows,'innerHTML',{
    get() { return this._html || ''; },
    set(html) {
      this._html=html;
      linkPickInputs=[...html.matchAll(/<input[^>]*data-link-n="(\d+)"[^>]*>/g)].map(([,i])=>{
        const input=makeEl('', 'input');
        input.dataset.linkN=i;
        input.value=i==='0'?'5':'';
        return input;
      });
    },
  });
  nodes.planList.querySelectorAll = sel => sel === '[data-plan]' ? planButtons : sel === '[data-rename]' ? planRenameButtons : [];

  const updateTradeSwitches = html => {
    tradeSwitchButtons = [...String(html).matchAll(/<button class="purchase-alert-switch"[^>]*>/g)].map(m => {
      const b = makeEl('', 'button');
      b.dataset.tradeCardAlert = parseAttr(m[0], 'data-trade-card-alert');
      b.setAttribute('aria-checked', parseAttr(m[0], 'aria-checked') || 'false');
      return b;
    });
  };
  for (const id of ['planMain', 'rebuyMain']) {
    Object.defineProperty(nodes[id], 'innerHTML', {
      get() { return this._html || ''; },
      set(v) { this._html = String(v); updateTradeSwitches(this._html);
        if(id==='planMain')saleFillInputs=[...this._html.matchAll(/<input[^>]*data-sale-filled="([^"]+)"[^>]*>/g)].map(([tag,stage])=>{
          const input=makeEl('', 'input');input.dataset.saleFilled=stage;
          input.value=parseAttr(tag,'value')??'';input.disabled=/\bdisabled\b/.test(tag);
          return input;
        });
        if(id==='rebuyMain')rebuyPrices=[...this._html.matchAll(/<input[^>]*data-tranche-exec="([^"]+)"[^>]*>/g)].map(m=>{
          const input=makeEl('rebuy-price','input');input.dataset.trancheExec=m[1];return input;
        }); },
    });
  }

  let rebuyButtons = [];
  Object.defineProperty(nodes.rebuyList, 'innerHTML', {
    get() { return this._html || ''; },
    set(v) {
      this._html = String(v);
      rebuyButtons = [...this._html.matchAll(/<button class="plan-item[^"]*"[^>]*>/g)].map(m => {
        const b = makeEl('', 'button');
        b.dataset.rebuy = parseAttr(m[0], 'data-rebuy');
        return b;
      });
    },
  });

  const allocDoc = alloc || {
    groups: [
      {id: 'g1', name: '계좌A', items: [
        {id: 'a1', name: '종목111111', ticker: '111111', shares: 20},
        {id: 'a2', name: '종목069500', ticker: '069500', shares: 20},
      ]},
    ],
    classes: [], cash: [], cashFx: 1400,
  };
  const priceDoc = prices || {
    updatedAt: '2026-10-09T01:00:00Z',
    fx: {close: 1400, asOf: '2026-10-09'},
    stocks: {
      '111111': {kind: '국내', asOf: '2026-10-09', close: 10000, ma: {'60일선': 10000, '25개월선': 9000}},
      '069500': {kind: '국내', asOf: '2026-10-09', close: 20000, ma: {'60일선': 20000, '25개월선': 18000}},
    },
  };
  const assetSubscribers = [];
  const assetSaves = [];
  let assetStore = {
    doc: {allocation: allocDoc},
    prices: priceDoc,
    subscribe(fn) { assetSubscribers.push(fn); },
    saveSection(section) { assetSaves.push(section); },
  };

  class FakeFormData {
    constructor(form) { this.els = form.elements; }
    get(k) { return this.els[k]?.value ?? ''; }
  }

  const topBar = makeEl('topBar', 'header');
  const topTabs = makeEl('topTabs', 'nav');
  topTabs.offsetTop = 0;
  topBar.querySelector = sel => sel === '.tabs' ? topTabs : null;

  const windowListeners = new Map(), documentListeners = new Map();
  let seq = 0;
  const ctx = vm.createContext({
    console, Math, Date, JSON, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, Promise,
    AbortController, AbortSignal, TextEncoder, TextDecoder, Uint8Array, atob, btoa,
    Intl, encodeURIComponent, decodeURIComponent, URLSearchParams, FormData: FakeFormData,
    setTimeout: fn => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {}, requestAnimationFrame: fn => 1, cancelAnimationFrame() {},
    localStorage: storage,
    matchMedia: () => ({matches: false}),
    getComputedStyle: () => ({paddingTop: '0', getPropertyValue: () => '0'}),
    scrollTo() {},
    alert: msg => alerts.push(String(msg)),
    confirm: msg => { confirms.push(String(msg)); return confirmAnswer; },
    location: {hash: '#plans', href: 'https://example.test/#plans', origin: 'https://example.test', pathname: '/'},
    history: {replaceState() {}},
    navigator: {locks:storage.locks},
    crypto: {randomUUID: () => require('node:crypto').randomUUID()},
    document: {
      hidden: false, readyState: 'complete', activeElement: null,
      body: {append: el => toasts.push(el)},
      createElement: tag => makeEl('', tag),
      createRange: () => ({selectNodeContents() {}, getBoundingClientRect: () => ({width: 0})}),
      getElementById: id => getNode(id),
      querySelector: sel => sel === '.top' ? topBar : sel.startsWith('#') ? getNode(sel.slice(1)) : null,
      querySelectorAll: sel => {
        if (sel === '#rebuyList [data-rebuy]') return rebuyButtons;
        if (sel.startsWith('[data-trade-card-alert=')) {
          const kind = sel.slice(24, -2);
          return tradeSwitchButtons.filter(b => b.dataset.tradeCardAlert === kind);
        }
        if (sel === '[data-link-n]') return linkPickInputs;
        if (sel === '[data-tranche-exec]') return rebuyPrices;
        if (sel === '#planMain [data-sale-filled]') return saleFillInputs;
        return [];
      },
      addEventListener(type,fn){if(!documentListeners.has(type))documentListeners.set(type,[]);documentListeners.get(type).push(fn);},
    },
    window: null,
    addEventListener(type, fn) { if (!windowListeners.has(type)) windowListeners.set(type, []); windowListeners.get(type).push(fn); },
    assetStore,
    priceData: priceDoc,
    PENCIL: '',
    fitNames() {},
    render() {},
    renderHeader() {},
    renderFutures() {},
    renderAlerts() {},
    renderAlertHistory() {},
    renderPushSetup() {},
    stockNames: {clashes: () => () => false, titleParts: s => ({main: s, tag: ''}), lookup: t => t, lineText: s => s, planName: p => p.title || p.ticker, remember() {}, save() {}},
    itemSearch: {create: () => ({input: null, clear() {}, render() {}, focus() {}})},
    id: () => `gen-${++seq}`,
    setConfirmAnswer(v) { confirmAnswer = v; },
  });
  ctx.window = ctx;
  if (realStorage) {
    delete ctx.assetStore;
    if (storage.getItem('etf-planner-assets-v1') === null) storage.setItem('etf-planner-assets-v1', JSON.stringify({version: 1, allocation: allocDoc}));
    storage.setItem('etf-planner-assets-prices', JSON.stringify(priceDoc));
  }

  for (const file of [
    'repo-security.js', 'money-input.js', 'ma-ladder.js', 'split-auto.js', 'data-validation.js', 'price-collection.js',
    ...(realStorage ? ['trade-storage.js'] : []), ...(realLeave ? ['page-leave.js'] : []), 'futures-holdings.js', 'core.js', 'prices.js', 'price-chart.js', 'assets-calc.js', 'sync.js', 'alloc-link.js',
    'rebuy.js', 'trade-alerts.js', 'plans.js', ...(realStorage ? ['assets-store.js','futures.js','futures-rebuy.js'] : []),
  ]) {
    vm.runInContext(loadFile(file), ctx, {filename: file});
  }
  ctx.priceData = priceDoc;
  vm.runInContext('allocLink.initialize()', ctx);
  const externalData = vm.runInContext('externalData', ctx);

  // Validate seed through real externalData.planner & externalData.assets
  const seedPlanner = {plans, futures: vm.runInContext('defaultFutures()', ctx), tab: 'plans', selectedPlan: null, ...(rebuy ? {rebuy} : {})};
  ctx._seedPlanner = externalData.planner(plain(seedPlanner));
  if (realStorage) assetStore = vm.runInContext('assetStore', ctx);
  else assetStore.doc = externalData.assets(plain({allocation: allocDoc}));
  if (storage.getItem('etf-exit-planner-standalone-v1') === null) vm.runInContext('state=_seedPlanner;delete globalThis._seedPlanner;normalize(state);sync.stored=JSON.stringify(state);localStorage.setItem(STORAGE_KEY,sync.stored);', ctx);
  Object.defineProperty(ctx, 'state', {
    get: () => vm.runInContext('state', ctx),
    set: v => { ctx._nextState = v; vm.runInContext('state=_nextState;delete globalThis._nextState;', ctx); },
  });
  ctx.render = () => {
    if (ctx.state.tab === 'plans') ctx.renderPlans();
    else if (ctx.state.tab === 'rebuy') ctx.renderRebuy();
  };

  return {
    ctx, nodes, storage, alerts, confirms, assetStore, assetSaves,
    fire: (type, event) => (windowListeners.get(type) || []).forEach(fn=>fn(event)),
    fireDocument: (type,event) => (documentListeners.get(type)||[]).forEach(fn=>fn(event)),
    rebuyPrice: () => rebuyPrices[0],
    applyRemote: obj => ctx.applyRemote(JSON.stringify({plans: [], futures: vm.runInContext('defaultFutures()', ctx), ...obj})),
    planButtons: () => planButtons,
    planRenameButtons: () => planRenameButtons,
    rebuyButtons: () => rebuyButtons,
    tradeSwitchButtons: () => tradeSwitchButtons,
    setConfirmAnswer: v => { confirmAnswer = v; },
    findAllocItem: ticker => assetStore.doc.allocation.groups[0].items.find(x => x.ticker === ticker),
  };
}

function makePurchaseHarness({items, trades = null, prices = null, realStorage = false, storage = makeStorage()} = {}) {
  const alerts = [], confirms = [], renameDialogs = [], saves = [];
  let confirmAnswer = true;
  const nodes = {};
  const getNode = id => (nodes[id] ||= makeEl(id));
  for (const id of [
    'buysView', 'purchaseDialog', 'purchaseForm', 'purchaseTitle', 'purchaseDelete',
    'purchaseItemSearch', 'purchaseStageRows', 'purchaseTrackingInfo', 'purchaseTargetInfo',
    'purchaseSaveStatus', 'purchaseSyncDialogStatus', 'purchaseRecovery', 'assetSyncNotice',
    'purchaseNoteDialog', 'purchaseNoteCancel', 'purchaseNoteConfirm',
    'purchaseAccountDialog', 'purchaseAccountForm', 'purchaseAccountCancel',
    'purchaseAccountAdd', 'purchaseAccountDeleteToggle', 'purchaseAccountToggle', 'purchaseAccountSort',
    'purchaseMemo', 'purchaseMemoCount', 'savePurchaseNote', 'purchaseMemoEdit', 'purchaseMemoCancel',
    'addPurchase', 'purchaseGoAlloc', 'purchasePlansToggle', 'purchasePlansBackdrop',
    'purchasePlanSearch', 'purchasePlanNone', 'purchaseList', 'purchaseTable', 'purchaseMain',
    'lineEndNote', 'lineTargetNote', 'lineBudgetNote', 'linePreview', 'lineList',
    'waitLineNote', 'waitPreview', 'manualRowsBox', 'linesFields', 'waitFields', 'manualFields',
    'linkDialog', 'linkForm', 'linkWhat', 'linkHint', 'linkRows', 'linkSkip',
  ]) getNode(id);

  // Purchase form fields
  const pf = nodes.purchaseForm;
  pf.elements = {};
  for (const name of ['item', 'mode', 'cardName', 'note', 'waitPeriod', 'waitUnit', 'lineSet', 'lineEnd', 'lineBudget', 'lineStartPeriod', 'lineStartUnit', 'lineLastPeriod', 'lineLastUnit', 'lineTarget', 'manualCurrency']) {
    const f = makeEl(`puf_${name}`, 'input'); f.name = name;
    pf.elements[name] = f; pf[name] = f;
  }
  pf.mode.value = 'manual';
  nodes.purchaseDialog.querySelectorAll = () => [];
  nodes.purchaseAccountForm.accountName = makeEl('paf_name', 'input');
  nodes.purchaseAccountForm.group = makeEl('paf_group', 'select');
  nodes.linkDialog.querySelectorAll = () => [];

  // Dynamic parsed controls inside buysView
  let parsed = {};
  const parseControls = html => {
    const mk = (re, extract) => [...String(html).matchAll(re)].map(m => {
      const b = makeEl('', 'button');
      extract(b, m[0]);
      return b;
    });
    parsed = {
      '[data-purchase-select]': mk(/<button class="plan-item[^"]*"[^>]*data-purchase-select="[^"]*"[^>]*>/g, (b, t) => {
        b.dataset.purchaseSelect = parseAttr(t, 'data-purchase-select');
      }),
      '[data-purchase-rename]': mk(/<button class="plan-rename"[^>]*data-purchase-rename="[^"]*"[^>]*>/g, (b, t) => {
        b.dataset.purchaseRename = parseAttr(t, 'data-purchase-rename');
      }),
      '[data-purchase-edit]': mk(/<button[^>]*data-purchase-edit="[^"]*"[^>]*>/g, (b, t) => {
        b.dataset.purchaseEdit = parseAttr(t, 'data-purchase-edit');
      }),
      '[data-purchase-alert-all]': mk(/<button class="purchase-alert-switch"[^>]*data-purchase-alert-all="[^"]*"[^>]*>/g, (b, t) => {
        b.dataset.purchaseAlertAll = parseAttr(t, 'data-purchase-alert-all');
        b.dataset.on = parseAttr(t, 'data-on');
        b.setAttribute('aria-checked', parseAttr(t, 'aria-checked') || 'false');
      }),
      '[data-purchase-done], [data-purchase-buy]': mk(/<input[^>]*data-purchase-(?:done|buy)="[^"]*"[^>]*>/g, (b, t) => {
        const done = parseAttr(t, 'data-purchase-done');
        const buy = parseAttr(t, 'data-purchase-buy');
        if (done !== undefined) b.dataset.purchaseDone = done;
        if (buy !== undefined) b.dataset.purchaseBuy = buy;
        const st = parseAttr(t, 'data-stage'); if (st !== undefined) b.dataset.stage = st;
        const k = parseAttr(t, 'data-key'); if (k !== undefined) b.dataset.key = k;
        b.checked = /\bchecked\b/.test(t);
      }),
      '[data-purchase-shares], [data-purchase-buy-shares]': mk(/<input[^>]*data-purchase-(?:shares|buy-shares)="[^"]*"[^>]*>/g, (b, t) => {
        const sh = parseAttr(t, 'data-purchase-shares');
        const bsh = parseAttr(t, 'data-purchase-buy-shares');
        if (sh !== undefined) b.dataset.purchaseShares = sh;
        if (bsh !== undefined) b.dataset.purchaseBuyShares = bsh;
        const st = parseAttr(t, 'data-stage'); if (st !== undefined) b.dataset.stage = st;
        const k = parseAttr(t, 'data-key'); if (k !== undefined) b.dataset.key = k;
        b.value = parseAttr(t, 'value') || '';
      }),
      '[data-purchase-exec]': mk(/<input[^>]*data-purchase-exec="[^"]*"[^>]*>/g, (b, t) => {
        b.dataset.purchaseExec = parseAttr(t, 'data-purchase-exec');
        const st = parseAttr(t, 'data-stage'); if (st !== undefined) b.dataset.stage = st;
        const k = parseAttr(t, 'data-key'); if (k !== undefined) b.dataset.key = k;
        b.value = parseAttr(t, 'value') || '';
      }),
      '[data-purchase-target]': mk(/<input[^>]*data-purchase-target="[^"]*"[^>]*>/g, (b, t) => {
        b.dataset.purchaseTarget = parseAttr(t, 'data-purchase-target');
        b.value = parseAttr(t, 'value') || '';
      }),
      '[data-purchase-account-delete]': mk(/<button[^>]*data-purchase-account-delete="[^"]*"[^>]*>/g, (b, t) => {
        b.dataset.purchaseAccountDelete = parseAttr(t, 'data-purchase-account-delete');
      }),
      '[data-purchase-priority]': mk(/<button[^>]*data-purchase-priority="[^"]*"[^>]*>/g, (b, t) => {
        b.dataset.purchasePriority = parseAttr(t, 'data-purchase-priority');
        b.dataset.purchaseDirection = parseAttr(t, 'data-purchase-direction');
        b.disabled = /\bdisabled\b/.test(t);
      }),
    };
    const memoMatch = /<textarea id="purchaseMemo"[^>]*>([\s\S]*?)<\/textarea>/.exec(html);
    if (memoMatch) nodes.purchaseMemo.value = memoMatch[1];
  };
  Object.defineProperty(nodes.buysView, 'innerHTML', {
    get() { return this._html || ''; },
    set(v) { this._html = String(v); parseControls(this._html); },
  });

  const priceDoc = prices || {
    updatedAt: '2026-10-09T01:00:00Z',
    fx: {close: 1400, asOf: '2026-10-09'},
    stocks: {
      '111111': {kind: '국내', asOf: '2026-10-09', close: 10000, ma: {'20일선': 10000, '60일선': 9500}},
      '069500': {kind: '국내', asOf: '2026-10-09', close: 20000, ma: {'20일선': 20000, '60일선': 19000}},
    },
  };
  const rawAssets = {
    allocation: {
      groups: [{id: 'g1', name: '계좌A', items}],
      classes: [], cash: [], cashFx: 1400,
      ...(trades ? {trades} : {}),
    },
  };
  const subscribers = [];
  let assetStore = {
    doc: rawAssets,
    prices: priceDoc,
    status: {state: 'off'},
    localSaveFailed: false,
    recovery: () => [],
    subscribe(fn) { subscribers.push(fn); },
    saveSection(section) { saves.push(section); },
  };
  const ctx = vm.createContext({
    console, Math, Date, JSON, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, Promise,
    Intl, setTimeout: fn => 1, clearTimeout() {},
    localStorage: storage, navigator:{locks:storage.locks},
    matchMedia: () => ({matches: false}),
    alert: msg => alerts.push(String(msg)),
    confirm: msg => { confirms.push(String(msg)); return confirmAnswer; },
    location: {hash: '#buys', href: 'https://example.test/#buys'},
    document: {
      activeElement: null,
      body: {append() {}},
      createElement: tag => makeEl('', tag),
      getElementById: id => getNode(id),
      querySelector: sel => sel.startsWith('#') ? getNode(sel.slice(1)) : null,
      querySelectorAll: sel => parsed[sel] || [],
      addEventListener() {},
    },
    assetStore,
    priceData: priceDoc,
    PENCIL: '',
    state: {tab: 'buys', plans: []},
    stockNames: {clashes: () => () => false, titleParts: s => ({main: s, tag: ''}), lookup: t => t, lineText: s => s},
    itemSearch: {create: () => ({input: null, clear() {}, render() {}, focus() {}})},
    openNameDialog: (id, options) => renameDialogs.push({id, ...options}),
    priceText: (v, cur) => `${cur === 'USD' ? '$' : '₩'}${v}`,
    priceStamp: () => '',
    priceWarning: () => '',
    priceAge: () => 0,
    PRICE_STALE_DAYS: 7,
    tradeQuoteLine: () => '',
    tradeStageEditorCard: (a, b, c) => `${a}${b}${c}`,
    plannerPurchaseHistory: () => null,
    esc: s => String(s ?? ''),
    $: id => getNode(id),
    $$: sel => parsed[sel] || [],
  });
  ctx.window = ctx;
  if (realStorage) {
    delete ctx.assetStore;
    if (storage.getItem('etf-planner-assets-v1') === null) storage.setItem('etf-planner-assets-v1', JSON.stringify({version: 1, ...rawAssets}));
    storage.setItem('etf-planner-assets-prices', JSON.stringify(priceDoc));
  }

  for (const file of [
    'money-input.js', 'ma-ladder.js', 'split-auto.js', 'data-validation.js',
    'prices.js', 'assets-calc.js', ...(realStorage ? ['trade-storage.js','price-collection.js','assets-store.js'] : []), 'alloc-link.js', 'price-chart.js', 'price-chart-view.js', 'purchases.js',
  ]) {
    vm.runInContext(loadFile(file), ctx, {filename: file});
  }
  const externalData = vm.runInContext('externalData', ctx);
  ctx.purchasePlanner = vm.runInContext('purchasePlanner', ctx);
  if (realStorage) assetStore = vm.runInContext('assetStore', ctx);
  else assetStore.doc = externalData.assets(plain(rawAssets));
  vm.runInContext('allocLink.initialize()', ctx);

  return {
    ctx, nodes, alerts, confirms, renameDialogs, saves, assetStore, storage,
    controls: sel => parsed[sel] || [],
    setConfirmAnswer: v => { confirmAnswer = v; },
    items: () => assetStore.doc.allocation.groups[0].items,
    syncDoc: next => { assetStore.doc = externalData.assets(plain(next)); subscribers.forEach(fn => fn('change')); },
  };
}

const makeSellPlan = (id, ticker, extra = {}) => ({
  id, ticker, title: `${ticker} 계획`, currency: 'KRW',
  holdings: [{name: ticker, shares: 20}],
  startLabel: '60일선', endLabel: '25개월선', startPrice: 10000, endPrice: 8000,
  stages: 2, checked: [false, false], valueKrw: null, fx: 1400, note: '',
  ...extra,
});

const makeBuyItem = (id, ticker, extra = {}) => ({
  id, name: `종목 ${ticker}`, ticker, shares: 20,
  buyPlan: {
    notify: {stages: false},
    stages: [{id: 's1', price: ticker === '111111' ? 10000 : 20000, shares: 10, amount: ticker === '111111' ? 10 : 20}],
    ...(extra.buyPlan || {}),
  },
  ...extra,
  ...(extra.buyPlan ? {buyPlan: {notify: {stages: false}, stages: [{id: 's1', price: ticker === '111111' ? 10000 : 20000, shares: 10, amount: ticker === '111111' ? 10 : 20}], ...extra.buyPlan}} : {}),
});

// ============================================================
// [1] 중복/누락 ID 체결 키 및 자산 귀속 보호
// ============================================================

test('[1] 중복 ID 분할매도에서 다른 계획 체결 시 기존 계획의 자산 반영을 취소하거나 기록을 쓰지 않는다', () => {
  // 1-A: 이미 111111의 10주 체결이 sell:same:0에 반영된 상태에서 중복 ID 069500이 5주 부분 체결 시도
  const p1 = makeSellPlan('same', '111111', {
    fills: {0: {price: 10000, plannedQty: 10, qty: 10}},
    checked: [true, false],
  });
  const p2 = makeSellPlan('same', '069500');
  const alloc = {
    groups: [{id: 'g1', name: '계좌A', items: [
      {id: 'a1', name: '종목111111', ticker: '111111', shares: 10},
      {id: 'a2', name: '종목069500', ticker: '069500', shares: 20},
    ]}],
    classes: [], cash: [], cashFx: 1400,
    trades: {'sell:same:0': {label: '111111 1회 매도', at: '2026-10-09T01:00:00Z', qty: 10, price: 10000, items: [{id: 'a1', shares: -10}]}},
  };
  const h = makePlanHarness({plans: [p1, p2], alloc});
  const live1 = h.ctx.state.plans[0], live2 = h.ctx.state.plans[1];
  h.ctx.selectPlanCard(live2);
  h.ctx.recordPlanFill(live2, 0, 5);
  assert.equal(h.findAllocItem('111111').shares, 10, '111111 자산 반영이 취소되어 20주로 되돌아가면 안 된다');
  assert.equal(h.findAllocItem('069500').shares, 20, '중복 ID 069500도 자산 쓰기를 보류해야 한다');
  assert.equal(live2.fills, undefined, '중복 ID 069500에 체결 기록도 남기지 않아야 한다');
  assert.equal(h.assetStore.doc.allocation.trades['sell:same:0'].items[0].id, 'a1', '기존 자산 체결 기록을 덮어쓰지 않아야 한다');

  // 1-B: 처음부터 중복 ID 두 계획(다른 종목 / 같은 종목) 및 누락 ID에서의 체결·취소·정정·통합·추종 매도 모두 차단
  const fresh = makePlanHarness({plans: [makeSellPlan('same', '111111'), makeSellPlan('same', '069500')]});
  fresh.ctx.recordPlanFill(fresh.ctx.state.plans[0], 0, 10);
  fresh.ctx.recordPlanFill(fresh.ctx.state.plans[1], 0, 5);
  assert.equal(fresh.findAllocItem('111111').shares, 20);
  assert.equal(fresh.findAllocItem('069500').shares, 20);
  assert.equal(fresh.ctx.state.plans[0].fills, undefined);
  assert.equal(fresh.ctx.state.plans[1].fills, undefined);

  // 취소(n=0)와 수량 정정(rescale)도 중복 ID에서 111111 자산 반영을 건드리지 않아야 한다
  const hCancel = makePlanHarness({plans: [p1, p2], alloc: plain(alloc)});
  hCancel.ctx.recordPlanFill(hCancel.ctx.state.plans[1], 0, 0);
  assert.equal(hCancel.findAllocItem('111111').shares, 10, '중복 ID 069500 취소로 111111 자산 반영을 되돌리면 안 된다');
  hCancel.ctx.recordPlanFill(hCancel.ctx.state.plans[0], 0, 5);
  assert.equal(hCancel.findAllocItem('111111').shares, 10, '중복 ID 111111 정정도 차단');
  assert.equal(hCancel.ctx.state.plans[0].fills[0].qty, 10);

  // 같은 종목 중복 ID & 누락 ID
  const sameTicker = makePlanHarness({plans: [makeSellPlan('dup', '069500'), makeSellPlan('dup', '069500')]});
  sameTicker.ctx.recordPlanFill(sameTicker.ctx.state.plans[0], 0, 5);
  assert.equal(sameTicker.findAllocItem('069500').shares, 20);
  assert.equal(sameTicker.ctx.state.plans[0].fills, undefined);

  const missingId = makePlanHarness({plans: [makeSellPlan('', '069500')]});
  missingId.ctx.recordPlanFill(missingId.ctx.state.plans[0], 0, 5);
  assert.equal(missingId.findAllocItem('069500').shares, 20);
  assert.equal(missingId.ctx.state.plans[0].fills, undefined);

  // 통합 매도(recordPlanGroupFill) & 추종 ETF 매도(recordPlanExecution) 중복 ID 차단
  const grp = makePlanHarness({plans: [p1, p2], alloc: plain(alloc)});
  grp.ctx.recordPlanGroupFill(grp.ctx.state.plans[1], 0, new Map([['a2', 5]]), false);
  assert.equal(grp.findAllocItem('111111').shares, 10, '통합 매도 중복 ID에서도 111111 자산 반영을 취소하면 안 된다');
  assert.equal(grp.findAllocItem('069500').shares, 20);
  assert.equal(grp.ctx.state.plans[1].fills, undefined);

  const execAlloc = plain(alloc);
  execAlloc.groups[0].items.push({id: 't2', name: '추종069500', ticker: '069500', shares: 20});
  const exec = makePlanHarness({plans: [p1, makeSellPlan('same', '069500', {sellTargetId: 't2'})], alloc: execAlloc});
  exec.ctx.recordPlanExecution(exec.ctx.state.plans[1], 0, 5, () => {});
  assert.equal(exec.findAllocItem('111111').shares, 10, '추종 ETF 매도 중복 ID에서도 111111 자산 반영 유지');
  assert.equal(exec.ctx.state.plans[1].fills, undefined);

  // 대조군: 유일한 정상 ID는 10주 / 5주 정상 반영 (10주 / 15주)
  const normal = makePlanHarness({plans: [makeSellPlan('p1', '111111'), makeSellPlan('p2', '069500')]});
  normal.ctx.recordPlanFill(normal.ctx.state.plans[0], 0, 10);
  normal.ctx.selectPlanCard(normal.ctx.state.plans[1]);
  normal.ctx.recordPlanFill(normal.ctx.state.plans[1], 0, 5);
  assert.equal(normal.findAllocItem('111111').shares, 10);
  assert.equal(normal.findAllocItem('069500').shares, 15);
  assert.equal(normal.ctx.state.plans[0].fills[0].qty, 10);
  assert.equal(normal.ctx.state.plans[1].fills[0].qty, 5);
});

test('[1-짝경로] 분할매수 buy: 및 재매수 cut:·rebuy: 중복 ID도 다른 종목 자산 반영을 취소·덮어쓰지 않는다', () => {
  // 분할매수 buy: 중복 ID
  const buyH = makePurchaseHarness({
    items: [
      makeBuyItem('same', '111111', {shares: 30, buyPlan: {notify: {stages: false}, stages: [{id: 's1', price: 10000, shares: 10, plannedShares: 10, actual: 10, done: true}]}}),
      makeBuyItem('same', '069500', {shares: 20, buyPlan: {notify: {stages: false}, stages: [{id: 's1', price: 20000, shares: 10, amount: 20}]}}),
    ],
    trades: {'buy:same:s1': {label: '111111 분할매수 1차', at: '2026-10-09T01:00:00Z', qty: 10, price: 10000, items: [{id: 'same', shares: 10}]}},
  });
  buyH.ctx.purchasePlanner.selectRecord(buyH.items()[1]);
  buyH.ctx.purchasePlanner.render();
  const cb = buyH.controls('[data-purchase-done], [data-purchase-buy]')[0];
  cb.checked = true;
  cb.dispatch('change');
  assert.equal(buyH.items()[0].shares, 30, '중복 ID 분할매수 체결 시 111111 보유가 되돌아가지 않아야 한다');
  assert.equal(buyH.items()[1].shares, 20, '중복 ID 069500 자산 반영도 보류');
  assert.equal(buyH.items()[1].buyPlan.stages[0].done, undefined, '중복 ID 069500 체결 기록도 보류');

  // 분할매수 buy: 중복 ID 취소(uncheck) 및 체결가 정정(reprice) 차단 + 유일 ID 대조군
  const buyUncheck = makePurchaseHarness({
    items: [
      makeBuyItem('same', '111111', {shares: 30, buyPlan: {notify: {stages: false}, stages: [{id: 's1', price: 10000, shares: 10, plannedShares: 10, actual: 10, done: true}]}}),
      makeBuyItem('same', '069500', {shares: 30, buyPlan: {notify: {stages: false}, stages: [{id: 's1', price: 20000, shares: 10, plannedShares: 10, actual: 20, done: true}]}}),
    ],
    trades: {'buy:same:s1': {label: '111111 분할매수 1차', at: '2026-10-09T01:00:00Z', qty: 10, price: 10000, items: [{id: 'same', shares: 10}]}},
  });
  buyUncheck.ctx.purchasePlanner.selectRecord(buyUncheck.items()[1]);
  buyUncheck.ctx.purchasePlanner.render();
  const cbOff = buyUncheck.controls('[data-purchase-done], [data-purchase-buy]')[0];
  cbOff.checked = false;
  cbOff.dispatch('change');
  assert.equal(buyUncheck.items()[0].shares, 30, '중복 ID 분할매수 취소 시 111111 보유를 되돌리면 안 된다');
  assert.equal(buyUncheck.items()[1].buyPlan.stages[0].done, true, '중복 ID 분할매수 취소 기록 쓰기도 보류');
  const execInput = buyUncheck.controls('[data-purchase-exec]')[0];
  execInput.value = '19500';
  execInput.onchange();
  assert.equal(buyUncheck.items()[1].buyPlan.stages[0].execPrice, undefined, '중복 ID 체결가 정정도 보류');

  const buyOk = makePurchaseHarness({
    items: [
      makeBuyItem('u1', '111111', {shares: 20}),
      makeBuyItem('u2', '069500', {shares: 20}),
    ],
  });
  buyOk.ctx.purchasePlanner.selectRecord(buyOk.items()[1]);
  buyOk.ctx.purchasePlanner.render();
  const cbOk = buyOk.controls('[data-purchase-done], [data-purchase-buy]')[0];
  cbOk.checked = true;
  cbOk.dispatch('change');
  assert.equal(buyOk.items()[1].shares, 30, '유일 ID 분할매수 체결은 정상 반영');
  assert.equal(buyOk.items()[0].shares, 20);

  // 재매수 cut:·rebuy: 중복 ID
  const r1 = {
    id: 'same', name: '재매수111111', ticker: '111111', lowPrice: 10000, shares: 100, stepPct: 1, sellPct: 10, steps: 5, currentPrice: 9500,
    cuts: [{shares: 10, price: 9900}],
    stages: [{name: '25선', price: 9600, buys: [{shares: 5, price: 9600}]}, {name: '60선', price: 9800}],
  };
  const r2 = {
    id: 'same', name: '재매수069500', ticker: '069500', lowPrice: 20000, shares: 100, stepPct: 1, sellPct: 10, steps: 5, currentPrice: 19000,
    cuts: [{shares: 10, price: 19800}],
    stages: [{name: '25선', price: 19200}, {name: '60선', price: 19600}],
  };
  const rebuyAlloc = {
    groups: [{id: 'g1', name: '계좌A', items: [
      {id: 'a1', name: '종목111111', ticker: '111111', shares: 10},
      {id: 'a2', name: '종목069500', ticker: '069500', shares: 20},
    ]}],
    classes: [], cash: [], cashFx: 1400,
    trades: {
      'cut:same:0': {label: '재매수111111 손절 1회', at: '2026-10-09T01:00:00Z', qty: 10, price: 9900, items: [{id: 'a1', shares: -10}]},
      'rebuy:same:25선:0': {label: '재매수111111 25선 1차 재매수', at: '2026-10-09T01:00:00Z', qty: 5, price: 9600, items: [{id: 'a1', shares: 5}]},
    },
  };
  const rh = makePlanHarness({rebuy: {items: [r1, r2]}, alloc: rebuyAlloc});
  rh.ctx.state.tab = 'rebuy';
  rh.ctx.selectRebuyCard(rh.ctx.state.rebuy.items[1]);
  rh.ctx.applyRebuyCut(0, {shares: 5, price: 19800});
  assert.equal(rh.findAllocItem('111111').shares, 10, '중복 ID 재매수 손절 시 111111 자산 반영이 되돌아가지 않아야 한다');
  assert.equal(rh.findAllocItem('069500').shares, 20);
  rh.ctx.applyRebuyBuy(0, 0, {shares: 3, price: 19200});
  assert.equal(rh.findAllocItem('111111').shares, 10, '중복 ID 재매수 매수 시 111111 자산 반영을 되돌리면 안 된다');
  assert.equal(rh.ctx.state.rebuy.items[1].stages[0].buys, undefined);
});

// ============================================================
// [2] 분할매수 카드 알림 스위치 및 ID 기반 입력 보호
// ============================================================

test('[2] 중복 ID 분할매수 카드 알림 스위치와 ID 기반 입력이 다른 종목(111111)을 변경하지 않는다', () => {
  const h = makePurchaseHarness({
    items: [
      makeBuyItem('same', '111111', {buyPlan: {notify: {stages: false}, note: '원본111111'}}),
      makeBuyItem('same', '069500', {buyPlan: {notify: {stages: false}, note: '원본069500'}}),
    ],
  });
  const [it111, it069] = h.items();
  h.ctx.purchasePlanner.selectRecord(it069);
  h.ctx.purchasePlanner.render();

  // 카드 알림 스위치 ON: 069500만 ON + onAt, 111111은 false·onAt 없음
  const swOn = h.controls('[data-purchase-alert-all]')[0];
  assert.ok(swOn, '알림 스위치 버튼 존재');
  swOn.onclick();
  assert.equal(it069.buyPlan.notify.stages, true, '069500만 ON');
  assert.equal(typeof it069.buyPlan.notify.onAt, 'string', '069500 onAt 기록');
  assert.equal(it111.buyPlan.notify.stages, false, '111111은 OFF 유지');
  assert.equal(it111.buyPlan.notify.onAt, undefined, '111111에 onAt을 기록하면 안 된다');

  // 카드 알림 스위치 OFF: 069500만 OFF, 111111 무변경
  const swOff = h.controls('[data-purchase-alert-all]')[0];
  swOff.onclick();
  assert.equal(it069.buyPlan.notify.stages, false);
  assert.equal(it111.buyPlan.notify.stages, false);
  assert.equal(it111.buyPlan.notify.onAt, undefined);

  // 메모 저장: 069500만 변경, 111111 무변경
  h.nodes.purchaseMemo.value = '새메모069500';
  h.nodes.savePurchaseNote.onclick();
  assert.equal(it069.buyPlan.note, '새메모069500');
  assert.equal(it111.buyPlan.note, '원본111111', '111111 메모를 덮어쓰면 안 된다');

  // 카드 이름 변경 버튼(두 번째 버튼 = 069500): 069500만 변경, 111111 무변경
  const renameBtns = h.controls('[data-purchase-rename]');
  assert.equal(renameBtns.length, 2);
  renameBtns[1].onclick();
  assert.equal(h.renameDialogs.length, 1);
  h.renameDialogs[0].onSave('별명069500');
  assert.equal(it069.buyPlan.cardName, '별명069500');
  assert.equal(it111.buyPlan.cardName, undefined, '111111 카드 이름을 바꾸면 안 된다');

  // 목표 비중 입력: 069500만 변경, 111111 무변경
  const targetInput = h.controls('[data-purchase-target]')[0];
  targetInput.value = '25';
  targetInput.onchange();
  assert.equal(it069.target, 25);
  assert.equal(it111.target, undefined, '111111 목표 비중을 바꾸면 안 된다');

  // 계좌 추가 창: 069500에 계좌 추가 시 111111이 아니라 069500 티커 계좌가 추가됨
  h.nodes.purchaseAccountAdd.onclick();
  h.nodes.purchaseAccountForm.accountName.value = '연금';
  h.nodes.purchaseAccountForm.group.value = 'g1';
  h.nodes.purchaseAccountForm.dispatch('submit');
  assert.equal(h.items().length, 3);
  assert.equal(h.items()[2].ticker, '069500', '069500 계좌가 추가되어야 한다');

  // 계획 수정 창 열기: 069500 수정 저장 시 111111 무변경
  const editBtn = h.controls('[data-purchase-edit]')[0];
  editBtn.onclick();
  h.nodes.purchaseForm.note.value = '수정창069500';
  h.nodes.purchaseForm.dispatch('submit');
  assert.equal(it069.buyPlan.note, '수정창069500');
  assert.equal(it111.buyPlan.note, '원본111111');

  // 대상이 동기화로 교체되어 구분 불가 시 옛 스위치 버튼 클릭은 쓰기 보류
  const staleBtn = h.controls('[data-purchase-alert-all]')[0];
  h.syncDoc({
    allocation: {
      groups: [{id: 'g1', name: '계좌A', items: [
        makeBuyItem('same', '111111', {buyPlan: {notify: {stages: false}}}),
        makeBuyItem('same', '069500', {buyPlan: {notify: {stages: false}}}),
      ]}],
      classes: [], cash: [], cashFx: 1400,
    },
  });
  staleBtn.onclick();
  assert.equal(h.items()[0].buyPlan.notify.stages, false, '구분 불가 상태의 옛 스위치 클릭은 쓰기 보류');
  assert.equal(h.items()[1].buyPlan.notify.stages, false, '구분 불가 상태의 옛 스위치 클릭은 쓰기 보류');
});

test('[2-짝경로] 분할매도·재매수 카드 알림 스위치는 중복 ID에서도 선택된 종목만 ON/OFF한다', () => {
  const p1 = makeSellPlan('same', '111111', {notify: {start: false, sales: false}});
  const p2 = makeSellPlan('same', '069500', {notify: {start: false, sales: false}});
  const r1 = {id: 'same', name: '재1', ticker: '111111', lowPrice: 10000, shares: 10, stepPct: 1, sellPct: 10, steps: 2, notify: {breakdown: false, cuts: false, buys: false}, cuts: [], stages: [{name: '25선', price: 9500}]};
  const r2 = {id: 'same', name: '재2', ticker: '069500', lowPrice: 20000, shares: 10, stepPct: 1, sellPct: 10, steps: 2, notify: {breakdown: false, cuts: false, buys: false}, cuts: [], stages: [{name: '25선', price: 19500}]};
  const h = makePlanHarness({plans: [p1, p2], rebuy: {items: [r1, r2]}});
  h.ctx.selectPlanCard(h.ctx.state.plans[1]);
  h.ctx.renderPlans();
  h.tradeSwitchButtons()[0].onclick();
  assert.equal(h.ctx.state.plans[1].notify.start, true);
  assert.equal(typeof h.ctx.state.plans[1].notify.onAt, 'string');
  assert.equal(h.ctx.state.plans[0].notify.start, false);
  assert.equal(h.ctx.state.plans[0].notify.onAt, undefined);

  h.ctx.state.tab = 'rebuy';
  h.ctx.selectRebuyCard(h.ctx.state.rebuy.items[1]);
  h.ctx.renderRebuy();
  h.tradeSwitchButtons()[0].onclick();
  assert.equal(h.ctx.state.rebuy.items[1].notify.buys, true);
  assert.equal(typeof h.ctx.state.rebuy.items[1].notify.onAt, 'string');
  assert.equal(h.ctx.state.rebuy.items[0].notify.buys, false);
  assert.equal(h.ctx.state.rebuy.items[0].notify.onAt, undefined);
});

// ============================================================
// [3] 동기화 전 열어 둔 창이 교체된 다른 종목을 수정·삭제하지 않음
// ============================================================

test('[3] 분할매도 수정·삭제·이름 변경 창을 연 뒤 applyRemote·absorbPlanner로 다른 종목 교체 시 수정·삭제·신규 생성을 차단한다', () => {
  // 3-A: applyRemote로 같은 ID의 111111로 교체 후 수정 창 submit 차단
  const hEdit = makePlanHarness({plans: [makeSellPlan('stable', '069500')]});
  hEdit.ctx.openPlanDialog(hEdit.ctx.state.plans[0]);
  hEdit.nodes.planForm.elements.title.value = '잘못된수정';
  hEdit.applyRemote({plans: [makeSellPlan('stable', '111111', {title: '원본111111'})]});
  hEdit.nodes.planForm.dispatch('submit');
  assert.equal(hEdit.ctx.state.plans.length, 1, '신규 계획을 추가하면 안 된다');
  assert.equal(hEdit.ctx.state.plans[0].ticker, '111111');
  assert.equal(hEdit.ctx.state.plans[0].title, '원본111111', '교체된 111111을 수정하면 안 된다');
  assert.ok(hEdit.alerts.length > 0, '창을 다시 열도록 안내해야 한다');

  // 3-B: applyRemote로 같은 ID의 111111로 교체 후 삭제 버튼 차단
  const hDel = makePlanHarness({plans: [makeSellPlan('stable', '069500')]});
  hDel.ctx.openPlanDialog(hDel.ctx.state.plans[0]);
  hDel.applyRemote({plans: [makeSellPlan('stable', '111111', {title: '원본111111'})]});
  hDel.nodes.deletePlanBtn.onclick();
  assert.equal(hDel.ctx.state.plans.length, 1, '교체된 111111을 삭제하면 안 된다');
  assert.equal(hDel.ctx.state.plans[0].ticker, '111111');
  assert.equal(hDel.confirms.length, 0, '교체된 대상에는 삭제 확인창도 띄우지 않는다');

  // 3-C: absorbPlanner(다른 탭 storage 쓰기)로 같은 ID의 111111로 교체 후 이름 변경 창 차단
  const hName = makePlanHarness({plans: [makeSellPlan('stable', '069500')]});
  hName.ctx.openNameDialog(hName.ctx.state.plans[0]);
  hName.nodes.nameForm.elements.cardName.value = '잘못된이름';
  const otherTab = plain(hName.ctx.state);
  otherTab.plans = [makeSellPlan('stable', '111111', {title: '원본111111'})];
  const storageKey = vm.runInContext('STORAGE_KEY', hName.ctx);
  hName.storage.setItem(storageKey, JSON.stringify(otherTab));
  assert.equal(hName.ctx.absorbPlanner(), true, 'absorbPlanner가 다른 탭 교체를 반영해야 한다');
  hName.nodes.nameForm.dispatch('submit');
  assert.equal(hName.ctx.state.plans[0].ticker, '111111');
  assert.equal(hName.ctx.state.plans[0].cardName, undefined, '교체된 111111의 카드 이름을 바꾸면 안 된다');

  // 3-D: 동기화로 대상 삭제 후 수정 창 제출 시 신규 계획 생성도 차단
  const hGone = makePlanHarness({plans: [makeSellPlan('stable', '069500')]});
  hGone.ctx.openPlanDialog(hGone.ctx.state.plans[0]);
  hGone.applyRemote({plans: [makeSellPlan('other', '111111')]});
  hGone.nodes.planForm.dispatch('submit');
  assert.equal(hGone.ctx.state.plans.length, 1, '삭제된 계획의 수정 창 제출이 새 계획을 만들면 안 된다');
  assert.equal(hGone.ctx.state.plans[0].id, 'other');

  // 3-E: 대조군 — 동일 자료(같은 유일 ID·같은 종목)의 정상 복제는 수정·이름 변경·삭제 허용
  const hClone = makePlanHarness({plans: [makeSellPlan('stable', '069500', {title: '원본'})]});
  hClone.ctx.openPlanDialog(hClone.ctx.state.plans[0]);
  hClone.nodes.planForm.elements.title.value = '정상수정';
  hClone.applyRemote({plans: [makeSellPlan('stable', '069500', {title: '원본'})]});
  hClone.nodes.planForm.dispatch('submit');
  assert.equal(hClone.ctx.state.plans.length, 1);
  assert.equal(hClone.ctx.state.plans[0].title, '정상수정', '동일 자료 정상 복제는 수정이 통과해야 한다');
});

test('[3-짝경로] 분할매수·재매수 수정 창도 동기화 교체 시 다른 종목 수정·삭제·신규 생성을 차단한다', () => {
  // 분할매수 수정·삭제 창
  const pH = makePurchaseHarness({items: [makeBuyItem('stable', '069500', {buyPlan: {note: '원본069'}})]});
  pH.ctx.purchasePlanner.selectRecord(pH.items()[0]);
  pH.ctx.purchasePlanner.render();
  pH.controls('[data-purchase-edit]')[0].onclick();
  pH.nodes.purchaseForm.note.value = '잘못된메모';
  // 동기화로 같은 ID의 111111로 교체 (assetStore.doc 갱신)
  pH.syncDoc({
    allocation: {
      groups: [{id: 'g1', name: '계좌A', items: [makeBuyItem('stable', '111111', {buyPlan: {note: '원본111'}})]}],
      classes: [], cash: [], cashFx: 1400,
    },
  });
  pH.nodes.purchaseForm.dispatch('submit');
  assert.equal(pH.items()[0].ticker, '111111');
  assert.equal(pH.items()[0].buyPlan.note, '원본111', '교체된 111111 분할매수를 수정하면 안 된다');
  pH.nodes.purchaseDelete.onclick();
  assert.ok(pH.items()[0].buyPlan, '교체된 111111 분할매수를 삭제하면 안 된다');

  // 분할매수 정상 복제 대조군
  const pClone = makePurchaseHarness({items: [makeBuyItem('stable', '069500', {buyPlan: {note: '원본069'}})]});
  pClone.ctx.purchasePlanner.selectRecord(pClone.items()[0]);
  pClone.ctx.purchasePlanner.render();
  pClone.controls('[data-purchase-edit]')[0].onclick();
  pClone.nodes.purchaseForm.note.value = '정상복제수정';
  pClone.syncDoc({
    allocation: {
      groups: [{id: 'g1', name: '계좌A', items: [makeBuyItem('stable', '069500', {buyPlan: {note: '원본069'}})]}],
      classes: [], cash: [], cashFx: 1400,
    },
  });
  pClone.nodes.purchaseForm.dispatch('submit');
  assert.equal(pClone.items()[0].buyPlan.note, '정상복제수정', '동일 분할매수 정상 복제는 수정 허용');

  // 분할매수 이름 변경 창
  const pName = makePurchaseHarness({items: [makeBuyItem('stable', '069500')]});
  pName.ctx.purchasePlanner.selectRecord(pName.items()[0]);
  pName.ctx.purchasePlanner.render();
  pName.controls('[data-purchase-rename]')[0].onclick();
  pName.syncDoc({
    allocation: {
      groups: [{id: 'g1', name: '계좌A', items: [makeBuyItem('stable', '111111')]}],
      classes: [], cash: [], cashFx: 1400,
    },
  });
  pName.renameDialogs[0].onSave('잘못된카드이름');
  assert.equal(pName.items()[0].buyPlan.cardName, undefined, '교체된 111111 분할매수 카드 이름을 바꾸면 안 된다');

  // 재매수 수정·삭제 창 및 손절 기준 창
  const r0 = {id: 'stable', name: '원본069', ticker: '069500', lowPrice: 20000, shares: 10, stepPct: 1, sellPct: 10, steps: 2, cuts: [], stages: [{name: '25선', price: 19500}]};
  const r1 = {id: 'stable', name: '원본111', ticker: '111111', lowPrice: 10000, shares: 10, stepPct: 1, sellPct: 10, steps: 2, cuts: [], stages: [{name: '25선', price: 9500}]};
  const rH = makePlanHarness({rebuy: {items: [r0]}});
  rH.ctx.state.tab = 'rebuy';
  rH.ctx.selectRebuyCard(rH.ctx.state.rebuy.items[0]);
  rH.ctx.openRebuyDialog(rH.ctx.state.rebuy.items[0]);
  rH.nodes.rebuyForm.elements.name.value = '잘못된재매수';
  rH.applyRemote({rebuy: {items: [r1]}});
  rH.nodes.rebuyForm.dispatch('submit');
  assert.equal(rH.ctx.state.rebuy.items.length, 1, '교체된 재매수 수정 창이 새 항목을 만들면 안 된다');
  assert.equal(rH.ctx.state.rebuy.items[0].name, '원본111', '교체된 111111 재매수를 수정하면 안 된다');
  rH.nodes.deleteRebuyBtn.onclick();
  assert.equal(rH.ctx.state.rebuy.items.length, 1, '교체된 111111 재매수를 삭제하면 안 된다');

  // 재매수 손절 기준 창(openRebuyRuleDialog) 교체 차단
  const rRule = makePlanHarness({rebuy: {items: [plain(r0)]}});
  rRule.ctx.state.tab = 'rebuy';
  rRule.ctx.selectRebuyCard(rRule.ctx.state.rebuy.items[0]);
  rRule.ctx.openRebuyRuleDialog({low: 20000, cur: 21000, step: 1, sellPct: 10, steps: 2, opt: v => v, usdMode: false, unitWord: '원', autoTag: () => '', ticker: '069500', holdText: '10주', holdTag: '', holdHint: '', priceHint: ''});
  rRule.nodes.rebuyRuleForm.elements.lowPrice.value = '18000';
  rRule.applyRemote({rebuy: {items: [plain(r1)]}});
  rRule.nodes.rebuyRuleForm.dispatch('submit');
  assert.equal(rRule.ctx.state.rebuy.items.length, 1);
  assert.equal(rRule.ctx.state.rebuy.items[0].lowPrice, 10000, '교체된 111111의 손절 기준을 바꾸면 안 된다');

  // 재매수 정상 복제 대조군
  const rClone = makePlanHarness({rebuy: {items: [plain(r0)]}});
  rClone.ctx.state.tab = 'rebuy';
  rClone.ctx.selectRebuyCard(rClone.ctx.state.rebuy.items[0]);
  rClone.ctx.openRebuyDialog(rClone.ctx.state.rebuy.items[0]);
  rClone.nodes.rebuyForm.elements.name.value = '정상재매수';
  rClone.applyRemote({rebuy: {items: [plain(r0)]}});
  rClone.nodes.rebuyForm.dispatch('submit');
  assert.equal(rClone.ctx.state.rebuy.items.length, 1);
  assert.equal(rClone.ctx.state.rebuy.items[0].name, '정상재매수', '동일 재매수 정상 복제는 수정 허용');
});

const tradeRecord = (id,qty=10,sign=-1)=>({qty,price:10000,items:[{id,shares:qty*sign}]});
const testAsset = (id,ticker,shares=20)=>({id,ticker,shares,name:ticker});
const testAllocation = (items,trades={})=>({groups:[{id:'g1',name:'가짜 계좌',items}],trades});

test('10차 매도 취소·정정·신규 반영은 기존 반영 계좌가 중복이면 원본과 보유량을 함께 보존한다',()=>{
  for(const mode of ['취소','정정','신규']){
    const recorded=mode!=='신규',p=makeSellPlan('stable','111111',recorded?
      {checked:[true,false],fills:{0:{plannedQty:10,qty:10,price:10000}}}:{});
    const key='sell:stable:0';
    const alloc=testAllocation([testAsset('a','333333',10),testAsset('a','069500'),testAsset('new','111111')],{[key]:tradeRecord('a')});
    const h=makePlanHarness({plans:[p],alloc});
    const before=plain([h.ctx.state,h.assetStore.doc,h.storage.dump()]);
    h.ctx.recordPlanFill(h.ctx.state.plans[0],0,mode==='취소'?0:5);
    assert.deepEqual(plain([h.ctx.state,h.assetStore.doc,h.storage.dump()]),before,mode);
    assert.deepEqual(h.assetSaves,[],mode);
  }
});

test('10차 매수 취소·수량·가격 정정은 기존 반영 계좌가 중복이면 같은 저장의 원본을 보존한다',()=>{
  const stage={id:'s1',price:10000,shares:5,plannedShares:10,actual:5,partial:true,tradeTargetId:'stable'};
  const owner=makeBuyItem('stable','111111',{buyPlan:{stages:[stage]}});
  for(const [selector,value] of [['[data-purchase-shares], [data-purchase-buy-shares]','0'],
    ['[data-purchase-shares], [data-purchase-buy-shares]','8'],['[data-purchase-exec]','9500']]){
    const h=makePurchaseHarness({items:[owner,testAsset('a','222222'),testAsset('a','069500')],trades:{'buy:stable:s1':tradeRecord('a',5,1)}});
    h.ctx.purchasePlanner.render();
    const previous=plain(h.assetStore.doc),input=h.controls(selector)[0];
    assert.ok(input,selector);
    input.value=value;input.dispatch('change');
    assert.deepEqual(plain(h.assetStore.doc),previous,value);
    assert.deepEqual(h.saves,[],value);
  }
});

const rebuyForTrade=(id,ticker,recorded=false)=>({id,ticker,name:ticker,shares:40,lowPrice:10000,steps:2,stepPct:1,sellPct:25,
  cuts:recorded?[{shares:10,price:9900}]:[],stages:[{name:'25일선',price:9000,...(recorded?{buys:[{shares:5,price:9000}]}:{})}]});

test('10차 재매수 초기화는 출처 키 중복과 안전한 키가 섞인 자산 중복에서 두 기록을 보존한다',()=>{
  for(const sourceDuplicate of [true,false]){
    const records=[rebuyForTrade('a','111111',true),rebuyForTrade(sourceDuplicate?'a':'b','069500')];
    const items=[testAsset('valid','111111',15),testAsset('target','111111',25)];
    if(!sourceDuplicate)items.push(testAsset('target','069500'));
    const alloc=testAllocation(items,{'cut:a:0':tradeRecord('valid'),'rebuy:a:25일선:0':tradeRecord('target',5,1)});
    const h=makePlanHarness({rebuy:{items:records},alloc});
    h.ctx.selectRebuyCard(h.ctx.state.rebuy.items[0]);h.ctx.renderRebuy();
    const before=plain([h.ctx.state,h.assetStore.doc,h.storage.dump()]);
    h.ctx.document.getElementById('rReset').dispatch('click');
    assert.deepEqual(plain([h.ctx.state,h.assetStore.doc,h.storage.dump()]),before);
    assert.deepEqual(h.assetSaves,[]);
    assert.deepEqual(h.confirms,[]);
  }
});

test('10차 정상 재매수 초기화는 보유량 복구 또는 보유량 유지 선택에 따라 두 반영을 함께 정리한다',()=>{
  for(const revert of [true,false]){
    const alloc=testAllocation([testAsset('target','111111',15)],{'cut:a:0':tradeRecord('target'),'rebuy:a:25일선:0':tradeRecord('target',5,1)});
    const h=makePlanHarness({rebuy:{items:[rebuyForTrade('a','111111',true)]},alloc});
    let confirms=0;h.ctx.confirm=()=>++confirms===1||revert;
    h.ctx.renderRebuy();h.ctx.document.getElementById('rReset').dispatch('click');
    assert.equal(confirms,2);
    assert.deepEqual(plain(h.ctx.state.rebuy.items[0].cuts),[]);
    assert.equal(h.ctx.state.rebuy.items[0].stages[0].buys,undefined);
    assert.equal(h.assetStore.doc.allocation.trades,undefined);
    assert.equal(h.findAllocItem('111111').shares,revert?20:15);
  }
});

test('10차 열린 계좌 선택의 재매수 손절·매수 제출은 바뀐 카드에 기록하지 않는다',()=>{
  for(const buy of [false,true]){
    const records=[rebuyForTrade('a','111111'),rebuyForTrade('b','069500')];
    if(buy)records[0].cuts=[{shares:10,price:9900}];
    const alloc=testAllocation([testAsset('first','111111'),testAsset('next','111111'),testAsset('other','069500')]);
    const h=makePlanHarness({rebuy:{items:records},alloc});
    h.ctx.selectRebuyCard(h.ctx.state.rebuy.items[0]);
    if(buy)h.ctx.applyRebuyBuy(0,0,{shares:5,price:9000});else h.ctx.applyRebuyCut(0,{shares:5,price:9900});
    assert.equal(h.nodes.linkDialog.open,true);
    h.ctx.selectRebuyCard(h.ctx.state.rebuy.items[1]);
    const before=plain([h.ctx.state,h.assetStore.doc,h.storage.dump()]);
    h.nodes.linkForm.dispatch('submit');
    assert.deepEqual(plain([h.ctx.state,h.assetStore.doc,h.storage.dump()]),before);
    assert.deepEqual(h.assetSaves,[]);
  }
});

test('10차 계좌 선택 중 중복·삭제·종목 교체 또는 저장 직전 플래너 교체는 원본 쓰기를 보류한다',()=>{
  for(const change of ['duplicate','removed','replacement','old-target','storage']){
    const alloc=testAllocation([testAsset('first','111111'),testAsset('next','111111'),testAsset('previous','222222')],
      change==='old-target'?{'sell:stable:0':tradeRecord('previous')}:{});
    const h=makePlanHarness({plans:[makeSellPlan('stable','111111')],alloc});
    h.ctx.recordPlanFill(h.ctx.state.plans[0],0,5);
    assert.equal(h.nodes.linkDialog.open,true);
    const items=h.assetStore.doc.allocation.groups[0].items;
    if(change==='duplicate')items.push(testAsset('first','069500'));
    if(change==='removed')items.shift();
    if(change==='replacement')items[0]=testAsset('first','069500');
    if(change==='old-target')items[2]=testAsset('previous','069500');
    if(change==='storage'){
      const copy=plain(h.ctx.state);copy.plans[0].ticker='069500';
      h.storage.setItem('etf-exit-planner-standalone-v1',JSON.stringify(copy));
    }
    const before=plain(h.assetStore.doc);
    h.nodes.linkForm.dispatch('submit');
    assert.equal(h.ctx.state.plans[0].fills,undefined,change);
    assert.deepEqual(plain(h.assetStore.doc),before,change);
    assert.deepEqual(h.assetSaves,[],change);
  }
  const normal=makePlanHarness({plans:[makeSellPlan('stable','111111')],alloc:testAllocation([testAsset('first','111111'),testAsset('next','111111')])});
  normal.ctx.recordPlanFill(normal.ctx.state.plans[0],0,5);
  normal.nodes.linkSkip.dispatch('click');
  assert.equal(normal.ctx.state.plans[0].fills[0].qty,5);
  assert.deepEqual(normal.assetSaves,[]);
});

test('10차 매수 계획 이동은 일부만 가능한 경우에도 계획과 반영 키 전체를 보존한다',()=>{
  const items=[makeBuyItem('first','111111'),testAsset('next','111111'),makeBuyItem('second','069500'),testAsset('dup','069500'),testAsset('dup','333333')];
  const alloc=testAllocation(items,{'buy:first:s1':tradeRecord('first',5,1),'buy:second:s1':tradeRecord('second',5,1)});
  const h=makePlanHarness({alloc});
  const a=h.assetStore.doc.allocation,before=plain(a);
  h.ctx.fixtureAllocation=a;
  assert.equal(vm.runInContext('allocLink.keepBuyPlans(fixtureAllocation,new Set([fixtureAllocation.groups[0].items[0],fixtureAllocation.groups[0].items[2]])).blocked',h.ctx),true);
  assert.deepEqual(plain(a),before);
});

const plannerTradeKey = 'etf-exit-planner-standalone-v1';
const assetTradeKey = 'etf-planner-assets-v1';
const saleKey = 'sell:stable:0';
const makeStorageSale = (recorded = true, storage) => makePlanHarness({
  realStorage: true, storage,
  plans: [makeSellPlan('stable','111111',recorded ? {checked:[true,false],fills:{0:{plannedQty:10,qty:10,price:10000}}} : {})],
  alloc: testAllocation([testAsset('a','111111',recorded ? 10 : 20)],recorded ? {[saleKey]:tradeRecord('a')} : {}),
});
function failTradeWrite(h, shouldFail) {
  const write = h.storage.setItem, originalConsole = h.ctx.console;
  h.ctx.console = {...console, error() {}};
  h.storage.setItem = (key, value) => {
    if (shouldFail(key, value)) throw new DOMException('가짜 저장 실패', 'QuotaExceededError');
    return write(key, value);
  };
  return () => {h.storage.setItem = write; h.ctx.console = originalConsole;};
}
function saleStorageOutcome(h) {
  const stored = JSON.parse(h.storage.getItem(plannerTradeKey));
  const assets = JSON.parse(h.storage.getItem(assetTradeKey));
  return [stored.plans[0]?.fills?.[0]?.qty || 0, assets.allocation.groups[0].items[0].shares, !!assets.allocation.trades?.[saleKey]];
}
for (const keys of [[plannerTradeKey], [assetTradeKey], [plannerTradeKey, assetTradeKey], []]) {
  test('11차 실제 매도 취소 저장 ' + (keys.join(', ') || '정상'), () => {
    const h = makeStorageSale(), restore = failTradeWrite(h, key => keys.includes(key));
    h.ctx.recordPlanFill(h.ctx.state.plans[0], 0, 0);
    const first = saleStorageOutcome(h);
    restore();
    assert.deepEqual(first, keys.length ? [10, 10, true] : [0, 20, false]);
    if (keys.length) {
      assert.equal(h.ctx.state.plans[0].fills[0].qty, 10);
      assert.equal(h.assetStore.doc.allocation.groups[0].items[0].shares, 10);
      h.ctx.recordPlanFill(h.ctx.state.plans[0], 0, 0);
      assert.deepEqual(saleStorageOutcome(h), [0,20,false]);
    }
  });
}

const runTrade = (h, code) => vm.runInContext(code, h.ctx);
const diskPair = h => [h.storage.getItem(plannerTradeKey),h.storage.getItem(assetTradeKey)];
const readPair = h => diskPair(h).map(JSON.parse);

test('11차 매도 신규·수량 정정은 선택적 저장 실패 뒤 각 차이를 한 번만 반영한다',()=>{
  for(const [recorded,qty,target] of [[false,10,10],[true,5,15]]){
    for(const failKey of [plannerTradeKey,assetTradeKey]){
      const h=makeStorageSale(recorded),before=diskPair(h);
      const change=()=>h.ctx.recordPlanFill(h.ctx.state.plans[0],0,qty),recover=failTradeWrite(h,key=>key===failKey);
      change();assert.deepEqual(diskPair(h),before);
      recover();change();assert.deepEqual(saleStorageOutcome(h),[qty,target,true]);
      change();assert.deepEqual(saleStorageOutcome(h),[qty,target,true]);
    }
  }
});

test('11차 통합·추종 매도는 실제 대상 수량과 반영 키를 원본 회차와 함께 저장한다',()=>{
  for(const group of [true,false]){
    for(const failKey of [plannerTradeKey,assetTradeKey]){
      const items=group?
        [{...testAsset('a','111111'),tradeTicker:'069500'},testAsset('b','111111')]:
        [testAsset('a','069500')];
      const h=makePlanHarness({realStorage:true,alloc:testAllocation(items),
        plans:[makeSellPlan('stable','111111',group?{}:{sellTargetId:'a'})]});
      const change=()=>group?h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',4]]),false):
        h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,4);
      const before=diskPair(h),restore=failTradeWrite(h,key=>key===failKey);
      change();assert.deepEqual(diskPair(h),before);
      restore();change();
      const [planner,assets]=readPair(h),rec=assets.allocation.trades[saleKey];
      assert.equal(planner.plans[0].fills[0].execution.qty,4);
      assert.equal(rec.items[0].shares,-4);
      assert.equal(assets.allocation.groups[0].items[0].shares,16);
    }
  }
});

function makeStorageRebuy(recorded=true,storage){
  const r=rebuyForTrade('a','111111',recorded);
  r.notify={buys:true,cuts:true,breakdown:true};
  const key='rebuy:a:25일선:0';
  const trades=recorded?{'cut:a:0':tradeRecord('target'),[key]:tradeRecord('target',5,1)}:{};
  return makePlanHarness({realStorage:true,rebuy:{items:[r]},storage,
    alloc:testAllocation([testAsset('target','111111',recorded?15:20)],trades)});
}

test('11차 재매수 손절·매수·체결가 정정·초기화는 짝 저장 실패에서 원복된다',()=>{
  const cases=[
    ['손절',()=>makeStorageRebuy(false),h=>h.ctx.applyRebuyCut(0,{shares:10,price:9900}),
      (r,a)=>assert.deepEqual([r.cuts[0].shares,a.trades['cut:a:0'].items[0].shares],[10,-10])],
    ['매수',()=>{
      const h=makeStorageRebuy(false);h.ctx.applyRebuyCut(0,{shares:10,price:9900});return h;
    },h=>h.ctx.applyRebuyBuy(0,0,{shares:5,price:9000,partial:true}),
      (r,a)=>assert.deepEqual([r.stages[0].buys[0].shares,a.trades['rebuy:a:25일선:0'].items[0].shares],[5,5])],
    ['체결가',()=>makeStorageRebuy(),h=>{
      h.ctx.renderRebuy();const input=h.rebuyPrice();assert.ok(input);
      input.value='9100';input.dispatch('change');
    },(r,a)=>assert.deepEqual([r.stages[0].buys[0].price,a.trades['rebuy:a:25일선:0'].price],[9100,9100])],
    ...[true,false].map(revert=>[revert?'초기화 복구':'초기화 보유량 유지',()=>makeStorageRebuy(),h=>{
      let count=0;h.ctx.confirm=()=>++count===1||revert;
      h.ctx.renderRebuy();h.nodes.rReset.dispatch('click');
    },(r,a)=>assert.deepEqual([r.cuts.length,r.stages[0].buys,!!a.trades?.['cut:a:0'],a.groups[0].items[0].shares],
      [0,undefined,false,revert?20:15])]),
  ];
  for(const [label,make,change,check] of cases){
    for(const failKey of [plannerTradeKey,assetTradeKey]){
      const h=make(),before=diskPair(h),restore=failTradeWrite(h,key=>key===failKey);
      change(h);assert.deepEqual(diskPair(h),before,label);
      restore();change(h);
      const [planner,assets]=readPair(h);
      check(planner.rebuy.items[0],assets.allocation);
    }
  }
});

test('11차 명시적인 반영 안 함은 플래너만 저장한다',()=>{
  const h=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111')],alloc:testAllocation([
    testAsset('a','111111'),testAsset('b','111111'),
  ])});
  const before=h.storage.getItem(assetTradeKey),restore=failTradeWrite(h,key=>key===assetTradeKey);
  h.ctx.recordPlanFill(h.ctx.state.plans[0],0,10);
  assert.equal(h.nodes.linkDialog.open,true);
  h.nodes.linkSkip.dispatch('click');
  restore();assert.equal(h.storage.getItem(assetTradeKey),before);
  assert.equal(readPair(h)[0].plans[0].fills[0].qty,10);
});

test('11차 분할매수 저장 실패와 새로고침·재저장에서도 원본과 반영은 같은 문서에 남는다',()=>{
  const items=[makeBuyItem('stable','111111',{buyPlan:{stages:[{id:'s1',price:10000,shares:10}]}})];
  const h=makePurchaseHarness({realStorage:true,items}),recover=failTradeWrite(h,key=>key===assetTradeKey);
  function buy(page){
    page.ctx.purchasePlanner.render();
    const input=page.controls('[data-purchase-shares], [data-purchase-buy-shares]')[0];assert.ok(input);
    input.value='5';input.dispatch('change');
  }
  const summary=doc=>[doc.allocation.groups[0].items[0].buyPlan.stages[0].partial,doc.allocation.trades?.['buy:stable:s1']?.items[0].shares];
  buy(h);assert.deepEqual(summary(h.assetStore.doc),[true,5]);
  assert.deepEqual(summary(JSON.parse(h.storage.getItem(assetTradeKey))),[undefined,undefined]);
  const reopened=makePurchaseHarness({realStorage:true,items,storage:h.storage});
  assert.deepEqual(summary(reopened.assetStore.doc),[undefined,undefined]);
  recover();assert.equal(h.assetStore.saveSection('allocation'),true);
  assert.deepEqual(summary(JSON.parse(h.storage.getItem(assetTradeKey))),[true,5]);
  reopened.assetStore.absorbLocal();assert.deepEqual(summary(reopened.assetStore.doc),[true,5]);
});

const journalTradeKey = 'etf-planner-linked-trade';
test('11차 원복 쓰기까지 실패하면 다른 탭과 재시작은 이전 쌍을 읽고 동기화·이탈을 보류한다',async()=>{
  const h=makeStorageSale(),other=makeStorageSale(true,h.storage),before=diskPair(h);
  let plannerWrites=0;
  const recover=failTradeWrite(h,key=>key===assetTradeKey||key===plannerTradeKey&&++plannerWrites>1);
  h.ctx.recordPlanFill(h.ctx.state.plans[0],0,0);
  assert.deepEqual(saleStorageOutcome(h),[0,10,true],'첫 쓰기만 디스크에 남긴 중단 지점');
  assert.ok(h.storage.getItem(journalTradeKey));
  const reopened=makeStorageSale(true,h.storage);
  for(const page of [other,reopened]){
    page.fire('storage',{key:plannerTradeKey});
    page.fire('storage',{key:assetTradeKey});
    assert.equal(page.ctx.absorbPlanner(),false);
    assert.equal(page.assetStore.absorbLocal(),false);
    assert.equal(page.ctx.state.plans[0].fills[0].qty,10);
    assert.equal(page.assetStore.doc.allocation.groups[0].items[0].shares,10);
  }
  let requests=0;
  h.ctx.fetch=()=>{requests++;throw Error('실패 상태에서 네트워크 접근');};
  h.storage.setItem('etf-planner-data-repo','owner/fixture');
  h.storage.setItem('etf-planner-github-token','가짜');
  runTrade(h,'Object.assign(sync,{repo:"owner/fixture",token:"가짜",checked:true,baseSha:"가짜"})');
  await h.ctx.syncNow();
  await h.assetStore.sync();
  assert.equal(await h.ctx.flushPlanner(),false);
  assert.equal(runTrade(h,'plannerLeavePending()'),false);
  h.fire('pagehide',{});
  assert.equal(requests,0);
  recover();
  h.ctx.absorbPlanner();
  assert.equal(h.storage.getItem(journalTradeKey),null);
  assert.deepEqual(diskPair(h),before);
  h.ctx.recordPlanFill(h.ctx.state.plans[0],0,0);
  reopened.fire('storage',{key:journalTradeKey});
  reopened.assetStore.absorbLocal();
  assert.equal(reopened.ctx.state.plans[0].fills,undefined);
  assert.equal(reopened.assetStore.doc.allocation.groups[0].items[0].shares,20);
});

test('11차 복구 기록 저장 자체의 실패는 두 문서 모두 쓰지 않는다',()=>{
  const h=makeStorageSale(),before=diskPair(h),attempted=[];
  const recover=failTradeWrite(h,key=>{attempted.push(key);return key===journalTradeKey;});
  h.ctx.recordPlanFill(h.ctx.state.plans[0],0,0);
  recover();
  assert.deepEqual(attempted,[journalTradeKey]);
  assert.deepEqual(diskPair(h),before);
});

test('11차 다른 탭이 방금 저장한 자산과 원본을 병합하고 기록 준비 뒤 바뀌면 보류한다',()=>{
  const h=makeStorageSale(),other=makeStorageSale(true,h.storage);
  other.assetStore.doc.allocation.groups[0].items[0].name='다른 탭 보유 종목';
  other.assetStore.saveSection('allocation');
  other.ctx.state.plans[0].note='다른 탭 메모';other.ctx.save();
  h.ctx.recordPlanFill(h.ctx.state.plans[0],0,0);
  assert.deepEqual(saleStorageOutcome(h),[10,10,true],'바뀐 원본 카드로 입력을 다시 확인한다');
  h.ctx.recordPlanFill(h.ctx.state.plans[0],0,0);
  const [planner,assets]=readPair(h);
  assert.equal(planner.plans[0].note,'다른 탭 메모');
  assert.equal(assets.allocation.groups[0].items[0].name,'다른 탭 보유 종목');
  assert.deepEqual(saleStorageOutcome(h),[0,20,false]);

  const late=makeStorageSale(),write=late.storage.setItem;
  late.storage.setItem=(key,value)=>{
    write(key,value);
    if(key!==journalTradeKey)return;
    const changed=JSON.parse(late.storage.getItem(assetTradeKey));
    changed.allocation.groups[0].items[0].name='저장 직전 다른 탭';
    write(assetTradeKey,JSON.stringify(changed));
  };
  late.ctx.recordPlanFill(late.ctx.state.plans[0],0,0);
  assert.deepEqual(saleStorageOutcome(late),[10,10,true]);
  assert.equal(readPair(late)[1].allocation.groups[0].items[0].name,'저장 직전 다른 탭');
  late.storage.setItem=write;
  late.ctx.recordPlanFill(late.ctx.state.plans[0],0,0);
  assert.deepEqual(saleStorageOutcome(late),[0,20,false]);
});

test('11차 달러선물 체결·근월 보유·정산손익은 저장 실패·복원에서 같이 움직인다',()=>{
  const h=makeStorageSale();
  runTrade(h,`state.futures={...defaultFutures(),baselinePnl:50000,positions:[{month:"202612",contracts:4,settlementPrice:1450}],
    rebuy:{contracts:4,lowPrice:1400,floorPrice:1300,steps:2,stages:[{name:"25일선",price:1350}]}};
    save();`);
  const check=()=>runTrade(h,'setFutureCutChecked(state.futures,0,true)');
  const read=d=>[d.rebuy.cuts?.[0]?.contracts,d.positions[0].contracts,d.baselinePnl];
  const before=readPair(h)[0].futures,restore=failTradeWrite(h,key=>key===plannerTradeKey);
  assert.equal(check(),true);assert.equal(h.ctx.save(),false);
  assert.deepEqual(read(h.ctx.state.futures),[1,3,-450000]);
  assert.deepEqual(read(readPair(h)[0].futures),read(before));
  assert.deepEqual(read(makeStorageSale(true,h.storage).ctx.state.futures),read(before));
  restore();assert.equal(h.ctx.save(),true);
  assert.deepEqual(read(readPair(h)[0].futures),[1,3,-450000]);
  assert.deepEqual(read(makeStorageSale(true,h.storage).ctx.state.futures),[1,3,-450000]);
});

test('11차 원복하던 탭을 닫아도 다른 페이지가 이전 쌍을 복구한다',()=>{
  const h=makeStorageSale(),before=diskPair(h);
  let plannerWrites=0;
  const restore=failTradeWrite(h,key=>key===assetTradeKey||key===plannerTradeKey&&++plannerWrites>1);
  h.ctx.recordPlanFill(h.ctx.state.plans[0],0,0);
  assert.ok(h.storage.getItem(journalTradeKey));
  restore();
  const fresh=makeStorageSale(true,h.storage);
  fresh.assetStore.absorbLocal();
  assert.equal(h.storage.getItem(journalTradeKey),null);
  assert.deepEqual(diskPair(fresh),before);
  fresh.ctx.recordPlanFill(fresh.ctx.state.plans[0],0,0);
  assert.deepEqual(saleStorageOutcome(fresh),[0,20,false]);
});

const revisionTradeKey=journalTradeKey+':revision';
const lockIdle=h=>Promise.resolve(h.storage.locks.request(journalTradeKey,{},()=>true));
const cancelSale=h=>h.ctx.recordPlanFill(h.ctx.state.plans[0],0,0);

const recordsRepo='owner/fixture', dataToken='가짜 데이터', issuesToken='가짜 이슈';
const recordsFiles=['etf-planner-data.json','etf-planner-assets.json'];
function gitRecords(pair){
  let sequence=0,head;
  const blobs=new Map(),trees=new Map(),commits=new Map(),requests=[],published=[];
  const id=()=> (++sequence).toString(16).padStart(40,'0');
  const putBlob=content=>{const sha=id();blobs.set(sha,content);return sha;};
  const treeOf=entries=>{const sha=id();trees.set(sha,entries);return sha;};
  function add(changes){
    const entries={...(head?trees.get(commits.get(head).tree):{}),...changes};
    const next=id();commits.set(next,{tree:treeOf(entries),parent:head});head=next;
  }
  const file=value=>putBlob(Buffer.from(JSON.stringify(value)).toString('base64'));
  add(Object.fromEntries(recordsFiles.flatMap((name,i)=>pair[i]===null?[]:[[name,file(pair[i])]])));
  const server={requests,published,beforeRef:null,public:false,change:changes=>add(Object.fromEntries(Object.entries(changes).map(([key,value])=>[key,file(value)])))};
  server.fetch=async (url,options={})=>{
    const path=new URL(url).pathname.slice(`/repos/${recordsRepo}`.length),method=options.method||'GET';
    const body=options.body?JSON.parse(options.body):null;
    requests.push({path,method,body});
    const reply=(v,status=200)=>new Response(JSON.stringify(v),{status});
    if(path==='')return reply({private:!server.public,full_name:recordsRepo,default_branch:'main'});
    if(path.startsWith('/contents/'))return reply({},404);
    if(path==='/git/ref/heads/main')return reply({object:{sha:head}});
    if(path.startsWith('/git/commits/'))return reply({tree:{sha:commits.get(path.split('/').at(-1)).tree}});
    if(path.startsWith('/git/trees/'))return reply({tree:Object.entries(trees.get(path.split('/').at(-1))).map(([path,sha])=>({path,sha,mode:'100644',type:'blob'}))});
    if(path.startsWith('/git/blobs/'))return reply({encoding:'base64',content:blobs.get(path.split('/').at(-1))});
    if(path==='/git/blobs'&&method==='POST')return reply({sha:putBlob(body.content)},201);
    if(path==='/git/trees'&&method==='POST')return reply({sha:treeOf({...trees.get(body.base_tree),...Object.fromEntries(body.tree.map(entry=>[entry.path,entry.sha]))})},201);
    if(path==='/git/commits'&&method==='POST'){
      const sha=id();commits.set(sha,{tree:body.tree,parent:body.parents[0]});return reply({sha},201);
    }
    if(path==='/git/refs/heads/main'&&method==='PATCH'){
      assert.equal(body.force,false);
      if(server.beforeRef){const alternate=await server.beforeRef(options.signal);if(alternate)return alternate;}
      if(commits.get(body.sha).parent!==head)return reply({},409);
      head=body.sha;published.push(head);return reply({object:{sha:head}});
    }
    throw Error(`Unexpected ${method} ${path}`);
  };
  server.record=name=>{
    const sha=trees.get(commits.get(head).tree)[name];return sha?JSON.parse(Buffer.from(blobs.get(sha),'base64')):null;
  };
  return server;
}
function connectRecords(h,server,base){
  for(const file of ['records-sync.js','linked-records.js'])vm.runInContext(loadFile(file),h.ctx,{filename:file});
  h.storage.setItem('etf-planner-data-repo',recordsRepo);
  h.storage.setItem('etf-planner-github-token',dataToken);
  h.storage.setItem('etf-planner-collection-request-token',issuesToken);
  if(base){
    h.storage.setItem('etf-planner-sync-base:'+recordsRepo,JSON.stringify(base[0]));
    h.storage.setItem('etf-planner-assets-sync-base:'+recordsRepo,JSON.stringify(base[1]));
  }
  h.ctx.fetch=server.fetch;
  runTrade(h,'loadConfig()');
}
const recordsOutcome=server=>{
  const [planner,assets]=recordsFiles.map(server.record);
  return [planner.plans[0].fills?.[0]?.qty||0,assets.allocation.groups[0].items[0].shares,assets.allocation.trades?.[saleKey]?.qty??null];
};
const eventually=async check=>{
  for(let i=0;i<100&&!check();i++)await new Promise(resolve=>setImmediate(resolve));
  assert.ok(check());
};

test('12차 두 기기에서 고른 매도 체결과 계좌 반영은 저장 순서에 상관없이 함께 남는다',async()=>{
  for(const first of ['phone','pc'])for(const keep of ['local','remote']){
    const phone=makeStorageSale(),pc=makeStorageSale(),base=readPair(phone),server=gitRecords(base);
    connectRecords(phone,server,base);connectRecords(pc,server,base);
    cancelSale(phone);pc.ctx.recordPlanFill(pc.ctx.state.plans[0],0,5);
    const [before,after]=first==='phone'?[phone,pc]:[pc,phone];
    await before.ctx.syncNow();
    const wait=after.assetStore.sync();await eventually(()=>after.nodes.conflictDialog?.open);
    after.nodes[keep==='local'?'keepLocal':'keepRemote'].dispatch('click');await wait;
    const cancelWon=(first==='phone')===(keep==='remote');
    assert.deepEqual(recordsOutcome(server),cancelWon?[0,20,null]:[5,15,5]);
    assert.deepEqual(saleStorageOutcome(after),cancelWon?[0,20,false]:[5,15,true]);
    const count=server.published.length;await after.ctx.syncNow();assert.equal(server.published.length,count);
  }
});

test('13차 매도 선택은 수동 증감을 체결과 분리하고 다른 수동 값은 늦은 쪽으로 보관한다',async()=>{
  for(const [leftEdit,rightEdit,keep,want] of [[0,10,'local',30],[-4,10,'local',30],[-4,10,'remote',25],[-4,0,'local',16]]){
    const left=makeStorageSale(),right=makeStorageSale(),base=readPair(left),server=gitRecords(base);
    connectRecords(left,server,base);connectRecords(right,server,base);
    cancelSale(left);right.ctx.recordPlanFill(right.ctx.state.plans[0],0,5);
    for(const [index,[h,delta]] of [[left,leftEdit],[right,rightEdit]].entries()){
      if(!delta)continue;
      const at=Date.parse('2026-12-05T10:00:00Z')+index;
      h.ctx.Date=class extends Date{constructor(...args){super(...(args.length?args:[at]));}};
      h.assetStore.doc.allocation.groups[0].items[0].shares+=delta;
      assert.equal(h.assetStore.saveSection('allocation'),true);
    }
    await right.ctx.syncNow();
    const wait=left.assetStore.sync();await eventually(()=>left.nodes.conflictDialog?.open);
    left.nodes[keep==='local'?'keepLocal':'keepRemote'].dispatch('click');await wait;
    const cancelled=keep==='local';
    assert.deepEqual(recordsOutcome(server),cancelled?[0,want,null]:[5,want,5]);
    assert.deepEqual(saleStorageOutcome(left),cancelled?[0,want,false]:[5,want,true]);
    if(leftEdit&&rightEdit)assert.equal(left.assetStore.recovery()[0].data.groups[0].items[0].shares,16);
  }
});

test('13차 여러 매도 회차와 다른 계좌의 수량·금액은 각각 선택한 반영량으로 재구성한다',async()=>{
  const base=readPair(makeStorageSale());
  const [planner,assets]=base, allocation=assets.allocation, items=allocation.groups[0].items;
  items.push({id:'b',ticker:'111111',name:'가짜 금액 계좌',amount:10});
  const second='sell:stable:1';
  const side=(qty,shares,amount,key,savedAt)=>{
    const [p,a]=plain(base),plan=p.plans[0],alloc=a.allocation;
    plan.checked=[false,key===second];
    plan.fills={[key===second?1:0]:{plannedQty:10,qty,price:10000}};
    alloc.groups[0].items[0].shares=shares;alloc.groups[0].items[1].amount=amount;alloc.savedAt=savedAt;
    alloc.trades={[key]:{qty,price:10000,items:[{id:'b',amount:-qty}]}};
    return [p,a];
  };
  // L은 첫 회차를 취소하고 금액 계좌로 둘째를 반영. R은 첫 회차를 다른 계좌로 정정하고 두 계좌를 직접 수정.
  const l=side(10,20,0,second,'2026-12-05T10:00:00.000Z');
  const r=side(5,24,11,saleKey,'2026-12-05T10:01:00.000Z');
  const open=([p,a])=>makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(p),[assetTradeKey]:JSON.stringify(a)}));
  const h=open(l),server=gitRecords(r);
  connectRecords(h,server,base);
  const wait=h.ctx.syncNow();await eventually(()=>h.nodes.conflictDialog?.open);
  h.nodes.keepLocal.dispatch('click');await wait;
  const [postedPlan,postedAssets]=recordsFiles.map(server.record);
  assert.deepEqual(postedPlan.plans[0].checked,[false,true]);
  assert.equal(postedPlan.plans[0].fills[0],undefined);
  assert.equal(postedPlan.plans[0].fills[1].qty,10);
  assert.deepEqual(postedAssets.allocation.groups[0].items.map(it=>it.shares??it.amount),[24,6]);
  assert.deepEqual(Object.keys(postedAssets.allocation.trades),[second]);
  assert.equal(postedAssets.allocation.trades[second].items[0].amount,-10);
});

test('13차 손절·재매수 선택은 각 체결을 취소하고 수동 보유량은 남긴다',async()=>{
  for(const kind of ['cut','rebuy']){
    const left=makeStorageRebuy(),right=makeStorageRebuy(),base=readPair(left),server=gitRecords(base);
    connectRecords(left,server,base);connectRecords(right,server,base);
    if(kind==='cut'){
      left.ctx.applyRebuyCut(0,null);
      right.ctx.applyRebuyCut(0,{shares:5,price:9900});
    }else{
      left.ctx.applyRebuyBuy(0,0,null);
      right.ctx.applyRebuyBuy(0,0,{shares:3,price:9000,partial:true});
    }
    right.assetStore.doc.allocation.groups[0].items[0].shares+=10;
    assert.equal(right.assetStore.saveSection('allocation'),true);
    await right.ctx.syncNow();
    const wait=left.ctx.syncNow();await eventually(()=>left.nodes.conflictDialog?.open);
    left.nodes.keepLocal.dispatch('click');await wait;
    const [p,a]=recordsFiles.map(server.record),rebuy=p.rebuy.items[0];
    const key=kind==='cut'?'cut:a:0':'rebuy:a:25일선:0';
    assert.equal(a.allocation.trades[key],undefined);
    assert.equal(a.allocation.groups[0].items[0].shares,kind==='cut'?35:20);
    assert.equal(kind==='cut'?rebuy.cuts[0]:rebuy.stages[0].buys,undefined);
  }
});

test('13차 가져온 ID의 콜론은 매도·손절·재매수 반영 키에서 보존한다',async()=>{
  for(const kind of ['sell','cut','rebuy']){
    const [p,a]=readPair(kind==='sell'?makeStorageSale():makeStorageRebuy());
    const original=kind==='sell'?p.plans[0]:p.rebuy.items[0];
    const previous=original.id;
    original.id+=':imported';
    if(kind==='sell')p.selectedPlan=original.id;else p.selectedRebuy=original.id;
    a.allocation.trades=Object.fromEntries(Object.entries(a.allocation.trades).map(([key,value])=>
      [key.replace(`:${previous}:`,`:${original.id}:`),value]));
    const keys={sell:`sell:${original.id}:0`,cut:`cut:${original.id}:0`,rebuy:`rebuy:${original.id}:25일선:0`};
    const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(p),[assetTradeKey]:JSON.stringify(a)}));
    const server=gitRecords([p,a]);connectRecords(h,server,[p,a]);
    if(kind==='sell')h.ctx.recordPlanFill(h.ctx.state.plans[0],0,5);
    if(kind==='cut')h.ctx.applyRebuyCut(0,{shares:5,price:9900});
    if(kind==='rebuy')h.ctx.applyRebuyBuy(0,0,{shares:3,price:9000,partial:true});
    await h.ctx.syncNow();
    assert.equal(server.published.length,1,kind);
    const posted=recordsFiles.map(server.record);
    assert.equal(posted[1].allocation.trades[keys[kind]].qty,kind==='rebuy'?3:5,kind);
    assert.equal(posted[1].allocation.groups[0].items[0].shares,{sell:15,cut:20,rebuy:13}[kind],kind);
  }
});

test('13차 체결 귀속이 바뀐 계좌는 선택 후에도 두 원본과 원격 게시를 보류한다',async()=>{
  const left=makeStorageSale(),right=makeStorageSale(),base=readPair(left),server=gitRecords(base);
  connectRecords(left,server,base);connectRecords(right,server,base);
  cancelSale(left);right.ctx.recordPlanFill(right.ctx.state.plans[0],0,5);
  const item=right.assetStore.doc.allocation.groups[0].items[0];
  item.ticker='222222';item.shares+=10;
  assert.equal(right.assetStore.saveSection('allocation'),true);
  await right.ctx.syncNow();
  const posted=recordsFiles.map(server.record), disk=diskPair(left);
  const wait=left.ctx.syncNow();await eventually(()=>left.nodes.conflictDialog?.open);
  const count=server.published.length;
  left.nodes.keepLocal.dispatch('click');await wait;
  assert.deepEqual(diskPair(left),disk);
  assert.deepEqual(recordsFiles.map(server.record),posted);
  assert.equal(server.published.length,count);
  assert.match(left.nodes.syncStatus.textContent,/보유량.*보류/);
});

test('13차 같은 브라우저의 자산 저장 대기는 다른 탭의 체결 증감까지 한 번 반영한다',async()=>{
  for(const boundary of [plannerTradeKey,assetTradeKey]){
    const a=makeStorageSale(),b=makeStorageSale(true,a.storage),write=a.storage.setItem;
    let saving;
    a.storage.setItem=(key,value)=>{
      if(key===boundary&&!saving){
        b.assetStore.doc.allocation.groups[0].items[0].shares+=10;
        saving=b.assetStore.saveSection('allocation');
      }
      return write(key,value);
    };
    cancelSale(a);await lockIdle(a);
    assert.equal(await saving,true);
    assert.deepEqual(saleStorageOutcome(a),[0,30,false]);
    b.assetStore.absorbLocal();
    assert.deepEqual(saleStorageOutcome(b),[0,30,false]);
  }
});

test('13차 자산 배분 기준 없이 고르면 반영 기록과 전체 보유량을 같은 기기에서 가져온다',async()=>{
  const left=makeStorageSale(),right=makeStorageSale(),base=readPair(left);
  cancelSale(left);right.ctx.recordPlanFill(right.ctx.state.plans[0],0,5);
  const l=readPair(left)[0],r=readPair(right),server=gitRecords(r);
  const h=makeStorageSale(true,makeStorage({
    [plannerTradeKey]:JSON.stringify(l),[assetTradeKey]:JSON.stringify({version:1,savings:{actual:[],scenarios:[]}})
  }));
  connectRecords(h,server,[base[0],null]);
  const wait=h.ctx.syncNow();await eventually(()=>h.nodes.conflictDialog?.open);
  h.nodes.keepLocal.dispatch('click');await wait;
  const [p,a]=recordsFiles.map(server.record);
  assert.equal(p.plans[0].fills,undefined);
  assert.equal(a.allocation,undefined);
  assert.deepEqual(a.savings,{actual:[],scenarios:[]});
});

test('13차 이전 화면이 취소 원본 한 키만 덮어쓰면 반영 기록이 남은 쌍은 게시하지 않는다',async()=>{
  const h=makeStorageSale(),base=readPair(h),right=makeStorageSale();
  right.ctx.recordPlanFill(right.ctx.state.plans[0],0,5);
  const [legacyPlanner,rightAssets]=readPair(right);
  delete legacyPlanner.plans[0].fills;
  const reopened=makeStorageSale(true,makeStorage({
    [plannerTradeKey]:JSON.stringify(legacyPlanner),[assetTradeKey]:JSON.stringify(rightAssets)
  }));
  const server=gitRecords(base);
  connectRecords(reopened,server,base);
  const before=diskPair(reopened);
  await reopened.ctx.syncNow();
  assert.deepEqual(diskPair(reopened),before);
  assert.equal(server.published.length,0);
  assert.deepEqual(recordsOutcome(server),[10,10,10]);
  assert.match(reopened.nodes.syncStatus.textContent,/취소된 체결의 계좌 반영.*보류/);
});

test('체결을 계좌에 반영한 분할매도 계획을 지우면 반영 기록·보유량을 남긴 채 두 기기에 동기화한다',async()=>{
  for(const order of ['삭제 기기 먼저','다른 기기 먼저']){
    const phone=makeStorageSale(),pc=makeStorageSale(),base=readPair(phone),server=gitRecords(base);
    connectRecords(phone,server,base);connectRecords(pc,server,base);
    phone.ctx.openPlanDialog(phone.ctx.state.plans[0]);phone.nodes.deletePlanBtn.onclick();
    assert.equal(phone.ctx.state.plans.length,0,order);
    // 다른 기기가 먼저 같은 기록을 다시 게시해도 삭제한 기기의 기준과 원격이 달라지는 경우를 함께 본다.
    if(order==='다른 기기 먼저')await pc.ctx.syncNow();
    const published=server.published.length;
    await phone.ctx.syncNow();
    assert.doesNotMatch(phone.nodes.syncStatus.textContent,/보류/,order);
    assert.equal(server.published.length,published+1,order);
    const [planner,assets]=recordsFiles.map(server.record);
    assert.equal(planner.plans.length,0,order);
    // 이미 체결한 매도의 계좌 보유량과 반영 기록은 계획 삭제로 되돌리지 않는다.
    assert.equal(assets.allocation.groups[0].items[0].shares,10,order);
    assert.deepEqual(assets.allocation.trades[saleKey],base[1].allocation.trades[saleKey],order);
    await pc.ctx.syncNow();
    assert.doesNotMatch(pc.nodes.syncStatus.textContent,/보류/,order);
    assert.equal(pc.nodes.conflictDialog?.open??false,false,order);
    assert.deepEqual(saleStorageOutcome(pc),[0,10,true],order);
    const count=server.published.length;await phone.ctx.syncNow();await pc.ctx.syncNow();
    assert.equal(server.published.length,count,order);
  }
});

test('체결을 계좌에 반영한 재매수 종목을 지워도 손절·재매수 반영 기록·보유량을 남긴 채 동기화한다',async()=>{
  const phone=makeStorageRebuy(),pc=makeStorageRebuy(),base=readPair(phone),server=gitRecords(base);
  connectRecords(phone,server,base);connectRecords(pc,server,base);
  phone.ctx.state.tab='rebuy';phone.ctx.selectRebuyCard(phone.ctx.state.rebuy.items[0]);
  phone.ctx.openRebuyDialog(phone.ctx.state.rebuy.items[0]);phone.nodes.deleteRebuyBtn.onclick();
  assert.equal(phone.ctx.state.rebuy.items.length,0);
  await phone.ctx.syncNow();
  assert.doesNotMatch(phone.nodes.syncStatus.textContent,/보류/);
  const [planner,assets]=recordsFiles.map(server.record);
  assert.equal(planner.rebuy.items.length,0);
  assert.equal(assets.allocation.groups[0].items[0].shares,15);
  assert.deepEqual(assets.allocation.trades,base[1].allocation.trades);
  await pc.ctx.syncNow();
  assert.doesNotMatch(pc.nodes.syncStatus.textContent,/보류/);
  assert.equal(pc.ctx.state.rebuy.items.length,0);
  assert.deepEqual(readPair(pc)[1].allocation.trades,base[1].allocation.trades);
});

test('한 기기가 지운 분할매도 계획을 다른 기기가 고쳐 병합이 계획을 남기면 그 체결과 반영 기록을 함께 남긴다',async()=>{
  for(const keep of ['local','remote']){
    const phone=makeStorageSale(),pc=makeStorageSale(),base=readPair(phone),server=gitRecords(base);
    connectRecords(phone,server,base);connectRecords(pc,server,base);
    phone.ctx.openPlanDialog(phone.ctx.state.plans[0]);phone.nodes.deletePlanBtn.onclick();
    pc.ctx.state.plans[0].title='다른 기기 수정';pc.ctx.save();
    await pc.ctx.syncNow();
    const wait=phone.ctx.syncNow();await eventually(()=>phone.nodes.conflictDialog?.open);
    phone.nodes[keep==='local'?'keepLocal':'keepRemote'].dispatch('click');await wait;
    assert.doesNotMatch(phone.nodes.syncStatus.textContent,/보류/,keep);
    const [planner,assets]=recordsFiles.map(server.record);
    // 공용 병합은 삭제보다 수정을 남긴다. 남은 계획의 체결과 계좌 반영은 같은 쌍이어야 한다.
    assert.equal(planner.plans.length,1,keep);
    assert.deepEqual(planner.plans[0].fills,base[0].plans[0].fills,keep);
    assert.deepEqual(assets.allocation.trades[saleKey],base[1].allocation.trades[saleKey],keep);
    assert.equal(assets.allocation.groups[0].items[0].shares,10,keep);
  }
});

for(const first of ['정정','삭제'])for(const keep of ['local','remote']){
  test(`분할매도 계획 삭제 대 화면 체결 정정: ${first} 먼저 게시, ${keep} 선택`,async()=>{
    const deleted=makeStorageSale(),edited=makeStorageSale(),base=readPair(deleted),server=gitRecords(base);
    connectRecords(deleted,server,base);connectRecords(edited,server,base);

    deleted.ctx.openPlanDialog(deleted.ctx.state.plans[0]);
    deleted.nodes.deletePlanBtn.dispatch('click');
    assert.equal(readPair(deleted)[0].plans.length,0);
    assert.deepEqual(readPair(deleted)[1].allocation,base[1].allocation);

    edited.ctx.renderPlans();
    const input=edited.ctx.document.querySelectorAll('#planMain [data-sale-filled]').find(el=>el.dataset.saleFilled==='0');
    assert.ok(input && !input.disabled && typeof input.onchange==='function');
    assert.equal(input.value,'10');
    input.value='5';
    input.dispatch('change');
    const [editedPlan,editedAssets]=readPair(edited);
    const fills=editedPlan.plans[0].fills;
    const receipt=editedAssets.allocation.trades[saleKey];
    assert.equal(fills[0].qty,5);
    assert.equal(receipt.qty,5);
    assert.equal(receipt.items[0].shares,-5);
    assert.equal(editedAssets.allocation.groups[0].items[0].shares,15);

    const [publisher,chooser]=first==='정정'?[edited,deleted]:[deleted,edited];
    await publisher.ctx.syncNow();
    assert.doesNotMatch(publisher.nodes.syncStatus.textContent,/보류/);
    const published=server.published.length;
    assert.equal(published,1);

    const wait=chooser.ctx.syncNow();
    await eventually(()=>chooser.nodes.conflictDialog?.open);
    chooser.nodes[keep==='local'?'keepLocal':'keepRemote'].dispatch('click');
    await wait;
    assert.doesNotMatch(chooser.nodes.syncStatus.textContent,/보류/);
    const [planner,assets]=recordsFiles.map(server.record);
    assert.equal(planner.plans.length,1);
    assert.deepEqual(planner.plans[0].fills,fills);
    assert.deepEqual(assets.allocation.trades[saleKey],receipt);
    assert.equal(assets.allocation.groups[0].items[0].shares,15);
    assert.deepEqual(saleStorageOutcome(chooser),[5,15,true]);

    await publisher.ctx.syncNow();
    assert.deepEqual(saleStorageOutcome(publisher),[5,15,true]);
    assert.equal(publisher.nodes.conflictDialog.open,false);
  });
}

async function syncTradePair(pair,base,setup,remotePair=base){
  const h=makeStorageSale(true,makeStorage({
    [plannerTradeKey]:JSON.stringify(pair[0]),[assetTradeKey]:JSON.stringify(pair[1]),
  }));
  const server=gitRecords(remotePair);
  connectRecords(h,server,base);
  setup?.(h);
  await h.ctx.syncNow();
  return {h,server};
}

test('14차 매도·손절·재매수 수량 불일치는 반영 원본을 덮어쓴 뒤에도 게시하지 않는다',async()=>{
  for(const [open,key,change] of [
    [makeStorageSale,saleKey,(ctx,qty)=>ctx.recordPlanQuantity(ctx.state.plans[0],0,qty)],
    [makeStorageRebuy,'cut:a:0',(ctx,qty)=>ctx.applyRebuyCut(0,{shares:qty,price:9900})],
    [makeStorageRebuy,'rebuy:a:25일선:0',(ctx,qty)=>ctx.applyRebuyBuy(0,0,{shares:qty,price:9000,partial:true})],
  ]){
    const left=open(),right=open(),base=readPair(left);
    change(left.ctx,3);change(right.ctx,4);
    const [p,a]=readPair(left),otherAssets=readPair(right)[1];
    assert.equal(a.allocation.trades[key].qty,3,key);
    assert.equal(otherAssets.allocation.trades[key].qty,4,key);
    const mixed=[p,otherAssets];
    const {h,server}=await syncTradePair(mixed,base);
    assert.match(h.nodes.syncStatus.textContent,/수량 또는 금액이 달라 동기화를 보류/);
    assert.deepEqual(readPair(h),mixed);
    assert.deepEqual(recordsFiles.map(server.record),base);
    assert.equal(server.published.length,0,key);
    const normal=await syncTradePair([p,a],base);
    assert.equal(normal.server.published.length,1,key);
    assert.equal(normal.server.record(recordsFiles[1]).allocation.trades[key].qty,3);
  }
});

test('14차 금액 기준 매도는 실제 계좌 금액 대신 체결 금액을 비교한다',async()=>{
  const edit=makePlanHarness({realStorage:true,
    plans:[makeSellPlan('stable','111111',{holdings:[],valueKrw:20,fills:{0:{plannedValue:10,value:2,price:10000}}})],
    alloc:testAllocation([{id:'a',ticker:'111111',name:'가상 ETF',amount:48,base:20000}],
      {[saleKey]:{value:2,price:10000,items:[{id:'a',amount:-1}]}}),
  });
  const base=readPair(edit);
  edit.ctx.recordPlanQuantity(edit.ctx.state.plans[0],0,5);
  const pair=readPair(edit),fill=pair[0].plans[0].fills[0],record=pair[1].allocation.trades[saleKey];
  assert.equal(fill.value,record.value);
  assert.ok(record.items[0].amount);
  assert.notEqual(Math.abs(record.items[0].amount),record.value);
  const normal=await syncTradePair(pair,base);
  assert.equal(normal.server.published.length,1);
  record.value++;
  const {server,h}=await syncTradePair(pair,base);
  assert.equal(server.published.length,0);
  assert.match(h.nodes.syncStatus.textContent,/수량 또는 금액이 달라 동기화를 보류/);
});

test('14차 통합·추종 ETF 매도는 표시 수량이 달라도 실제 체결 수량이 맞으면 게시한다',async()=>{
  for(const group of [false,true]){
    const items=group?[{...testAsset('a','111111'),tradeTicker:'069500'},testAsset('b','111111')]:[testAsset('a','069500')];
    const h=makePlanHarness({realStorage:true,alloc:testAllocation(items),
      plans:[makeSellPlan('stable','111111',group?{}:{sellTargetId:'a'})]});
    const base=readPair(h);
    if(group)h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',4]]));
    else h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,4);
    const pair=readPair(h),fill=pair[0].plans[0].fills[0],record=pair[1].allocation.trades[saleKey];
    assert.equal(fill.execution.qty,record.qty);
    assert.notEqual(fill.qty,record.qty);
    assert.equal((await syncTradePair(pair,base)).server.published.length,1);
    record.qty++;
    assert.equal((await syncTradePair(pair,base)).server.published.length,0);
  }
});

test('14차 보유량 한도·반영 안 함·옛 수량 없는 반영은 허용한다',async()=>{
  const edit=makePlanHarness({realStorage:true,
    plans:[makeSellPlan('stable','111111',{fills:{0:{plannedQty:10,qty:1,price:10000}}})],
    alloc:testAllocation([testAsset('a','111111',1)],{[saleKey]:tradeRecord('a',1)})});
  const base=readPair(edit);
  edit.ctx.recordPlanQuantity(edit.ctx.state.plans[0],0,5);
  const pair=readPair(edit),record=pair[1].allocation.trades[saleKey];
  assert.equal(record.qty,5);
  assert.equal(record.items[0].shares,-2);
  assert.equal((await syncTradePair(pair,base)).server.published.length,1);
  delete record.qty;
  assert.equal((await syncTradePair(pair,base)).server.published.length,1);
  delete pair[1].allocation.trades[saleKey];
  assert.equal((await syncTradePair(pair,base)).server.published.length,1);
});

test('14차 액면분할은 한 원본만 한두 번 환산해도 분할 이력과 맞으면 게시한다',async()=>{
  const h=makeStorageSale();
  h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,5);
  const base=readPair(h);
  base[1].allocation.trades[saleKey].at='2026-11-01T00:00:00Z';
  vm.runInContext(loadFile('split-adjust.js'),h.ctx,{filename:'split-adjust.js'});
  for(const groups of [{allocation:false,trades:false},{plans:false}])for(const count of [1,2]){
    h.ctx.splitFixture={base,groups,count};
    const pair=plain(runTrade(h,`(()=>{
      const {base,groups,count}=splitFixture;
      let [p,a]=base;
      for(let i=0;i<count;i++){
        const exDate='2026-11-1'+i;
        const entry={ticker:'111111',from:1,to:2+i,exDate,id:'split-'+i,appliedAt:exDate+'T00:00:00Z'};
        const r=applySplit(p,a,splitPreview(p,a,entry),{groups});
        p=appendSplitLog(r.plannerData,{...entry,planner:r.plannerChanged,assets:r.assetsChanged});a=r.assetsDoc;
      }
      return [p,a];
    })()`));
    assert.notEqual(pair[0].plans[0].fills[0].qty,pair[1].allocation.trades[saleKey].qty);
    assert.equal((await syncTradePair(pair,base)).server.published.length,1);
    const price=pair[1].allocation.trades[saleKey].price;
    pair[1].allocation.trades[saleKey].price=pair[0].plans[0].fills[0].price;
    assert.equal((await syncTradePair(pair,base)).server.published.length,0);
    pair[1].allocation.trades[saleKey].price=price;
    pair[1].allocation.trades[saleKey].qty++;
    assert.equal((await syncTradePair(pair,base)).server.published.length,0);
  }
});

test('14차 통합 매도에서 한 종목의 분할은 해당 체결 행만 환산해도 게시한다',async()=>{
  const h=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111')],alloc:testAllocation([
    {...testAsset('a','111111',9),tradeTicker:'069500'},testAsset('b','111111'),
  ])});
  h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',4],['b',3]]));
  const base=readPair(h);
  base[1].allocation.trades[saleKey].at='2026-11-01T00:00:00Z';
  assert.equal(base[0].plans[0].fills[0].execution.qty,7);
  vm.runInContext(loadFile('split-adjust.js'),h.ctx,{filename:'split-adjust.js'});
  for(const groups of [{allocation:false,trades:false},{plans:false}])for(const [from,to] of [[1,2],[3,1]]){
    h.ctx.splitFixture={base,groups,from,to};
    const pair=plain(runTrade(h,`(()=>{
      const {base:[p,a],groups,from,to}=splitFixture;
      const entry={ticker:'069500',from,to,exDate:'2026-11-10',id:'split',appliedAt:'2026-11-10T00:00:00Z'};
      const r=applySplit(p,a,splitPreview(p,a,entry),{groups});
      return [appendSplitLog(r.plannerData,{...entry,planner:r.plannerChanged,assets:r.assetsChanged}),r.assetsDoc];
    })()`));
    const qty=pair[0].plans[0].fills[0].execution.qty, splitQty=3+Number((4*to/from).toFixed(6));
    assert.ok(Math.abs(qty-(groups.plans===false?7:splitQty))<1e-9);
    assert.ok(Math.abs(pair[1].allocation.trades[saleKey].qty-(groups.plans===false?splitQty:7))<1e-9);
    assert.equal((await syncTradePair(pair,base)).server.published.length,1);
    pair[1].allocation.trades[saleKey].qty++;
    assert.equal((await syncTradePair(pair,base)).server.published.length,0);
  }
});

test('15차 통합 매도의 누적·역분할·순차 분할은 허용하고 상쇄 뒤 불일치·변조는 차단한다',async()=>{
  const h=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111')],alloc:testAllocation([
    {...testAsset('a','111111',9),tradeTicker:'069500'},testAsset('b','111111'),
  ])});
  h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',4],['b',3]]));
  const base=readPair(h);
  base[1].allocation.trades[saleKey].at='2026-11-01T00:00:00Z';
  vm.runInContext(loadFile('split-adjust.js'),h.ctx,{filename:'split-adjust.js'});
  const pOnly={allocation:false,trades:false},aOnly={plans:false,rebuy:false};
  const applySteps=steps=>{
    h.ctx.splitFixture={base,steps};
    return plain(runTrade(h,`(()=>{
      let [p,a]=splitFixture.base;
      for(const [idx,[ticker,from,to,groups]] of splitFixture.steps.entries()){
        const exDate='2026-11-1'+idx;
        const entry={ticker,from,to,exDate,id:'s-'+idx,appliedAt:exDate+'T00:00:00Z'};
        const r=applySplit(p,a,splitPreview(p,a,entry),{groups});
        p=appendSplitLog(r.plannerData,{...entry,planner:r.plannerChanged,assets:r.assetsChanged});a=r.assetsDoc;
      }
      return [p,a];
    })()`));
  };
  const cases=[
    ['플래너 단독 A 1:2 + B 1:2',[['069500',1,2,pOnly],['111111',1,2,pOnly]],14,7],
    ['플래너 단독 A 1:2 × 2',[['069500',1,2,pOnly],['069500',1,2,pOnly]],19,7],
    ['자산 단독 A 1:2 + B 1:2',[['069500',1,2,aOnly],['111111',1,2,aOnly]],7,14],
    ['자산 단독 A 1:2 × 2',[['069500',1,2,aOnly],['069500',1,2,aOnly]],7,19],
    ['플래너 단독 A 3:1 + B 2:1 역분할',[['069500',3,1,pOnly],['111111',2,1,pOnly]],2.833333,7],
    ['자산 단독 A 3:1 × 2 역분할',[['069500',3,1,aOnly],['069500',3,1,aOnly]],7,3.444444],
    ['플래너 먼저 A 1:2 → 자산 나중 A 1:2',[['069500',1,2,pOnly],['069500',1,2,aOnly]],11,11],
    ['자산 먼저 A 1:2 → 플래너 나중 A 1:2',[['069500',1,2,aOnly],['069500',1,2,pOnly]],11,11],
  ];
  for(const [label,steps,expExec,expRec] of cases){
    const pair=applySteps(steps);
    assert.ok(Math.abs(pair[0].plans[0].fills[0].execution.qty-expExec)<1e-6,label);
    assert.ok(Math.abs(pair[1].allocation.trades[saleKey].qty-expRec)<1e-6,label);
    assert.equal((await syncTradePair(pair,base)).server.published.length,1,label);
    const bad=plain(pair);
    bad[1].allocation.trades[saleKey].qty+=1;
    assert.equal((await syncTradePair(bad,base)).server.published.length,0,`${label} 변조 차단`);
  }
  // 양쪽 순차 상쇄(11/11) 뒤 과거 단측 이력을 악용한 불일치(11/7)는 차단한다.
  const caughtUp=applySteps([['069500',1,2,pOnly],['069500',1,2,aOnly]]);
  caughtUp[1].allocation.trades[saleKey].qty=7;
  assert.equal((await syncTradePair(caughtUp,base)).server.published.length,0);
  // 양쪽 함께 적용된 이력(planner:true, assets:true)은 단측 불일치 근거로 쓰지 않는다.
  const bothSides=applySteps([['069500',1,2,{}]]);
  bothSides[1].allocation.trades[saleKey].qty=7;
  assert.equal((await syncTradePair(bothSides,base)).server.published.length,0);
});

test('15차 분할 이력(planner:true,assets:true)과 동일가 정정은 매도·추종매도·손절·재매수 모두 차단한다',async()=>{
  const at='2026-11-01T00:00:00Z';
  const splitEntry={id:'sp1',ticker:'111111',from:1,to:2,exDate:'2026-11-10',appliedAt:'2026-11-10T00:00:00Z'};
  const otherPlan=makeSellPlan('other','111111',{holdings:[{shares:100}]});
  const otherAsset=testAsset('other-asset','111111',100);
  const fixtures=[
    ['일반 매도','sell:p1:0',
      {futures:{levels:[]},plans:[otherPlan,makeSellPlan('p1','111111',{holdings:[{shares:20}],checked:[true,false],fills:{0:{plannedQty:10,qty:10,price:10000}}})]},
      testAllocation([otherAsset,testAsset('t1','111111',10)],{'sell:p1:0':{label:'매도 1회',at,qty:10,price:10000,value:null,items:[{id:'t1',shares:-10}]}})],
    ['단일 추종 ETF 매도','sell:p2:0',
      {futures:{levels:[]},plans:[otherPlan,makeSellPlan('p2','999999',{sellTargetId:'t1',holdings:[{shares:10}],checked:[true,false],fills:{0:{plannedQty:5,qty:5,price:20000,execution:{targetId:'t1',ticker:'111111',price:10000,currency:'KRW',fx:1,sourceQty:5,sourcePrice:20000,referencePrice:20000,plannedQty:10,qty:10}}}})]},
      testAllocation([otherAsset,{...testAsset('t1','999999',10),tradeTicker:'111111'}],{'sell:p2:0':{label:'추종 매도 1회',at,qty:10,price:10000,value:10,items:[{id:'t1',shares:-10}]}})],
    ['손절','cut:r1:0',
      {futures:{levels:[]},plans:[otherPlan],rebuy:{items:[{id:'r1',name:'재매수',ticker:'111111',lowPrice:9000,shares:20,cuts:[{shares:10,plannedShares:10,price:10000}],stages:[{name:'25일선',price:8500,buys:[]}]}]}},
      testAllocation([otherAsset,testAsset('t1','111111',10)],{'cut:r1:0':{label:'손절 1회',at,qty:10,price:10000,value:null,items:[{id:'t1',shares:-10}]}})],
    ['재매수 현대 buys','rebuy:r1:25일선:0',
      {futures:{levels:[]},plans:[otherPlan],rebuy:{items:[{id:'r1',name:'재매수',ticker:'111111',lowPrice:9000,shares:20,cuts:[],stages:[{name:'25일선',price:8500,buys:[{shares:10,plannedShares:10,price:10000}]}]}]}},
      testAllocation([otherAsset,testAsset('t1','111111',30)],{'rebuy:r1:25일선:0':{label:'재매수 1차',at,qty:10,price:10000,value:null,items:[{id:'t1',shares:10}]}})],
    ['재매수 옛 stage.done','rebuy:r1:25일선:0',
      {futures:{levels:[]},plans:[otherPlan],rebuy:{items:[{id:'r1',name:'재매수',ticker:'111111',lowPrice:9000,shares:20,cuts:[],stages:[{name:'25일선',price:8500,done:true,shares:10,plannedShares:10,execPrice:10000}]}]}},
      testAllocation([otherAsset,testAsset('t1','111111',30)],{'rebuy:r1:25일선:0':{label:'재매수 옛 체결',at,qty:10,price:10000,value:null,items:[{id:'t1',shares:10}]}})],
  ];
  const runner=makeStorageSale();
  vm.runInContext(loadFile('split-adjust.js'),runner.ctx,{filename:'split-adjust.js'});
  for(const [label,key,planner,alloc] of fixtures){
    const base=[planner,{version:1,allocation:alloc}];
    // (a) 대상 체결을 제외한 양쪽 분할(planner:true,assets:true) 후 자산만 rescaleTrade(5주, 10000원) → 차단
    runner.ctx.fx={base,splitEntry,key};
    const excluded=plain(runTrade(runner,`(()=>{
      const {base:[p,a],splitEntry,key}=fx;
      const r=applySplit(p,a,splitPreview(p,a,splitEntry),{trades:{[key]:false}});
      const nextP=appendSplitLog(r.plannerData,{...splitEntry,planner:r.plannerChanged,assets:r.assetsChanged});
      rescaleTrade(r.assetsDoc.allocation,key,{qty:5,price:10000});
      return [nextP,r.assetsDoc];
    })()`));
    assert.deepEqual([excluded[0].splitLog[0].planner,excluded[0].splitLog[0].assets],[true,true],label);
    assert.equal((await syncTradePair(excluded,base)).server.published.length,0,`${label} 제외+양쪽분할 차단`);

    // (b) 대상 체결을 포함한 양쪽 분할(20주@5000원) 후 자산만 rescaleTrade(10주, 5000원) → 차단
    const included=plain(runTrade(runner,`(()=>{
      const {base:[p,a],splitEntry,key}=fx;
      const r=applySplit(p,a,splitPreview(p,a,splitEntry),{});
      const nextP=appendSplitLog(r.plannerData,{...splitEntry,planner:r.plannerChanged,assets:r.assetsChanged});
      rescaleTrade(r.assetsDoc.allocation,key,{qty:10,price:5000});
      return [nextP,r.assetsDoc];
    })()`));
    assert.equal((await syncTradePair(included,base)).server.published.length,0,`${label} 포함+양쪽분할 차단`);

    // (c) 정상 단측 분할(planner:true,assets:false): 체결가까지 환산(20주@5000원 vs 10주@10000원)은 허용, 동일가(10주@10000원 vs 5주@10000원)는 차단
    const oneSided=plain(runTrade(runner,`(()=>{
      const {base:[p,a],splitEntry}=fx;
      const r=applySplit(p,a,splitPreview(p,a,splitEntry),{groups:{allocation:false,trades:false}});
      return [appendSplitLog(r.plannerData,{...splitEntry,planner:r.plannerChanged,assets:r.assetsChanged}),r.assetsDoc];
    })()`));
    assert.equal((await syncTradePair(oneSided,base)).server.published.length,1,`${label} 정상 단측 분할 허용`);
    const samePriceMismatch=plain(runTrade(runner,`(()=>{
      const {base:[p,a],splitEntry,key}=fx;
      const r=applySplit(p,a,splitPreview(p,a,splitEntry),{groups:{allocation:false,trades:false},trades:{[key]:false}});
      const nextP=appendSplitLog(r.plannerData,{...splitEntry,planner:r.plannerChanged,assets:r.assetsChanged});
      rescaleTrade(r.assetsDoc.allocation,key,{qty:5,price:10000});
      return [nextP,r.assetsDoc];
    })()`));
    assert.equal((await syncTradePair(samePriceMismatch,base)).server.published.length,0,`${label} 단측 분할+동일가 정정 차단`);
  }
});

async function syncAssetOnly(localPair,remotePair,basePair,setup,skipPrices=true,realLeave=false,side){
  const storage=makeStorage({
    [plannerTradeKey]:JSON.stringify(localPair[0]),
    [assetTradeKey]:JSON.stringify(localPair[1]),
    'etf-planner-data-repo':recordsRepo,
    'etf-planner-github-token':dataToken,
    'etf-planner-collection-request-token':issuesToken,
    ...(basePair?{
    ['etf-planner-sync-base:'+recordsRepo]:JSON.stringify(basePair[0]),
    ['etf-planner-assets-sync-base:'+recordsRepo]:JSON.stringify(basePair[1]),
    ['etf-planner-records-sync-base:'+recordsRepo]:JSON.stringify({planner:basePair[0],assets:basePair[1]}),
    }:{}),
  });
  const server=gitRecords(remotePair);
  const listeners=new Map();
  const ctx=vm.createContext({
    console,Date,Math,Number,String,Array,Object,JSON,Map,Set,RegExp,Error,Promise,URL,URLSearchParams,
    Response,AbortController,AbortSignal,TextEncoder,TextDecoder,btoa,atob,crypto,setTimeout,clearTimeout,
    localStorage:storage,navigator:{locks:storage.locks},fetch:server.fetch,
    addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener(){},document:{hidden:false,addEventListener(){}},
  });
  for(const file of ['ma-ladder.js','prices.js','futures-holdings.js','assets-calc.js','data-validation.js','repo-security.js','trade-storage.js',...(realLeave?['page-leave.js']:[]),'records-sync.js','linked-records.js','price-collection.js','assets-store.js']){
    vm.runInContext(loadFile(file),ctx,{filename:file});
  }
  setup?.(ctx,storage,server,(type,event)=>listeners.get(type)?.(event));
  ctx.skipPrices=skipPrices;
  await vm.runInContext('assetStore.sync(false,{skipPrices})',ctx);
  if(side){
    assert.equal(vm.runInContext('assetStore.status.state',ctx),'choose');
    await vm.runInContext(`assetStore.choose("${side}")`,ctx);
  }
  const notice=vm.runInContext('assetStore.notice',ctx);
  const {state,message,timer}=vm.runInContext('assetStore.status',ctx);
  clearTimeout(timer);
  return {server,status:{state,message},notice,recoveries:JSON.parse(storage.getItem("etf-planner-assets-recovery")||"[]")};
}

test('두 화면 동기화는 삭제 계좌의 양쪽 동일 원장 변경을 보류하고 정상 전체 취소를 보존한다',async()=>{
  const base=readPair(makeStorageSale()), [planner,assets]=base, otherKey='sell:stable:1';
  const p=planner.plans[0];
  p.fills[1]=plain(p.fills[0]);p.checked[1]=true;
  assets.allocation.trades[otherKey]=plain(assets.allocation.trades[saleKey]);
  assets.allocation.groups[0].items=[];
  const bad=plain(base), trades=bad[1].allocation.trades;
  trades[saleKey].items[0].shares--;
  trades[otherKey].items[0].shares++;
  const coupled=await syncTradePair(bad,base,undefined,bad);
  assert.equal(coupled.server.published.length,0);
  assert.match(coupled.h.nodes.syncStatus.textContent,/보유량을 함께 맞출 수 없어/);
  const local=plain(bad);
  local[1].savings={savedAt:'2026-11-13T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
  const only=await syncAssetOnly(local,bad,base);
  assert.equal(only.server.published.length,0);
  assert.equal(only.status.state,'error');
  assert.match(only.status.message,/보유량을 함께 맞출 수 없어/);
  assert.deepEqual(only.server.record(recordsFiles[1]),bad[1]);

  const cancelled=plain(base);
  delete cancelled[0].plans[0].fills[0];cancelled[0].plans[0].checked[0]=false;
  delete cancelled[1].allocation.trades[saleKey];
  const withSavings=plain(cancelled);
  withSavings[1].savings=local[1].savings;
  const allowed=await syncAssetOnly(withSavings,cancelled,base);
  assert.equal(allowed.status.state,'done');
  assert.equal(allowed.server.published.length,1);
  const saved=allowed.server.record(recordsFiles[1]);
  assert.equal(saved.allocation.trades[saleKey],undefined);
  assert.deepEqual(saved.allocation.trades[otherKey],assets.allocation.trades[otherKey]);
  assert.deepEqual(saved.allocation.groups[0].items,[]);
});

test('자산에서 지운 계좌로 체결을 반영한 분할매도 계획을 지워도 반영 기록을 남긴 채 동기화하고 다른 기기도 받는다',async()=>{
  const execution={targetId:'a',ticker:'111111',price:10000,currency:'KRW',fx:1,sourceQty:10,sourcePrice:10000,referencePrice:10000,plannedQty:10,qty:10};
  for(const shape of ['직접 매도','계좌 연결 매도']){
    const base=readPair(makeStorageSale());
    if(shape==='계좌 연결 매도'){base[0].plans[0].sellTargetId='a';base[0].plans[0].fills[0].execution=plain(execution);}
    base[1].allocation.groups[0].items=[];
    const deleted=plain(base);deleted[0].plans=[];
    const sent=await syncTradePair(deleted,base);
    assert.doesNotMatch(sent.h.nodes.syncStatus.textContent,/보류/,shape);
    assert.equal(sent.server.published.length,1,shape);
    const [planner,assets]=recordsFiles.map(sent.server.record);
    assert.equal(planner.plans.length,0,shape);
    assert.deepEqual(assets.allocation,base[1].allocation,shape);
    const received=await syncTradePair(base,base,undefined,deleted);
    assert.doesNotMatch(received.h.nodes.syncStatus.textContent,/보류/,shape);
    const [gotPlanner,gotAssets]=readPair(received.h);
    assert.equal(gotPlanner.plans.length,0,shape);
    assert.deepEqual(gotAssets.allocation.trades,base[1].allocation.trades,shape);
    assert.equal(recordsFiles.map(received.server.record)[0].plans.length,0,shape);
    // 계획이 남은 채 원본만 바뀐 쌍은 이전처럼 보류한다.
    const edited=plain(base),fill=edited[0].plans[0].fills[0];fill.qty=9;if(fill.execution)fill.execution.qty=9;
    const blocked=await syncTradePair(edited,base);
    assert.equal(blocked.server.published.length,0,shape);
    assert.match(blocked.h.nodes.syncStatus.textContent,/보류/,shape);
  }
});

test('다른 기기가 체결을 반영한 계좌 행을 지운 기록은 지우기 전 기준의 기기도 받고, 그 행의 반영을 새로 고쳤으면 보류한다',async()=>{
  const base=readPair(makeStorageSale());
  for(const shape of ['계좌 행만 삭제','계획과 계좌 행 삭제']){
    const deleted=plain(base);deleted[1].allocation.groups[0].items=[];
    if(shape==='계획과 계좌 행 삭제')deleted[0].plans=[];
    // 지운 기기의 반영 이력은 기준과 같다. 지우기 전 기준을 가진 기기가 받을 때 행 삭제와 남은 반영을 함께 받아들인다.
    const received=await syncTradePair(base,base,undefined,deleted);
    assert.doesNotMatch(received.h.nodes.syncStatus.textContent,/보류/,shape);
    const [planner,assets]=readPair(received.h);
    assert.equal(planner.plans.length,deleted[0].plans.length,shape);
    assert.deepEqual(assets.allocation.groups[0].items,[],shape);
    assert.deepEqual(assets.allocation.trades,base[1].allocation.trades,shape);
  }
});

test('다른 기기가 지운 계좌 행의 반영을 이 기기가 다른 회차로 옮기거나 고쳤으면 게시하지 않고 양쪽 기록을 그대로 둔다',async()=>{
  // 매수 10주·매도 10주가 반영돼 보유량이 0인 계좌 행. 다른 기기는 이 행을 지웠다.
  const make=storage=>makePlanHarness({realStorage:true,storage,
    plans:[makeSellPlan('stable','111111',{checked:[true,false],fills:{0:{plannedQty:10,qty:10,price:10000}}})],
    alloc:testAllocation([testAsset('a','111111',0)],{'buy:a:s1':tradeRecord('a',10,1),[saleKey]:tradeRecord('a')})});
  const base=readPair(make()),deleted=plain(base);deleted[1].allocation.groups[0].items=[];
  for(const [name,change] of [
    // 매도 회차를 취소하고 다른 회차에 같은 수량을 반영하면 증감 합계는 그대로 0이다.
    ['다른 회차로 옮김',h=>{cancelSale(h);h.ctx.recordPlanFill(h.ctx.state.plans[0],1,10);}],
    ['반영 수량 정정',h=>h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,8)],
  ]){
    const h=make(makeStorage({[plannerTradeKey]:JSON.stringify(base[0]),[assetTradeKey]:JSON.stringify(base[1])}));
    const server=gitRecords(deleted);connectRecords(h,server,base);
    change(h);
    const before=readPair(h);
    assert.notDeepEqual(before[1].allocation.trades,base[1].allocation.trades,name);
    await h.ctx.syncNow();
    assert.match(h.nodes.syncStatus.textContent,/직접 수정한 보유량을 함께 맞출 수 없어/,name);
    assert.equal(server.published.length,0,name);
    assert.deepEqual(recordsFiles.map(server.record),deleted,name);
    assert.deepEqual(readPair(h),before,name);
  }
});

test('지운 계좌 행과 계획을 이 기기에서 고친 계획과 겨뤄 충돌 창에서 저장소 기록을 고르면 동기화를 마친다',async()=>{
  for(const keep of ['keepRemote','keepLocal']){
    const phone=makeStorageSale(),pc=makeStorageSale(),base=readPair(phone);
    const deleted=plain(base);deleted[0].plans=[];deleted[1].allocation.groups[0].items=[];
    const server=gitRecords(deleted);
    connectRecords(pc,server,base);
    pc.ctx.state.plans[0].title='이 기기 수정';pc.ctx.save();
    const wait=pc.ctx.syncNow();await eventually(()=>pc.nodes.conflictDialog?.open);
    pc.nodes[keep].dispatch('click');await wait;
    assert.doesNotMatch(pc.nodes.syncStatus.textContent,/보류|맞출 수 없어/,keep);
    assert.equal(server.published.length,1,keep);
    const [planner,assets]=recordsFiles.map(server.record);
    // 공용 병합은 삭제보다 수정을 남긴다. 남은 계획의 체결과 계좌 반영은 같은 쌍이고, 지운 계좌 행은 되살리지 않는다.
    assert.equal(planner.plans.length,1,keep);
    assert.deepEqual(planner.plans[0].fills,base[0].plans[0].fills,keep);
    assert.deepEqual(assets.allocation.trades,base[1].allocation.trades,keep);
    assert.deepEqual(assets.allocation.groups[0].items,[],keep);
  }
});

test('15차 assets.html(syncAssetRecords) 진입점도 원격 불일치 쌍을 보류하고 정상 누적 분할은 게시한다',async()=>{
  const baseH=makeStorageSale(),[bp,ba]=readPair(baseH);
  // 1) 원격에 수량 불일치(10/5)가 이미 있을 때 assets.html에서 무관한 savings만 수정해도 assertPaired로 보류
  const badAssets=plain(ba);badAssets.allocation.trades[saleKey].qty=5;badAssets.allocation.trades[saleKey].items[0].shares=-5;
  const localEdited=plain(badAssets);localEdited.savings={savedAt:'2026-11-12T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
  const blocked=await syncAssetOnly([bp,localEdited],[bp,badAssets],[bp,badAssets]);
  assert.equal(blocked.server.published.length,0);
  assert.equal(blocked.status.state,'error');
  assert.match(blocked.status.message,/수량 또는 금액이 달라 동기화를 보류/);

  // 2) 원격에 정상 누적 통합 분할(14/7)이 있을 때는 assets.html 무관 수정이 정상 게시된다
  const gh=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111')],alloc:testAllocation([
    {...testAsset('a','111111',9),tradeTicker:'069500'},testAsset('b','111111'),
  ])});
  gh.ctx.recordPlanGroupFill(gh.ctx.state.plans[0],0,new Map([['a',4],['b',3]]));
  const gBase=readPair(gh);gBase[1].allocation.trades[saleKey].at='2026-11-01T00:00:00Z';
  vm.runInContext(loadFile('split-adjust.js'),gh.ctx,{filename:'split-adjust.js'});
  gh.ctx.gBase=gBase;
  const [gp,ga]=plain(runTrade(gh,`(()=>{
    let [p,a]=gBase;
    for(const [i,ticker] of ['069500','111111'].entries()){
      const entry={ticker,from:1,to:2,exDate:'2026-11-1'+i,id:'gs-'+i,appliedAt:'2026-11-1'+i+'T00:00:00Z'};
      const r=applySplit(p,a,splitPreview(p,a,entry),{groups:{allocation:false,trades:false}});
      p=appendSplitLog(r.plannerData,{...entry,planner:r.plannerChanged,assets:r.assetsChanged});a=r.assetsDoc;
    }
    return [p,a];
  })()`));
  const gaEdited=plain(ga);gaEdited.savings={savedAt:'2026-11-12T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
  const allowed=await syncAssetOnly([gp,gaEdited],[gp,ga],[gp,ga]);
  assert.equal(allowed.server.published.length,1);
  assert.equal(allowed.status.state,'done');
});

test('16차 금액 행 통합 매도의 누적·순차·역분할·부분 선택은 index.html·assets.html 양쪽에서 게시하고 불일치는 차단한다',async()=>{
  async function syncAssetOnly(localPair,remotePair,basePair){
    const storage=makeStorage({
      [plannerTradeKey]:JSON.stringify(localPair[0]),
      [assetTradeKey]:JSON.stringify(localPair[1]),
      'etf-planner-data-repo':recordsRepo,
      'etf-planner-github-token':dataToken,
      'etf-planner-collection-request-token':issuesToken,
      ['etf-planner-sync-base:'+recordsRepo]:JSON.stringify(basePair[0]),
      ['etf-planner-assets-sync-base:'+recordsRepo]:JSON.stringify(basePair[1]),
      ['etf-planner-records-sync-base:'+recordsRepo]:JSON.stringify({planner:basePair[0],assets:basePair[1]}),
    });
    const server=gitRecords(remotePair);
    const ctx=vm.createContext({
      console,Date,Math,Number,String,Array,Object,JSON,Map,Set,RegExp,Error,Promise,URL,URLSearchParams,
      Response,AbortController,AbortSignal,TextEncoder,TextDecoder,btoa,atob,crypto,setTimeout,clearTimeout,
      localStorage:storage,navigator:{locks:storage.locks},fetch:server.fetch,
      addEventListener(){},removeEventListener(){},document:{hidden:false},
    });
    for(const file of ['ma-ladder.js','prices.js','assets-calc.js','data-validation.js','repo-security.js','trade-storage.js','records-sync.js','linked-records.js','price-collection.js','assets-store.js']){
      vm.runInContext(loadFile(file),ctx,{filename:file});
    }
    await vm.runInContext('assetStore.sync(false,{skipPrices:true})',ctx);
    return {server,status:plain(vm.runInContext('assetStore.status',ctx))};
  }
  const h=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111')],alloc:testAllocation([
    {...testAsset('a','111111',9),tradeTicker:'069500'},
    {id:'b',name:'금액종목',ticker:'111111',amount:30,base:10000},
  ])});
  h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',4],['b',3]]));
  const newBase=readPair(h);
  newBase[1].allocation.trades[saleKey].at='2026-11-01T00:00:00Z';
  assert.equal(newBase[1].allocation.trades[saleKey].items[1].qty,3);
  const oldAmount=newBase[1].allocation.trades[saleKey].items[1].amount;
  const legacyBase=plain(newBase);delete legacyBase[1].allocation.trades[saleKey].items[1].qty;
  vm.runInContext(loadFile('split-adjust.js'),h.ctx,{filename:'split-adjust.js'});
  const pOnly={allocation:false,trades:false},aOnly={plans:false,rebuy:false};
  const applySteps=(base,steps)=>{
    h.ctx.splitFixture={base,steps};
    return plain(runTrade(h,`(()=>{
      let [p,a]=splitFixture.base;
      for(const [idx,[ticker,from,to,groups,trades]] of splitFixture.steps.entries()){
        const exDate='2026-11-1'+idx;
        const entry={ticker,from,to,exDate,id:'amt-'+idx,appliedAt:exDate+'T00:00:00Z'};
        const r=applySplit(p,a,splitPreview(p,a,entry),{groups,trades});
        p=appendSplitLog(r.plannerData,{...entry,planner:r.plannerChanged,assets:r.assetsChanged,plannerTrades:r.plannerTrades,assetsTrades:r.assetsTrades});a=r.assetsDoc;
      }
      return [p,a];
    })()`));
  };
  for(const [kind,base] of [['새 row.qty 기록',newBase],['옛 금액 행 기록',legacyBase]]){
    const cases=[
      ['양쪽 동시 1회',[['111111',1,2,{},{}]],10,10],
      ['자산 단독 2회',[['111111',1,2,aOnly,{}],['111111',1,2,aOnly,{}]],7,16],
      ['플래너 먼저 → 자산 나중',[['111111',1,2,pOnly,{}],['111111',1,2,aOnly,{}]],10,10],
      ['자산 먼저 → 플래너 나중',[['111111',1,2,aOnly,{}],['111111',1,2,pOnly,{}]],10,10],
      ['자산 역분할 3:1 × 2',[['111111',3,1,aOnly,{}],['111111',3,1,aOnly,{}]],7,4.333333],
      ['부분 선택 체결 제외',[['111111',1,2,{},{[saleKey]:false}]],7,7],
    ];
    for(const [label,steps,expExec,expRec] of cases){
      const pair=applySteps(base,steps);
      assert.ok(Math.abs(pair[0].plans[0].fills[0].execution.qty-expExec)<1e-6,`${kind} ${label}`);
      assert.ok(Math.abs(pair[1].allocation.trades[saleKey].qty-expRec)<1e-6,`${kind} ${label}`);
      assert.equal(pair[1].allocation.trades[saleKey].items[1].amount,oldAmount,`${kind} ${label} 금액 불변`);
      assert.equal((await syncTradePair(pair,base)).server.published.length,1,`${kind} ${label} index 게시`);
      const edited=plain(pair[1]);edited.savings={savedAt:'2026-11-20T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
      assert.equal((await syncAssetOnly([pair[0],edited],pair,pair)).server.published.length,1,`${kind} ${label} assets 게시`);
      const bad=plain(pair);bad[1].allocation.trades[saleKey].qty=13;
      assert.equal((await syncTradePair(bad,base)).server.published.length,0,`${kind} ${label} index 불일치 차단`);
      if(label==='자산 단독 2회'){
        bad[1].allocation.trades[saleKey].qty=16.000001;
        assert.equal((await syncTradePair(bad,base)).server.published.length,0,`${kind} 최소 수량 단위 변조 차단`);
        bad[1].allocation.trades[saleKey].qty=13;
      }
      const badEdited=plain(bad[1]);badEdited.savings={savedAt:'2026-11-20T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
      assert.equal((await syncAssetOnly([bad[0],badEdited],bad,bad)).server.published.length,0,`${kind} ${label} assets 불일치 차단`);
    }
  }
});

test('16차 누적 단측 분할에서 정상 부분 선택은 허용하고 구형 탭·이전 체결값 혼입은 모든 체결 종류·양방향에서 차단한다',async()=>{
  const at='2026-11-01T00:00:00Z';
  const otherPlan=makeSellPlan('other','111111',{holdings:[{shares:100}]});
  const otherAsset=testAsset('other-asset','111111',100);
  const fixtures=[
    ['일반 매도','sell:p1:0',
      {futures:{levels:[]},plans:[otherPlan,makeSellPlan('p1','111111',{holdings:[{shares:20}],checked:[true,false],fills:{0:{plannedQty:5,qty:5,price:10000}}})]},
      testAllocation([otherAsset,testAsset('t1','111111',10)],{'sell:p1:0':{label:'매도 1회',at,qty:5,price:10000,value:null,items:[{id:'t1',shares:-5}]}})],
    ['단일 추종 ETF 매도','sell:p2:0',
      {futures:{levels:[]},plans:[otherPlan,makeSellPlan('p2','999999',{sellTargetId:'t1',holdings:[{shares:10}],checked:[true,false],fills:{0:{plannedQty:5,qty:5,price:20000,execution:{targetId:'t1',ticker:'111111',price:10000,currency:'KRW',fx:1,sourceQty:5,sourcePrice:20000,referencePrice:20000,plannedQty:5,qty:5}}}})]},
      testAllocation([otherAsset,{...testAsset('t1','999999',10),tradeTicker:'111111'}],{'sell:p2:0':{label:'추종 매도 1회',at,qty:5,price:10000,value:5,items:[{id:'t1',shares:-5}]}})],
    ['손절','cut:r1:0',
      {futures:{levels:[]},plans:[otherPlan],rebuy:{items:[{id:'r1',name:'재매수',ticker:'111111',lowPrice:9000,shares:20,cuts:[{shares:5,plannedShares:5,price:10000}],stages:[{name:'25일선',price:8500,buys:[]}]}]}},
      testAllocation([otherAsset,testAsset('t1','111111',10)],{'cut:r1:0':{label:'손절 1회',at,qty:5,price:10000,value:null,items:[{id:'t1',shares:-5}]}})],
    ['재매수 현대 buys','rebuy:r1:25일선:0',
      {futures:{levels:[]},plans:[otherPlan],rebuy:{items:[{id:'r1',name:'재매수',ticker:'111111',lowPrice:9000,shares:20,cuts:[],stages:[{name:'25일선',price:8500,buys:[{shares:5,plannedShares:5,price:10000}]}]}]}},
      testAllocation([otherAsset,testAsset('t1','111111',30)],{'rebuy:r1:25일선:0':{label:'재매수 1차',at,qty:5,price:10000,value:null,items:[{id:'t1',shares:5}]}})],
    ['재매수 옛 stage.done','rebuy:r1:25일선:0',
      {futures:{levels:[]},plans:[otherPlan],rebuy:{items:[{id:'r1',name:'재매수',ticker:'111111',lowPrice:9000,shares:20,cuts:[],stages:[{name:'25일선',price:8500,done:true,shares:5,plannedShares:5,execPrice:10000}]}]}},
      testAllocation([otherAsset,testAsset('t1','111111',30)],{'rebuy:r1:25일선:0':{label:'재매수 옛 체결',at,qty:5,price:10000,value:null,items:[{id:'t1',shares:5}]}})],
  ];
  const runner=makeStorageSale();
  vm.runInContext(loadFile('split-adjust.js'),runner.ctx,{filename:'split-adjust.js'});
  const pOnly={allocation:false,trades:false},aOnly={plans:false,rebuy:false};
  for(const [label,key,planner,alloc] of fixtures){
    const base=[planner,{version:1,allocation:alloc}];
    for(const [dir,groups] of [['planner',pOnly],['assets',aOnly]]){
      runner.ctx.fx={base,key,groups};
      // (1) 두 분할 모두 대상 체결 포함(20주@2500원) → 2회 분할 결과는 게시, 1회 분할 구형 값(10주@5000원) 혼입은 차단
      const both=plain(runTrade(runner,`(()=>{
        let [p,a]=fx.base;
        const e1={id:'s1',ticker:'111111',from:1,to:2,exDate:'2026-11-10',appliedAt:'2026-11-10T00:00:00Z'};
        const r1=applySplit(p,a,splitPreview(p,a,e1),{groups:fx.groups});
        const p1=appendSplitLog(r1.plannerData,{...e1,planner:r1.plannerChanged,assets:r1.assetsChanged,plannerTrades:r1.plannerTrades,assetsTrades:r1.assetsTrades});
        const a1=r1.assetsDoc;
        const e2={id:'s2',ticker:'111111',from:1,to:2,exDate:'2026-11-11',appliedAt:'2026-11-11T00:00:00Z'};
        const r2=applySplit(p1,a1,splitPreview(p1,a1,e2),{groups:fx.groups});
        const p2=appendSplitLog(r2.plannerData,{...e2,planner:r2.plannerChanged,assets:r2.assetsChanged,plannerTrades:r2.plannerTrades,assetsTrades:r2.assetsTrades});
        const a2=r2.assetsDoc;
        const legacyP2=JSON.parse(JSON.stringify(p2));
        for(const s of legacyP2.splitLog){delete s.plannerTrades;delete s.assetsTrades;}
        return {full:[p2,a2],stale:fx.groups.plans===false?[p2,a1]:[{...p1,splitLog:p2.splitLog},a2],legacyFull:[legacyP2,a2],legacyStale:fx.groups.plans===false?[legacyP2,a1]:[{...p1,splitLog:legacyP2.splitLog},a2]};
      })()`));
      assert.equal((await syncTradePair(both.full,base)).server.published.length,1,`${label}/${dir} 2회 정상 게시`);
      assert.equal((await syncTradePair(both.stale,base)).server.published.length,0,`${label}/${dir} 이전 1회 체결값(10@5000) 혼입 차단`);
      assert.equal((await syncTradePair(both.legacyFull,base)).server.published.length,1,`${label}/${dir} 옛 splitLog 2회 정상 게시`);
      // 옛 splitLog는 동기화 원격(remote=legacyFull)에 이미 2회 분할이 반영된 상태에서의 구형 탭 1회값 혼입을 차단한다.
      assert.equal((await syncTradePair(both.legacyStale,both.legacyFull)).server.published.length,0,`${label}/${dir} 옛 splitLog 원격 2회 뒤 구형 1회 혼입(10@5000) 차단`);

      // (2) 정상 부분 선택: s1에서 해당 체결 제외, s2에서 포함 → 1회 결과(10주@5000원) 게시, 2회 값(20주@2500원) 차단
      const partial=plain(runTrade(runner,`(()=>{
        let [p,a]=fx.base;
        const e1={id:'ps1',ticker:'111111',from:1,to:2,exDate:'2026-11-10',appliedAt:'2026-11-10T00:00:00Z'};
        const r1=applySplit(p,a,splitPreview(p,a,e1),{groups:fx.groups,trades:{[fx.key]:false}});
        const p1=appendSplitLog(r1.plannerData,{...e1,planner:r1.plannerChanged,assets:r1.assetsChanged,plannerTrades:r1.plannerTrades,assetsTrades:r1.assetsTrades});
        const a1=r1.assetsDoc;
        const e2={id:'ps2',ticker:'111111',from:1,to:2,exDate:'2026-11-11',appliedAt:'2026-11-11T00:00:00Z'};
        const r2=applySplit(p1,a1,splitPreview(p1,a1,e2),{groups:fx.groups});
        const p2=appendSplitLog(r2.plannerData,{...e2,planner:r2.plannerChanged,assets:r2.assetsChanged,plannerTrades:r2.plannerTrades,assetsTrades:r2.assetsTrades});
        const a2=r2.assetsDoc;
        return [p2,a2];
      })()`));
      const partialOver=dir==='assets'?[partial[0],both.full[1]]:[{...both.full[0],splitLog:partial[0].splitLog},partial[1]];
      assert.equal((await syncTradePair(partial,base)).server.published.length,1,`${label}/${dir} 정상 부분 선택(10@5000) 게시`);
      assert.equal((await syncTradePair(partialOver,base)).server.published.length,0,`${label}/${dir} 제외 이력에 2회 값(20@2500) 차단`);
    }
  }
});

test('17차 옛 splitLog·혼합 이력의 정상 부분 선택은 허용하고 base·remote 근거로 구형 혼입·과잉 값을 차단한다',async()=>{
  const at='2026-11-01T00:00:00Z';
  const otherPlan=makeSellPlan('other','111111',{holdings:[{shares:100}]});
  const otherAsset=testAsset('other-asset','111111',100);
  const fixtures=[
    ['일반 매도','sell:p1:0',
      {futures:{levels:[]},plans:[otherPlan,makeSellPlan('p1','111111',{holdings:[{shares:20}],checked:[true,false],fills:{0:{plannedQty:5,qty:5,price:10000}}})]},
      testAllocation([otherAsset,testAsset('t1','111111',10)],{'sell:p1:0':{label:'매도 1회',at,qty:5,price:10000,value:null,items:[{id:'t1',shares:-5}]}})],
    ['단일 추종 ETF 매도','sell:p2:0',
      {futures:{levels:[]},plans:[otherPlan,makeSellPlan('p2','999999',{sellTargetId:'t1',holdings:[{shares:10}],checked:[true,false],fills:{0:{plannedQty:5,qty:5,price:20000,execution:{targetId:'t1',ticker:'111111',price:10000,currency:'KRW',fx:1,sourceQty:5,sourcePrice:20000,referencePrice:20000,plannedQty:5,qty:5}}}})]},
      testAllocation([otherAsset,{...testAsset('t1','999999',10),tradeTicker:'111111'}],{'sell:p2:0':{label:'추종 매도 1회',at,qty:5,price:10000,value:5,items:[{id:'t1',shares:-5}]}})],
    ['손절','cut:r1:0',
      {futures:{levels:[]},plans:[otherPlan],rebuy:{items:[{id:'r1',name:'재매수',ticker:'111111',lowPrice:9000,shares:20,cuts:[{shares:5,plannedShares:5,price:10000}],stages:[{name:'25일선',price:8500,buys:[]}]}]}},
      testAllocation([otherAsset,testAsset('t1','111111',10)],{'cut:r1:0':{label:'손절 1회',at,qty:5,price:10000,value:null,items:[{id:'t1',shares:-5}]}})],
    ['재매수 현대 buys','rebuy:r1:25일선:0',
      {futures:{levels:[]},plans:[otherPlan],rebuy:{items:[{id:'r1',name:'재매수',ticker:'111111',lowPrice:9000,shares:20,cuts:[],stages:[{name:'25일선',price:8500,buys:[{shares:5,plannedShares:5,price:10000}]}]}]}},
      testAllocation([otherAsset,testAsset('t1','111111',30)],{'rebuy:r1:25일선:0':{label:'재매수 1차',at,qty:5,price:10000,value:null,items:[{id:'t1',shares:5}]}})],
    ['재매수 옛 stage.done','rebuy:r1:25일선:0',
      {futures:{levels:[]},plans:[otherPlan],rebuy:{items:[{id:'r1',name:'재매수',ticker:'111111',lowPrice:9000,shares:20,cuts:[],stages:[{name:'25일선',price:8500,done:true,shares:5,plannedShares:5,execPrice:10000}]}]}},
      testAllocation([otherAsset,testAsset('t1','111111',30)],{'rebuy:r1:25일선:0':{label:'재매수 옛 체결',at,qty:5,price:10000,value:null,items:[{id:'t1',shares:5}]}})],
    ['통합 매도','sell:gp:0',
      {futures:{levels:[]},plans:[otherPlan,makeSellPlan('gp','069500',{holdings:[{shares:20}],checked:[true,false],fills:{0:{plannedQty:8,qty:8,price:10000,execution:{group:true,sourcePrice:10000,plannedQty:10,qty:8,rows:[{targetId:'t1',ticker:'111111',price:10000,qty:5,plannedQty:5},{targetId:'t2',ticker:'069500',price:10000,qty:3,plannedQty:5}]}}}})]},
      testAllocation([otherAsset,testAsset('t1','111111',10),testAsset('t2','069500',10)],{'sell:gp:0':{label:'통합 매도',at,qty:8,price:null,value:8,items:[{id:'t1',shares:-5},{id:'t2',shares:-3}]}})],
  ];
  const runner=makeStorageSale();
  vm.runInContext(loadFile('split-adjust.js'),runner.ctx,{filename:'split-adjust.js'});
  const pOnly={allocation:false,trades:false},aOnly={plans:false,rebuy:false};
  for(const [label,key,planner,alloc] of fixtures){
    const base=[planner,{version:1,allocation:alloc}];
    for(const [dir,groups] of [['planner',pOnly],['assets',aOnly]]){
      for(const mixed of [false,true]){
        runner.ctx.fx={base,key,groups,mixed};
        const out=plain(runTrade(runner,`(()=>{
          const [p0,a0]=fx.base;
          const e1={id:'ls1',ticker:'111111',from:1,to:2,exDate:'2026-11-10',appliedAt:'2026-11-10T00:00:00Z'};
          const r1=applySplit(p0,a0,splitPreview(p0,a0,e1),{groups:fx.groups,trades:{[fx.key]:false}});
          const p1=appendSplitLog(r1.plannerData,{...e1,planner:r1.plannerChanged,assets:r1.assetsChanged});
          const a1=r1.assetsDoc;
          const e2={id:'ls2',ticker:'111111',from:1,to:2,exDate:'2026-11-11',appliedAt:'2026-11-11T00:00:00Z'};
          const r2=applySplit(p1,a1,splitPreview(p1,a1,e2),{groups:fx.groups});
          const p2=appendSplitLog(r2.plannerData,{...e2,planner:r2.plannerChanged,assets:r2.assetsChanged,...(fx.mixed?{plannerTrades:r2.plannerTrades,assetsTrades:r2.assetsTrades}:{})});
          const a2=r2.assetsDoc;
          // 2회 모두 포함 버전도 함께 생성(base가 s1 제외를 증명하면 2회 과잉값은 차단되어야 함)
          const r1i=applySplit(p0,a0,splitPreview(p0,a0,e1),{groups:fx.groups});
          const p1i=appendSplitLog(r1i.plannerData,{...e1,planner:r1i.plannerChanged,assets:r1i.assetsChanged});
          const r2i=applySplit(p1i,r1i.assetsDoc,splitPreview(p1i,r1i.assetsDoc,e2),{groups:fx.groups});
          const p2i=appendSplitLog(r2i.plannerData,{...e2,planner:r2i.plannerChanged,assets:r2i.assetsChanged,...(fx.mixed?{plannerTrades:r2i.plannerTrades,assetsTrades:r2i.assetsTrades}:{})});
          return {afterExcl:[p1,a1],partial:[p2,a2],full:[p2i,r2i.assetsDoc]};
        })()`));
        const tag=`${label}/${dir}/${mixed?'혼합':'옛'}`;
        // s1 제외 후 s2 포함 정상 부분 선택 → 최초 base·s1 이후 base 모두 게시 허용
        assert.equal((await syncTradePair(out.partial,base)).server.published.length,1,`${tag} 부분 선택 게시`);
        assert.equal((await syncTradePair(out.partial,out.afterExcl)).server.published.length,1,`${tag} s1제외 base 뒤 부분 선택 게시`);
        // s1이 base에서 제외로 확정됐으므로 2회 적용값은 차단
        assert.equal((await syncTradePair(out.full,out.afterExcl)).server.published.length,0,`${tag} s1제외 base 뒤 2회 과잉값 차단`);
        // 반대로 원격이 이미 2회 적용 상태(out.full)일 때 1회값(out.partial)으로 되돌리는 혼입은 차단
        assert.equal((await syncTradePair(out.partial,out.full)).server.published.length,0,`${tag} 원격 2회 뒤 구형 1회 혼입 차단`);
      }
    }
  }
});

test('17차 공통·역순 분할(3:1과 1:3)의 단계별 반올림 오차는 보존해 허용하고 경계 초과 변조는 차단한다',async()=>{
  const at='2026-11-01T00:00:00Z';
  const runner=makeStorageSale();
  vm.runInContext(loadFile('split-adjust.js'),runner.ctx,{filename:'split-adjust.js'});
  const pOnly={allocation:false,trades:false},aOnly={plans:false,rebuy:false};
  const makeBase=()=>[
    {futures:{levels:[]},plans:[makeSellPlan('g','111111',{holdings:[{shares:10}],checked:[true,false],fills:{0:{plannedQty:1,qty:1,price:10000}}})]},
    {version:1,allocation:testAllocation([testAsset('t1','111111',10)],{'sell:g:0':{label:'매도 1회',at,qty:1,price:10000,value:null,items:[{id:'t1',shares:-1}]}})},
  ];
  for(const scoped of [true,false]){
    const tag=scoped?'새이력':'옛이력';
    const base=makeBase();
    const runSeq=steps=>{
      runner.ctx.fx={base,steps,scoped};
      return plain(runTrade(runner,`(()=>{
        let [p,a]=fx.base;
        for(const [i,[from,to,groups]] of fx.steps.entries()){
          const e={id:'r'+i,ticker:'111111',from,to,exDate:'2026-11-1'+i,appliedAt:'2026-11-1'+i+'T00:00:00Z'};
          const r=applySplit(p,a,splitPreview(p,a,e),{groups});
          p=appendSplitLog(r.plannerData,{...e,planner:r.plannerChanged,assets:r.assetsChanged,...(fx.scoped?{plannerTrades:r.plannerTrades,assetsTrades:r.assetsTrades}:{})});
          a=r.assetsDoc;
        }
        return [p,a];
      })()`));
    };
    // 재현 A: 플래너 3:1 → 양쪽 1:3 (0.999999@10000 vs 3@3333.3333)
    const rA=runSeq([[3,1,pOnly],[1,3,{}]]);
    assert.equal(rA[0].plans[0].fills[0].qty,0.999999);
    assert.equal(rA[1].allocation.trades['sell:g:0'].price,3333.3333);
    assert.equal((await syncTradePair(rA,base)).server.published.length,1,`재현 A ${tag} 허용`);
    for(const badQty of [1,1.000002,0.999998]){
      const bad=plain(rA);bad[0].plans[0].fills[0].qty=badQty;
      assert.equal((await syncTradePair(bad,base)).server.published.length,0,`재현 A ${tag} 수량 변조(${badQty}) 차단`);
    }
    for(const badPrice of [3333.3334,10000]){
      const bad=plain(rA);bad[1].allocation.trades['sell:g:0'].price=badPrice;
      assert.equal((await syncTradePair(bad,base)).server.published.length,0,`재현 A ${tag} 가격 변조(${badPrice}) 차단`);
    }
    // 재현 B: 자산 3:1 → 양쪽 1:3 (3@3333.3333 vs 0.999999@10000)
    const rB=runSeq([[3,1,aOnly],[1,3,{}]]);
    assert.equal((await syncTradePair(rB,base)).server.published.length,1,`재현 B ${tag} 허용`);
    // 재현 C: 플래너 3:1→1:3, 자산 1:3→3:1 (0.999999@10000 vs 1@9999.9999)
    const rC=runSeq([[3,1,pOnly],[1,3,pOnly],[1,3,aOnly],[3,1,aOnly]]);
    assert.equal(rC[0].plans[0].fills[0].qty,0.999999);
    assert.equal(rC[1].allocation.trades['sell:g:0'].price,9999.9999);
    assert.equal((await syncTradePair(rC,base)).server.published.length,1,`재현 C ${tag} 허용`);
    const badC=plain(rC);badC[0].plans[0].fills[0].qty=1.000002;
    assert.equal((await syncTradePair(badC,base)).server.published.length,0,`재현 C ${tag} 경계 초과 차단`);
  }
  // 통합 매도 다중 종목에서의 공통·역분할 반올림 보존
  const gBase=[
    {futures:{levels:[]},plans:[makeSellPlan('gp','069500',{holdings:[{shares:10}],checked:[true,false],fills:{0:{plannedQty:4,qty:4,price:10000,execution:{group:true,sourcePrice:10000,plannedQty:5,qty:4,rows:[{targetId:'t1',ticker:'111111',price:10000,qty:1,plannedQty:2},{targetId:'t2',ticker:'069500',price:10000,qty:3,plannedQty:3}]}}}})]},
    {version:1,allocation:testAllocation([testAsset('t1','111111',10),testAsset('t2','069500',10)],{'sell:gp:0':{label:'통합 매도',at,qty:4,price:null,value:4,items:[{id:'t1',shares:-1},{id:'t2',shares:-3}]}})},
  ];
  runner.ctx.fx={base:gBase,steps:[[3,1,pOnly],[1,3,{}]],scoped:true};
  const rG=plain(runTrade(runner,`(()=>{
    let [p,a]=fx.base;
    for(const [i,[from,to,groups]] of fx.steps.entries()){
      const e={id:'rg'+i,ticker:'111111',from,to,exDate:'2026-11-1'+i,appliedAt:'2026-11-1'+i+'T00:00:00Z'};
      const r=applySplit(p,a,splitPreview(p,a,e),{groups});
      p=appendSplitLog(r.plannerData,{...e,planner:r.plannerChanged,assets:r.assetsChanged,plannerTrades:r.plannerTrades,assetsTrades:r.assetsTrades});
      a=r.assetsDoc;
    }
    return [p,a];
  })()`));
  assert.equal((await syncTradePair(rG,gBase)).server.published.length,1,'통합 매도 재현 A 허용');
  const badG=plain(rG);badG[1].allocation.trades['sell:gp:0'].qty=6.001;
  assert.equal((await syncTradePair(badG,gBase)).server.published.length,0,'통합 매도 재현 A 변조 차단');
});

// 18차: 서로 다른 단측 분할의 공통 원본은 단계별 반올림 역상(중간 격자)으로 찾는다.
const splitAt='2026-11-01T00:00:00Z';
const splitPOnly={allocation:false,trades:false},splitAOnly={plans:false,rebuy:false};
// 분할 대상 종목 111111의 체결 종류별 원본·반영과 양쪽 수량·가격 경로
function splitFixtures(q,price){
  const alloc=(key,label,sign,extra={})=>testAllocation([{...testAsset('t1',extra.assetTicker||'111111',50),...(extra.assetTicker?{tradeTicker:'111111'}:{})}],
    {[key]:{label,at:splitAt,qty:q,price,value:extra.value??null,items:[{id:'t1',shares:sign*q}]}});
  const rebuyItem=extra=>({futures:{levels:[]},plans:[],rebuy:{items:[{id:'r1',name:'재매수',ticker:'111111',lowPrice:9000,shares:20,cuts:[],stages:[{name:'25일선',price:8500,buys:[]}],...extra}]}});
  return [
    ['일반 매도','sell:p1:0',
      {futures:{levels:[]},plans:[makeSellPlan('p1','111111',{holdings:[{shares:20}],checked:[true,false],fills:{0:{plannedQty:q,qty:q,price}}})]},
      alloc('sell:p1:0','매도 1회',-1),p=>p.plans[0].fills[0],['qty','price']],
    ['단일 추종 ETF 매도','sell:p2:0',
      {futures:{levels:[]},plans:[makeSellPlan('p2','999999',{sellTargetId:'t1',holdings:[{shares:20}],checked:[true,false],fills:{0:{plannedQty:q,qty:q,price:20000,execution:{targetId:'t1',ticker:'111111',price,currency:'KRW',fx:1,sourceQty:q,sourcePrice:20000,referencePrice:20000,plannedQty:q,qty:q}}}})]},
      alloc('sell:p2:0','추종 매도 1회',-1,{assetTicker:'999999',value:q}),p=>p.plans[0].fills[0].execution,['qty','price']],
    ['손절','cut:r1:0',rebuyItem({cuts:[{shares:q,plannedShares:q,price}]}),
      alloc('cut:r1:0','손절 1회',-1),p=>p.rebuy.items[0].cuts[0],['shares','price']],
    ['재매수 현대 buys','rebuy:r1:25일선:0',rebuyItem({stages:[{name:'25일선',price:8500,buys:[{shares:q,plannedShares:q,price}]}]}),
      alloc('rebuy:r1:25일선:0','재매수 1차',1),p=>p.rebuy.items[0].stages[0].buys[0],['shares','price']],
    ['재매수 옛 stage.done','rebuy:r1:25일선:0',rebuyItem({stages:[{name:'25일선',price:8500,done:true,shares:q,plannedShares:q,execPrice:price}]}),
      alloc('rebuy:r1:25일선:0','재매수 옛 체결',1),p=>p.rebuy.items[0].stages[0],['shares','execPrice']],
  ];
}
function splitRunner(){
  const runner=makeStorageSale();
  for(const file of ['split-adjust.js','records-sync.js','linked-records.js'])vm.runInContext(loadFile(file),runner.ctx,{filename:file});
  return runner;
}
// 실제 splitPreview·applySplit·appendSplitLog로 분할을 차례로 적용한다(scoped=false면 옛 이력).
function applySplitSeq(runner,base,steps,scoped,prefix='q'){
  runner.ctx.fx={base,steps,scoped,prefix};
  return plain(runTrade(runner,`(()=>{
    let [p,a]=fx.base;
    for(const [i,[from,to,groups,ticker='111111']] of fx.steps.entries()){
      const day=String(10+i).padStart(2,'0');
      const e={id:fx.prefix+i,ticker,from,to,exDate:'2026-11-'+day,appliedAt:'2026-11-'+day+'T00:00:00Z'};
      const r=applySplit(p,a,splitPreview(p,a,e),{groups});
      p=appendSplitLog(r.plannerData,{...e,planner:r.plannerChanged,assets:r.assetsChanged,...(fx.scoped?{plannerTrades:r.plannerTrades,assetsTrades:r.assetsTrades}:{})});
      a=r.assetsDoc;
    }
    return [p,a];
  })()`));
}
const splitValues=(pair,key,pick,[qtyField,priceField])=>{
  const p=pick(pair[0]),a=pair[1].allocation.trades[key];
  return {pQty:p[qtyField],pPrice:p[priceField],aQty:a.qty,aPrice:a.price};
};

test('18차 서로 다른 단측 분할(플래너 2:1→2:3, 자산 5:3→5:3)의 실제 원본은 모든 체결 종류에서 게시하고 경계 변조는 차단한다',async()=>{
  const runner=splitRunner();
  const pSteps=[[2,1,splitPOnly],[2,3,splitPOnly]],aSteps=[[5,3,splitAOnly],[5,3,splitAOnly]];
  for(const [label,key,planner,alloc,pick,fields] of splitFixtures(0.333333,10000)){
    const base=[planner,{version:1,allocation:alloc}];
    for(const scoped of [true,false])for(const [order,steps] of [['정순',[...pSteps,...aSteps]],['역순',[...aSteps,...pSteps]]]){
      const tag=`${label}/${scoped?'새이력':'옛이력'}/${order}`;
      const pair=applySplitSeq(runner,base,steps,scoped);
      assert.deepEqual(splitValues(pair,key,pick,fields),{pQty:0.249999,pPrice:13333.3333,aQty:0.12,aPrice:27777.7778},`${tag} 재현 값`);
      assert.equal((await syncTradePair(pair,base)).server.published.length,1,`${tag} 정상 원본 0.333333 게시`);
      if(label!=='일반 매도')continue;
      const [qtyField,priceField]=fields;
      const tampers=[
        ['P 수량',bad=>v=>pick(bad[0])[qtyField]=v,[0.25,0.249998]],
        ['A 수량',bad=>v=>bad[1].allocation.trades[key].qty=v,[0.120001]],
        ['P 가격',bad=>v=>pick(bad[0])[priceField]=v,[13333.3332]],
        ['A 가격',bad=>v=>bad[1].allocation.trades[key].price=v,[27777.7779]],
      ];
      for(const [what,setter,values]of tampers)for(const v of values){
        const bad=plain(pair);setter(bad)(v);
        assert.equal((await syncTradePair(bad,base)).server.published.length,0,`${tag} ${what} 변조(${v}) 차단`);
      }
    }
  }
  // 대조: 1주에 공통 3:1을 먼저 적용한 경우도 계속 게시한다.
  const [,ctlKey,ctlPlanner,ctlAlloc]=splitFixtures(1,10000)[0];
  const ctlBase=[ctlPlanner,{version:1,allocation:ctlAlloc}];
  for(const scoped of [true,false]){
    const pair=applySplitSeq(runner,ctlBase,[[3,1,{}],...pSteps,...aSteps],scoped);
    assert.notEqual(pair[0].plans[0].fills[0].qty,pair[1].allocation.trades[ctlKey].qty);
    assert.equal((await syncTradePair(pair,ctlBase)).server.published.length,1,`대조 공통 3:1 먼저 ${scoped?'새이력':'옛이력'} 게시`);
  }
});

test('18차 단계별 반올림의 동점 경계(…5)를 지나는 정상 분할은 게시한다',async()=>{
  const runner=splitRunner();
  const cases=[
    [4.505645,[[5,3,splitAOnly],[2,3,{}]],{pQty:6.758468,pPrice:6666.6667,aQty:4.055081,aPrice:11111.1111}],
    [2.735746,[[2,1,{}],[2,3,splitPOnly],[3,2,splitAOnly]],null],
  ];
  for(const [q,steps,expected] of cases){
    const [,key,planner,alloc,pick,fields]=splitFixtures(q,10000)[0];
    const base=[planner,{version:1,allocation:alloc}];
    for(const scoped of [true,false]){
      const pair=applySplitSeq(runner,base,steps,scoped);
      if(expected)assert.deepEqual(splitValues(pair,key,pick,fields),expected);
      assert.notEqual(pair[0].plans[0].fills[0].qty,pair[1].allocation.trades[key].qty);
      assert.equal((await syncTradePair(pair,base)).server.published.length,1,`${q} ${scoped?'새이력':'옛이력'} 동점 경계 게시`);
    }
  }
});

test('18차 시드 고정 무작위 분할 조합의 정상 반올림 결과는 모두 게시한다',async()=>{
  const runner=splitRunner();
  let seed=0x18c0ffee;
  const rand=()=>((seed=(Math.imul(seed,1103515245)+12345)>>>0)/2**32);
  const pickOne=list=>list[Math.floor(rand()*list.length)];
  const ratios=[[1,2],[2,1],[1,3],[3,1],[2,3],[3,2],[5,3],[1,10],[3,5],[4,1]];
  const scopes=[splitPOnly,splitAOnly,{}];
  const [,key,,,pick,fields]=splitFixtures(1,1)[0];
  let differ=0;
  for(let n=0;n<300;n++){
    const q=Math.floor(1+rand()*99_999_999)/1e6,price=Math.floor(1e7+rand()*1e9)/1e4;
    const count=2+Math.floor(rand()*5);
    const steps=Array.from({length:count},()=>[...pickOne(ratios),pickOne(scopes)]);
    if(!steps.some(s=>s[2]!==steps[0][2]||s[2]!==scopes[2]))steps[0][2]=splitPOnly;
    const [,,planner,alloc]=splitFixtures(q,price)[0];
    const base=[planner,{version:1,allocation:alloc}];
    const pair=applySplitSeq(runner,base,steps,n%2===0,'z');
    const v=splitValues(pair,key,pick,fields);
    if(v.pQty!==v.aQty)differ++;
    assert.equal((await syncTradePair(pair,base)).server.published.length,1,
      `무작위 ${n}: 원본 ${q}@${price} ${JSON.stringify(steps.map(([f,t,g])=>[f,t,g===splitPOnly?'P':g===splitAOnly?'A':'공통']))} → ${JSON.stringify(v)}`);
  }
  assert.ok(differ>200,`수량이 달라진 사례가 충분해야 한다(${differ})`);
});

// 19차: 역상 격자 탐색은 안전한 정수 범위 밖·극단 누적 분할에서도 멈추지 않는다.
// 실제 외부 JSON 검증(externalData)과 linkedRecords.assertPaired를 vm 실행 제한 안에서 먼저 돌려, 멈추면 시간 초과로 실패시킨다.
function pairedWithin(runner,pair,base,ms=5000){
  runner.ctx.fx={pair,base};
  return vm.runInContext(`(()=>{
    const read=([p,a])=>({planner:externalData.planner(JSON.parse(JSON.stringify(p))),assets:externalData.assets(JSON.parse(JSON.stringify(a)))});
    const base=read(fx.base);
    try{linkedRecords.assertPaired(read(fx.pair),{base,remote:base});return 'ok';}catch(e){return e.message;}
  })()`,runner.ctx,{timeout:ms});
}
const pairedBlocked=/수량 또는 금액이 달라 동기화를 보류/;
async function expectPublish(runner,pair,base,count,tag){
  const t=Date.now(),verdict=pairedWithin(runner,pair,base);
  assert.ok(Date.now()-t<5000,`${tag} 판정 시간`);
  if(count)assert.equal(verdict,'ok',`${tag} 판정`);else assert.match(verdict,pairedBlocked,`${tag} 판정`);
  assert.equal((await syncTradePair(pair,base)).server.published.length,count,tag);
}
const rawSplit=(id,from,to,day,planner,key)=>({id,ticker:'111111',from,to,exDate:'2026-11-'+day,appliedAt:'2026-11-'+day+'T00:00:00Z',
  planner,assets:!planner,plannerTrades:planner?[key]:[],assetsTrades:planner?[]:[key]});

test('19차 외부 분할 이력이 안전한 정수 범위를 넘는 중간 격자를 만들어도 판정이 끝나고 불일치는 게시하지 않는다',async()=>{
  const runner=splitRunner();
  const [,key,planner]=splitFixtures(1,10000)[0];
  const alloc=q=>testAllocation([testAsset('t1','111111',50)],{[key]:{label:'매도 1회',at:splitAt,qty:q,price:10000,value:null,items:[{id:'t1',shares:-q}]}});
  const base=[planner,{version:1,allocation:alloc(2)}];
  const withLog=log=>[{...plain(planner),splitLog:log},{version:1,allocation:alloc(2)}];
  const days=n=>String(10+n).padStart(2,'0');
  // 지적 재현: P 1주@10000에 P 단독 100:1 6건, A 2주@10000에 A 단독 2:1 1건(수량 방향 역상이 1e12까지 커짐)
  const repro=[...Array(6)].map((_,i)=>rawSplit('x'+i,100,1,days(i),true,key)).concat(rawSplit('y',2,1,days(6),false,key));
  await expectPublish(runner,withLog(repro),base,0,'지적 재현(수량 방향)');
  // 가격 방향: P 단독 1:100 6건이면 가격 역상이 1e16까지 커진다.
  const priceDir=[...Array(6)].map((_,i)=>rawSplit('u'+i,1,100,days(i),true,key)).concat(rawSplit('v',2,1,days(6),false,key));
  await expectPublish(runner,withLog(priceDir),base,0,'가격 방향');
  // 검증이 허용하는 극단: 1000:1·1:1000 이력 200건(무한대·0으로 넘침)
  for(const [from,to] of [[1000,1],[1,1000]]){
    const log=[...Array(199)].map((_,i)=>({...rawSplit('e'+i,from,to,'10',true,key),appliedAt:new Date(Date.parse('2026-11-10T00:00:00Z')+i*60e3).toISOString()}));
    log.push(rawSplit('f',2,1,'28',false,key));
    await expectPublish(runner,withLog(log),base,0,`극단 ${from}:${to} 199건`);
  }
});

test('19차 안전한 정수 경계 전후의 중간 격자를 지나는 정상 분할은 수량·가격 양방향 모두 게시하고 변조는 차단한다',async()=>{
  const runner=splitRunner();
  const scales={qty:1e6,price:1e4};
  let below=0,above=0;
  // 수량: P 1:10→10:1(중간 수량 ×10), 가격: P 10:1→1:10(중간 가격 ×10). A는 2:1 한 건.
  const cases=[
    ['수량',[[1,10,splitPOnly],[10,1,splitPOnly],[2,1,splitAOnly]],q=>[q,10000],'qty'],
    ['가격',[[10,1,splitPOnly],[1,10,splitPOnly],[2,1,splitAOnly]],p=>[1,p],'price'],
  ];
  for(const [what,steps,make,field] of cases){
    const unit=1/scales[field],center=Number.MAX_SAFE_INTEGER/scales[field]/10;
    for(const offset of [-3e6,-50,-2,0,2,50,3e6]){
      const v=Number((center+offset*unit).toFixed(field==='qty'?6:4));
      (v*10*scales[field]<=Number.MAX_SAFE_INTEGER?below++:above++);
      const [q,price]=make(v);
      const [,key,planner,alloc,pick,fields]=splitFixtures(q,price)[0];
      const base=[planner,{version:1,allocation:alloc}];
      for(const scoped of [true,false]){
        const tag=`${what} ${v} ${scoped?'새이력':'옛이력'}`;
        const pair=applySplitSeq(runner,base,steps,scoped,'b');
        const got=splitValues(pair,key,pick,fields);
        assert.equal(field==='qty'?got.pQty:got.pPrice,v,`${tag} 플래너 값은 원본으로 돌아온다`);
        await expectPublish(runner,pair,base,1,`${tag} 정상`);
        const bad=plain(pair);bad[1].allocation.trades[key][field]=field==='qty'?got.aQty+1:got.aPrice+1;
        await expectPublish(runner,bad,base,0,`${tag} 자산 ${field} +1 변조`);
      }
    }
  }
  assert.ok(below>=4&&above>=4,`경계 아래(${below})·위(${above}) 모두 확인`);
  // 원본 단계의 곱셈 오차가 반올림 폭보다 큰 정상값: 근사 구간 [(L−h)/r,(U+h)/r]은 실제 원본을 놓친다.
  const exact=[
    ['수량 7444439847.022295주',7444439847.022295,10000,[[3,7,splitPOnly],[3,2,splitAOnly],[1,2,splitAOnly]]],
    ['가격 372050810605.2875원',1,372050810605.2875,[[3,2,splitPOnly],[999,1000,splitAOnly]]],
  ];
  for(const [what,q,price,steps] of exact){
    const [,key,planner,alloc]=splitFixtures(q,price)[0];
    const base=[planner,{version:1,allocation:alloc}];
    for(const scoped of [true,false])await expectPublish(runner,applySplitSeq(runner,base,steps,scoped,'m'),base,1,`${what} ${scoped?'새이력':'옛이력'} 원본 단계 정확 탐색`);
  }
});

test('19차 큰 원본·큰 중간값의 누적 분할(1:10 연속)도 정상값은 게시한다',async()=>{
  const runner=splitRunner();
  let seed=0x19a5afe;
  const rand=()=>((seed=(Math.imul(seed,1103515245)+12345)>>>0)/2**32);
  let unsafe=0,bigQty=0,bigPrice=0;
  for(let n=0;n<90;n++){
    // 셋 중 하나는 원본 수량 자체가 1e9~9e9주, 하나는 원본 가격이 1e11~9e11원(곱셈 오차가 반올림 폭보다 큼)
    const q=Math.floor(n%3===0?1e15+rand()*8e15:1e11+rand()*9e13)/1e6,price=Math.floor(n%3===1?1e15+rand()*8e15:1e7+rand()*1e9)/1e4;
    (n%3===0?bigQty++:n%3===1?bigPrice++:0);
    const pCount=1+Math.floor(rand()*4),steps=[];
    for(let i=0;i<pCount;i++)steps.push([1,10,splitPOnly]);
    steps.push([10,1,splitPOnly],[rand()<0.5?2:3,1,splitAOnly]);
    if(rand()<0.5)steps.push([1,10,{}]);
    const [,key,planner,alloc,pick,fields]=splitFixtures(q,price)[0];
    const base=[planner,{version:1,allocation:alloc}];
    const pair=applySplitSeq(runner,base,steps,n%2===0,'w');
    if(q*10**pCount*1e6>Number.MAX_SAFE_INTEGER||price*10*1e4>Number.MAX_SAFE_INTEGER)unsafe++;
    await expectPublish(runner,pair,base,1,`큰 원본 ${n}: ${q}@${price} ${JSON.stringify(steps.map(s=>s.slice(0,2)))} → ${JSON.stringify(splitValues(pair,key,pick,fields))}`);
  }
  assert.ok(unsafe>=40&&bigQty>=30&&bigPrice>=30,`안전한 정수 범위를 넘는 중간 격자(${unsafe})·큰 원본 수량(${bigQty})·가격(${bigPrice}) 사례`);
});

// 20차: 가변 이력과 체결별 적용이 확정된 이력이 섞인 실제 동기화 판정.
function splitSearchFixture(legacy,scoped,{both=0,trades=1,interleaved=false}={}){
  const [,key,planner,allocation]=splitFixtures(1,10000)[0];
  for(let i=1;i<trades;i++){
    const id='p'+(i+1);
    planner.plans.push({...plain(planner.plans[0]),id});
    allocation.trades['sell:'+id+':0']=plain(allocation.trades[key]);
  }
  const keys=Object.keys(allocation.trades);
  const base=plain([planner,{version:1,allocation}]);
  const old=Array.from({length:legacy},(_,i)=>({
    id:'old'+i,ticker:'111111',from:interleaved?900:1,to:interleaved?901+i:2,planner:true,assets:i<both,
  }));
  const log=Array.from({length:scoped},(_,i)=>({
    id:'new'+i,ticker:'111111',from:i%2?2:1,to:i%2?1:2,planner:true,assets:true,plannerTrades:keys,assetsTrades:keys,
  }));
  if(interleaved){
    for(let i=old.length-1;i>=0;i--)log.splice(i*16,0,old[i]);
  }else log.unshift(...old);
  planner.splitLog=log.map((split,i)=>({...split,exDate:'2026-11-01',
    appliedAt:new Date(Date.parse(splitAt)+(i+1)*60000).toISOString()}));
  for(const k of keys)allocation.trades[k].qty=1.123456;
  return {pair:[planner,{version:1,allocation}],base,keys};
}
function measureSplitSearch(runner,pair,base,remote=base){
  runner.ctx.fx={pair,base,remote};
  return vm.runInContext(`(()=>{
    const read=([p,a])=>({planner:externalData.planner(JSON.parse(JSON.stringify(p))),assets:externalData.assets(JSON.parse(JSON.stringify(a)))});
    const next=read(fx.pair),base=read(fx.base),remote=read(fx.remote);
    const proto=(0).constructor.prototype,original=proto.toFixed;
    let rounds=0;
    proto.toFixed=function(digits){rounds++;return original.call(this,digits);};
    let verdict='ok';
    try{linkedRecords.assertPaired(next,{base,remote});}catch(e){verdict=e.message;}
    finally{proto.toFixed=original;}
    return {verdict,rounds};
  })()`,runner.ctx,{timeout:5000});
}

test('20차 가변 이력 11·12·13개와 총 200건의 불일치는 적은 반올림으로 차단한다',async()=>{
  const runner=splitRunner();
  for(const [legacy,scoped,both,interleaved] of [
    [8,40,0,false],[11,40,0,false],[12,40,0,false],[13,40,0,false],
    [12,40,6,false],[12,188,0,false],[12,188,0,true],
  ]){
    const {pair,base}=splitSearchFixture(legacy,scoped,{both,interleaved});
    const tag=`옛 이력 ${legacy}건(양측 ${both}건), 새 이력 ${scoped}건, 교차 ${interleaved}`;
    const {verdict,rounds}=measureSplitSearch(runner,pair,base);
    assert.match(verdict,pairedBlocked,tag);
    assert.ok(rounds>0&&rounds<18000,`${tag} 반올림 ${rounds}회`);
    assert.equal((await syncTradePair(pair,base)).server.published.length,0,tag);
  }
});

test('20차 같은 비율이어도 옛 이력 선택 범위와 기준·원격의 잠금을 지킨다',async()=>{
  const runner=splitRunner();
  for(const [legacy,selected,published] of [[11,9,1],[12,10,1],[13,11,1],[13,12,1],[14,12,1],[14,13,1],[17,15,1]]){
    const {pair,base,keys:[key]}=splitSearchFixture(legacy,40);
    // 원본 1주@8192에서 P 쪽을 selected번 1:2 분할. 새 이력의 1:2→2:1은 양쪽에서 값이 복원된다.
    const fill=pair[0].plans[0].fills[0],record=pair[1].allocation.trades[key];
    fill.qty=2**selected;fill.plannedQty=fill.qty;fill.price=8192/2**selected;
    record.qty=1;record.price=8192;
    base[0].plans[0].fills[0].price=8192;base[1].allocation.trades[key].price=8192;
    await expectPublish(runner,pair,base,published,`옛 이력 ${legacy}건 중 ${selected}건 적용`);
    if(legacy===17){
      const next=plain(pair);
      next[0].plans[0].fills[0].qty*=2;
      next[1].allocation.trades[key].qty*=2;
      await expectPublish(runner,next,pair,1,'길어진 옛 이력이 기준·원격에 남은 뒤에도 같은 분할 ID로 수량 정정');
    }
  }
  // 기준·원격의 서로 다른 단측 적용 근거가 고정된 뒤, target에서는 비율이 같아도 이력 ID를 바꿀 수 없다.
  const {pair,base,keys:[key]}=splitSearchFixture(12,40);
  const confirmed=plain(pair);
  confirmed[0].splitLog=confirmed[0].splitLog.filter(s=>s.id==='old0'||s.plannerTrades);
  confirmed[1].allocation.trades[key].qty=0.5;
  confirmed[1].allocation.trades[key].price=20000;
  const remote=plain(pair);
  remote[1].allocation.trades[key]=plain(confirmed[1].allocation.trades[key]);
  assert.equal(measureSplitSearch(runner,remote,confirmed,remote).verdict,'ok');
  const reverted=plain(remote);
  for(const [i,on] of [[0,false],[1,true]]){
    const split=reverted[0].splitLog[i];
    split.plannerTrades=on?[key]:[];split.assetsTrades=[];
  }
  assert.equal(measureSplitSearch(runner,reverted,base).verdict,'ok');
  assert.match(measureSplitSearch(runner,reverted,confirmed,remote).verdict,pairedBlocked);
});

test('20차 같은 종목의 여러 체결에서 기준·원격·게시 판정과 역비율 가격 검증의 누적 비용을 제한한다',async()=>{
  const runner=splitRunner();
  const {pair,base,keys}=splitSearchFixture(12,188,{trades:24});
  keys.forEach((key,i)=>{
    const fill=pair[0].plans[i].fills[0],record=pair[1].allocation.trades[key];
    fill.qty=i+1;fill.plannedQty=fill.qty;fill.price=10000+i/4;
    record.qty=fill.qty/2;record.price=fill.price*2;
  });
  const remote=plain(pair),bad=plain(pair),last=keys.at(-1);
  bad[1].allocation.trades[last].price+=0.001;
  const goodResult=measureSplitSearch(runner,pair,remote,remote);
  assert.equal(goodResult.verdict,'ok');
  assert.ok(goodResult.rounds>0&&goodResult.rounds<450000,`정상 24건 누적 반올림 ${goodResult.rounds}회`);
  const badResult=measureSplitSearch(runner,bad,remote,remote);
  assert.match(badResult.verdict,pairedBlocked);
  assert.ok(badResult.rounds>=goodResult.rounds*0.9&&badResult.rounds<450000,`마지막 체결 가격 변조 누적 반올림 ${badResult.rounds}회`);
  assert.equal((await syncTradePair(pair,base)).server.published.length,1);
  assert.equal((await syncTradePair(bad,base)).server.published.length,0);
});

// 21차: 서로 다른 옛 비율 사이에 체결별 이력을 두고 실제 적용 함수로 정상 원본을 만든다.
function interleavedSplitFixture(runner,legacy=12,scoped=200-legacy,count=24,applyAll=false){
  const {base,keys}=splitSearchFixture(legacy,scoped,{trades:count});
  keys.forEach((key,i)=>{
    const q=1+i/10,price=10000+i/4;
    const fill=base[0].plans[i].fills[0],record=base[1].allocation.trades[key];
    fill.qty=q;fill.plannedQty=q;fill.price=price;
    record.qty=q;record.price=price;record.items[0].shares=-q;
  });
  runner.ctx.fx={base,keys,legacy,scoped,splitAt,splitPOnly,applyAll};
  const pair=plain(vm.runInContext(`(()=>{
    let [p,a]=fx.base;
    const log=Array.from({length:fx.scoped},(_,i)=>({id:'s'+i,from:i%2?2:1,to:i%2?1:2}));
    for(let i=fx.legacy-1;i>=0;i--)log.splice(Math.floor(i*fx.scoped/fx.legacy),0,{id:'l'+i,from:900,to:901+i,old:true});
    const skipped=Object.fromEntries(fx.keys.map(key=>[key,false]));
    for(const [i,step] of log.entries()){
      const e={...step,ticker:'111111',exDate:'2026-11-02',appliedAt:new Date(Date.parse(fx.splitAt)+(i+1)*60000).toISOString()};
      const result=applySplit(p,a,splitPreview(p,a,e),step.old?{groups:fx.splitPOnly,...(!fx.applyAll&&step.to%2?{trades:skipped}:{})}:{});
      const scope={plannerTrades:result.plannerTrades,assetsTrades:result.assetsTrades};
      if(!step.old&&fx.keys.some(key=>!scope.plannerTrades.includes(key)||!scope.assetsTrades.includes(key)))throw Error('새 이력 체결 키 누락');
      p=appendSplitLog(result.plannerData,{...e,planner:step.old||result.plannerChanged,assets:result.assetsChanged,...(step.old?{}:scope)});
      a=result.assetsDoc;
    }
    return [p,a];
  })()`,runner.ctx));
  return {pair,base,keys};
}

test('21차 서로 다른 비율의 혼합 이력 200건과 정상 체결 24건을 부분 구간으로 판정한다',async()=>{
  const runner=splitRunner();
  const {pair,base,keys}=interleavedSplitFixture(runner);
  const {qty,price}=pair[0].plans[0].fills[0];
  assert.deepEqual([qty,price],[1.047538,9546.1842]);
  assert.equal(pair[0].splitLog.length,200);
  for(const [field,offset] of [['',0],['qty',0.000001],['price',0.001]]){
    const next=plain(pair);
    if(field)next[1].allocation.trades[keys.at(-1)][field]+=offset;
    const {verdict,rounds}=measureSplitSearch(runner,next,pair,pair);
    const tag=field?`마지막 체결 ${field} 변조`:'정상 24건';
    if(field)assert.match(verdict,pairedBlocked,tag);else assert.equal(verdict,'ok',tag);
    assert.ok(rounds>0&&rounds<2000000,`${tag} 반올림 ${rounds}회`);
    assert.equal((await syncTradePair(next,base)).server.published.length,field?0:1,tag);
  }
});

test('21차 서로 다른 옛 비율이 섞여도 11·12·13개 선택 경계와 잠금을 지킨다',async()=>{
  const runner=splitRunner();
  for(const [legacy,applyAll,accepted] of [[11,false,true],[12,false,true],[13,false,true],[13,true,true],[14,false,true]]){
    const {pair,base}=interleavedSplitFixture(runner,legacy,200-legacy,1,applyAll);
    const {verdict}=measureSplitSearch(runner,pair,base);
    const tag=`옛 이력 ${legacy}건, 전체 적용 ${applyAll}`;
    if(accepted)assert.equal(verdict,'ok',tag);else assert.match(verdict,pairedBlocked,tag);
  }
  const {pair,base,keys:[key]}=interleavedSplitFixture(runner,12,188,1);
  const modified=plain(pair),wanted=modified[0].splitLog.find(s=>s.id==='l1');
  // 같은 비율을 같은 위치의 새 ID에 적용하면 값은 그대로지만 기존 적용 ID가 바뀐다.
  Object.assign(wanted,{id:'replacement',plannerTrades:[key],assetsTrades:[]});
  const unrelated=modified[0].splitLog.find(s=>s.id==='l0');
  unrelated.id='l1';
  assert.equal(measureSplitSearch(runner,modified,base).verdict,'ok');
  assert.match(measureSplitSearch(runner,modified,pair,pair).verdict,pairedBlocked);
});

function observeSplitYield(ctx,onYield){
  let clock=0,yielded=0;
  ctx.performance={now:()=>clock+=20};
  ctx.MessageChannel=class extends MessageChannel{
    constructor(){
      super();
      const send=this.port2.postMessage.bind(this.port2);
      this.port2.postMessage=value=>{onYield(++yielded);send(value);};
    }
  };
  return ()=>yielded;
}

test('21차 플래너 게시 검증은 체결 사이에 양보하며 저장이 바뀌면 재개하지 않는다',async()=>{
  const {pair,base}=interleavedSplitFixture(splitRunner(),12,188,3);
  for(const stale of [false,true]){
    let yielded;
    const {server}=await syncTradePair(pair,base,h=>{
      yielded=observeSplitYield(h.ctx,n=>{
        if(stale&&n===1){
          const data=JSON.parse(h.storage.getItem(assetTradeKey));
          data.allocation.savedAt='2026-11-03T00:00:00Z';
          h.storage.setItem(assetTradeKey,JSON.stringify(data));
        }
      });
    });
    assert.equal(yielded(),stale?1:2);
    assert.equal(server.published.length,stale?0:1);
    if(stale)assert.ok(server.requests.every(({method})=>method==='GET'),'이전 검사 결과의 Git 쓰기 차단');
  }
});

test('21차 자산 게시 검증도 양보 뒤 최신 저장 상태를 확인한다',async()=>{
  const {pair}=interleavedSplitFixture(splitRunner(),12,188,3);
  for(const stale of [false,true]){
    const local=plain(pair);
    local[1].savings={savedAt:'2026-11-03T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
    let yielded;
    const {server}=await syncAssetOnly(local,pair,pair,(ctx,storage)=>{
      yielded=observeSplitYield(ctx,n=>{
        if(stale&&n===1){
          local[1].savings.actual[0].amount=200;
          storage.setItem(assetTradeKey,JSON.stringify(local[1]));
        }
      });
    });
    assert.equal(yielded(),stale?1:2);
    assert.equal(server.published.length,stale?0:1);
    if(stale)assert.ok(server.requests.every(({method})=>method==='GET'),'이전 검사 결과의 Git 쓰기 차단');
  }
});

test('기록 저장 전 HEAD가 같으면 트리를 재조회하지 않고 파일 쌍을 한 번에 게시한다',async()=>{
  const h=makeStorageSale(),base=readPair(h),server=gitRecords(base);
  connectRecords(h,server,base);
  cancelSale(h);
  await h.ctx.syncNow();
  const paths=server.requests.filter(r=>r.method==='GET').map(r=>r.path);
  assert.equal(paths.filter(p=>p==='/git/ref/heads/main').length,2);
  assert.equal(paths.filter(p=>p.startsWith('/git/commits/')).length,1);
  assert.equal(paths.filter(p=>p.startsWith('/git/trees/')).length,1);
  assert.equal(server.published.length,1);
  assert.deepEqual(recordsOutcome(server),[0,20,null]);
});

test('시세 응답을 기다리는 중에도 푸시 설정과 알림내역을 읽고, 기록 비교는 세 읽기가 모두 끝난 뒤 시작한다',async()=>{
  const h=makeStorageSale(),base=readPair(h),server=gitRecords(base),started=[];
  const finish=new Map(),hold=name=>{started.push(name);return new Promise(resolve=>finish.set(name,resolve));};
  connectRecords(h,server,base);
  h.ctx.fetch=(url,options)=>new URL(url).pathname.endsWith('/contents/etf-planner-prices.json')
    ?hold('prices'):server.fetch(url,options);
  h.ctx.readPushConfig=()=>hold('push');
  h.ctx.readAlertHistory=()=>hold('history');
  const sync=h.ctx.syncNow();
  try{
    await eventually(()=>started.length===3);
    assert.deepEqual(started.sort(),['history','prices','push']);
    assert.equal(server.requests.length,0);
    finish.get('prices')(new Response(null,{status:404}));
    finish.get('push')();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(server.requests.length,0,'알림내역을 받기 전에 기록을 비교하지 않는다');
  }finally{
    // 기준 코드에서 실패해도 후속 읽기를 해제해 테스트가 종료되게 한다.
    h.ctx.readPushConfig=()=>false;h.ctx.readAlertHistory=()=>false;
    for(const resolve of finish.values())resolve(new Response(null,{status:404}));
    await sync;
  }
  assert.ok(server.requests.some(r=>r.path==='/git/ref/heads/main'));
  assert.deepEqual(recordsOutcome(server),[10,10,10]);
});

test('12차 수집기 HEAD만 바뀌면 같은 쌍을 재게시하고, 상한에 닿으면 ref를 변경하지 않는다',async()=>{
  for(const exhaustion of [false,true]){
    const h=makeStorageSale(),base=readPair(h),server=gitRecords(base);
    connectRecords(h,server,base);cancelSale(h);
    let hits=0;
    server.beforeRef=()=>{if(++hits===1||exhaustion)server.change({'etf-planner-alert-state.json':{count:hits}});};
    await h.ctx.syncNow();
    assert.equal(hits,exhaustion?4:2);
    assert.equal(server.published.length,exhaustion?0:1);
    assert.equal(h.nodes.conflictDialog?.open||false,false);
    assert.deepEqual(recordsOutcome(server),exhaustion?[10,10,10]:[0,20,null]);
    assert.equal(server.record('etf-planner-alert-state.json').count,exhaustion?4:1);
    if(exhaustion)assert.match(h.nodes.syncStatus.textContent,/다시 동기화/);
  }
});

test('12차 ref 경합으로 대상 파일이 바뀌면 예전 업로드를 멈추고 최신 쌍을 고른다',async()=>{
  const h=makeStorageSale(),pc=makeStorageSale(),base=readPair(h),server=gitRecords(base);
  connectRecords(h,server,base);cancelSale(h);pc.ctx.recordPlanFill(pc.ctx.state.plans[0],0,5);
  const corrected=readPair(pc);let times=0;
  server.beforeRef=()=>{if(++times===1)server.change(Object.fromEntries(recordsFiles.map((name,i)=>[name,corrected[i]])));};
  const pending=h.ctx.syncNow();await eventually(()=>h.nodes.conflictDialog?.open);
  assert.deepEqual(recordsOutcome(server),[5,15,5]);
  h.nodes.keepRemote.dispatch('click');await pending;
  assert.deepEqual(saleStorageOutcome(h),[5,15,true]);
  assert.deepEqual(recordsOutcome(server),[5,15,5]);
  assert.equal(times,2); // 기기 전용 화면 필드를 정리한 커밋도 최신 쌍만 참조한다.
});

test('12차 서로 다른 기기의 카드 OFF와 새 ON 시각은 선택한 한쪽 그대로 게시한다',async()=>{
  for(const keep of ['local','remote']){
    const [seedPlanner,seedAssets]=readPair(makeStorageSale());
    const old='2026-10-01T00:00:00.000Z';
    seedPlanner.plans[0].notify={start:true,sales:true,onAt:old};
    const base=[seedPlanner,seedAssets];
    const fromBase=()=>makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(seedPlanner),[assetTradeKey]:JSON.stringify(seedAssets)}));
    const phone=fromBase(),pc=fromBase(),server=gitRecords(base);
    connectRecords(phone,server,base);connectRecords(pc,server,base);
    for(const [page,checked] of [[phone,'true'],[pc,'false']]){
      page.ctx.renderPlans();const button=page.tradeSwitchButtons()[0];
      button.setAttribute('aria-checked',checked);button.onclick();
    }
    const onAt=pc.ctx.state.plans[0].notify.onAt;assert.notEqual(onAt,old);
    await pc.ctx.syncNow();
    const pending=phone.ctx.syncNow();await eventually(()=>phone.nodes.conflictDialog?.open);
    phone.nodes[keep==='local'?'keepLocal':'keepRemote'].dispatch('click');await pending;
    const notify=server.record(recordsFiles[0]).plans[0].notify;
    assert.deepEqual(notify,{start:keep==='remote',sales:keep==='remote',onAt:keep==='remote'?onAt:old});
  }
});

test('12차 읽음과 다른 기기의 삭제는 알림을 되살리지 않으며 읽음 근거를 보존한다',async()=>{
  const item={id:'a'.repeat(64),ruleId:'trade:plan:stable:1',ticker:'111111',kind:'trade',line:'25일선',label:'가짜',
    occurredAt:new Date().toISOString(),trigger:'reach',condition:'below',price:9000,ma:10000,body:'가짜 · 2개 회차 · 현재 9,000원'};
  const [p,a]=readPair(makeStorageSale());p.alertHistory={items:[item]};
  const fromBase=()=>makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(p),[assetTradeKey]:JSON.stringify(a)}));
  const phone=fromBase(),pc=fromBase(),server=gitRecords([p,a]);
  for(const h of [phone,pc]){
    connectRecords(h,server,[p,a]);const get=h.ctx.document.getElementById;
    h.ctx.document.getElementById=id=>id==='alertHistoryList'?null:get(id);
    for(const file of ['alert-history-store.js','alert-history.js'])vm.runInContext(loadFile(file),h.ctx,{filename:file});
  }
  assert.equal(phone.ctx.markAlertHistoryRead(item.id),true);
  assert.equal(pc.ctx.removeAlertHistory(item.id),true);
  await pc.ctx.syncNow();await phone.ctx.syncNow();
  const history=server.record(recordsFiles[0]).alertHistory;
  assert.ok(history.deletedIds.includes(item.id));assert.ok(history.items.find(row=>row.id===item.id)?.readAt);
  assert.equal(runTrade(phone,'alertHistoryItems().length'),0);
});

test('12차 두 파일이 없는 첫 동기화와 동시 시작은 한 번의 ref 갱신으로 게시한다',async()=>{
  const h=makeStorageSale(),server=gitRecords([null,null]);connectRecords(h,server);
  await Promise.all([h.ctx.syncNow(),h.assetStore.sync()]);
  assert.equal(server.published.length,1);
  assert.deepEqual(recordsOutcome(server),[10,10,10]);
  assert.equal(server.requests.filter(r=>r.path==='').length,1);
  assert.equal(server.requests.filter(r=>r.method==='PATCH').length,1);
});

test('12차 짝 저장과 원복 실패 중 동기화·이탈은 새 요청을 보내지 않고 복구 뒤 한 번만 게시한다',async()=>{
  for(const point of [plannerTradeKey,assetTradeKey,'both',journalTradeKey,'rollback']){
    const h=makeStorageSale(),base=readPair(h),server=gitRecords(base);connectRecords(h,server,base);
    let plannerWrites=0;
    const restore=failTradeWrite(h,key=>key===point||point==='both'&&[plannerTradeKey,assetTradeKey].includes(key)||
      point==='rollback'&&(key===assetTradeKey||key===plannerTradeKey&&++plannerWrites>1));
    cancelSale(h);
    assert.deepEqual(plain(runTrade(h,'[STORAGE_KEY,"etf-planner-assets-v1"].map(key=>JSON.parse(tradeStorage.read(key)))')),base);
    await h.ctx.syncNow();await h.assetStore.sync();await h.ctx.flushPlanner();
    assert.equal(server.requests.length,0,point);
    restore();h.ctx.absorbPlanner();cancelSale(h);cancelSale(h);
    await h.ctx.syncNow();
    assert.deepEqual(saleStorageOutcome(h),[0,20,false],point);
    assert.deepEqual(recordsOutcome(server),[0,20,null],point);
    assert.equal(server.published.length,1,point);
  }
});

test('12차 Records Git API는 다른 저장소·수집 토큰의 호출을 전송 전에 막는다',async()=>{
  const h=makeStorageSale(),server=gitRecords(readPair(h));connectRecords(h,server);
  for(const [repo,token] of [['owner/other',dataToken],['oax2310-blip/etf-planner-data',dataToken],[recordsRepo,issuesToken]]){
    h.ctx.bad={repo,token};
    assert.throws(()=>runTrade(h,'repoSecurity.recordsRequest(bad,"GET","/git/ref/heads/main")'));
  }
  h.storage.setItem('etf-planner-github-token',issuesToken);h.ctx.bad={repo:recordsRepo,token:issuesToken};
  assert.throws(()=>runTrade(h,'repoSecurity.recordsRequest(bad,"GET","/git/ref/heads/main")'));
  h.ctx.document.defaultView=h.ctx.window;
  await assert.rejects(runTrade(h,'repoSecurity.dataRequest({repo:"owner/fixture",token:"가짜 데이터"},"/repos/owner/fixture/contents/etf-planner-data.json",{method:"PUT"})'),/함께 게시/);
  assert.deepEqual(server.requests,[]);
});

test('12차 게시 대기 표시 뒤 응답이 오면 기다리던 체결을 한 번 저장한다',async()=>{
  const h=makeStorageSale(),server=gitRecords([null,null]);connectRecords(h,server);
  let respond;server.beforeRef=()=>new Promise(resolve=>{respond=resolve;});
  const sync=h.ctx.syncNow();await eventually(()=>respond);
  const before=diskPair(h);let journalWrites=0;
  const write=h.storage.setItem;
  h.storage.setItem=(key,value)=>{if(key===journalTradeKey)journalWrites++;return write(key,value);};
  cancelSale(h);await eventually(()=>/체결 저장 대기/.test(h.nodes.syncStatus?.textContent));
  assert.deepEqual(diskPair(h),before);
  respond();await sync;await lockIdle(h);
  assert.deepEqual(saleStorageOutcome(h),[0,20,false]);
  assert.equal(journalWrites,1);
  assert.equal(server.published.length,1);
  assert.doesNotMatch(h.nodes.syncStatus.textContent,/체결 저장 대기/);
});

test('12차 AbortSignal.timeout 없이 게시가 멈추면 30초 뒤 잠금을 풀고 대기 체결을 보류한다',async()=>{
  const h=makeStorageSale(),server=gitRecords([null,null]);connectRecords(h,server);
  h.ctx.AbortSignal={};
  const timers=new Map();let seq=0;
  h.ctx.setTimeout=(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;};h.ctx.clearTimeout=id=>timers.delete(id);
  let signal, timeout;
  server.beforeRef=s=>{
    signal=s;timeout=[...timers.values()].filter(t=>t.delay===30000).at(-1);
    return new Promise(()=>{});
  };
  const sync=h.ctx.syncNow();await eventually(()=>signal);
  assert.ok(timeout);
  const before=diskPair(h);cancelSale(h);
  await eventually(()=>/체결 저장 대기/.test(h.nodes.syncStatus?.textContent));
  timeout.fn();
  await sync;await lockIdle(h);
  assert.equal(signal.aborted,true);assert.equal(server.published.length,0);assert.deepEqual(diskPair(h),before);
  assert.match(h.alerts.at(-1),/체결 저장을 보류/);
  cancelSale(h);assert.deepEqual(saleStorageOutcome(h),[0,20,false]);
});

test('13차 Git 객체 조회·생성 무응답이 동기화를 끝내고 늦은 응답은 게시하지 않는다',async()=>{
  const points=[['GET',''],...['ref','commits','trees','blobs'].map(path=>['GET','/git/'+path+'/']),
    ...['blobs','trees','commits'].map(path=>['POST','/git/'+path])];
  for(const [method,path] of points){
    const h=makeStorageSale(),base=readPair(h),server=gitRecords(base);
    connectRecords(h,server,base);cancelSale(h);
    h.ctx.AbortSignal={};
    const timers=new Map();let sequence=0;
    h.ctx.setTimeout=(fn,ms)=>{timers.set(++sequence,{fn,ms});return sequence;};
    h.ctx.clearTimeout=id=>timers.delete(id);
    let resume, signal;
    h.ctx.fetch=(url,options)=>{
      const suffix=new URL(url).pathname.slice(`/repos/${recordsRepo}`.length);
      if(!resume&&options.method===method&&(path.endsWith('/')?suffix.startsWith(path):path===suffix)){
        signal=options.signal;
        return new Promise(resolve=>{resume=()=>resolve(server.fetch(url,options));});
      }
      return server.fetch(url,options);
    };
    const pending=h.ctx.syncNow();await eventually(()=>resume);
    assert.equal(runTrade(h,'sync.busy'),true,path);
    assert.equal(signal.aborted,false,path);
    for(const timer of [...timers.values()])if(timer.ms===30000)timer.fn();
    await pending;
    assert.equal(runTrade(h,'sync.busy'),false,path);
    assert.equal(h.assetStore.status.state,'error',path);
    assert.match(h.nodes.syncStatus.textContent,/다시 시도/,path);
    assert.equal(signal.aborted,true,path);
    resume();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(server.published.length,0,path);
    await h.ctx.syncNow();
    assert.equal(server.published.length,1,path);
    assert.deepEqual(recordsOutcome(server),[0,20,null],path);
  }
});

test('12차 복구 기록을 쓰기 직전 두 탭이 같은 취소를 제출해도 성공한 취소가 한 번만 남는다',async()=>{
  const a=makeStorageSale(),b=makeStorageSale(true,a.storage),write=a.storage.setItem;
  const at=Date.parse('2026-10-05T10:00:00Z');
  for(const [i,tab] of [a,b].entries())tab.ctx.Date=class extends Date{
    constructor(...args){super(...(args.length?args:[at+i]));}
    static now(){return at+i;}
  };
  let attempted=false,journals=0;
  a.storage.setItem=(key,value)=>{
    if(key===journalTradeKey){
      journals++;
      if(!attempted){
        attempted=true;cancelSale(b);
        assert.deepEqual(saleStorageOutcome(a),[10,10,true],'잠금을 받은 탭만 원본을 바꾼다');
      }
    }
    return write(key,value);
  };
  cancelSale(a);await lockIdle(a);
  assert.equal(attempted,true);
  assert.equal(journals,1);
  assert.deepEqual(saleStorageOutcome(a),[0,20,false]);
  await eventually(()=>b.alerts.some(x=>x.includes('다른 화면')));
});

test('12차 첫째·둘째 키 쓰기와 확정 직전에는 다른 탭의 일반 저장도 잠금을 기다린다',async()=>{
  for(const point of [plannerTradeKey,assetTradeKey,'확정']){
    const a=makeStorageSale(),b=makeStorageSale(true,a.storage),write=a.storage.setItem,remove=a.storage.removeItem;
    let injected=false;
    const attempt=()=>{
      if(injected)return;
      injected=true;
      b.ctx.state.plans[0].note='다른 탭의 메모';b.ctx.save();
      b.assetStore.doc.allocation.groups[0].items[0].name='다른 탭의 계좌 이름';
      b.assetStore.saveSection('allocation');
      assert.equal(readPair(a)[0].plans[0].note,'');
      assert.equal(readPair(a)[1].allocation.groups[0].items[0].name,'111111');
    };
    a.storage.setItem=(key,value)=>{if(key===point)attempt();return write(key,value);};
    a.storage.removeItem=key=>{if(point==='확정'&&key===journalTradeKey)attempt();return remove(key);};
    cancelSale(a);await lockIdle(a);
    assert.equal(injected,true);
    assert.deepEqual(saleStorageOutcome(a),[0,20,false]);
    assert.equal(readPair(a)[0].plans[0].note,'다른 탭의 메모');
    assert.equal(readPair(a)[1].allocation.groups[0].items[0].name,'다른 탭의 계좌 이름');
    assert.equal(a.storage.getItem(journalTradeKey),null);
  }
});

test('12차 서로 다른 체결이 대기 중 바뀐 기록을 확인한 뒤 재입력하면 두 체결이 한 번씩 남는다',async()=>{
  const plans=['stable','other'].map(id=>makeSellPlan(id,'111111',{checked:[true,false],fills:{0:{plannedQty:10,qty:10,price:10000}}}));
  const alloc=testAllocation([testAsset('a','111111',10)],{'sell:stable:0':tradeRecord('a'),'sell:other:0':tradeRecord('a')});
  const a=makePlanHarness({realStorage:true,plans,alloc}),b=makePlanHarness({realStorage:true,storage:a.storage});
  const other=()=>b.ctx.recordPlanFill(b.ctx.state.plans[1],0,0);
  const write=a.storage.setItem;
  let tried=false;
  a.storage.setItem=(key,value)=>{if(key===journalTradeKey&&!tried){tried=true;other();}return write(key,value);};
  cancelSale(a);await lockIdle(a);
  assert.equal(readPair(a)[0].plans[1].fills[0].qty,10);
  other();other();await lockIdle(a);
  const [p,assets]=readPair(a);
  assert.deepEqual(p.plans.map(plan=>plan.checked[0]),[false,false]);
  assert.equal(assets.allocation.groups[0].items[0].shares,30);
  assert.equal(assets.allocation.trades,undefined);
});

test('12차 오래된 시각으로도 살아 있는 저장자의 잠금을 빼앗지 못한다',async()=>{
  const a=makeStorageSale(),b=makeStorageSale(true,a.storage),write=a.storage.setItem;
  b.ctx.Date=class extends Date{static now(){return Date.now()+120000;}};
  let probe=false;
  a.storage.setItem=(name,value)=>{
    const result=write(name,value);
    if(name===plannerTradeKey){
      probe=true;
      assert.equal(runTrade(b,'tradeStorage.run(tradeStorage.recover,true)'),false);
      assert.equal(b.ctx.absorbPlanner(),false);
      assert.ok(a.storage.getItem(journalTradeKey));
    }
    return result;
  };
  cancelSale(a);await lockIdle(a);
  assert.equal(probe,true);
  assert.deepEqual(saleStorageOutcome(a),[0,20,false]);
});

test('12차 소유권이 사라졌거나 원복 전 다른 값이 있으면 복구 기록을 지우지 않는다',()=>{
  for(const mode of ['소유권','외부 변경','표식 없는 같은 after']){
    const a=makeStorageSale(),write=a.storage.setItem;
    const before=diskPair(a);
    let changed=null;
    a.storage.setItem=(key,value)=>{
      if(key!==assetTradeKey)return write(key,value);
      const [planner,asset]=JSON.parse(a.storage.getItem(journalTradeKey)).entries.filter(entry=>entry.name!==journalTradeKey);
      if(mode==='소유권'){
        changed=JSON.stringify({version:2,id:'다른 작성자',entries:[planner,asset]});
        write(journalTradeKey,changed);
      }else if(mode==='외부 변경'){
        const document=JSON.parse(before[1]);document.allocation.groups[0].items[0].name='외부에서 바꾼 기록';
        changed=JSON.stringify(document);
        write(assetTradeKey,changed);
      }else{
        changed=JSON.stringify(JSON.parse(planner.after));
        write(plannerTradeKey,changed);
      }
      throw new DOMException('가짜 저장 실패','QuotaExceededError');
    };
    cancelSale(a);
    assert.ok(a.storage.getItem(journalTradeKey),mode);
    if(mode==='소유권')assert.equal(a.storage.getItem(journalTradeKey),changed);
    else{
      a.storage.setItem=write;
      assert.equal(runTrade(a,'tradeStorage.run(tradeStorage.recover)'),false,mode);
      assert.equal(a.storage.getItem(mode==='외부 변경'?assetTradeKey:plannerTradeKey),changed);
      assert.equal(a.ctx.state.plans[0].fills[0].qty,10);
      assert.equal(a.assetStore.doc.allocation.groups[0].items[0].shares,10);
    }
  }
});

test('12차 두 번째 키 실패 원복 중에는 다른 탭 저장이 원복 완료 뒤 최신 기록으로 적용된다',async()=>{
  const a=makeStorageSale(),b=makeStorageSale(true,a.storage),before=diskPair(a),write=a.storage.setItem;
  let restored=false;
  a.storage.setItem=(key,value)=>{
    if(key===assetTradeKey&&!restored)throw new DOMException('가짜 자산 저장 실패','QuotaExceededError');
    if(key===plannerTradeKey&&value===before[0]){
      restored=true;
      b.ctx.state.plans[0].note='원복 중 입력';b.ctx.save();
      assert.notEqual(readPair(a)[0].plans[0].note,'원복 중 입력');
    }
    return write(key,value);
  };
  cancelSale(a);await lockIdle(a);
  assert.equal(restored,true);
  assert.deepEqual(saleStorageOutcome(a),[10,10,true]);
  assert.equal(readPair(a)[0].plans[0].note,'원복 중 입력');
  assert.equal(a.storage.getItem(journalTradeKey),null);
});

test('12차 이미 시작한 플래너·자산 읽기는 체결 실패와 복구 뒤 오래된 판단을 업로드하지 않는다',async()=>{
  for(const section of ['planner','asset']){
    for(const stuck of [false,true]){
      const a=makeStorageSale(),b=makeStorageSale(true,a.storage),requests=[];
      a.storage.setItem('etf-planner-data-repo','owner/fixture');
      a.storage.setItem('etf-planner-github-token','가짜');
      runTrade(b,'Object.assign(sync,{repo:"owner/fixture",token:"가짜",checked:true,baseSha:"가짜"})');
      let reached,resolve;
      const started=new Promise(done=>reached=done);
      const pending=new Promise(done=>resolve=done);
      b.ctx.fetch=(url,options)=>{
        requests.push([url,options.method||'GET']);
        if(!url.includes('/contents/'))return Promise.resolve(new Response('{"private":true}',{status:200}));
        reached();return pending;
      };
      const remote=section==='planner'?b.ctx.syncNow():b.assetStore.sync(false,{skipPrices:true});
      await started;
      const count=requests.length;
      let writes=0;
      const restore=failTradeWrite(a,key=>key===assetTradeKey||stuck&&key===plannerTradeKey&&++writes>1);
      cancelSale(a);
      assert.ok(a.storage.getItem(revisionTradeKey));
      assert.equal(!!a.storage.getItem(journalTradeKey),stuck);
      resolve(new Response('',{status:404}));await remote;
      if(stuck){assert.equal(await b.ctx.flushPlanner(),false);await b.assetStore.sync(false,{skipPrices:true});}
      assert.equal(requests.length,count,section+' 진행 중 남은 호출 0건');
      restore();
      a.ctx.absorbPlanner();assert.equal(a.storage.getItem(journalTradeKey),null);
      assert.deepEqual(saleStorageOutcome(a),[10,10,true]);
    }
  }
});

test('12차 복구 표식이 읽는 도중 생겼다 사라져도 재시작은 원복한 값을 읽는다',()=>{
  const a=makeStorageSale(),reader=makeStorageSale(true,a.storage),get=a.storage.getItem,write=a.storage.setItem;
  let transient=null,inject=true;
  a.storage.setItem=(key,value)=>{
    if(key===assetTradeKey)throw new DOMException('가짜 쓰기 실패','QuotaExceededError');
    if(key===plannerTradeKey&&JSON.parse(value).plans[0].checked[0]===false)transient=value;
    return write(key,value);
  };
  a.storage.getItem=key=>{
    if(key===plannerTradeKey&&inject){inject=false;cancelSale(a);return transient;}
    return get(key);
  };
  const read=runTrade(reader,'tradeStorage.read(STORAGE_KEY)');
  assert.ok(transient);
  assert.equal(JSON.parse(read).plans[0].checked[0],true);
  assert.equal(a.storage.getItem(journalTradeKey),null);
});

test('12차 발송한 PUT의 응답이 오기 전에는 같은 출처의 체결을 저장하지 않는다',async()=>{
  for(const section of ['planner','asset']){
    const a=makeStorageSale(),b=makeStorageSale(true,a.storage),puts=[];
    a.storage.setItem('etf-planner-data-repo','owner/fixture');
    a.storage.setItem('etf-planner-github-token','가짜');
    runTrade(a,'Object.assign(sync,{repo:"owner/fixture",token:"가짜",checked:true,baseSha:"가짜"})');
    let started,respond;
    const atPut=new Promise(done=>started=done),response=new Promise(done=>respond=done);
    a.ctx.fetch=(url,options)=>{
      if(options.method==='PUT'){
        puts.push(JSON.parse(options.body));started();return response;
      }
      const result=url.includes('/contents/')?new Response('',{status:404}):new Response('{"private":true}');
      return Promise.resolve(result);
    };
    a.ctx.TextEncoder=TextEncoder;
    a.ctx.btoa=btoa;
    const first=section==='planner'?a.ctx.flushPlanner():a.assetStore.sync(false,{skipPrices:true});
    await atPut;
    cancelSale(b);
    assert.deepEqual(saleStorageOutcome(a),[10,10,true]);
    assert.equal(a.storage.getItem(journalTradeKey),null);
    respond(new Response('{"content":{"sha":"가짜"}}',{status:200}));
    await first;await lockIdle(a);
    assert.equal(puts.length,1);
    const sent=JSON.parse(Buffer.from(puts[0].content,'base64').toString());
    if(section==='planner')assert.equal(sent.plans[0].fills[0].qty,10);
    else assert.equal(sent.allocation.groups[0].items[0].shares,10);
    assert.deepEqual(saleStorageOutcome(a),[0,20,false]);
  }
});

test('13차 Web Lock 부재·요청 거부는 두 탭의 저장과 게시를 보류하고 잠금이 돌아오면 다시 저장한다',async()=>{
  for(const locks of [undefined,{request:()=>Promise.reject(Error('가짜 잠금 거부'))}]){
    const a=makeStorageSale(),b=makeStorageSale(true,a.storage),before=diskPair(a),server=gitRecords(readPair(a));
    for(const h of [a,b]){
      h.ctx.navigator.locks=locks;
      connectRecords(h,server,readPair(a));
    }
    cancelSale(a);b.ctx.recordPlanFill(b.ctx.state.plans[0],0,5);
    await eventually(()=>a.alerts.length&&b.alerts.length);
    for(const h of [a,b]){
      assert.match(h.alerts.at(-1),/탭 간 저장 잠금/);
      await h.ctx.syncNow();
      assert.match(h.nodes.syncStatus.textContent,/탭 간 저장 잠금/);
      await assert.rejects(runTrade(h,'tradeStorage.request(()=>{throw Error("sent");},{write:true})'),/탭 간 저장 잠금/);
    }
    assert.equal(server.requests.length,0);
    assert.equal(a.storage.getItem(journalTradeKey),null);
    assert.deepEqual(diskPair(a),before);

    a.ctx.navigator.locks=a.storage.locks;
    cancelSale(a);await lockIdle(a);
    assert.deepEqual(saleStorageOutcome(a),[0,20,false]);
  }
});

test('13차 무잠금 탭은 두 원본의 쓰기 직전 진행 중인 표식이나 원본을 건드리지 않는다',async()=>{
  for(const boundary of [plannerTradeKey,assetTradeKey]){
    const a=makeStorageSale(),b=makeStorageSale(true,a.storage);
    b.ctx.navigator.locks=undefined;
    const write=a.storage.setItem;
    let result;
    a.storage.setItem=(key,value)=>{
      if(key===boundary&&result===undefined){
        const journal=a.storage.getItem(journalTradeKey),disk=diskPair(a);
        b.ctx.entries=JSON.parse(journal).entries.filter(entry=>entry.name!==journalTradeKey);
        result=plain(runTrade(b,'tradeStorage.run(()=>[tradeStorage.recover(),tradeStorage.commit(entries)])'));
        b.ctx.recordPlanFill(b.ctx.state.plans[0],0,5);
        assert.equal(a.storage.getItem(journalTradeKey),journal);
        assert.deepEqual(diskPair(a),disk);
      }
      return write(key,value);
    };
    cancelSale(a);await lockIdle(a);
    assert.deepEqual(result,[false,false]);
    assert.deepEqual(saleStorageOutcome(a),[0,20,false]);
    assert.equal(a.storage.getItem(journalTradeKey),null);
  }
});

test('13차 버전 1·2 복구 표식은 이전 탭의 종료가 확인되지 않으면 그대로 둔다',()=>{
  for(const version of [1,2]){
    const h=makeStorageSale(), before=diskPair(h);
    const entries=[plannerTradeKey,assetTradeKey].map((name,index)=>({name,before:before[index],after:before[index]+'\n'}));
    const journal=JSON.stringify({version,entries,at:Date.now()-60000});
    h.storage.setItem(journalTradeKey,journal);
    assert.equal(runTrade(h,'tradeStorage.run(tradeStorage.recover)'),false);
    assert.equal(h.storage.getItem(journalTradeKey),journal);
    assert.deepEqual(diskPair(h),before);
  }
});

test('12차 원복 대상 한쪽이 외부 값이면 자기 표식이 남은 다른 쪽도 먼저 되돌리지 않는다',()=>{
  const h=makeStorageSale(),write=h.storage.setItem,remove=h.storage.removeItem;
  let stagedAsset;
  h.storage.removeItem=key=>{
    if(key===journalTradeKey){
      stagedAsset=h.storage.getItem(assetTradeKey);
      const p=JSON.parse(h.storage.getItem(plannerTradeKey));p.plans[0].note='외부 기록';
      write(plannerTradeKey,JSON.stringify(p));
      throw new DOMException('가짜 확정 실패','QuotaExceededError');
    }
    return remove(key);
  };
  cancelSale(h);
  assert.ok(stagedAsset);
  assert.equal(h.storage.getItem(assetTradeKey),stagedAsset);
  assert.ok(h.storage.getItem(journalTradeKey));
  assert.equal(readPair(h)[0].plans[0].note,'외부 기록');
  assert.equal(h.ctx.state.plans[0].fills[0].qty,10);
});

test('12차 원복으로 원래 문서가 돌아와도 이전 세대의 전송은 잠금 안에서 막는다',async()=>{
  const h=makeStorageSale(),old=runTrade(h,'tradeStorage.revision()');
  h.ctx.TextEncoder=TextEncoder;h.ctx.btoa=btoa;
  runTrade(h,'Object.assign(sync,{repo:"owner/fixture",token:"가짜"})');
  let sent=0;h.ctx.fetch=async()=>{sent++;return new Response('{"content":{"sha":"가짜"}}');};
  const recover=failTradeWrite(h,key=>key===assetTradeKey);cancelSale(h);recover();
  assert.equal(h.storage.getItem(journalTradeKey),null);
  await assert.rejects(h.ctx.writeRemote(runTrade(h,'dataSnapshot()'),'가짜',old),{stale:true});
  assert.equal(sent,0);
});

function openSplitPair([p,a]){
  const h=makePlanHarness({plans:p.plans,rebuy:p.rebuy,alloc:a.allocation,realStorage:true});
  vm.runInContext(loadFile('linked-records.js'),h.ctx,{filename:'linked-records.js'});
  runTrade(h,`state.splitLog=${JSON.stringify(p.splitLog)};save();`);
  return h;
}

test('단측 분할 뒤 실제 매도 정정은 자산 단위만큼 반영하고 취소하면 처음 보유량을 복원한다',async()=>{
  for(const [index,groups] of [[0,splitPOnly],[0,splitAOnly],[1,splitPOnly],[1,splitAOnly]]){
    const [label,key,planner,allocation,pick,fields]=splitFixtures(10,10000)[index];
    // 단일 실행의 고정 기준 수량은 단계 수량과 별도다.
    const initial=[planner,{version:1,allocation}];
    const [p,a]=applySplitSeq(splitRunner(),initial,[[1,2,groups]],true);
    const h=openSplitPair([p,a]);
    const plannerOnly=groups===splitPOnly, expected=plannerOnly?9:18, input=plannerOnly?18:9;
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,input);
    const corrected=readPair(h),record=corrected[1].allocation.trades[key];
    assert.equal(pick(corrected[0])[fields[0]],input,label);
    assert.deepEqual([record.qty,record.items[0].shares],[expected,-expected],label);
    assert.equal((await syncTradePair(corrected,[p,a])).server.published.length,1,label);
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,0);
    const cancelled=readPair(h);
    assert.equal(cancelled[1].allocation.trades?.[key],undefined,label);
    assert.equal(cancelled[1].allocation.groups[0].items[0].shares,plannerOnly?60:120,label);
  }
});

test('같은 수량에 다른 단위의 가격이 남은 반영은 보류하고 같은 단위의 가격 정정은 게시한다',async()=>{
  const runner=splitRunner(),[,key,planner,allocation]=splitFixtures(10,10000)[0];
  const initial=[planner,{version:1,allocation}];
  const split=applySplitSeq(runner,initial,[[1,2,splitPOnly]],true);
  const bad=plain(split);bad[1].allocation.trades[key].qty=20;
  assert.equal((await syncTradePair(split,initial)).server.published.length,1);
  const blocked=await syncTradePair(bad,split);
  assert.equal(blocked.server.published.length,0);
  assert.match(blocked.h.nodes.syncStatus.textContent,/가격의 분할 단위/);
  const same=applySplitSeq(runner,initial,[[1,2,{}]],true);
  const edited=plain(same);edited[0].plans[0].fills[0].price=5100;
  const {server}=await syncTradePair(edited,same);
  assert.equal(server.published.length,1);
  assert.equal(server.record(recordsFiles[0]).plans[0].fills[0].price,5100);
  assert.equal(server.record(recordsFiles[1]).allocation.trades[key].price,5000);
});

test('통합 매도의 행별 분할 역상에 없는 수량 합계는 게시하지 않는다',async()=>{
  const runner=splitRunner(),[,key,planner,allocation]=splitFixtures(1.000002,10000)[0];
  const fill=planner.plans[0].fills[0],record=allocation.trades[key];
  fill.execution={group:true,qty:3.000004,plannedQty:5,sourcePrice:10000,rows:[
    {targetId:'t1',ticker:'111111',qty:1.000002,plannedQty:2,price:10000},
    {targetId:'t2',ticker:'111111',qty:2.000002,plannedQty:3,price:10000},
  ]};
  allocation.groups[0].items.push(testAsset('t2','111111',50));
  record.qty=3.000004;record.price=null;record.items.push({id:'t2',shares:-2.000002});
  const base=[planner,{version:1,allocation}];
  const normal=applySplitSeq(runner,base,[[2,1,splitPOnly],[1,2,splitAOnly],[1,3,splitAOnly]],true);
  assert.equal(normal[1].allocation.trades[key].qty,18.000024);
  const bad=plain(normal);bad[1].allocation.trades[key].qty+=0.000001;
  assert.equal((await syncTradePair(normal,base)).server.published.length,1);
  assert.equal((await syncTradePair(bad,base)).server.published.length,0);
  bad[1].savings={savedAt:'2026-11-12T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
  assert.equal((await syncAssetOnly(bad,normal,normal)).server.published.length,0);
});

test('단측 분할 뒤 실제 손절과 신·구 재매수는 수량과 가격을 자산 단위로 정정하고 취소한다',async()=>{
  for(const index of [2,3,4]){
    const [label,key,planner,allocation,pick,[qtyField,priceField]]=splitFixtures(10,10000)[index];
    const initial=[planner,{version:1,allocation}],sign=index===2?-1:1;
    for(const groups of [splitPOnly,splitAOnly]){
      const split=applySplitSeq(splitRunner(),initial,[[1,2,groups]],true),h=openSplitPair(split);
      const plannerOnly=groups===splitPOnly, qty=plannerOnly?18:9, price=plannerOnly?5500:11000;
      const assetQty=plannerOnly?9:18,assetPrice=plannerOnly?11000:5500;
      const edit=index===2?rec=>h.ctx.applyRebuyCut(0,rec):rec=>h.ctx.applyRebuyBuy(0,0,rec);
      edit({shares:qty,[priceField]:price,plannedShares:plannerOnly?20:10,partial:true});
      const corrected=readPair(h),record=corrected[1].allocation.trades[key];
      assert.deepEqual([pick(corrected[0])[qtyField],pick(corrected[0])[priceField]],[qty,price],label);
      assert.deepEqual([record.qty,record.price,record.items[0].shares],[assetQty,assetPrice,sign*assetQty],label);
      assert.equal((await syncTradePair(corrected,split)).server.published.length,1,label);
      edit(null);
      const a=readPair(h)[1].allocation;
      assert.equal(a.trades?.[key],undefined,label);
      assert.equal(a.groups[0].items[0].shares,(50-sign*10)*(plannerOnly?1:2),label);
    }
  }
});

test('단측 분할 뒤 실제 통합 매도 정정은 행별 자산 수량과 원래 체결 시각을 유지한다',async()=>{
  const h=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111')],alloc:testAllocation([
    testAsset('a','111111',9),{...testAsset('b','111111',20),tradeTicker:'069500'},
  ])});
  h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',4],['b',3]]));
  const base=readPair(h);base[1].allocation.trades[saleKey].at=splitAt;
  for(const groups of [splitPOnly,splitAOnly]){
    const split=applySplitSeq(splitRunner(),base,[[1,2,groups]],true),edit=openSplitPair(split);
    const plannerOnly=groups===splitPOnly,qty=plannerOnly?6:3,assetQty=plannerOnly?3:6;
    edit.ctx.recordPlanGroupFill(edit.ctx.state.plans[0],0,new Map([['a',qty]]));
    const corrected=readPair(edit),rec=corrected[1].allocation.trades[saleKey];
    assert.deepEqual(corrected[0].plans[0].fills[0].execution.rows.map(row=>row.qty),[qty,3]);
    assert.deepEqual([rec.at,rec.qty,rec.items.map(row=>row.shares)],[splitAt,assetQty+3,[-assetQty,-3]]);
    assert.equal((await syncTradePair(corrected,split)).server.published.length,1);
    edit.ctx.recordPlanQuantity(edit.ctx.state.plans[0],0,0);
    assert.deepEqual(readPair(edit)[1].allocation.groups[0].items.map(it=>it.shares),[plannerOnly?9:18,20]);
  }
});

test('단측 분할에 수량 반올림이 겹쳐 같은 수량이어도 정상 역비율 가격은 게시한다',async()=>{
  const runner=splitRunner(),[,key,planner,allocation]=splitFixtures(0.000001,10000)[0];
  const base=[planner,{version:1,allocation}];
  const pair=applySplitSeq(runner,base,[[3,2,splitPOnly]],true);
  assert.deepEqual([pair[0].plans[0].fills[0].qty,pair[0].plans[0].fills[0].price],[0.000001,15000]);
  assert.equal((await syncTradePair(pair,base)).server.published.length,1);
  const bad=plain(pair);bad[1].allocation.trades[key].price=9000;
  assert.equal((await syncTradePair(bad,pair)).server.published.length,0);
});

test('옛 이력 14개를 포함한 혼합 이력 200건에서 정상 체결 24건을 게시한다',async t=>{
  const runner=splitRunner(),{pair,base,keys}=interleavedSplitFixture(runner,14,186);
  assert.equal(pair[0].splitLog.length,200);
  assert.equal(keys.length,24);
  const start=performance.now(),result=measureSplitSearch(runner,pair,pair,pair);
  const elapsed=performance.now()-start;
  assert.equal(result.verdict,'ok');
  assert.ok(result.rounds>0&&result.rounds<2600000,`반올림 ${result.rounds}회`);
  t.diagnostic(`확정·옛 이력 200건 × 체결 24건, 기준·원격 포함 ${Math.round(elapsed)}ms / 반올림 ${result.rounds}회`);
  assert.equal((await syncTradePair(pair,base)).server.published.length,1);
  const bad=plain(pair);bad[1].allocation.trades[keys.at(-1)].price+=0.001;
  assert.match(measureSplitSearch(runner,bad,pair,pair).verdict,pairedBlocked);
});

test('단측 분할 뒤 같은 수량·같은 가격이 남은 반영은 모든 체결 종류와 플래너·자산 게시 경로에서 차단하고 원격 기록을 보존한다',async()=>{
  const runner=splitRunner();
  const groupAlloc=testAllocation([testAsset('t1','111111',50),testAsset('t2','069500',50)],{
    'sell:gp:0':{label:'통합 매도',at:splitAt,qty:13,price:null,value:13,items:[{id:'t1',shares:-10},{id:'t2',shares:-3}]},
  });
  const groupPlanner={futures:{levels:[]},plans:[makeSellPlan('gp','069500',{holdings:[{shares:20}],checked:[true,false],fills:{0:{
    plannedQty:13,qty:13,price:10000,execution:{group:true,sourcePrice:10000,plannedQty:25,qty:13,rows:[
      {targetId:'t1',ticker:'111111',price:10000,qty:10,plannedQty:20},
      {targetId:'t2',ticker:'069500',price:10000,qty:3,plannedQty:5},
    ]},
  }}})]};
  const cases=[
    ...splitFixtures(10,10000).map(([label,key,planner,allocation,pick,fields])=>({
      label,key,initial:[planner,{version:1,allocation}],pick,fields,hasPrice:true,
    })),
    {label:'통합 매도',key:'sell:gp:0',initial:[groupPlanner,{version:1,allocation:groupAlloc}],
      pick:p=>p.plans[0].fills[0].execution,fields:['qty',null],hasPrice:false},
  ];
  for(const {label,key,initial,pick,fields,hasPrice} of cases){
    for(const [dir,groups] of [['planner',splitPOnly],['assets',splitAOnly]]){
      const tag=`${label}/${dir}`;
      const split=applySplitSeq(runner,initial,[[1,2,groups]],true);
      // 정상 단측 분할은 플래너·자산 양쪽 경로에서 게시한다.
      assert.equal((await syncTradePair(split,initial)).server.published.length,1,`${tag} 정상 플래너 게시`);
      const splitAssetEdit=plain(split);
      splitAssetEdit[1].savings={savedAt:'2026-11-20T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
      assert.equal((await syncAssetOnly(splitAssetEdit,split,split)).server.published.length,1,`${tag} 정상 자산 게시`);

      // 잘못된 같은 수량·같은 가격 혼입: 플래너·자산 양쪽 게시 0회, 원격 기록 보존.
      const badSame=plain(split);
      const pNode=pick(badSame[0]),aRec=badSame[1].allocation.trades[key];
      if(dir==='planner'){
        aRec.qty=pNode[fields[0]];
        if(hasPrice)aRec.price=pNode[fields[1]];
      }else{
        pNode[fields[0]]=aRec.qty;
        if(hasPrice)pNode[fields[1]]=aRec.price;
      }
      const pBlocked=await syncTradePair(badSame,split);
      assert.equal(pBlocked.server.published.length,0,`${tag} 같은 수량·가격 플래너 차단`);
      assert.deepEqual(pBlocked.server.record(recordsFiles[0]),split[0],`${tag} 원격 플래너 보존`);
      assert.deepEqual(pBlocked.server.record(recordsFiles[1]),split[1],`${tag} 원격 자산 보존`);

      const aBad=plain(badSame);
      aBad[1].savings={savedAt:'2026-11-20T00:00:00Z',actual:[{ym:'2026-11',amount:200}]};
      const aBlocked=await syncAssetOnly(aBad,badSame,badSame);
      assert.equal(aBlocked.server.published.length,0,`${tag} 같은 수량·가격 자산 차단`);
      assert.deepEqual(aBlocked.server.record(recordsFiles[1]),badSame[1],`${tag} 자산 경로 원격 보존`);

      // 같은 수량·다른 가격 혼입 차단도 유지한다.
      if(hasPrice){
        const badDiff=plain(split);
        if(dir==='planner')badDiff[1].allocation.trades[key].qty=pick(badDiff[0])[fields[0]];
        else pick(badDiff[0])[fields[0]]=badDiff[1].allocation.trades[key].qty;
        const dBlocked=await syncTradePair(badDiff,split);
        assert.equal(dBlocked.server.published.length,0,`${tag} 같은 수량·다른 가격 차단`);
        assert.match(dBlocked.h.nodes.syncStatus.textContent,/가격의 분할 단위/,`${tag} 가격 단위 안내`);
      }
    }
  }
});

test('같은 수량·가격 검증에서도 대조군(미적용·옛 이력·반올림·분할일 분리·긴 옛 이력)과 성능을 유지한다',async t=>{
  const runner=splitRunner();
  // 1) 반올림으로 수량이 같아진 3:2 단측 분할에서 정상 역비율 가격은 허용, 같은 가격 혼입은 차단
  const [,rKey,rPlanner,rAlloc]=splitFixtures(0.000001,10000)[0];
  const rBase=[rPlanner,{version:1,allocation:rAlloc}];
  const rSplit=applySplitSeq(runner,rBase,[[3,2,splitPOnly]],true);
  assert.equal((await syncTradePair(rSplit,rBase)).server.published.length,1,'반올림 정상 역비율 게시');
  const rSamePrice=plain(rSplit);rSamePrice[1].allocation.trades[rKey].price=15000;
  assert.equal((await syncTradePair(rSamePrice,rSplit)).server.published.length,0,'반올림 같은 가격 혼입 차단');

  // 2) 해당 키에 적용되지 않는 분할(빈 trades·dismissed·체결 전 appliedAt)과 양쪽 다른 날 분할 뒤 가격 정정은 허용
  const [,key,planner,allocation]=splitFixtures(10,10000)[0];
  const base=[planner,{version:1,allocation}];
  for(const [label,entry] of [
    ['미적용 키',{id:'na1',ticker:'111111',from:1,to:2,exDate:'2026-11-10',appliedAt:'2026-11-10T00:00:00Z',planner:true,assets:false,plannerTrades:[],assetsTrades:[]}],
    ['dismissed',{id:'na2',ticker:'111111',from:1,to:2,exDate:'2026-11-10',appliedAt:'2026-11-10T00:00:00Z',planner:true,assets:false,dismissed:true}],
    ['체결 이전 분할',{id:'na3',ticker:'111111',from:1,to:2,exDate:'2026-10-20',appliedAt:'2026-10-20T00:00:00Z',planner:true,assets:false,plannerTrades:[key],assetsTrades:[]}],
  ]){
    const pair=plain(base);pair[0].splitLog=[entry];
    assert.equal((await syncTradePair(pair,base)).server.published.length,1,`${label} 허용`);
  }
  const separateDays=applySplitSeq(runner,base,[[1,2,splitPOnly],[1,2,splitAOnly]],true);
  separateDays[0].splitLog.splice(1,0,
    {id:'sd1',ticker:'111111',from:2,to:1,exDate:'2026-11-10',appliedAt:'2026-11-10T12:00:00Z',planner:true,assets:false},
    {id:'sd2',ticker:'111111',from:1,to:3,exDate:'2026-11-10',appliedAt:'2026-11-10T18:00:00Z',planner:true,assets:false},
  );
  const priceEdited=plain(separateDays);priceEdited[0].plans[0].fills[0].price=5100;
  assert.equal((await syncTradePair(priceEdited,base)).server.published.length,1,'다른 날 양쪽 분할+옛 이력 뒤 가격 정정 허용');

  // 3) 옛 이력: 제외된 체결은 허용, 원격에서 적용·제외가 확정된 단측 옛 이력의 혼입은 차단
  const legExcluded=plain(base);
  legExcluded[0].splitLog=[{id:'lo1',ticker:'111111',from:1,to:2,exDate:'2026-11-10',appliedAt:'2026-11-10T00:00:00Z',planner:true,assets:false}];
  assert.equal((await syncTradePair(legExcluded,base)).server.published.length,1,'옛 이력 미적용 체결 허용');
  const legPriceEdited=plain(legExcluded);legPriceEdited[0].plans[0].fills[0].price=10100;
  const legPriceStale=plain(applySplitSeq(runner,base,[[1,2,splitPOnly]],false));
  legPriceStale[0].splitLog[0].id='lo1';
  assert.equal((await syncTradePair(legPriceStale,legPriceEdited)).server.published.length,0,'원격 가격 정정(제외 확정) 뒤 옛 단측 분할 혼입 차단');
  const legApplied=applySplitSeq(runner,base,[[1,2,splitPOnly]],false);
  const legCorrupt=plain(legApplied);
  legCorrupt[1].allocation.trades[key].qty=20;legCorrupt[1].allocation.trades[key].price=5000;
  assert.equal((await syncTradePair(legCorrupt,legApplied)).server.published.length,0,'원격 확정 옛 단측 분할의 같은 수량·가격 혼입 차단');

  // 4) 양쪽 확정 1:2→1:3 뒤 중간 역상 없는 수량(1.000001) 정정 + 옛 이력 조합 허용
  const noPre=applySplitSeq(runner,base,[[1,2,{}],[1,3,{}]],true);
  noPre[0].splitLog.push(
    {id:'lx1',ticker:'111111',from:2,to:3,exDate:'2026-11-15',appliedAt:'2026-11-15T00:00:00Z',planner:true,assets:false},
    {id:'lx2',ticker:'111111',from:3,to:5,exDate:'2026-11-16',appliedAt:'2026-11-16T00:00:00Z',planner:true,assets:false},
  );
  noPre[0].plans[0].fills[0].qty=1.000001;noPre[1].allocation.trades[key].qty=1.000001;
  assert.equal((await syncTradePair(noPre,base)).server.published.length,1,'동일 경로 역상 없는 수량 정정 허용');

  // 5) 17건 옛 단측 이력에서 모두 제외된 체결과 기준·원격에 가격 정정이 남은 뒤 무관한 수정도 게시한다
  const {pair:longPair,base:longBase,keys:[longKey]}=splitSearchFixture(17,183);
  longPair[0].plans[0].fills[0].qty=10;longPair[0].plans[0].fills[0].price=10000;
  longPair[1].allocation.trades[longKey].qty=10;longPair[1].allocation.trades[longKey].price=10000;
  assert.equal((await syncTradePair(longPair,longBase)).server.published.length,1,'17건 옛 이력 전체 제외 게시');
  const longPrice=plain(longPair);longPrice[0].plans[0].fills[0].price=10100;
  const longPriceNext=plain(longPrice);longPriceNext[0].plans[0].note='가격 정정 뒤 메모';
  assert.equal((await syncTradePair(longPriceNext,longPrice)).server.published.length,1,'17건 옛 이력 기준·원격 가격 정정 뒤 게시');

  // 6) 14건 옛 이력 + 186건 확정 이력에서 제외된 24건 체결(qty===applied)도 중간 구간 가지치기로 빠르게 게시한다
  const {pair:exPair,base:exBase,keys:exKeys}=interleavedSplitFixture(runner,14,186,24);
  for(const [i,k] of exKeys.entries()){
    const q=1+i/10,pr=10000+i/4;
    exPair[0].plans[i].fills[0].qty=q;exPair[0].plans[i].fills[0].price=pr;
    exPair[1].allocation.trades[k].qty=q;exPair[1].allocation.trades[k].price=pr;
  }
  const started=performance.now(),measured=measureSplitSearch(runner,exPair,exPair,exPair);
  t.diagnostic(`같은 수량 24건, 200개 이력, 기준·원격 포함 ${Math.round(performance.now()-started)}ms / 반올림 ${measured.rounds}회`);
  assert.equal(measured.verdict,'ok');
  assert.ok(measured.rounds>0&&measured.rounds<1500000,`제외 24건 반올림 ${measured.rounds}회`);
  assert.equal((await syncTradePair(exPair,exBase)).server.published.length,1,'14건 옛 이력 제외 24건 게시');
});

test('누적 단측 분할(3:1→1:3, 1:2→1:3) 뒤 현재 단위 정수 정정·재정정·취소와 동기화가 일관되게 동작한다',async()=>{
  const runner=splitRunner();
  const makeInitial=()=>{
    const [,key,planner,allocation]=splitFixtures(12,12000)[0];
    allocation.groups[0].items[0].shares=60; // 최초 보유 72주에서 12주 매도 반영 상태
    return {key,pair:[planner,{version:1,allocation}]};
  };

  // 재현 A: 플래너 3:1 → 1:3 적용(최종 양쪽 동일 단위) 뒤 1주·11주·3주 정정, 취소, 1주 직접 동기화
  const {key:keyA,pair:baseA}=makeInitial();
  const splitA=applySplitSeq(runner,baseA,[[3,1,splitPOnly],[1,3,splitPOnly]],true);
  const hA=openSplitPair(splitA);
  for(const [qty,held] of [[1,71],[11,61],[3,69]]){
    hA.ctx.recordPlanQuantity(hA.ctx.state.plans[0],0,qty);
    const cur=readPair(hA),rec=cur[1].allocation.trades[keyA];
    assert.equal(cur[0].plans[0].fills[0].qty,qty,`재현 A ${qty}주 플래너 수량`);
    assert.deepEqual([rec.qty,rec.items[0].shares,cur[1].allocation.groups[0].items[0].shares],[qty,-qty,held],`재현 A ${qty}주 자산 반영`);
    assert.equal((await syncTradePair(cur,splitA)).server.published.length,1,`재현 A ${qty}주 플래너 게시`);
    const assetCopy=plain(cur);
    assetCopy[1].savings={savedAt:'2026-11-20T00:00:00Z',actual:[{ym:'2026-11',amount:qty*10}]};
    assert.equal((await syncAssetOnly(assetCopy,cur,cur)).server.published.length,1,`재현 A ${qty}주 자산 게시`);
  }
  hA.ctx.recordPlanQuantity(hA.ctx.state.plans[0],0,0);
  const cancelledA=readPair(hA);
  assert.equal(cancelledA[1].allocation.trades?.[keyA],undefined,'재현 A 취소 시 반영 삭제');
  assert.equal(cancelledA[1].allocation.groups[0].items[0].shares,72,'재현 A 취소 시 최초 보유 72주 복원');

  // 재현 A 직접 assertPaired(양쪽 1주@12,000원)
  const directA=plain(splitA);
  directA[0].plans[0].fills[0].qty=1;
  directA[1].allocation.trades[keyA].qty=1;
  directA[1].allocation.trades[keyA].items[0].shares=-1;
  assert.equal((await syncTradePair(directA,splitA)).server.published.length,1,'재현 A 1주 직접 동기화 허용');

  // 재현 B: 플래너 1:2 → 1:3 적용(72주@2,000원 vs 12주@12,000원) 뒤 18·17·19·20·21·2·18주 연속 정정 및 취소
  const {key:keyB,pair:baseB}=makeInitial();
  const splitB=applySplitSeq(runner,baseB,[[1,2,splitPOnly],[1,3,splitPOnly]],true);
  assert.deepEqual([splitB[0].plans[0].fills[0].qty,splitB[0].plans[0].fills[0].price],[72,2000]);
  assert.deepEqual([splitB[1].allocation.trades[keyB].qty,splitB[1].allocation.trades[keyB].price],[12,12000]);
  const hB=openSplitPair(splitB);
  for(const [qty,assetQty,shares,held,exact] of [
    [18,3,-3,69,undefined],
    [17,2.833333,-3,69,-2.833333],
    [19,3.166667,-3,69,-3.166667],
    [20,3.333333,-3,69,-3.333333],
    [21,3.5,-4,68,-3.5],
    [2,0.333333,0,72,-0.333333],
    [18,3,-3,69,undefined],
  ]){
    hB.ctx.recordPlanQuantity(hB.ctx.state.plans[0],0,qty);
    const cur=readPair(hB),rec=cur[1].allocation.trades[keyB];
    assert.equal(cur[0].plans[0].fills[0].qty,qty,`재현 B ${qty}주 플래너 수량`);
    assert.deepEqual([rec.qty,rec.price,rec.items[0].shares,cur[1].allocation.groups[0].items[0].shares,rec.items[0].exact],
      [assetQty,12000,shares,held,exact],`재현 B ${qty}주 자산 환산·계좌 반올림`);
    assert.equal((await syncTradePair(cur,splitB)).server.published.length,1,`재현 B ${qty}주 플래너 게시`);
    if(qty===17||qty===20||qty===2){
      const assetCopy=plain(cur);
      assetCopy[1].savings={savedAt:'2026-11-20T00:00:00Z',actual:[{ym:'2026-11',amount:qty*10}]};
      assert.equal((await syncAssetOnly(assetCopy,cur,cur)).server.published.length,1,`재현 B ${qty}주 자산 게시`);
    }
    if(qty===17){
      // 변조 대조군: 잘못된 환산 수량(2.833334·3·17)은 차단
      for(const badQty of [2.833334,3,17]){
        const bad=plain(cur);bad[1].allocation.trades[keyB].qty=badQty;
        assert.equal((await syncTradePair(bad,cur)).server.published.length,0,`재현 B 17주 변조(${badQty}) 차단`);
      }
    }
  }
  hB.ctx.recordPlanQuantity(hB.ctx.state.plans[0],0,0);
  const cancelledB=readPair(hB);
  assert.equal(cancelledB[1].allocation.trades?.[keyB],undefined,'재현 B 취소 시 반영 삭제');
  assert.equal(cancelledB[1].allocation.groups[0].items[0].shares,72,'재현 B 취소 시 최초 보유 72주 복원');

  // 재현 B + 옛 이력 4건(플래너 고정 1:2→1:3은 역상 null이라 splitRangeCheck가 null이며 directRatioCheck가 정상 환산을 통과시켜야 한다)
  const legB=applySplitSeq(runner,baseB,[[1,2,splitPOnly],[1,3,splitPOnly]],true,'lb');
  for(let i=0;i<4;i++){
    legB[0].splitLog.push({id:'lx'+i,ticker:'111111',from:2,to:1,exDate:'2026-11-20',appliedAt:`2026-11-20T00:0${i}:00Z`,planner:false,assets:true});
  }
  const legB17=plain(legB);
  legB17[0].plans[0].fills[0].qty=17;
  legB17[1].allocation.trades[keyB].qty=2.833333;
  assert.equal((await syncTradePair(legB17,baseB)).server.published.length,1,'재현 B 옛 이력 중간 구간 directRatioCheck 허용');
  const legB17Bad=plain(legB17);legB17Bad[1].allocation.trades[keyB].qty=2.833334;
  assert.equal((await syncTradePair(legB17Bad,baseB)).server.published.length,0,'재현 B 옛 이력 중간 구간 변조 차단');

  // 역분할(2:1 → 3:1) 뒤 가격 정정(72,001 → 12,000.1667) 허용 및 변조 차단
  const revSplit=applySplitSeq(runner,baseB,[[2,1,splitPOnly],[3,1,splitPOnly]],true,'rv');
  const revPair=plain(revSplit);
  const revH=openSplitPair(revSplit);
  revH.ctx._revArg=[{planner:revSplit[0],assets:revSplit[1]},keyB,{sign:-1,qty:2,price:72001}];
  const revConv=plain(vm.runInContext('linkedRecords.tradeEditInAssets(..._revArg)',revH.ctx));
  assert.equal(revConv.price,12000.1667,'역분할 누적 뒤 가격 직접 환산');
  revPair[0].plans[0].fills[0].price=72001;
  revPair[1].allocation.trades[keyB].price=12000.1667;
  assert.equal((await syncTradePair(revPair,revSplit)).server.published.length,1,'역분할 가격 정정 허용');
  const revBad=plain(revPair);revBad[1].allocation.trades[keyB].price=12000.1668;
  assert.equal((await syncTradePair(revBad,revSplit)).server.published.length,0,'역분할 가격 변조 차단');
});

test('일반·추종·통합 매도, 손절, 신·구 재매수와 단측·혼합 분할 방향에서도 현재 단위 정정·취소·동기화가 일치한다',async()=>{
  const runner=splitRunner();
  // 1) 일반 매도·단일 추종 ETF 매도·손절·신 재매수·구 재매수 × 플래너 단독·자산 단독·혼합 분할
  const directions=[
    ['P 1:2→1:3',[[1,2,splitPOnly],[1,3,splitPOnly]],17,2.833333,19,3.166667],
    ['P 3:1→1:3',[[3,1,splitPOnly],[1,3,splitPOnly]],1,1,11,11],
    ['P 2:1→1:3',[[2,1,splitPOnly],[1,3,splitPOnly]],17,11.333333,16,10.666667],
    ['A 3:1→1:3',[[3,1,splitAOnly],[1,3,splitAOnly]],1,1,11,11],
    ['A 2:1→3:1',[[2,1,splitAOnly],[3,1,splitAOnly]],5,0.833333,7,1.166667],
    ['혼합 P1:2→1:3 A1:5',[[1,2,splitPOnly],[1,3,splitPOnly],[1,5,splitAOnly]],17,14.166667,19,15.833333],
    ['혼합 P1:2→1:3 A1:3',[[1,2,splitPOnly],[1,3,splitPOnly],[1,3,splitAOnly]],17,8.5,19,9.5],
    ['혼합 P1:2→1:3 A1:2',[[1,2,splitPOnly],[1,3,splitPOnly],[1,2,splitAOnly]],17,5.666667,19,6.333333],
    ['혼합 P1:2→1:3 A2:1',[[1,2,splitPOnly],[1,3,splitPOnly],[2,1,splitAOnly]],17,1.416667,19,1.583333],
  ];
  for(const [idx,[label,key,planner,allocation,pick,[qtyField,priceField]]] of splitFixtures(12,12000).entries()){
    const initial=[planner,{version:1,allocation}];
    const sign=idx>=3?1:-1;
    const initialShares=50-sign*12; // 반영 취소 시 복원될 최초 보유량(매도·손절 62주, 매수 38주)
    for(const [dirName,steps,q1,a1,q2,a2] of directions){
      const tag=`${label}/${dirName}`;
      const split=applySplitSeq(runner,initial,steps,true,`d${idx}`);
      const h=openSplitPair(split);
      const edit=q=>{
        if(idx===0)h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,q);
        else if(idx===1){
          if(q===0)h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,0);
          else{
            h.ctx.state.plans[0].fills[0].execution.plannedQty=Math.max(h.ctx.state.plans[0].fills[0].execution.plannedQty,q);
            h.ctx.recordPlanExecution(h.ctx.state.plans[0],0,q,()=>{});
          }
        }else if(idx===2){
          h.ctx.applyRebuyCut(0,q?{shares:q,price:pick(split[0])[priceField],plannedShares:Math.max(72,q),partial:true}:null);
        }else{
          h.ctx.applyRebuyBuy(0,0,q?{shares:q,[priceField]:pick(split[0])[priceField],plannedShares:Math.max(72,q),partial:true}:null);
        }
      };
      // 1차 정정
      edit(q1);
      const c1=readPair(h),r1=c1[1].allocation.trades[key];
      assert.equal(pick(c1[0])[qtyField],q1,`${tag} 1차 플래너 수량`);
      assert.equal(r1.qty,a1,`${tag} 1차 자산 환산 수량`);
      assert.equal((await syncTradePair(c1,split)).server.published.length,1,`${tag} 1차 게시`);
      // 2차 재정정
      edit(q2);
      const c2=readPair(h),r2=c2[1].allocation.trades[key];
      assert.equal(pick(c2[0])[qtyField],q2,`${tag} 2차 플래너 수량`);
      assert.equal(r2.qty,a2,`${tag} 2차 자산 환산 수량`);
      assert.equal((await syncTradePair(c2,c1)).server.published.length,1,`${tag} 2차 게시`);
      // 취소 복원
      edit(0);
      const c0=readPair(h);
      assert.equal(c0[1].allocation.trades?.[key],undefined,`${tag} 취소 반영 삭제`);
      const expectedRestored=Number((split[1].allocation.groups[0].items[0].shares-split[1].allocation.trades[key].items[0].shares).toFixed(6));
      assert.equal(c0[1].allocation.groups[0].items[0].shares,expectedRestored,`${tag} 취소 최초 보유량 복원`);
    }
  }

  // 2) 서로 다른 종목 통합 매도(111111 + 069500): 누적 단측 분할 뒤 정정·재정정·0주 반올림 유지·취소·동기화
  const gh=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111')],alloc:testAllocation([
    testAsset('a','111111',24),{...testAsset('b','111111',40),tradeTicker:'069500'},
  ])});
  gh.ctx.recordPlanGroupFill(gh.ctx.state.plans[0],0,new Map([['a',12],['b',3]]));
  const gBase=readPair(gh);gBase[1].allocation.trades[saleKey].at=splitAt;

  // 2-a) 111111에 플래너 1:2→1:3, 069500에 플래너 1:2 적용 뒤 17주·19주·2주(0주 반올림) 정정 및 취소
  const gSplitB=applySplitSeq(runner,gBase,[[1,2,splitPOnly],[1,3,splitPOnly]],true,'gb');
  // 069500에도 별도 1:2 플래너 단측 분할 추가
  runner.ctx.fx={base:gSplitB,e:{id:'gb069',ticker:'069500',from:1,to:2,exDate:'2026-11-15',appliedAt:'2026-11-15T00:00:00Z'},groups:splitPOnly};
  const gMulti=plain(runTrade(runner,`(()=>{
    const [p,a]=fx.base,r=applySplit(p,a,splitPreview(p,a,fx.e),{groups:fx.groups});
    return [appendSplitLog(r.plannerData,{...fx.e,planner:r.plannerChanged,assets:r.assetsChanged,plannerTrades:r.plannerTrades,assetsTrades:r.assetsTrades}),r.assetsDoc];
  })()`));
  const ge=openSplitPair(gMulti);
  ge.ctx.recordPlanGroupFill(ge.ctx.state.plans[0],0,new Map([['a',17],['b',5]]));
  const g1=readPair(ge),gr1=g1[1].allocation.trades[saleKey];
  assert.deepEqual(g1[0].plans[0].fills[0].execution.rows.map(r=>r.qty),[17,5],'다중 종목 통합 매도 플래너 수량');
  assert.deepEqual([gr1.at,gr1.qty,gr1.items.map(r=>r.shares)],[splitAt,5.333333,[-3,-2]],'다중 종목 통합 매도 자산 환산·계좌 반올림');
  assert.equal((await syncTradePair(g1,gMulti)).server.published.length,1,'다중 종목 통합 매도 플래너 게시');
  const g1Asset=plain(g1);g1Asset[1].savings={savedAt:'2026-11-20T00:00:00Z',actual:[{ym:'2026-11',amount:50}]};
  assert.equal((await syncAssetOnly(g1Asset,g1,g1)).server.published.length,1,'다중 종목 통합 매도 자산 게시');
  // 잘못된 합계 변조 차단
  const g1Bad=plain(g1);g1Bad[1].allocation.trades[saleKey].qty=5.333334;
  assert.equal((await syncTradePair(g1Bad,g1)).server.published.length,0,'다중 종목 통합 매도 합계 변조 차단');
  // 모든 행이 계좌 0주로 반올림되는 정정(a=2주→0.333333, b=0주)에서도 반영 기록·시각을 유지해 재정정과 동기화가 이어진다
  ge.ctx.recordPlanGroupFill(ge.ctx.state.plans[0],0,new Map([['a',2],['b',0]]));
  const gZero=readPair(ge),grZero=gZero[1].allocation.trades[saleKey];
  assert.deepEqual([grZero.at,grZero.qty,grZero.items],[splitAt,0.333333,[{id:'a',shares:0,qty:0.333333}]],'0주 반올림 통합 매도 반영 유지');
  assert.deepEqual(gZero[1].allocation.groups[0].items.map(it=>it.shares),[24,40],'0주 반올림 시 계좌 보유량 원복');
  assert.equal((await syncTradePair(gZero,g1)).server.published.length,1,'0주 반올림 통합 매도 게시');
  // 0주 반올림 상태에서 18주·6주 재정정 → 3주+3주=6주 정확 반영
  ge.ctx.recordPlanGroupFill(ge.ctx.state.plans[0],0,new Map([['a',18],['b',6]]));
  const gRe=readPair(ge),grRe=gRe[1].allocation.trades[saleKey];
  assert.deepEqual([grRe.at,grRe.qty,grRe.items.map(r=>r.shares)],[splitAt,6,[-3,-3]],'0주 반올림 뒤 재정정 정확 환산');
  assert.equal((await syncTradePair(gRe,gZero)).server.published.length,1,'0주 반올림 뒤 재정정 게시');
  // 취소 복원
  ge.ctx.recordPlanQuantity(ge.ctx.state.plans[0],0,0);
  assert.deepEqual(readPair(ge)[1].allocation.groups[0].items.map(it=>it.shares),[24,40],'통합 매도 취소 최초 보유량 복원');

  // 2-b) 통합 매도 3:1 → 1:3 단측 분할 뒤 1주 정정
  const gSplitA=applySplitSeq(runner,gBase,[[3,1,splitPOnly],[1,3,splitPOnly]],true,'ga');
  const geA=openSplitPair(gSplitA);
  geA.ctx.recordPlanGroupFill(geA.ctx.state.plans[0],0,new Map([['a',1],['b',3]]));
  const gA1=readPair(geA),grA1=gA1[1].allocation.trades[saleKey];
  assert.deepEqual([grA1.qty,grA1.items.map(r=>r.shares)],[4,[-1,-3]],'통합 매도 3:1→1:3 1주 정정');
  assert.equal((await syncTradePair(gA1,gSplitA)).server.published.length,1,'통합 매도 3:1→1:3 게시');
});

test('누적 분할 단위가 같은 다른 경로(1:2→1:3 vs 1:6)의 가격 정정은 허용하고 다른 단위·수량 불일치는 차단한다',async()=>{
  const runner=splitRunner();
  const [,key,planner,allocation]=splitFixtures(12,12000)[0];
  const initial=[planner,{version:1,allocation}];
  const split=applySplitSeq(runner,initial,[[1,2,splitPOnly],[1,3,splitPOnly],[1,6,splitAOnly]],true,'eq');
  assert.deepEqual([split[0].plans[0].fills[0].qty,split[0].plans[0].fills[0].price],[72,2000]);
  assert.deepEqual([split[1].allocation.trades[key].qty,split[1].allocation.trades[key].price],[72,2000]);
  assert.equal((await syncTradePair(split,initial)).server.published.length,1,'동일 누적 단위 정정 전 허용');

  // 플래너 가격만 2,100원으로 정정 (기준·원격은 정정 전 정상 기록)
  const priceEdited=plain(split);
  priceEdited[0].plans[0].fills[0].price=2100;
  assert.equal((await syncTradePair(priceEdited,split)).server.published.length,1,'동일 누적 단위 다른 경로 가격 정정 플래너 게시');
  const assetCopy=plain(priceEdited);
  assetCopy[1].savings={savedAt:'2026-11-20T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
  assert.equal((await syncAssetOnly(assetCopy,priceEdited,priceEdited)).server.published.length,1,'동일 누적 단위 다른 경로 가격 정정 자산 게시');

  // 고정 1:2→1:3 vs 1:6과 미적용 옛 이력 4건이 함께 있을 때 sameUnitCheck 가지치기가 동일 누적 단위 가격 정정을 통과시킨다
  const legSplit=applySplitSeq(runner,initial,[[1,2,splitPOnly],[1,3,splitPOnly],[1,6,splitAOnly]],true,'eql');
  for(let i=0;i<4;i++){
    legSplit[0].splitLog.push({id:'eqlx'+i,ticker:'111111',from:1,to:2,exDate:'2026-11-20',appliedAt:`2026-11-20T00:0${i}:00Z`,planner:true,assets:false});
  }
  const legEdited=plain(legSplit);legEdited[0].plans[0].fills[0].price=2100;
  assert.equal((await syncTradePair(legEdited,initial)).server.published.length,1,'옛 이력 혼합 동일 누적 단위 가격 정정 sameUnitCheck 허용');

  // 변조 대조군 1: 동일 누적 단위라도 수량이 다르면(73 vs 72) 차단
  const badQty=plain(split);badQty[0].plans[0].fills[0].qty=73;
  assert.equal((await syncTradePair(badQty,split)).server.published.length,0,'동일 누적 단위 수량 불일치 차단');

  // 변조 대조군 2: 최종 누적 단위가 다르면(1:2→1:3 vs 1:2) 같은 수량의 가격 정정도 차단
  const diffUnit=applySplitSeq(runner,initial,[[1,2,splitPOnly],[1,3,splitPOnly],[1,2,splitAOnly]],true,'df');
  const diffBad=plain(diffUnit);
  diffBad[1].allocation.trades[key].qty=72;
  diffBad[0].plans[0].fills[0].price=2100;
  const blocked=await syncTradePair(diffBad,diffUnit);
  assert.equal(blocked.server.published.length,0,'다른 누적 단위 가격 정정 차단');
  assert.match(blocked.h.nodes.syncStatus.textContent,/가격의 분할 단위/);
});

async function lateSplitPublications(pair,basis){
  const scheduler=ctx=>{ctx.MessageChannel=MessageChannel;ctx.performance=performance;};
  const local=plain(pair);
  local[1].savings={savedAt:'2026-11-24T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
  const planner=await syncTradePair(pair,basis,h=>scheduler(h.ctx));
  const assets=await syncAssetOnly(local,pair,pair,scheduler);
  return [planner.server.published.length,assets.server.published.length];
}

test('4차 역분할 뒤 단측 3:1→1:6의 새 수량 정정은 양쪽 현재 단위로 게시한다',async t=>{
  const runner=splitRunner(),[,key,planner,allocation]=splitFixtures(12,12000)[0];
  const base=[planner,{version:1,allocation}],split=applySplitSeq(runner,base,[[3,1,splitPOnly],[1,6,splitPOnly]],true);
  const h=openSplitPair(split),actual=[];
  assert.deepEqual([split[0].plans[0].fills[0].qty,split[0].plans[0].fills[0].price],[24,6000]);
  for(const qty of [1,2,3,5,6,11]){
    const pair=plain(split);
    pair[0].plans[0].fills[0].qty=qty;pair[1].allocation.trades[key].qty=qty/2;
    pair[1].allocation.trades[key].items[0].shares=-Math.round(qty/2);
    pair[1].allocation.groups[0].items[0].shares=62-Math.round(qty/2);
    const converted=plain(vm.runInContext('linkedRecords',h.ctx).tradeEditInAssets({planner:split[0],assets:split[1]},key,{qty,price:6000}));
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,qty);
    const edited=readPair(h);
    const published=await lateSplitPublications(pair,split);
    actual.push([qty,converted?.qty??null,edited[0].plans[0].fills[0].qty,edited[1].allocation.trades[key].qty,published]);
    if(edited[0].plans[0].fills[0].qty===qty)assert.deepEqual(await lateSplitPublications(edited,split),[1,1]);
  }
  t.diagnostic(JSON.stringify(actual));
  assert.deepEqual(actual,[1,2,3,5,6,11].map(qty=>[qty,qty/2,qty,qty/2,[1,1]]));
  const bad=readPair(h);bad[1].allocation.trades[key].qty=5.500001;
  assert.deepEqual(await lateSplitPublications(bad,split),[0,0]);
  h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,0);
  assert.equal(readPair(h)[1].allocation.groups[0].items[0].shares,62);
});

test('4차 먼저 정정한 일반 매도의 후속 자산 분할은 17주를 복원하고 다음 정정·취소가 이어진다',async t=>{
  const runner=splitRunner(),[,key,planner,allocation]=splitFixtures(12,12000)[0];
  const steps=[[1,2,splitPOnly],[1,3,splitPOnly]];
  const split=applySplitSeq(runner,[planner,{version:1,allocation}],steps,true,'p');
  const h=openSplitPair(split);
  h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,17);
  const corrected=readPair(h);
  assert.equal(corrected[1].allocation.trades[key].qty,2.833333);
  assert.deepEqual(await lateSplitPublications(corrected,split),[1,1]);
  const half=applySplitSeq(runner,corrected,[[1,2,splitAOnly]],true,'a');
  assert.equal(half[1].allocation.trades[key].qty,5.666667);
  assert.deepEqual(await lateSplitPublications(half,corrected),[1,1]);
  const caught=applySplitSeq(runner,half,[[1,3,splitAOnly]],true,'a-last');
  const record=caught[1].allocation.trades[key],next=openSplitPair(caught);
  next.ctx.recordPlanQuantity(next.ctx.state.plans[0],0,19);
  const edited=readPair(next);
  const actual=[record.qty,record.price,await lateSplitPublications(caught,corrected),edited[1].allocation.trades[key].qty];
  t.diagnostic(JSON.stringify(actual));
  assert.deepEqual(actual,[17,2000,[1,1],19]);
  assert.deepEqual(await lateSplitPublications(edited,caught),[1,1]);
  next.ctx.recordPlanQuantity(next.ctx.state.plans[0],0,0);
  assert.equal(readPair(next)[1].allocation.trades?.[key],undefined);
  assert.equal(readPair(next)[1].allocation.groups[0].items[0].shares,372);
});

test('4차 통합 매도의 후속 자산 분할은 계좌 반영량과 체결 환산량을 각각 유지한다',async t=>{
  const runner=splitRunner(),h=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111')],alloc:testAllocation([
    testAsset('a','111111',24),{...testAsset('b','111111',40),tradeTicker:'069500'},
  ])});
  h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',12],['b',3]]));
  const base=readPair(h);base[1].allocation.trades[saleKey].at=splitAt;
  const plan=applySplitSeq(runner,base,[[1,2,splitPOnly],[1,3,splitPOnly]],true,'gp');
  const results=[];
  for(const [qty,other] of [[2,0],[2,3],[17,0],[17,3]]){
    const before=openSplitPair(plan);
    before.ctx.recordPlanGroupFill(before.ctx.state.plans[0],0,new Map([['a',qty],['b',other]]));
    const corrected=readPair(before);
    assert.ok(corrected[1].allocation.trades?.[saleKey],`${qty}/${other}주 정정 기록 보존`);
    const caught=applySplitSeq(runner,corrected,[[1,2,splitAOnly],[1,3,splitAOnly]],true,'ga');
    const rec=caught[1].allocation.trades[saleKey],edit=openSplitPair(caught);
    const selected=caught[0].splitLog.slice(-2).map(log=>log.assetsTrades.includes(saleKey));
    if(qty===2&&other){
      const noHolding=plain(caught);
      noHolding[1].allocation.groups[0].items[0].shares=0;
      const changeOther=openSplitPair(noHolding);
      changeOther.ctx.recordPlanGroupFill(changeOther.ctx.state.plans[0],0,new Map([['b',2]]));
      const partial=readPair(changeOther)[1].allocation.trades[saleKey];
      assert.equal(partial.qty,4);
      assert.equal(partial.items.find(row=>row.id==='a').shares,0);
    }
    // 둘째 종목만 정정하면 첫째 종목의 기존 계좌 증감(0 또는 -18)을 다시 반올림하지 않는다.
    if(other){
      edit.ctx.recordPlanGroupFill(edit.ctx.state.plans[0],0,new Map([['b',2]]));
      const partial=readPair(edit)[1].allocation.trades[saleKey];
      assert.equal(partial.items.find(row=>row.id==='a').shares,rec.items.find(row=>row.id==='a').shares);
      edit.ctx.recordPlanGroupFill(edit.ctx.state.plans[0],0,new Map([['b',other]]));
    }
    edit.ctx.recordPlanGroupFill(edit.ctx.state.plans[0],0,new Map([['a',18]]));
    const changed=readPair(edit);
    results.push([qty,other,rec.qty,rec.items.map(r=>[r.id,r.shares,r.qty??null]).sort(),selected,await lateSplitPublications(caught,corrected),changed[1].allocation.trades[saleKey].qty]);
    assert.deepEqual(await lateSplitPublications(changed,caught),[1,1]);
    edit.ctx.recordPlanQuantity(edit.ctx.state.plans[0],0,0);
    assert.deepEqual(readPair(edit)[1].allocation.groups[0].items.map(it=>it.shares),[144,40]);
    if(qty===17&&other===0){
      const later=applySplitSeq(runner,caught,[[1,2,splitAOnly]],true,'later');
      const amount=later[1].allocation.trades[saleKey];
      assert.deepEqual([amount.qty,amount.items[0].qty,amount.items[0].shares],[34,34,-36]);
      assert.deepEqual(await lateSplitPublications(later,caught),[1,1]);
    }
  }
  // 두 실제 종목 모두 0주로 반영돼도 각 분할에서 자신의 체결 환산량만 바뀐다.
  const bothPlan=applySplitSeq(runner,plan,[[1,2,splitPOnly,'069500'],[1,3,splitPOnly,'069500']],true,'other-p');
  const allZero=openSplitPair(bothPlan);
  allZero.ctx.recordPlanGroupFill(allZero.ctx.state.plans[0],0,new Map([['a',2],['b',2]]));
  const bothEdited=readPair(allZero);
  assert.deepEqual(bothEdited[1].allocation.trades[saleKey].items.map(row=>row.shares),[0,0]);
  const bothCaught=applySplitSeq(runner,bothEdited,[
    [1,2,splitAOnly],[1,3,splitAOnly],[1,2,splitAOnly,'069500'],[1,3,splitAOnly,'069500'],
  ],true,'both-a');
  assert.deepEqual(bothCaught[1].allocation.trades[saleKey].items.map(row=>[row.shares,row.qty]),[[0,2],[0,2]]);
  assert.equal(bothCaught[1].allocation.trades[saleKey].qty,4);
  assert.ok(bothCaught[0].splitLog.slice(-4).every(log=>log.assetsTrades.includes(saleKey)));
  assert.deepEqual(await lateSplitPublications(bothCaught,bothEdited),[1,1]);
  const bothReopened=openSplitPair(bothCaught);
  bothReopened.ctx.recordPlanGroupFill(bothReopened.ctx.state.plans[0],0,new Map([['a',18]]));
  assert.deepEqual(readPair(bothReopened)[1].allocation.trades[saleKey].items.map(row=>row.shares),[-18,0]);
  bothReopened.ctx.recordPlanQuantity(bothReopened.ctx.state.plans[0],0,0);
  assert.deepEqual(readPair(bothReopened)[1].allocation.groups[0].items.map(it=>it.shares),[144,240]);
  t.diagnostic(JSON.stringify(results));
  assert.deepEqual(results,[
    [2,0,2,[['a',0,2]],[true,true],[1,1],18],
    [2,3,5,[['a',0,2],['b',-3,null]],[true,true],[1,1],21],
    [17,0,17,[['a',-18,17]],[true,true],[1,1],18],
    [17,3,20,[['a',-18,17],['b',-3,null]],[true,true],[1,1],21],
  ]);
});


test('4차 과거 분할 역상이 있는 체결은 후속 분할에도 단계별 반올림을 보존한다',async()=>{
  const runner=splitRunner(),[,key,planner,allocation]=splitFixtures(1.000001,12000)[0];
  const base=[planner,{version:1,allocation}];
  const plan=applySplitSeq(runner,base,[[2,3,splitPOnly]],true,'history-p');
  assert.equal(plan[0].plans[0].fills[0].qty,1.500001);
  const assets=applySplitSeq(runner,plan,[[1,3,splitAOnly]],true,'history-a');
  assert.equal(assets[1].allocation.trades[key].qty,3.000003);
  assert.deepEqual(await lateSplitPublications(assets,plan),[1,1]);
});

test('4차 아직 분할 단위를 설명할 수 없는 통합 매도는 입력을 보류하고 원본을 유지한다',()=>{
  const runner=splitRunner(),[,key,planner,allocation]=splitFixtures(12,12000)[0];
  planner.plans[0].fills[0].execution={group:true,qty:12,plannedQty:12,sourcePrice:12000,
    rows:[{targetId:'t1',ticker:'111111',unit:'shares',qty:12,plannedQty:12,price:12000,currency:'KRW'}]};
  const split=applySplitSeq(runner,[planner,{version:1,allocation}],[[1,2,splitPOnly]],true);
  split[1].allocation.trades[key].qty=13;
  const h=openSplitPair(split),before=diskPair(h);
  h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['t1',18]]));
  assert.deepEqual(diskPair(h),before);
  assert.match(h.alerts.at(-1),/기존 체결의 분할 단위/);
});

test('4차 추종 ETF·손절·신구 재매수도 뒤늦게 자산 분할을 적용하고 다음 입력을 이어 간다',async()=>{
  const runner=splitRunner();
  for(const [index,[label,key,planner,allocation,pick,[qtyField,priceField]]] of splitFixtures(12,12000).slice(1).entries()){
    const split=applySplitSeq(runner,[planner,{version:1,allocation}],[[1,2,splitPOnly],[1,3,splitPOnly]],true,'p');
    function edit(h,qty){
      const price=pick(h.ctx.state)?.[priceField];
      const plannedShares=72;
      if(index===0)h.ctx.recordPlanExecution(h.ctx.state.plans[0],0,qty,()=>{});
      else if(index===1)h.ctx.applyRebuyCut(0,qty?{shares:qty,price,plannedShares,partial:true}:null);
      else h.ctx.applyRebuyBuy(0,0,qty?{shares:qty,[priceField]:price,plannedShares,partial:true}:null);
    }
    const h=openSplitPair(split);
    edit(h,17);
    const corrected=readPair(h);
    assert.equal(corrected[1].allocation.trades[key].qty,2.833333,label);
    const caught=applySplitSeq(runner,corrected,[[1,2,splitAOnly],[1,3,splitAOnly]],true,'a');
    assert.deepEqual([pick(caught[0])[qtyField],caught[1].allocation.trades[key].qty],[17,17],label);
    assert.deepEqual(await lateSplitPublications(caught,corrected),[1,1],label);
    const next=openSplitPair(caught);
    edit(next,19);
    assert.equal(readPair(next)[1].allocation.trades[key].qty,19,label);
    edit(next,0);
    assert.equal(readPair(next)[1].allocation.trades?.[key],undefined,label);
  }
});

test('5차 현재 수량 정정의 기준은 후속 플래너 분할 뒤에도 검증과 다음 정정에 이어진다',async()=>{
  const runner=splitRunner(),[,key,planner,allocation]=splitFixtures(12,12000)[0];
  const base=[planner,{version:1,allocation}];
  const split=applySplitSeq(runner,base,[[1,2,splitPOnly],[1,3,splitPOnly]],true,'p');
  const h=openSplitPair(split);
  h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,17);
  const corrected=readPair(h);
  assert.equal(corrected[1].allocation.trades[key].qty,2.833333);
  assert.deepEqual(await lateSplitPublications(corrected,split),[1,1]);

  const next=applySplitSeq(runner,corrected,[[3,1,splitPOnly]],true,'contract');
  assert.deepEqual([next[0].plans[0].fills[0].qty,next[1].allocation.trades[key].qty],[5.666667,2.833333]);
  assert.deepEqual(await lateSplitPublications(next,corrected),[1,1]);
  assert.deepEqual(next[1].allocation.trades[key].splitBasis,{qty:17,planner:['p0','p1']});
  for(const forge of [
    record=>{record.qty=2.833334;},
    record=>{record.splitBasis.planner.reverse();},
    record=>{record.splitBasis.qty=17.000006;},
    record=>{record.splitBasis.qty=18;record.qty=3;},
  ]){
    const bad=plain(next);
    forge(bad[1].allocation.trades[key]);
    assert.deepEqual(await lateSplitPublications(bad,next),[0,0]);
  }
  const malformed=plain(next);
  malformed[1].allocation.trades[key].splitBasis.planner={0:"p0",length:1};
  runner.ctx.badAssets=malformed[1];
  assert.throws(()=>runTrade(runner,'externalData.assets(badAssets)'),/splitBasis/);
  const caught=applySplitSeq(runner,next,[[1,2,splitAOnly]],true,'align');
  assert.equal(caught[1].allocation.trades[key].qty,5.666667);
  assert.deepEqual(await lateSplitPublications(caught,next),[1,1]);
  const reopened=openSplitPair(next);
  reopened.ctx.recordPlanQuantity(reopened.ctx.state.plans[0],0,6);
  const again=readPair(reopened);
  assert.deepEqual([again[0].plans[0].fills[0].qty,again[1].allocation.trades[key].qty],[6,3]);
  assert.deepEqual(await lateSplitPublications(again,next),[1,1]);
  reopened.ctx.recordPlanQuantity(reopened.ctx.state.plans[0],0,0);
  const cancelled=readPair(reopened);
  assert.equal(cancelled[1].allocation.trades?.[key],undefined);
  assert.equal(cancelled[1].allocation.groups[0].items[0].shares,62);
});

test('5차 손실 단계가 있는 수량 정정과 독립 자산 분할은 실행 순서가 달라도 검증된다',async()=>{
  const runner=splitRunner(),[,key,planner,allocation]=splitFixtures(12,12000)[0];
  const base=[planner,{version:1,allocation}];
  const p=applySplitSeq(runner,base,[[3,1,splitPOnly],[1,6,splitPOnly]],true,'p');
  const assetSplit=pair=>applySplitSeq(runner,pair,[[1,4,splitAOnly]],true,'asset');
  function edit(pair){
    const h=openSplitPair(pair);
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,1);
    return readPair(h);
  }
  const corrected=edit(p);
  assert.equal(corrected[1].allocation.trades[key].qty,0.5);
  const catchup=assetSplit(corrected),assetFirst=assetSplit(p);
  for(const [pair,before] of [[catchup,corrected],[edit(assetFirst),assetFirst]]){
    const rec=pair[1].allocation.trades[key];
    assert.deepEqual([pair[0].plans[0].fills[0].qty,rec.qty,rec.price],[1,2,3000]);
    assert.deepEqual(await lateSplitPublications(pair,before),[1,1]);
    const bad=plain(pair);bad[1].allocation.trades[key].qty=2.000001;
    assert.deepEqual(await lateSplitPublications(bad,pair),[0,0]);
    const unproven=plain(pair);delete unproven[1].allocation.trades[key].splitBasis;
    assert.deepEqual(await lateSplitPublications(unproven,pair),[0,0]);
  }
});

test('5차 옛 이력의 가능한 선택이 같은 후속 환산을 지지할 때만 그 환산을 쓴다',async()=>{
  const runner=splitRunner(),[,key,planner,allocation]=splitFixtures(12,12000)[0];
  const base=[planner,{version:1,allocation}];
  const current=applySplitSeq(runner,base,[[1,2,splitPOnly],[1,3,splitPOnly]],true,'p');
  const edit=openSplitPair(current);
  edit.ctx.recordPlanQuantity(edit.ctx.state.plans[0],0,17);
  const corrected=readPair(edit);
  delete corrected[1].allocation.trades[key].splitBasis; // 5차 전 정정 기록
  const entry={id:'old',ticker:'111111',from:1,to:5,planner:true,assets:false,exDate:'2026-11-09',appliedAt:'2026-11-09T00:00:00Z'};
  const legacy=plain(corrected);legacy[0].splitLog.unshift(entry);
  const explicit=plain(legacy);Object.assign(explicit[0].splitLog[0],{plannerTrades:[],assetsTrades:[]});
  const impossible=plain(explicit);impossible[0].splitLog[0].plannerTrades=[key];
  assert.deepEqual(await lateSplitPublications(legacy,legacy),[1,1],'저축 변경을 실제 자산 저장 경로로 게시');
  assert.deepEqual(await lateSplitPublications(explicit,corrected),[1,1]);
  assert.deepEqual(await lateSplitPublications(impossible,corrected),[0,0]);
  for(const old of [legacy,explicit]){
    const half=applySplitSeq(runner,old,[[1,2,splitAOnly]],true,'a');
    const caught=applySplitSeq(runner,half,[[1,3,splitAOnly]],true,'end');
    assert.equal(half[1].allocation.trades[key].qty,5.666667);
    assert.equal(caught[1].allocation.trades[key].qty,17);
    assert.deepEqual(await lateSplitPublications(caught,old),[1,1]);
  }

  const ambiguous=plain(corrected);
  ambiguous[0].plans[0].fills[0].price=1800;
  ambiguous[1].allocation.trades[key].price=10800;
  const ambiguityBase=plain(ambiguous);
  ambiguous[0].splitLog.push({...entry,from:3,to:1,assets:true,exDate:'2026-11-15',appliedAt:'2026-11-15T00:00:00Z'});
  for(const selected of [false,true]){
    const scoped=plain(ambiguous);
    Object.assign(scoped[0].splitLog.at(-1),{plannerTrades:selected?[key]:[],assetsTrades:selected?[key]:[]});
    assert.deepEqual(await lateSplitPublications(scoped,ambiguityBase),[1,1]);
  }
  const half=applySplitSeq(runner,ambiguous,[[1,2,splitAOnly]],true,'ambiguous');
  assert.equal(half[1].allocation.trades[key].qty,5.666666,'다른 과거 역상이 가능하면 원래 반올림 유지');
});

function savedSplitSaleGroup(){
  const h=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111')],alloc:testAllocation([
    testAsset('a','111111',24),{...testAsset('b','111111',40),tradeTicker:'069500'},
  ])});
  h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',12],['b',3]]));
  const pair=readPair(h);pair[1].allocation.trades[saleKey].at=splitAt;
  return pair;
}

test('삭제 계좌는 같은 회차의 분할을 실제 재생한 경우에만 두 화면에서 동기화한다',async()=>{
  const runner=splitRunner(),base=savedSplitSaleGroup();
  base[1].allocation.groups[0].items=base[1].allocation.groups[0].items.filter(row=>row.id!=='a');
  const setup=h=>vm.runInContext(loadFile('split-adjust.js'),h.ctx);
  const assetSetup=ctx=>{
    vm.runInContext(loadFile('split-adjust.js'),ctx);
    vm.runInContext(loadFile('purchase-history.js'),ctx);
  };
  const ctx=runner.ctx;
  const merge=vm.runInContext('(b,l,r,m)=>{const pair=([planner,assets])=>({planner,assets});return mergeAssets(l[1],r[1],b[1],m,linkedRecords.detachedSaleTransition(pair(b),pair(l),pair(r))).doc}',ctx);
  const variants=[
    ['split',[[1,2,{}]],true],['reverse',[[2,1,{}]],true],
    ['cumulative',[[1,2,{}],[2,3,{}]],true],['partial',[[1,2,splitAOnly]],true],['legacy',[[1,2,{}]],false],
  ];
  for(const [label,steps,scoped] of variants){
    const pair=applySplitSeq(runner,base,steps,scoped,label), next=pair[1].allocation.trades[saleKey];
    assert.notDeepEqual(next.items[0],base[1].allocation.trades[saleKey].items[0],label);
    ctx.checkPair=pair;
    assert.doesNotThrow(()=>vm.runInContext('externalData.assets(checkPair[1]);linkedRecords.assertPaired({planner:checkPair[0],assets:checkPair[1]})',ctx));
    for(const choices of [undefined,new Map(),new Map([[saleKey,next]])])for(const remote of [pair,base]){
      const result=merge(base,pair,remote,choices);
      assert.deepEqual(plain(result.allocation.trades[saleKey]),next,label);
    }
    const assets=plain(pair);
    assets[1].savings={savedAt:'2026-11-13T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
    const assetsOnly=await syncAssetOnly(assets,pair,base,assetSetup);
    assert.equal(assetsOnly.server.published.length,1,label);
    assert.equal(assetsOnly.status.state,'done');
    const coupled=await syncTradePair(pair,base,setup);
    assert.equal(coupled.server.published.length,1,label);
    const changed=plain(pair);
    changed[1].allocation.trades[saleKey].items[0].shares--;
    const moved=plain(pair);
    moved[1].allocation.trades['sell:stable:1']=moved[1].allocation.trades[saleKey];delete moved[1].allocation.trades[saleKey];
    for(const malformed of [changed,moved]){
      for(const choice of [undefined,new Map(),new Map([[saleKey,malformed[1].allocation.trades[saleKey]]])]){
        assert.throws(()=>merge(base,malformed,malformed,choice),/보유량을 함께 맞출 수 없어/,label);
      }
    }
  }
  // 같은 회차의 서로 다른 분할은 선택 없이 조합하지 않는다.
  const left=applySplitSeq(runner,base,[[1,2,{}]],true,'lhs');
  const right=applySplitSeq(runner,base,[[1,3,{}]],true,'rhs');
  assert.throws(()=>merge(base,left,right),/보유량을 함께 맞출 수 없어/);
  assert.deepEqual(plain(merge(base,left,right,new Map([[saleKey,left[1].allocation.trades[saleKey]]])).allocation.trades[saleKey]),
    left[1].allocation.trades[saleKey]);
  const forged=plain(left[1].allocation.trades[saleKey]);
  forged.items[1].shares--;
  assert.throws(()=>merge(base,left,right,new Map([[saleKey,forged]])),/보유량을 함께 맞출 수 없어/);

});

test('삭제 계좌 분할의 saveSection은 검증된 쌍만 쓰고 두 번째 쓰기가 실패하면 원복한다',()=>{
  const base=savedSplitSaleGroup();
  base[1].allocation.groups[0].items.shift();
  const transformed=applySplitSeq(splitRunner(),base,[[1,2,{}]],true,'local-detached');
  for(const mode of ['valid','no-proof','wrong-row','asset-write','planner-write']){
    const h=openSplitPair(base),before=diskPair(h), [p,a]=plain(transformed);
    vm.runInContext(loadFile('split-adjust.js'),h.ctx);
    if(mode==='wrong-row')a.allocation.trades[saleKey].items[0].shares--;
    const fail=failTradeWrite(h,k=>k===(mode==='asset-write'?assetTradeKey:mode==='planner-write'?plannerTradeKey:'never'));
    h.ctx.testSplit=[p,a];
    h.ctx.useProof=mode!=='no-proof';
    const saved=runTrade(h,`saveLinkedTrade(()=>assetStore.saveSection('allocation',testSplit[1].allocation,
      useProof?{before:state,after:testSplit[0]}:undefined)===true&&save(testSplit[0])===true)`);
    fail();
    assert.equal(saved,mode==='valid',mode);
    if(saved){
      const [planner,assets]=readPair(h);
      assert.deepEqual(planner.splitLog,p.splitLog);
      assert.deepEqual(assets.allocation.trades,a.allocation.trades);
      assert.deepEqual(assets.allocation.groups,a.allocation.groups);
    }else assert.deepEqual(diskPair(h),before,mode);
  }
});

test('다른 탭의 삭제 계좌 분할 쌍도 실제 적용 결과만 받아들인다',()=>{
  const base=savedSplitSaleGroup();
  base[1].allocation.groups[0].items.shift();
  const result=applySplitSeq(splitRunner(),base,[[1,2,{}],[2,3,{}]],true,'from-tab');
  for(const tampered of [false,true]){
    const h=makePlanHarness({realStorage:true,storage:makeStorage({[plannerTradeKey]:JSON.stringify(base[0]),[assetTradeKey]:JSON.stringify(base[1])})}), [p,a]=plain(result);
    for(const file of ['linked-records.js','split-adjust.js'])vm.runInContext(loadFile(file),h.ctx);
    if(tampered)a.allocation.trades[saleKey].items[0].shares--;
    h.storage.setItem(plannerTradeKey,JSON.stringify(p));h.storage.setItem(assetTradeKey,JSON.stringify(a));
    assert.equal(h.assetStore.absorbLocal(),!tampered);
    assert.deepEqual(plain(h.assetStore.doc.allocation.trades),tampered?base[1].allocation.trades:a.allocation.trades);
  }
});

test('다른 탭은 자산 원장이 같아도 삭제 계좌 체결 원본 변경을 확인한다',()=>{
  const base=savedSplitSaleGroup();
  base[1].allocation.groups[0].items.shift();
  const split=applySplitSeq(splitRunner(),base,[[2,1,splitPOnly]],true,'local-planner-only');
  const bad=plain(base);bad[0].plans[0].fills[0].execution.rows[0].price++;
  // 계획을 통째로 지운 다른 탭은 삭제 계좌 반영을 그대로 두므로 자산 기록을 받아들인다.
  const deleted=plain(base);deleted[0].plans=[];
  for(const [p,allowed] of [[bad[0],false],[split[0],true],[deleted[0],true]]){
    const h=makePlanHarness({realStorage:true,storage:makeStorage({[plannerTradeKey]:JSON.stringify(base[0]),[assetTradeKey]:JSON.stringify(base[1])})});
    for(const file of ['linked-records.js','split-adjust.js'])vm.runInContext(loadFile(file),h.ctx);
    const raw=h.storage.getItem(assetTradeKey);
    h.storage.setItem(plannerTradeKey,JSON.stringify(p));
    assert.equal(h.assetStore.absorbLocal(),allowed);
    assert.equal(h.storage.getItem(assetTradeKey),raw);
    assert.equal(h.assetStore.localSaveFailed,!allowed);
  }
});

test('5차 qty가 없는 옛 통합 매도도 추가 자산 분할과 재정정에서 계좌별 양을 유지한다',async()=>{
  const runner=splitRunner(),base=savedSplitSaleGroup();
  const split=applySplitSeq(runner,base,[[1,2,splitPOnly],[1,3,splitPOnly]],true,'p');
  for(const [qty,expected,shares] of [[2,7,0],[17,37,-36]]){
    const h=openSplitPair(split);
    h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',qty]]));
    const legacy=readPair(h);
    for(const row of legacy[1].allocation.trades[saleKey].items)delete row.qty;
    const caught=applySplitSeq(runner,legacy,[[1,2,splitAOnly],[1,3,splitAOnly]],true,'a');
    assert.deepEqual(await lateSplitPublications(caught,legacy),[1,1]);
    const later=applySplitSeq(runner,caught,[[1,2,splitAOnly]],true,'more');
    const receipt=later[1].allocation.trades[saleKey];
    assert.equal(receipt.qty,expected);
    assert.deepEqual(receipt.items.map(r=>[r.id,r.shares]),[['a',shares],['b',-3]]);
    assert.ok(later[0].splitLog.at(-1).assetsTrades.includes(saleKey));
    assert.deepEqual(await lateSplitPublications(later,caught),[1,1]);

    const retry=openSplitPair(later);
    assert.ok(readPair(retry)[1].allocation.trades[saleKey].items.every(row=>!Object.hasOwn(row,'qty')));
    retry.ctx.recordPlanGroupFill(retry.ctx.state.plans[0],0,new Map([['a',18]]));
    const after=readPair(retry);
    assert.equal(after[1].allocation.trades[saleKey].qty,39);
    assert.deepEqual(after[1].allocation.trades[saleKey].items.map(r=>[r.id,r.shares]),[['a',-36],['b',-3]]);
    assert.deepEqual(await lateSplitPublications(after,later),[1,1]);
    retry.ctx.recordPlanQuantity(retry.ctx.state.plans[0],0,0);
    const cancelled=readPair(retry)[1].allocation;
    assert.equal(cancelled.trades?.[saleKey],undefined);
    assert.deepEqual(cancelled.groups[0].items.map(item=>item.shares),[288,40]);
  }
});

test('5차 통합 매도에서 양을 바꿔 적은 행은 합계가 같아도 검증과 다음 분할에서 막는다',async()=>{
  const runner=splitRunner(),base=savedSplitSaleGroup(),swapped=plain(base);
  const record=swapped[1].allocation.trades[saleKey];
  record.items[0].qty=3;record.items[1].qty=12;
  assert.equal(record.qty,15);
  assert.deepEqual(await lateSplitPublications(swapped,base),[0,0]);
  const later=applySplitSeq(runner,swapped,[[1,2,splitAOnly]],true,'bad');
  assert.equal(later[1].allocation.trades[saleKey].qty,15);
  assert.deepEqual(later[0].splitLog.at(-1).assetsTrades,[]);
  const valid=applySplitSeq(runner,base,[[1,2,splitAOnly]],true,'ok');
  assert.equal(valid[1].allocation.trades[saleKey].qty,27);
  assert.deepEqual(await lateSplitPublications(valid,base),[1,1]);
});

test('5차 역분할로 행의 체결 환산량 자체가 0으로 반올림되어도 검증한다',async()=>{
  const runner=splitRunner(),base=savedSplitSaleGroup();
  const execution=base[0].plans[0].fills[0].execution;
  execution.rows[0].qty=0.000001;execution.qty=3.000001;
  const rec=base[1].allocation.trades[saleKey];rec.qty=execution.qty;
  Object.assign(rec.items[0],{shares:0,qty:0.000001});
  const pair=applySplitSeq(runner,base,[[1000,1,splitAOnly]],true,'asset');
  assert.equal(pair[1].allocation.trades[saleKey].items[0].qty,0);
  assert.equal(pair[1].allocation.trades[saleKey].qty,3);
  assert.deepEqual(await lateSplitPublications(pair,base),[1,1]);
});

test('6차 통합 매도 총계가 공란·0·누락이어도 바뀐 행은 게시와 분할에서 차단한다',async()=>{
  const runner=splitRunner(),base=savedSplitSaleGroup();
  for(const qty of [null,0,undefined]){
    const swapped=plain(base),rec=swapped[1].allocation.trades[saleKey];
    if(qty===undefined)delete rec.qty;else rec.qty=qty;
    rec.items[0].qty=3;rec.items[1].qty=12;
    runner.ctx.swapped=swapped;
    assert.doesNotThrow(()=>runTrade(runner,'externalData.assets(swapped[1])'));
    assert.throws(()=>runTrade(runner,'linkedRecords.assertPaired({planner:swapped[0],assets:swapped[1]})'),pairedBlocked);
    assert.deepEqual(await lateSplitPublications(swapped,base),[0,0]);
    const later=applySplitSeq(runner,swapped,[[1,2,splitAOnly]],true,'bad');
    assert.deepEqual(later[1].allocation.trades[saleKey],rec);
    assert.deepEqual(later[0].splitLog.at(-1).assetsTrades,[]);
    assert.deepEqual(await lateSplitPublications(later,swapped),[0,0]);
  }
});

test('6차 총계가 없는 정상 옛 통합 매도는 행별 분할·게시·취소와 원래 필드 형태를 유지한다',async()=>{
  const runner=splitRunner(),base=savedSplitSaleGroup();
  for(const [qty,declared] of [[null,true],[0,true],[undefined,true],[null,false],[0,false],[undefined,false]]){
    const legacy=plain(base),rec=legacy[1].allocation.trades[saleKey];
    if(qty===undefined)delete rec.qty;else rec.qty=qty;
    for(const [i,row] of rec.items.entries()){
      if(declared)row.qty=i===0?12:3;else delete row.qty;
    }
    assert.deepEqual(await lateSplitPublications(legacy,base),[1,1]);
    const later=applySplitSeq(runner,legacy,[[1,2,splitAOnly]],true,'asset');
    const receipt=later[1].allocation.trades[saleKey];
    assert.equal(receipt.qty,qty);
    assert.equal(Object.hasOwn(receipt,'qty'),qty!==undefined);
    assert.deepEqual(receipt.items.map(row=>[row.shares,row.qty]),declared?[[-24,24],[-3,3]]:[[-24,undefined],[-3,undefined]]);
    assert.deepEqual(later[0].splitLog.at(-1).assetsTrades,[saleKey]);
    assert.deepEqual(await lateSplitPublications(later,legacy),[1,1]);

    if(declared){
      const wrong=plain(later);wrong[1].allocation.trades[saleKey].items[0].qty=25;
      assert.deepEqual(await lateSplitPublications(wrong,later),[0,0]);
    }
    const reopened=openSplitPair(later);
    reopened.ctx.recordPlanQuantity(reopened.ctx.state.plans[0],0,0);
    const cancelled=readPair(reopened),allocation=cancelled[1].allocation;
    assert.equal(allocation.trades?.[saleKey],undefined);
    assert.deepEqual(allocation.groups[0].items.map(item=>item.shares),[48,40]);
    assert.deepEqual(await lateSplitPublications(cancelled,later),[1,1]);
  }
});

test('6차 총계 없이도 행별 수량이 확정한 옛 분할 ID는 동기화에서 유지한다',async()=>{
  const runner=splitRunner(),base=savedSplitSaleGroup(),rec=base[1].allocation.trades[saleKey];
  rec.qty=null;rec.items[0].qty=12;
  const prior=applySplitSeq(runner,base,[[1,2,splitAOnly]],false,'legacy');
  assert.equal(prior[1].allocation.trades[saleKey].items[0].qty,24);
  assert.deepEqual(await lateSplitPublications(prior,base),[1,1]);
  const stale=plain(prior);stale[1].allocation.trades[saleKey].items[0].qty=12;
  runner.ctx.stale=stale;
  assert.doesNotThrow(()=>runTrade(runner,'linkedRecords.assertPaired({planner:stale[0],assets:stale[1]})'));
  const planner=await syncTradePair(stale,prior);
  const assets=await syncAssetOnly(stale,prior,prior);
  assert.deepEqual([planner.server.published.length,assets.server.published.length],[0,0]);
  assert.match(planner.h.nodes.syncStatus.textContent,pairedBlocked);
  assert.match(assets.status.message,/플래너 화면에서 체결과 자산 기록을 함께 동기화/);
});

test('6차 한쪽 역분할로 논리 0주가 된 행도 비어 있는 총계와 함께 게시한다',async()=>{
  const runner=splitRunner(),base=savedSplitSaleGroup();
  const execution=base[0].plans[0].fills[0].execution,rec=base[1].allocation.trades[saleKey];
  execution.rows[0].qty=0.000001;execution.qty=3.000001;
  rec.qty=null;
  Object.assign(rec.items[0],{shares:0,qty:0.000001});
  for(const groups of [splitPOnly,splitAOnly]){
    const pair=applySplitSeq(runner,base,[[1000,1,groups]],true,'reverse');
    const fill=pair[0].plans[0].fills[0],receipt=pair[1].allocation.trades[saleKey];
    assert.deepEqual([fill.execution.rows[0].qty,receipt.items[0].qty],groups===splitPOnly?[0,0.000001]:[0.000001,0]);
    assert.equal(receipt.items[0].shares,0);
    assert.equal(receipt.qty,null);
    assert.deepEqual(await lateSplitPublications(pair,base),[1,1]);
  }
});

test('7차 다른 경로로 같은 단위에 도달한 옛 통합 매도도 7·37·39주와 실제 계좌 증감을 유지한다',async()=>{
  const runner=splitRunner(),base=savedSplitSaleGroup();
  const split=applySplitSeq(runner,base,[[1,2,splitPOnly],[1,3,splitPOnly]],true,'p');
  for(const [qty,total,shares] of [[2,7,0],[17,37,-36]]){
    const h=openSplitPair(split);
    h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',qty]]));
    const old=readPair(h);
    for(const row of old[1].allocation.trades[saleKey].items)delete row.qty;
    const caught=applySplitSeq(runner,old,[[1,6,splitAOnly]],true,'asset');
    assert.equal(caught[1].allocation.trades[saleKey].qty,qty+3);
    assert.deepEqual(await lateSplitPublications(caught,old),[1,1]);

    const later=applySplitSeq(runner,caught,[[1,2,splitAOnly]],true,'later');
    const receipt=later[1].allocation.trades[saleKey];
    assert.equal(receipt.qty,total);
    assert.deepEqual(receipt.items.map(r=>[r.id,r.shares]),[['a',shares],['b',-3]]);
    assert.ok(receipt.items.every(r=>!Object.hasOwn(r,'qty')));
    assert.deepEqual(later[0].splitLog.at(-1).assetsTrades,[saleKey]);
    assert.deepEqual(await lateSplitPublications(later,caught),[1,1]);

    const retry=openSplitPair(later);
    retry.ctx.recordPlanGroupFill(retry.ctx.state.plans[0],0,new Map([['a',18]]));
    const after=readPair(retry);
    assert.equal(after[1].allocation.trades[saleKey].qty,39);
    assert.deepEqual(after[1].allocation.trades[saleKey].items.map(r=>[r.id,r.shares]),[['a',-36],['b',-3]]);
    assert.deepEqual(await lateSplitPublications(after,later),[1,1]);
    retry.ctx.recordPlanQuantity(retry.ctx.state.plans[0],0,0);
    const cancelled=readPair(retry),allocation=cancelled[1].allocation;
    assert.equal(allocation.trades?.[saleKey],undefined);
    assert.deepEqual(allocation.groups[0].items.map(item=>item.shares),[288,40]);
    assert.deepEqual(await lateSplitPublications(cancelled,after),[1,1]);
  }
});

test('7차 같은 누적 비율에서도 다른 단계별 반올림의 실제 자산 수량을 이어 간다',async()=>{
  const runner=splitRunner(),h=openSplitPair(savedSplitSaleGroup());
  h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',2]]));
  const base=readPair(h);
  const p=applySplitSeq(runner,base,[[1,2,splitPOnly],[2,1,splitPOnly]],true,'p');
  const a=applySplitSeq(runner,p,[[3,1,splitAOnly],[1,3,splitAOnly]],true,'a');
  const receipt=a[1].allocation.trades[saleKey];
  delete receipt.items[0].qty;
  assert.deepEqual([a[0].plans[0].fills[0].execution.rows[0].qty,receipt.qty],[2,5.000001]);
  assert.deepEqual(await lateSplitPublications(a,p),[1,1]);
  const equalUnits=openSplitPair(a);
  equalUnits.ctx.recordPlanGroupFill(equalUnits.ctx.state.plans[0],0,new Map([['b',2]]));
  const same=readPair(equalUnits);
  assert.equal(same[1].allocation.trades[saleKey].qty,4.000001);
  assert.deepEqual(await lateSplitPublications(same,a),[1,1]);
  const later=applySplitSeq(runner,a,[[1,2,splitAOnly]],true,'later');
  assert.equal(later[1].allocation.trades[saleKey].qty,7.000002);
  assert.deepEqual(await lateSplitPublications(later,a),[1,1]);
  const retry=openSplitPair(later);
  retry.ctx.recordPlanGroupFill(retry.ctx.state.plans[0],0,new Map([['b',2]]));
  const edited=readPair(retry),reflected=edited[1].allocation.trades[saleKey];
  assert.equal(reflected.qty,6.000002);
  assert.equal(reflected.items[0].shares,later[1].allocation.trades[saleKey].items[0].shares);
  assert.deepEqual(await lateSplitPublications(edited,later),[1,1]);
});

test('7차 옛 통합 매도의 가능한 이력마다 후속 행 수량이 다르면 추정해 적용하지 않는다',async()=>{
  const runner=splitRunner(),base=savedSplitSaleGroup();
  const ambiguous=applySplitSeq(runner,base,[[1,2,splitAOnly]],false,'old');
  ambiguous[0].splitLog.push({...ambiguous[0].splitLog[0],id:'other',ticker:'069500',to:5});
  assert.equal(ambiguous[1].allocation.trades[saleKey].qty,27);
  for(const [idx,total] of [[0,51],[1,39]]){
    const scoped=plain(ambiguous);
    for(const [j,step] of scoped[0].splitLog.entries())Object.assign(step,{plannerTrades:[],assetsTrades:j===idx?[saleKey]:[]});
    assert.deepEqual(await lateSplitPublications(scoped,base),[1,1]);
    assert.equal(applySplitSeq(runner,scoped,[[1,2,splitAOnly]],true,'later')[1].allocation.trades[saleKey].qty,total);
  }
  const later=applySplitSeq(runner,ambiguous,[[1,2,splitAOnly]],true,'later');
  assert.equal(later[1].allocation.groups[0].items[0].shares,48);
  assert.equal(later[1].allocation.trades[saleKey].qty,27);
  assert.deepEqual(later[1].allocation.trades[saleKey].items,[{id:'a',shares:-48},{id:'b',shares:-3}]);
  assert.deepEqual(later[0].splitLog.at(-1).assetsTrades,[]);
  assert.deepEqual(await lateSplitPublications(later,ambiguous),[1,1]);
  const guessed51=plain(later);guessed51[1].allocation.trades[saleKey].qty=51;
  assert.deepEqual(await lateSplitPublications(guessed51,later),[0,0]);
  const guessed39=plain(later);guessed39[1].allocation.trades[saleKey].qty=39;
  assert.equal((await syncTradePair(guessed39,later)).server.published.length,0);
  assert.equal((await syncAssetOnly(guessed39,later,later)).server.published.length,0);
  const cancelLater=openSplitPair(later);
  cancelLater.ctx.recordPlanQuantity(cancelLater.ctx.state.plans[0],0,0);
  const cancelledLater=readPair(cancelLater);
  assert.equal(cancelledLater[1].allocation.trades?.[saleKey],undefined);
  assert.deepEqual(cancelledLater[1].allocation.groups[0].items.map(it=>it.shares),[96,40]);
  assert.deepEqual(await lateSplitPublications(cancelledLater,later),[1,1]);
});

test('7차 옛 공통 분할의 동일 후보는 200건·통합 매도 24건 미리보기에서 반복하지 않는다',t=>{
  const runner=splitRunner(),base=savedSplitSaleGroup();
  const root=base[1].allocation.trades[saleKey];
  root.at='2000-01-01T00:00:00Z';root.qty=null;root.items[0].qty=12;root.items[1].qty=3;
  for(let i=1;i<24;i++){
    const plan={...plain(base[0].plans[0]),id:'common'+i};base[0].plans.push(plan);
    base[1].allocation.trades['sell:'+plan.id+':0']=plain(root);
  }
  const keys=Object.keys(base[1].allocation.trades);
  let lookups=0;
  runner.ctx.Map=class extends Map{
    has(key){if(typeof key==='string'&&/^\??\d+:\d+$/.test(key))lookups++;return super.has(key);}
  };
  runner.ctx.previewPair=base;
  runner.ctx.previewStep={ticker:'111111',from:1,to:2,exDate:'2026-11-20'};
  for(const count of [8,12]){
    base[0].splitLog=Array.from({length:200},(_,i)=>{
      const date=new Date(Date.parse('2001-01-01')+i*45*86400000).toISOString().slice(0,10);
      return {ticker:'111111',id:'old'+i,from:i%2?1:2,to:i%2?2:1,planner:true,assets:true,
        exDate:date,appliedAt:date+'T00:00:00Z',...(i<count?{}:{plannerTrades:keys,assetsTrades:keys})};
    });
    lookups=0;
    const start=performance.now();
    const preview=plain(runTrade(runner,'splitPreview(...previewPair,previewStep)'));
    t.diagnostic(`옛 ${count}건, 200건 × 24건 미리보기 ${Math.round(performance.now()-start)}ms, 경로 조회 ${lookups}회`);
    assert.ok(lookups>0&&lookups<50000,`옛 ${count}건에서 경로 조회 ${lookups}회`);
    assert.equal(preview.items.filter(item=>item.document==='assets'&&item.group==='trades').flatMap(item=>item.trades).length,24);
  }
  root.items[0].qty=3;root.items[1].qty=12;
  const bad=plain(runTrade(runner,'splitPreview(...previewPair,previewStep)'));
  assert.ok(bad.items.some(item=>item.skipped.some(skip=>skip.path.includes(saleKey))));
  assert.ok(!bad.items.some(item=>item.document==='assets'&&item.trades.some(t=>t.key===saleKey)));
});

test('7차 옛 통합 매도에서 플래너만 논리 0주가 된 행도 다른 계좌와 함께 검증한다',async()=>{
  const runner=splitRunner(),base=savedSplitSaleGroup();
  const both=applySplitSeq(runner,base,[[1000,1,{}],[1000,1,{}]],true,'common');
  const one=applySplitSeq(runner,both,[[1000,1,splitPOnly]],true,'p');
  const original=one[0].plans[0].fills[0].execution,receipt=one[1].allocation.trades[saleKey];
  assert.equal(original.rows[0].qty,0);
  assert.equal(Object.hasOwn(receipt.items[0],'qty'),false);
  assert.deepEqual([original.qty,receipt.qty,receipt.items[0].shares],[3,3.000012,-0.000012]);
  assert.deepEqual(await lateSplitPublications(one,both),[1,1]);
  const forged=plain(one);forged[1].allocation.trades[saleKey].qty=3.002;
  assert.deepEqual(await lateSplitPublications(forged,one),[0,0]);

  const h=openSplitPair(one);
  h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['b',2]]));
  const edited=readPair(h),updated=edited[1].allocation.trades[saleKey];
  assert.equal(updated.qty,2.000012);
  assert.deepEqual(updated.items.map(row=>row.shares),[-0.000012,-2]);
  assert.deepEqual(await lateSplitPublications(edited,one),[1,1]);
});

test('8차 모호한 옛 통합 매도의 후속 분할은 논리량을 추정하지 않고 취소용 실제 감액 단위를 보유량과 일치시킨다',async()=>{
  const runner=splitRunner(),base=savedSplitSaleGroup();
  const ambiguous=applySplitSeq(runner,base,[[1,2,splitAOnly]],false,'old');
  ambiguous[0].splitLog.push({...ambiguous[0].splitLog[0],id:'other',ticker:'069500',to:5});
  ambiguous[1].allocation.trades[saleKey].items[0].exact=-24.5;

  // 자산 단독 1:3(기존 후보 1:2와 다른 비율), 양쪽 1:2, 플래너 단독 1:2 모두 보유량과 실제 감액 단위가 일치하고 게시·취소 복원이 된다.
  for(const [label,steps,expHolding,expDelta,expExact,expPTrades,expCancel] of [
    ['자산 단독 1:3',[[1,3,splitAOnly]],72,-72,-73.5,[],144],
    ['양쪽 1:2',[[1,2,{}]],48,-48,-49,[saleKey],96],
    ['플래너 단독 1:2',[[1,2,splitPOnly]],24,-24,-24.5,[saleKey],48],
  ]){
    const next=applySplitSeq(runner,ambiguous,steps,true,'s8');
    const rec=next[1].allocation.trades[saleKey],log=next[0].splitLog.at(-1);
    assert.equal(next[1].allocation.groups[0].items[0].shares,expHolding,label);
    assert.equal(rec.qty,27,label);
    assert.deepEqual(rec.items,[{id:'a',shares:expDelta,exact:expExact},{id:'b',shares:-3}],label);
    assert.deepEqual(log.plannerTrades,expPTrades,label);
    assert.deepEqual(log.assetsTrades,[],label);
    assert.deepEqual(await lateSplitPublications(next,ambiguous),[1,1],label);
    const h=openSplitPair(next);
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,0);
    const cancelled=readPair(h);
    assert.equal(cancelled[1].allocation.trades?.[saleKey],undefined,label);
    assert.deepEqual(cancelled[1].allocation.groups[0].items.map(it=>it.shares),[expCancel,40],label);
    assert.deepEqual(await lateSplitPublications(cancelled,next),[1,1],label);
  }
});

test('8차 유효 후보마다 정정값이 다른 옛 통합·단일 체결은 양쪽 기록을 유지하고 확정·동일 결과 정정은 허용한다',async()=>{
  const runner=splitRunner();
  const h0=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111',{stages:1,checked:[false]})],alloc:testAllocation([
    testAsset('a','111111',40),{...testAsset('b','111111',40),tradeTicker:'069500'},
  ])});
  h0.ctx.recordPlanGroupFill(h0.ctx.state.plans[0],0,new Map([['a',12],['b',3]]));
  const base=readPair(h0);base[1].allocation.trades[saleKey].at=splitAt;
  const byB=applySplitSeq(runner,base,[[1,5,splitAOnly,'069500']],true,'other');
  const scoped=plain(byB);
  scoped[0].splitLog.unshift({
    id:'old0',ticker:'111111',from:1,to:2,exDate:'2026-11-10',appliedAt:'2026-11-10T00:00:00Z',
    planner:false,assets:true,plannerTrades:[],assetsTrades:[],
  });

  // 1) 범위가 명시된 대조군은 a=18 정정 시 자산 총계 33주·실제 감액 -18/-15주로 게시하고 취소 시 원복한다.
  const hScoped=openSplitPair(scoped);
  hScoped.ctx.recordPlanGroupFill(hScoped.ctx.state.plans[0],0,new Map([['a',18]]));
  const resScoped=readPair(hScoped),recScoped=resScoped[1].allocation.trades[saleKey];
  assert.equal(recScoped.qty,33);
  assert.deepEqual(recScoped.items.map(r=>r.shares),[-18,-15]);
  assert.deepEqual(await lateSplitPublications(resScoped,scoped),[1,1]);
  hScoped.ctx.recordPlanQuantity(hScoped.ctx.state.plans[0],0,0);
  const cancelScoped=readPair(hScoped);
  assert.deepEqual(cancelScoped[1].allocation.groups[0].items.map(it=>it.shares),[40,200]);
  assert.deepEqual(await lateSplitPublications(cancelScoped,resScoped),[1,1]);

  // 2) 범위 배열만 지우면 후보별 정정값이 달라(39 vs 33) 원본과 자산 모두 불변이고 경고 후 중단한다.
  const amb=plain(scoped);
  for(const step of amb[0].splitLog){delete step.plannerTrades;delete step.assetsTrades;}
  const hAmb=openSplitPair(amb),beforeAmb=diskPair(hAmb);
  hAmb.ctx.recordPlanGroupFill(hAmb.ctx.state.plans[0],0,new Map([['a',18]]));
  assert.deepEqual(diskPair(hAmb),beforeAmb);
  assert.match(hAmb.alerts.at(-1),/기존 체결의 분할 단위/);
  assert.equal(readPair(hAmb)[0].plans[0].fills[0].execution.rows[0].qty,12);
  assert.equal(readPair(hAmb)[1].allocation.trades[saleKey].qty,27);

  // 3) 범위가 없어도 모든 유효 후보가 같은 정정값을 내는 정상 대조군(공통 옛 이력 / 같은 비율 중복 옛 이력)은 허용한다.
  const withCommon=plain(scoped);
  withCommon[0].splitLog.unshift({
    id:'common0',ticker:'111111',from:1,to:2,exDate:'2026-11-05',appliedAt:'2026-11-05T00:00:00Z',
    planner:true,assets:true,
  });
  const hCommon=openSplitPair(withCommon);
  hCommon.ctx.recordPlanGroupFill(hCommon.ctx.state.plans[0],0,new Map([['a',18]]));
  const resCommon=readPair(hCommon);
  assert.equal(resCommon[1].allocation.trades[saleKey].qty,33);
  assert.deepEqual(resCommon[1].allocation.trades[saleKey].items.map(r=>r.shares),[-18,-15]);
  assert.deepEqual(await lateSplitPublications(resCommon,withCommon),[1,1]);

  const sameRatio=applySplitSeq(runner,base,[[1,2,splitAOnly]],false,'dup');
  sameRatio[0].splitLog.push({...sameRatio[0].splitLog[0],id:'dup1',exDate:'2026-11-11',appliedAt:'2026-11-11T00:00:00Z'});
  const hSame=openSplitPair(sameRatio);
  hSame.ctx.recordPlanGroupFill(hSame.ctx.state.plans[0],0,new Map([['a',18]]));
  const resSame=readPair(hSame);
  assert.equal(resSame[1].allocation.trades[saleKey].qty,39);
  assert.deepEqual(resSame[1].allocation.trades[saleKey].items.map(r=>r.shares),[-36,-3]);
  assert.deepEqual(await lateSplitPublications(resSame,sameRatio),[1,1]);

  // 4) 짝 경로(단일 체결 tradeEditInAssets): 후보별 수량이 다르면(9 vs 6) 보류하고, 범위 확정·공통 옛 이력은 허용한다.
  const [,key,planner,allocation]=splitFixtures(0.000001,10000)[0];
  planner.plans[0].fills[0].plannedQty=20;
  allocation.trades[key].price=null;
  const singleAmb=applySplitSeq(runner,[planner,{version:1,allocation}],[[3,2,splitPOnly]],false,'sp');
  const hSingleAmb=openSplitPair(singleAmb),beforeSingle=diskPair(hSingleAmb);
  hSingleAmb.ctx.recordPlanQuantity(hSingleAmb.ctx.state.plans[0],0,6);
  assert.deepEqual(diskPair(hSingleAmb),beforeSingle);
  assert.equal(readPair(hSingleAmb)[0].plans[0].fills[0].qty,0.000001);

  const singleScoped=plain(singleAmb);
  Object.assign(singleScoped[0].splitLog[0],{plannerTrades:[key],assetsTrades:[]});
  const hSingleScoped=openSplitPair(singleScoped);
  hSingleScoped.ctx.recordPlanQuantity(hSingleScoped.ctx.state.plans[0],0,6);
  const resSingleScoped=readPair(hSingleScoped);
  assert.deepEqual([resSingleScoped[0].plans[0].fills[0].qty,resSingleScoped[1].allocation.trades[key].qty],[6,9]);
  assert.deepEqual(await lateSplitPublications(resSingleScoped,singleScoped),[1,1]);

  const [,nKey,nPlanner,nAlloc]=splitFixtures(10,10000)[0];
  const nPair=[nPlanner,{version:1,allocation:nAlloc}];
  nPair[0].splitLog=[{id:'oldCommon',ticker:'111111',from:1,to:2,exDate:'2026-11-10',appliedAt:'2026-11-10T00:00:00Z',planner:true,assets:true}];
  const hNormalCommon=openSplitPair(nPair);
  hNormalCommon.ctx.recordPlanQuantity(hNormalCommon.ctx.state.plans[0],0,5);
  const resNormalCommon=readPair(hNormalCommon);
  assert.deepEqual([resNormalCommon[0].plans[0].fills[0].qty,resNormalCommon[1].allocation.trades[nKey].qty],[5,5]);
  assert.equal(resNormalCommon[1].allocation.trades[nKey].splitBasis,undefined);
  assert.deepEqual(await lateSplitPublications(resNormalCommon,nPair),[1,1]);
});

test('8차 다른 종목에 확정 자산 단측 이력이 있어도 관련 없는 종목의 공통 옛 후보는 미리보기·정정에서 반복하지 않는다',async t=>{
  const runner=splitRunner(),base=savedSplitSaleGroup();
  const root=base[1].allocation.trades[saleKey];
  root.at='2000-01-01T00:00:00Z';root.qty=null;root.items[0].qty=12;root.items[1].qty=6;root.items[1].shares=-6;
  for(let i=1;i<24;i++){
    const plan={...plain(base[0].plans[0]),id:'common'+i};base[0].plans.push(plan);
    base[1].allocation.trades['sell:'+plan.id+':0']=plain(root);
  }
  const keys=Object.keys(base[1].allocation.trades);
  let lookups=0;
  runner.ctx.Map=class extends Map{
    has(key){if(typeof key==='string'&&/^\??\d+:\d+$/.test(key))lookups++;return super.has(key);}
  };
  runner.ctx.previewPair=base;
  runner.ctx.previewStep={ticker:'111111',from:1,to:2,exDate:'2026-11-20'};
  for(const count of [8,12]){
    base[0].splitLog=Array.from({length:199},(_,i)=>{
      const date=new Date(Date.parse('2001-01-01')+i*45*86400000).toISOString().slice(0,10);
      return {ticker:'111111',id:'old'+i,from:i%2?1:2,to:i%2?2:1,planner:true,assets:true,
        exDate:date,appliedAt:date+'T00:00:00Z',...(i<count?{}:{plannerTrades:keys,assetsTrades:keys})};
    });
    base[0].splitLog.push({
      ticker:'069500',id:'bAsset',from:1,to:2,planner:false,assets:true,
      exDate:'2026-01-01',appliedAt:'2026-01-01T00:00:00Z',plannerTrades:[],assetsTrades:keys,
    });
    lookups=0;
    const start=performance.now();
    const preview=plain(runTrade(runner,'splitPreview(...previewPair,previewStep)'));
    const elapsed=Math.round(performance.now()-start);
    t.diagnostic(`옛 ${count}건 + 타종목 확정 단측 1건, 200건 × 24건 미리보기 ${elapsed}ms, 경로 조회 ${lookups}회`);
    assert.ok(lookups>0&&lookups<50000,`옛 ${count}건에서 경로 조회 ${lookups}회`);
    const tradeItems=preview.items.filter(item=>item.document==='assets'&&item.group==='trades').flatMap(item=>item.trades);
    assert.equal(tradeItems.length,24);
    const firstChanges=tradeItems.find(item=>item.key===saleKey).changes;
    assert.deepEqual(firstChanges.map(c=>[c.path.at(-1),c.before,c.after]),[['qty',12,24],['shares',-12,-24]]);
  }

  // 뒤바뀐 행은 타종목 확정 단측 이력이 함께 있어도 미리보기에서 차단한다.
  root.items[0].qty=3;root.items[1].qty=12;
  const bad=plain(runTrade(runner,'splitPreview(...previewPair,previewStep)'));
  assert.ok(bad.items.some(item=>item.skipped.some(skip=>skip.path.includes(saleKey))));
  assert.ok(!bad.items.some(item=>item.document==='assets'&&item.trades.some(t=>t.key===saleKey)));

  // 정정 경로(groupEditInAssets)도 같은 혼합 이력(옛 12건 + 타종목 단측 1건)에서 중복 탐색 없이 정상 환산한다.
  root.items[0].qty=12;root.items[1].qty=6;
  const single=[{...plain(base[0]),plans:[plain(base[0].plans[0])]},{...plain(base[1]),allocation:{...plain(base[1].allocation),trades:{[saleKey]:plain(root)}}}];
  const hEdit=openSplitPair(single);
  const editStart=performance.now();
  hEdit.ctx.recordPlanGroupFill(hEdit.ctx.state.plans[0],0,new Map([['a',18]]));
  assert.ok(performance.now()-editStart<1000);
  const edited=readPair(hEdit);
  assert.deepEqual(edited[1].allocation.trades[saleKey].items.map(r=>[r.id,r.shares,r.qty??null]),[['a',-18,null],['b',-6,6]]);
  assert.equal(edited[1].allocation.trades[saleKey].qty,24);
  const syncBefore=plain(single),syncAfter=plain(edited);
  for(const doc of [syncBefore[0],syncAfter[0]])for(let i=6;i<12;i++){doc.splitLog[i].plannerTrades=[saleKey];doc.splitLog[i].assetsTrades=[saleKey];}
  assert.deepEqual(await lateSplitPublications(syncAfter,syncBefore),[1,1]);
});

test('9차 공통 옛 이력이 있는 단측 손실 분할의 정정은 optional 근거로 1·2·3·5·6·11주 연속 정정·후속 분할·취소와 5종 체결을 유지한다',async()=>{
  const runner=splitRunner();
  const oldCommon={id:'oldCommon',ticker:'111111',from:1,to:2,exDate:'2026-11-05',appliedAt:'2026-11-05T00:00:00Z',planner:true,assets:true};
  const [,key,planner,allocation]=splitFixtures(12,12000)[0];
  const base=[planner,{version:1,allocation}];
  const split=applySplitSeq(runner,base,[[3,1,splitPOnly],[1,6,splitPOnly],[1,4,splitAOnly]],true,'s');
  split[0].splitLog.unshift(plain(oldCommon));
  assert.deepEqual([split[0].plans[0].fills[0].qty,split[0].plans[0].fills[0].price,split[1].allocation.trades[key].qty,split[1].allocation.trades[key].price],[24,6000,48,3000]);
  assert.deepEqual(await lateSplitPublications(split,base),[1,1]);

  // 1) 연속 정정 1→2, 2→4, 3→6, 5→10, 6→12, 11→22 모두 optional 근거를 보존하고 양쪽 게시 통과
  let prev=split;
  const h=openSplitPair(split);
  for(const q of [1,2,3,5,6,11]){
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,q);
    const cur=readPair(h),rec=cur[1].allocation.trades[key];
    assert.deepEqual([cur[0].plans[0].fills[0].qty,rec.qty,rec.price],[q,q*2,3000],`${q}주 환산`);
    assert.deepEqual(rec.splitBasis,{qty:q,planner:['s0','s1'],optional:['oldCommon']},`${q}주 정정 근거`);
    assert.deepEqual(await lateSplitPublications(cur,prev),[1,1],`${q}주 양쪽 게시`);
    prev=cur;
  }

  // 2) base/remote가 oldCommon을 ON 또는 OFF로 잠가도 optional 근거는 양쪽 모두 통과
  const freshEdit=openSplitPair(split);
  freshEdit.ctx.recordPlanQuantity(freshEdit.ctx.state.plans[0],0,1);
  const editedOne=readPair(freshEdit);
  for(const lockedOn of [true,false]){
    const lockedBase=plain(editedOne);
    lockedBase[1].allocation.trades[key].splitBasis={qty:1,planner:lockedOn?['oldCommon','s0','s1']:['s0','s1']};
    assert.deepEqual(await lateSplitPublications(editedOne,lockedBase),[1,1],`oldCommon=${lockedOn} 잠금 호환`);
    // 기존 splitBasis(optional 없음)가 이미 있던 경우의 재정정도 호환 유지
    const hLegacyBasis=openSplitPair(lockedBase);
    hLegacyBasis.ctx.recordPlanQuantity(hLegacyBasis.ctx.state.plans[0],0,5);
    const reLegacy=readPair(hLegacyBasis);
    assert.equal(reLegacy[1].allocation.trades[key].qty,10);
    assert.deepEqual(reLegacy[1].allocation.trades[key].splitBasis,{qty:5,planner:lockedOn?['oldCommon','s0','s1']:['s0','s1']});
    assert.deepEqual(await lateSplitPublications(reLegacy,lockedBase),[1,1]);
  }

  // 3) 후속 플래너 역분할(3:1) · 후속 자산 분할(1:2) · 재정정 · 취소 복원
  const pLater=applySplitSeq(runner,editedOne,[[3,1,splitPOnly]],true,'pLater');
  assert.deepEqual([pLater[0].plans[0].fills[0].qty,pLater[1].allocation.trades[key].qty],[0.333333,2]);
  assert.deepEqual(await lateSplitPublications(pLater,editedOne),[1,1]);
  const aLater=applySplitSeq(runner,pLater,[[1,2,splitAOnly]],true,'aLater');
  assert.equal(aLater[1].allocation.trades[key].qty,4);
  assert.deepEqual(await lateSplitPublications(aLater,pLater),[1,1]);
  const hRe=openSplitPair(aLater);
  hRe.ctx.recordPlanQuantity(hRe.ctx.state.plans[0],0,2);
  const reEdited=readPair(hRe);
  assert.equal(reEdited[1].allocation.trades[key].qty,24);
  assert.deepEqual(reEdited[1].allocation.trades[key].splitBasis,{qty:2,planner:['s0','s1','pLater0'],optional:['oldCommon']});
  assert.deepEqual(await lateSplitPublications(reEdited,aLater),[1,1]);
  hRe.ctx.recordPlanQuantity(hRe.ctx.state.plans[0],0,0);
  const cancelled=readPair(hRe);
  assert.equal(cancelled[1].allocation.trades?.[key],undefined);
  assert.equal(cancelled[1].allocation.groups[0].items[0].shares,496);
  assert.deepEqual(await lateSplitPublications(cancelled,reEdited),[1,1]);

  // 4) 공통 옛 이력이 뒤에 위치한 경우 + 후속 플래너 분할
  const trailing=applySplitSeq(runner,base,[[3,1,splitPOnly],[1,6,splitPOnly],[1,4,splitAOnly]],true,'t');
  trailing[0].splitLog.push({...oldCommon,id:'oldTrail',exDate:'2026-11-20',appliedAt:'2026-11-20T00:00:00Z'});
  const hTrail=openSplitPair(trailing);
  hTrail.ctx.recordPlanQuantity(hTrail.ctx.state.plans[0],0,1);
  const editedTrail=readPair(hTrail);
  assert.deepEqual(editedTrail[1].allocation.trades[key].splitBasis,{qty:1,planner:['t0','t1'],optional:['oldTrail']});
  assert.deepEqual(await lateSplitPublications(editedTrail,trailing),[1,1]);
  const trailNext=applySplitSeq(runner,editedTrail,[[3,1,splitPOnly]],true,'tp');
  assert.deepEqual(await lateSplitPublications(trailNext,editedTrail),[1,1]);

  // 5) 변조·잘못된 optional 주입 차단과 외부 JSON 검증
  for(const forge of [
    rec=>{rec.qty=2.000001;},
    rec=>{rec.splitBasis.qty=1.000006;},
    rec=>{rec.splitBasis.planner=['s1','s0'];},
    rec=>{rec.splitBasis.optional=['s0'];},
    rec=>{rec.splitBasis.optional=['pLater0'];},
    rec=>{rec.splitBasis={qty:0.333333,planner:['s0','s1'],optional:['pLater0']};rec.qty=1.999998;},
  ]){
    const bad=plain(pLater);
    forge(bad[1].allocation.trades[key]);
    assert.deepEqual(await lateSplitPublications(bad,pLater),[0,0]);
  }
  for(const badOpt of [[],['s0'],['oldCommon','oldCommon'],[''],{0:'oldCommon',length:1}]){
    const malformed=plain(editedOne);
    malformed[1].allocation.trades[key].splitBasis.optional=badOpt;
    runner.ctx.badAssets=malformed[1];
    assert.throws(()=>runTrade(runner,'externalData.assets(badAssets)'),/splitBasis/);
  }

  // 6) 공통 옛 이력 + 확정 공통 이력(단측 없음)에서도 축소된 옛 이력을 optional로 보존
  const commonOnly=applySplitSeq(runner,base,[[1,2,{}]],true,'fc');
  commonOnly[0].splitLog.unshift(plain(oldCommon));
  const hCO=openSplitPair(commonOnly);
  hCO.ctx.recordPlanQuantity(hCO.ctx.state.plans[0],0,5);
  const editedCO=readPair(hCO);
  assert.deepEqual(editedCO[1].allocation.trades[key].splitBasis,{qty:5,planner:['fc0'],optional:['oldCommon']});
  const coLockedOn=plain(editedCO);
  coLockedOn[1].allocation.trades[key].splitBasis={qty:5,planner:['oldCommon','fc0']};
  assert.deepEqual(await lateSplitPublications(editedCO,coLockedOn),[1,1]);

  // 7) 짝 경로 4종(단일 추종 매도·손절·신구 재매수): 공통 옛 이력 혼재 정정·재정정·후속 분할·취소
  for(const [index,[label,tKey,tPlanner,tAlloc,pick,[qtyField,priceField]]] of splitFixtures(12,12000).slice(1).entries()){
    const tSplit=applySplitSeq(runner,[tPlanner,{version:1,allocation:tAlloc}],[[3,1,splitPOnly],[1,6,splitPOnly],[1,4,splitAOnly]],true,'m');
    tSplit[0].splitLog.unshift(plain(oldCommon));
    const th=openSplitPair(tSplit);
    const doEdit=(ctx,qty)=>{
      const price=pick(ctx.state)?.[priceField];
      if(index===0)ctx.recordPlanExecution(ctx.state.plans[0],0,qty,()=>{});
      else if(index===1)ctx.applyRebuyCut(0,qty?{shares:qty,price,plannedShares:24,partial:true}:null);
      else ctx.applyRebuyBuy(0,0,qty?{shares:qty,[priceField]:price,plannedShares:24,partial:true}:null);
    };
    doEdit(th.ctx,1);
    const e1=readPair(th);
    assert.deepEqual([pick(e1[0])[qtyField],e1[1].allocation.trades[tKey].qty],[1,2],`${label} 1차`);
    assert.deepEqual(e1[1].allocation.trades[tKey].splitBasis,{qty:1,planner:['m0','m1'],optional:['oldCommon']},`${label} 근거`);
    assert.deepEqual(await lateSplitPublications(e1,tSplit),[1,1],`${label} 1차 게시`);
    doEdit(th.ctx,5);
    const e2=readPair(th);
    assert.equal(e2[1].allocation.trades[tKey].qty,10,`${label} 2차`);
    assert.deepEqual(await lateSplitPublications(e2,e1),[1,1],`${label} 2차 게시`);
    const e3=applySplitSeq(runner,e2,[[1,2,splitAOnly]],true,'ma');
    assert.equal(e3[1].allocation.trades[tKey].qty,20,`${label} 후속 자산 분할`);
    assert.deepEqual(await lateSplitPublications(e3,e2),[1,1],`${label} 후속 분할 게시`);
    const thCancel=openSplitPair(e3);
    doEdit(thCancel.ctx,0);
    assert.equal(readPair(thCancel)[1].allocation.trades?.[tKey],undefined,`${label} 취소`);
  }
});

test('9차 같은 종목의 공통 옛 이력과 확정 단측 이력 혼재 시 안전한 공통 구간만 축소하고 반올림 분기·변조는 차단한다',async t=>{
  const runner=splitRunner();
  const h0=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111',{stages:1,checked:[false]})],alloc:testAllocation([
    testAsset('a','111111',50),{...testAsset('b','111111',40),tradeTicker:'069500'},
  ])});
  h0.ctx.recordPlanGroupFill(h0.ctx.state.plans[0],0,new Map([['a',12],['b',3]]));
  const base=readPair(h0),rec0=base[1].allocation.trades[saleKey];
  rec0.at='2000-01-01T00:00:00Z';rec0.qty=27;
  rec0.items=[{id:'a',shares:-24,qty:24},{id:'b',shares:-3,qty:3}];
  base[1].allocation.groups[0].items[0].shares=76;
  const keys=[saleKey];

  // 1) 같은 종목 199건 공통(2:1·1:2 교대, 앞 12/17건 비명시) + 확정 자산 단측 1:2(앞/뒤 위치 모두)에서 A=16 정정 → 32/3주(총계 35주)
  for(const pos of ['prefix','suffix']){
    for(const count of [12,17]){
      const pair=plain(base);
      const common=Array.from({length:199},(_,i)=>{
        const date=new Date(Date.parse('2001-01-01')+i*45*86400000).toISOString().slice(0,10);
        return {ticker:'111111',id:'c'+i,from:i%2?1:2,to:i%2?2:1,planner:true,assets:true,
          exDate:date,appliedAt:date+'T00:00:00Z',...(i<count?{}:{plannerTrades:keys,assetsTrades:keys})};
      });
      const uni={ticker:'111111',id:'aUni',from:1,to:2,planner:false,assets:true,
        exDate:pos==='prefix'?'2026-01-01':'2000-06-01',appliedAt:(pos==='prefix'?'2026-01-01':'2000-06-01')+'T00:00:00Z',
        plannerTrades:[],assetsTrades:keys};
      pair[0].splitLog=pos==='prefix'?[...common,uni]:[uni,...common];
      const h=openSplitPair(pair);
      const start=performance.now();
      h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',16]]));
      const elapsed=Math.round(performance.now()-start);
      t.diagnostic(`같은 종목 ${pos} 옛 ${count}건 + 확정 단측 1건 정정 ${elapsed}ms`);
      assert.ok(elapsed<1000,`${pos}/${count} 정정 시간 ${elapsed}ms`);
      const edited=readPair(h),receipt=edited[1].allocation.trades[saleKey];
      assert.equal(edited[0].plans[0].fills[0].execution.rows[0].qty,16,`${pos}/${count}`);
      assert.equal(receipt.qty,35,`${pos}/${count}`);
      assert.deepEqual(receipt.items.map(r=>r.shares),[-32,-3],`${pos}/${count}`);
      const syncStart=performance.now();
      assert.deepEqual(await lateSplitPublications(plain(edited),plain(pair)),[1,1],`${pos}/${count} 원본 비명시 유지 양쪽 게시`);
      const syncElapsed=Math.round(performance.now()-syncStart);
      t.diagnostic(`같은 종목 ${pos} 옛 ${count}건 원본 유지 양쪽 게시 ${syncElapsed}ms`);
      assert.ok(syncElapsed<1000,`${pos}/${count} 양쪽 게시 시간 ${syncElapsed}ms`);
      h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,0);
      const cancelled=readPair(h);
      assert.equal(cancelled[1].allocation.trades?.[saleKey],undefined,`${pos}/${count} 취소`);
      assert.deepEqual(cancelled[1].allocation.groups[0].items.map(it=>it.shares),[100,40],`${pos}/${count} 보유량 원복`);
    }
  }

  // 2) 플래너 단측 확정 1:2 대칭 경로(17건 비명시 공통 + 확정 플래너 단측 1:2 앞/뒤 위치 모두 원본 17건 유지 게시)
  for(const pos of ['prefix','suffix']){
    const pair=plain(base);
    pair[0].plans[0].fills[0].execution.rows[0].qty=24;
    pair[0].plans[0].fills[0].execution.qty=27;
    pair[1].allocation.trades[saleKey].qty=15;
    pair[1].allocation.trades[saleKey].items=[{id:'a',shares:-12,qty:12},{id:'b',shares:-3,qty:3}];
    pair[1].allocation.groups[0].items[0].shares=38;
    const common=Array.from({length:199},(_,i)=>{
      const date=new Date(Date.parse('2001-01-01')+i*45*86400000).toISOString().slice(0,10);
      return {ticker:'111111',id:'p'+i,from:i%2?1:2,to:i%2?2:1,planner:true,assets:true,
        exDate:date,appliedAt:date+'T00:00:00Z',...(i<17?{}:{plannerTrades:keys,assetsTrades:keys})};
    });
    const pUni={ticker:'111111',id:'pUni',from:1,to:2,planner:true,assets:false,
      exDate:pos==='prefix'?'2026-01-01':'2000-06-01',appliedAt:(pos==='prefix'?'2026-01-01':'2000-06-01')+'T00:00:00Z',
      plannerTrades:keys,assetsTrades:[]};
    pair[0].splitLog=pos==='prefix'?[...common,pUni]:[pUni,...common];
    const h=openSplitPair(pair);
    const start=performance.now();
    h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',32]]));
    assert.ok(performance.now()-start<1000,`${pos} 플래너 단측 정정 시간`);
    const edited=readPair(h);
    assert.equal(edited[1].allocation.trades[saleKey].qty,19,`${pos} 플래너 단측 총계`);
    assert.deepEqual(edited[1].allocation.trades[saleKey].items.map(r=>r.shares),[-16,-3],`${pos} 플래너 단측 행`);
    assert.deepEqual(await lateSplitPublications(plain(edited),plain(pair)),[1,1],`${pos} 플래너 단측 원본 17건 게시`);
  }

  // 3) 반올림으로 결과가 실제로 달라지는 후보(손실 자산 단측 3:1 뒤 공통 옛 1:2에서 A=1주 → 0.333333 vs 0.333334)는 축소하지 않고 차단한다.
  {
    const pair=plain(base);
    pair[1].allocation.trades[saleKey].qty=7;
    pair[1].allocation.trades[saleKey].items=[{id:'a',shares:-4,qty:4},{id:'b',shares:-3,qty:3}];
    pair[0].splitLog=[
      {ticker:'111111',id:'revA',from:3,to:1,planner:false,assets:true,exDate:'2000-06-01',appliedAt:'2000-06-01T00:00:00Z',plannerTrades:[],assetsTrades:keys},
      {ticker:'111111',id:'s0',from:1,to:2,planner:true,assets:true,exDate:'2001-01-01',appliedAt:'2001-01-01T00:00:00Z'},
    ];
    const h=openSplitPair(pair),before=diskPair(h);
    h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',1]]));
    assert.deepEqual(diskPair(h),before);
    assert.match(h.alerts.at(-1),/기존 체결의 분할 단위/);
  }

  // 4) 앞쪽 손실 공통(2:1 확정 + 1:3 비명시) 뒤 자산 단측 3:1에서 17주(역상 유무가 갈리는 값)는 축소하지 않는다.
  {
    const pair=plain(base);
    pair[0].plans[0].fills[0].execution.rows[0].qty=17;
    pair[0].plans[0].fills[0].execution.qty=20;
    pair[1].allocation.trades[saleKey].qty=8.666667;
    pair[1].allocation.trades[saleKey].items=[{id:'a',shares:-6,qty:5.666667},{id:'b',shares:-3,qty:3}];
    pair[0].splitLog=[
      {ticker:'111111',id:'fix2',from:2,to:1,planner:true,assets:true,exDate:'2001-01-01',appliedAt:'2001-01-01T00:00:00Z',plannerTrades:keys,assetsTrades:keys},
      {ticker:'111111',id:'opt3',from:1,to:3,planner:true,assets:true,exDate:'2001-02-01',appliedAt:'2001-02-01T00:00:00Z'},
      {ticker:'111111',id:'revA',from:3,to:1,planner:false,assets:true,exDate:'2001-03-01',appliedAt:'2001-03-01T00:00:00Z',plannerTrades:[],assetsTrades:keys},
    ];
    // 1:3 후속 분할 시 opt3=OFF(17.000001) vs opt3=ON(17)이 갈리므로 모호 처리(총계 미변경, 실제 감액만 환산)된다.
    const next=applySplitSeq(runner,pair,[[1,3,splitAOnly]],true,'ambPre');
    assert.equal(next[1].allocation.trades[saleKey].qty,8.666667);
    assert.deepEqual(next[0].splitLog.at(-1).assetsTrades,[]);
    assert.equal(next[1].allocation.trades[saleKey].items[0].shares,-18);
  }

  // 5) 같은 종목 17건 비명시 공통 + 확정 단측 이력에서 뒤바뀐 행(3/24)은 앞/뒤 모두 정정·미리보기·게시에서 차단한다.
  for(const pos of ['prefix','suffix']){
    const swapped=plain(base);
    swapped[1].allocation.trades[saleKey].items=[{id:'a',shares:-24,qty:3},{id:'b',shares:-3,qty:24}];
    const common=Array.from({length:199},(_,i)=>{
      const date=new Date(Date.parse('2001-01-01')+i*45*86400000).toISOString().slice(0,10);
      return {ticker:'111111',id:'sw'+i,from:i%2?1:2,to:i%2?2:1,planner:true,assets:true,
        exDate:date,appliedAt:date+'T00:00:00Z',...(i<17?{}:{plannerTrades:keys,assetsTrades:keys})};
    });
    const uni={ticker:'111111',id:'aUni',from:1,to:2,planner:false,assets:true,
      exDate:pos==='prefix'?'2026-01-01':'2000-06-01',appliedAt:(pos==='prefix'?'2026-01-01':'2000-06-01')+'T00:00:00Z',
      plannerTrades:[],assetsTrades:keys};
    swapped[0].splitLog=pos==='prefix'?[...common,uni]:[uni,...common];
    const h=openSplitPair(swapped),before=diskPair(h);
    h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',16]]));
    assert.deepEqual(diskPair(h),before,`${pos} 뒤바뀐 행 정정 차단`);
    assert.match(h.alerts.at(-1),/기존 체결의 분할 단위/);
    runner.ctx.swPair=swapped;
    const pv=plain(runTrade(runner,'splitPreview(...swPair,{ticker:"111111",from:1,to:2,exDate:"2026-11-20"})'));
    assert.ok(pv.items.some(item=>item.skipped.some(skip=>skip.path.includes(saleKey))),`${pos} 미리보기 건너뜀`);
    assert.ok(!pv.items.some(item=>item.document==='assets'&&item.trades.some(tr=>tr.key===saleKey)),`${pos} 자산 반영 미수정`);
    assert.deepEqual(await lateSplitPublications(swapped,swapped),[0,0],`${pos} 뒤바뀐 행 게시 차단`);
  }
});

test('후속 보완 [1]: 역분할 후 일반·통합 매도, 손절, 재매수, 매수 취소(shift·uncheck), 연속 정정, 보유량 0 경계와 양쪽 동기화에서 소수점 수량을 유지한다',async()=>{
  const runner=splitRunner();

  // 1) 일반 매도 · 손절 · 신 재매수: 10주 보유 → 1주 체결 → 3:1 역분할(자산 단독) → 연속 정정(1→2→3→4→1) → 취소 복원 및 양쪽 게시
  for(const [idx,[label,key,planner,allocation,pick,[qtyField,priceField]]] of splitFixtures(1,10000).entries()){
    if(idx===1||idx===4)continue; // 일반 매도(0), 손절(2), 신 재매수(3)
    const sign=idx===3?1:-1;
    allocation.groups[0].items[0].shares=10+sign*1; // 최초 10주 → 1주 체결 뒤 매도·손절 9주, 재매수 11주
    if(idx===0)planner.plans[0].fills[0].plannedQty=10;
    const initial=[planner,{version:1,allocation}];
    const split=applySplitSeq(runner,initial,[[3,1,splitAOnly]],true,`fr${idx}`);
    const beforeShares=split[1].allocation.groups[0].items[0].shares;
    const expectedOriginal=Number((beforeShares-split[1].allocation.trades[key].items[0].shares).toFixed(6));
    assert.equal(split[1].allocation.trades[key].items[0].shares,sign*0.333333,`${label} 역분할 반영량`);
    const h=openSplitPair(split);
    const edit=q=>{
      if(idx===0)h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,q);
      else if(idx===2)h.ctx.applyRebuyCut(0,q?{shares:q,price:pick(split[0])[priceField],plannedShares:10,partial:true}:null);
      else h.ctx.applyRebuyBuy(0,0,q?{shares:q,[priceField]:pick(split[0])[priceField],plannedShares:10,partial:true}:null);
    };
    let prev=split;
    for(const [q,aQty] of [[2,0.666667],[3,1],[4,1.333333],[1,0.333333]]){
      edit(q);
      const cur=readPair(h),rec=cur[1].allocation.trades[key];
      assert.equal(rec.qty,aQty,`${label} ${q}주 자산 수량`);
      assert.equal(rec.items[0].shares,sign*aQty,`${label} ${q}주 계좌 증감`);
      assert.equal(cur[1].allocation.groups[0].items[0].shares,Number((expectedOriginal+sign*aQty).toFixed(6)),`${label} ${q}주 보유량`);
      assert.deepEqual(await lateSplitPublications(cur,prev),[1,1],`${label} ${q}주 양쪽 게시`);
      prev=cur;
    }
    edit(0);
    const cancelled=readPair(h);
    assert.equal(cancelled[1].allocation.trades?.[key],undefined,`${label} 취소 기록 삭제`);
    assert.equal(cancelled[1].allocation.groups[0].items[0].shares,expectedOriginal,`${label} 취소 보유량 복원`);
    assert.deepEqual(await lateSplitPublications(cancelled,prev),[1,1],`${label} 취소 양쪽 게시`);
  }

  // 2) 통합 매도: 10주 보유 A(111111)·20주 보유 B(069500) → A 1주·B 2주 매도 → A 3:1 역분할(자산 단독) → A 연속 정정(1→2→3→4→1, B 보존) → 취소
  {
    const gh=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111',{stages:1,checked:[false]})],alloc:testAllocation([
      testAsset('a','111111',10),{...testAsset('b','111111',20),tradeTicker:'069500'},
    ])});
    gh.ctx.recordPlanGroupFill(gh.ctx.state.plans[0],0,new Map([['a',1],['b',2]]));
    const gBase=readPair(gh);gBase[1].allocation.trades[saleKey].at=splitAt;
    const gSplit=applySplitSeq(runner,gBase,[[3,1,splitAOnly]],true,'gfr');
    assert.equal(gSplit[1].allocation.groups[0].items[0].shares,3);
    assert.equal(gSplit[1].allocation.trades[saleKey].items[0].shares,-0.333333);
    const h=openSplitPair(gSplit);
    let prev=gSplit;
    for(const [q,aQty,heldA] of [[2,0.666667,2.666666],[3,1,2.333333],[4,1.333333,2],[1,0.333333,3]]){
      h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',q]]));
      const cur=readPair(h),rec=cur[1].allocation.trades[saleKey];
      assert.equal(rec.items.find(r=>r.id==='a').shares,-aQty,`통합 매도 A=${q} 계좌 증감`);
      assert.equal(rec.items.find(r=>r.id==='b').shares,-2,`통합 매도 A=${q} B 보존`);
      assert.equal(cur[1].allocation.groups[0].items[0].shares,heldA,`통합 매도 A=${q} 보유량`);
      assert.deepEqual(await lateSplitPublications(cur,prev),[1,1],`통합 매도 A=${q} 양쪽 게시`);
      prev=cur;
    }
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,0);
    const cancelled=readPair(h);
    assert.equal(cancelled[1].allocation.trades?.[saleKey],undefined);
    assert.deepEqual(cancelled[1].allocation.groups[0].items.map(it=>it.shares),[3.333333,20],'통합 매도 취소 시 A 3.333333·B 20 복원');
    assert.deepEqual(await lateSplitPublications(cancelled,prev),[1,1],'통합 매도 취소 양쪽 게시');
  }

  // 3) 통합 매도 소수 보유(<1주) 경계: 3주 보유 → 1주 매도(2주) → 3:1 역분할(보유 0.666667주) → 2주·3주(보유 0 경계) 정정 → 취소(1주 복원)
  {
    const gh=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111',{stages:1,checked:[false]})],alloc:testAllocation([
      testAsset('a','111111',3),
    ])});
    gh.ctx.recordPlanGroupFill(gh.ctx.state.plans[0],0,new Map([['a',1]]));
    const gBase=readPair(gh);gBase[1].allocation.trades[saleKey].at=splitAt;
    const gSplit=applySplitSeq(runner,gBase,[[3,1,splitAOnly]],true,'gzero');
    assert.equal(gSplit[1].allocation.groups[0].items[0].shares,0.666667);
    const h=openSplitPair(gSplit);
    h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',2]]));
    assert.equal(readPair(h)[1].allocation.groups[0].items[0].shares,0.333333);
    h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',3]]));
    assert.equal(readPair(h)[1].allocation.groups[0].items[0].shares,0,'전량 정정 시 보유 0 경계');
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,0);
    assert.equal(readPair(h)[1].allocation.groups[0].items[0].shares,1,'전량 취소 시 1주 복원');
  }

  // 4) 분할매수 취소(allocLink.shift 및 allocLink.uncheck, fresh·0 경계): 9주→1주 매수(10주)→3:1 역분할(3.333333주, shares:0.333333)→취소 시 3주 복원
  {
    const bh=makePlanHarness({realStorage:true,plans:[],alloc:testAllocation([
      {...testAsset('a','111111',9),averagePrice:10000},
      {id:'fresh',name:'신규',ticker:'111111',amount:0},
      {...testAsset('low','111111',1),averagePrice:10000},
      {...testAsset('u','111111',9),averagePrice:10000},
    ])});
    const bStore=vm.runInContext('assetStore',bh.ctx),a=bStore.doc.allocation;
    bh.ctx.applyTrade(a,bStore.prices,'buy:a:s1',{sign:1,qty:1,price:10000,currency:'KRW',value:1},'매수 1차',[{id:'a',unit:'shares',n:1}]);
    bh.ctx.applyTrade(a,bStore.prices,'buy:fresh:s1',{sign:1,qty:1,price:10000,currency:'KRW',value:1},'신규 매수',[{id:'fresh',unit:'shares',n:1}]);
    bh.ctx.applyTrade(a,bStore.prices,'buy:low:s1',{sign:1,qty:1,price:10000,currency:'KRW',value:1},'소량 매수',[{id:'low',unit:'shares',n:1}]);
    bh.ctx.applyTrade(a,bStore.prices,'buy:u:s1',{sign:1,qty:1,price:10000,currency:'KRW',value:1},'단독 매수',[{id:'u',unit:'shares',n:1}]);
    const splitBuy=applySplitSeq(runner,[{plans:[],futures:{}},bStore.doc],[[3,1,splitAOnly]],true,'buy');
    splitBuy[1].allocation.groups[0].items[2].shares=0.1; // 보유량 0 경계 테스트용 수동 하향
    const sh=makePlanHarness({realStorage:true,plans:[],alloc:splitBuy[1].allocation});
    const {assetStore:sStore,allocLink:sLink}=vm.runInContext('({assetStore,allocLink})',sh.ctx);
    // allocLink.shift 경로(purchases.js clearFill 기본 경로)
    sLink.shift({key:'buy:a:s1',ticker:'111111',targetId:'a',trade:{sign:-1,qty:0.333333,price:30000,currency:'KRW',value:1},total:{qty:0,value:0},saveSource:true});
    assert.equal(sStore.doc.allocation.groups[0].items[0].shares,3,'shift 매수 취소 시 3.333333→3주 복원');
    assert.equal(sStore.doc.allocation.trades?.['buy:a:s1'],undefined);
    // fresh:true 계좌 shift 취소 시 shares 칸 삭제
    sLink.shift({key:'buy:fresh:s1',ticker:'111111',targetId:'fresh',trade:{sign:-1,qty:0.333333,price:30000,currency:'KRW',value:1},total:{qty:0,value:0},saveSource:true});
    assert.equal(Object.hasOwn(sStore.doc.allocation.groups[0].items[1],'shares'),false,'shift fresh 매수 취소 시 shares 삭제');
    // 보유 0.1 < 0.333333 경계 shift 취소 시 0 하한 유지
    sLink.shift({key:'buy:low:s1',ticker:'111111',targetId:'low',trade:{sign:-1,qty:0.333333,price:30000,currency:'KRW',value:1},total:{qty:0,value:0},saveSource:true});
    assert.equal(sStore.doc.allocation.groups[0].items[2].shares,0,'shift 보유량 부족 취소 시 0 하한');
    // allocLink.uncheck 경로(!followsLead)
    sLink.uncheck('buy:u:s1',{sign:1,qty:0.333333,price:30000,currency:'KRW',value:1},true);
    assert.equal(sStore.doc.allocation.groups[0].items[3].shares,3,'uncheck 매수 취소 시 3.333333→3주 복원');
    assert.equal(sStore.doc.allocation.trades,undefined);
  }
});

test('후속 보완 [2]: 12·17건 앞뒤 공통 이력과 24체결 조합, 기준·원격 이력 ID 잠금, 행별 변조, 손실 분할 반올림 분기를 검증한다',async t=>{
  const runner=splitRunner();
  const makeGroup24=(pos,count)=>{
    const plans=Array.from({length:24},(_,k)=>makeSellPlan(`p${k}`,'111111',{stages:1,checked:[false]}));
    const alloc=testAllocation([
      testAsset('a','111111',1000),{...testAsset('b','111111',1000),tradeTicker:'069500'},
    ]);
    const h=makePlanHarness({realStorage:true,plans,alloc});
    const keys=[];
    for(let k=0;k<24;k++){
      h.ctx.recordPlanGroupFill(h.ctx.state.plans[k],0,new Map([['a',12],['b',3]]));
      keys.push(`sell:p${k}:0`);
    }
    const base=readPair(h);
    for(const key of keys){
      const rec=base[1].allocation.trades[key];
      rec.at='2000-01-01T00:00:00Z';rec.qty=27;
      rec.items=[{id:'a',shares:-24,qty:24},{id:'b',shares:-3,qty:3}];
    }
    base[1].allocation.groups[0].items[0].shares=1000-24*24;
    const common=Array.from({length:199},(_,i)=>{
      const date=new Date(Date.parse('2001-01-01')+i*45*86400000).toISOString().slice(0,10);
      return {ticker:'111111',id:'m'+i,from:i%2?1:2,to:i%2?2:1,planner:true,assets:true,
        exDate:date,appliedAt:date+'T00:00:00Z',...(i<count?{}:{plannerTrades:keys,assetsTrades:keys})};
    });
    const uni={ticker:'111111',id:'aUni',from:1,to:2,planner:false,assets:true,
      exDate:pos==='prefix'?'2026-01-01':'2000-06-01',appliedAt:(pos==='prefix'?'2026-01-01':'2000-06-01')+'T00:00:00Z',
      plannerTrades:[],assetsTrades:keys};
    base[0].splitLog=pos==='prefix'?[...common,uni]:[uni,...common];
    const edited=plain(base);
    edited[0].plans[0].fills[0].execution.rows[0].qty=16;
    edited[0].plans[0].fills[0].execution.qty=19;
    edited[1].allocation.trades[keys[0]].qty=35;
    edited[1].allocation.trades[keys[0]].items=[{id:'a',shares:-32,qty:32},{id:'b',shares:-3,qty:3}];
    edited[1].allocation.groups[0].items[0].shares-=8;
    return {base,edited,keys};
  };

  // 1) 24체결 조합 × prefix/suffix × 12/17건 원본 비명시 유지: assertPairedForSync + verify + 실제 양쪽 게시
  runner.ctx.MessageChannel=MessageChannel;runner.ctx.performance=performance;
  for(const pos of ['prefix','suffix']){
    for(const count of [12,17]){
      const {base,edited}=makeGroup24(pos,count);
      runner.ctx.syncArg=[{planner:edited[0],assets:edited[1]},{base:{planner:base[0],assets:base[1]},remote:{planner:base[0],assets:base[1]}}];
      let verifyCalls=0;
      runner.ctx.syncVerify=()=>{verifyCalls++;};
      const start=performance.now();
      await runTrade(runner,'linkedRecords.assertPairedForSync(syncArg[0],syncArg[1],syncVerify)');
      const elapsed=Math.round(performance.now()-start);
      t.diagnostic(`24체결 ${pos}/${count} assertPairedForSync ${elapsed}ms (verify ${verifyCalls}회)`);
      assert.ok(elapsed<2000,`24체결 ${pos}/${count} 검증 시간 ${elapsed}ms`);
      assert.ok(verifyCalls>0,`24체결 ${pos}/${count} MessageChannel 양보·verify 호출`);
      if(count===17){
        assert.deepEqual(await lateSplitPublications(edited,base),[1,1],`24체결 ${pos}/17 실제 양쪽 게시`);
      }
    }
  }

  // 2) 기준·원격 이력 ID 잠금: 비명시 단측 분할(aUni)이 12·17건 비명시 공통 이력 앞/뒤에 있어도 롤백(24→12) 차단
  for(const pos of ['prefix','suffix']){
    for(const count of [12,17]){
      const {base,keys}=makeGroup24(pos,count);
      // 단측 이력 자체도 비명시(plannerTrades/assetsTrades 없음)로 두고 단일 체결로 격리
      base[0].plans=base[0].plans.slice(0,1);
      base[1].allocation.trades={[keys[0]]:base[1].allocation.trades[keys[0]]};
      for(const log of base[0].splitLog){
        if(log.id==='aUni'){delete log.plannerTrades;delete log.assetsTrades;}
        else if(Array.isArray(log.plannerTrades)){log.plannerTrades=[keys[0]];log.assetsTrades=[keys[0]];}
      }
      const rollback=plain(base);
      rollback[1].allocation.trades[keys[0]].qty=15;
      rollback[1].allocation.trades[keys[0]].items=[{id:'a',shares:-12,qty:12},{id:'b',shares:-3,qty:3}];
      // 기준 없이 단독은 동일 단위로 통과하지만, 기준·원격이 aUni 적용을 잠그면 롤백을 차단해야 한다.
      runner.ctx.rbArg=[{planner:rollback[0],assets:rollback[1]},{base:{planner:base[0],assets:base[1]},remote:{planner:base[0],assets:base[1]}}];
      assert.doesNotThrow(()=>runTrade(runner,'linkedRecords.assertPaired(rbArg[0])'),`${pos}/${count} 단독 롤백은 기본 통과`);
      assert.throws(()=>runTrade(runner,'linkedRecords.assertPaired(rbArg[0],rbArg[1])'),pairedBlocked,`${pos}/${count} 기준·원격 ID 잠금으로 비명시 단측 롤백 차단`);
      const plannerSync=await syncTradePair(rollback,base);
      const assetSync=await syncAssetOnly(rollback,base,base);
      assert.deepEqual([plannerSync.server.published.length,assetSync.server.published.length],[0,0],`${pos}/${count} 롤백 양쪽 게시 차단`);
    }
  }

  // 3) 행별 수량 변조(A 31주·A 33주·B 4주, prefix의 A 32.000001주)는 17건 비명시에서 차단
  for(const pos of ['prefix','suffix']){
    const {base,edited,keys}=makeGroup24(pos,17);
    base[0].plans=base[0].plans.slice(0,1);edited[0].plans=edited[0].plans.slice(0,1);
    base[1].allocation.trades={[keys[0]]:base[1].allocation.trades[keys[0]]};
    edited[1].allocation.trades={[keys[0]]:edited[1].allocation.trades[keys[0]]};
    for(const log of [...base[0].splitLog,...edited[0].splitLog]){
      if(Array.isArray(log.plannerTrades))log.plannerTrades=log.plannerTrades.filter(k=>k===keys[0]);
      if(Array.isArray(log.assetsTrades))log.assetsTrades=log.assetsTrades.filter(k=>k===keys[0]);
    }
    const cases=[
      ['A 31주',r=>{r.qty=34;r.items[0].qty=31;}],
      ['A 33주',r=>{r.qty=36;r.items[0].qty=33;}],
      ['B 4주',r=>{r.qty=36;r.items[1].qty=4;}],
      ['행 qty 생략 총계 34주 변조',r=>{r.qty=34;delete r.items[0].qty;delete r.items[1].qty;}],
    ];
    if(pos==='prefix')cases.push(['A 32.000001주',r=>{r.qty=35.000001;r.items[0].qty=32.000001;}]);
    for(const [label,mutate] of cases){
      const bad=plain(edited);mutate(bad[1].allocation.trades[keys[0]]);
      runner.ctx.badArg=[{planner:bad[0],assets:bad[1]},{base:{planner:base[0],assets:base[1]},remote:{planner:base[0],assets:base[1]}}];
      assert.throws(()=>runTrade(runner,'linkedRecords.assertPaired(badArg[0],badArg[1])'),pairedBlocked,`${pos}/17 ${label} 변조 차단`);
    }
    if(pos==='suffix'){
      // [aUni(1:2), c0(2:1)]처럼 후속 2:1이 비명시 1건뿐일 때:
      // 1) base(12→24)가 축소한 c0을 거짓 잠금([false,false])하지 않아야 c0=ON에서만 도달하는 32.000001(명시 qty)이 허용된다.
      // 2) 행 qty 생략 + 총계 35.000001은 expected(35)와 달라 축소하지 않아야 c0=ON 증인이 정상 허용된다.
      const minimalBase=plain(base),minimalEdit=plain(edited);
      const twoLogs=[minimalBase[0].splitLog[0],minimalBase[0].splitLog[1]]; // aUni(1:2), m0(2:1 비명시)
      minimalBase[0].splitLog=plain(twoLogs);minimalEdit[0].splitLog=plain(twoLogs);
      const onOnly=plain(minimalEdit);
      onOnly[1].allocation.trades[keys[0]].qty=35.000001;
      onOnly[1].allocation.trades[keys[0]].items[0].qty=32.000001;
      runner.ctx.onOnlyArg=[{planner:onOnly[0],assets:onOnly[1]},{base:{planner:minimalBase[0],assets:minimalBase[1]},remote:{planner:minimalBase[0],assets:minimalBase[1]}}];
      assert.doesNotThrow(()=>runTrade(runner,'linkedRecords.assertPaired(onOnlyArg[0],onOnlyArg[1])'),'축소된 공통 이력을 거짓 잠금하지 않음');
      const omittedOnOnly=plain(onOnly);
      delete omittedOnOnly[1].allocation.trades[keys[0]].items[0].qty;
      delete omittedOnOnly[1].allocation.trades[keys[0]].items[1].qty;
      runner.ctx.omittedArg=[{planner:omittedOnOnly[0],assets:omittedOnOnly[1]},{base:{planner:minimalBase[0],assets:minimalBase[1]},remote:{planner:minimalBase[0],assets:minimalBase[1]}}];
      assert.doesNotThrow(()=>runTrade(runner,'linkedRecords.assertPaired(omittedArg[0],omittedArg[1])'),'행 qty 생략 총계 35.000001은 축소하지 않고 c0=ON 증인으로 허용');
    }
  }

  // 4) 손실 분할의 반올림 분기 ID 잠금 + 17건 비축소 손실 공통 이력의 빠른 정상 통과 및 변조 차단
  {
    const h=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111',{stages:1,checked:[false]})],alloc:testAllocation([
      testAsset('a','111111',50),{...testAsset('b','111111',40),tradeTicker:'069500'},
    ])});
    h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',1],['b',3]]));
    const pair=readPair(h),rec=pair[1].allocation.trades[saleKey];
    rec.at='2000-01-01T00:00:00Z';
    // revA(3:1 자산 단측) + s0(1:2 비명시 공통): s0=ON이면 A=1→0.333334, s0=OFF이면 A=1→0.333333
    pair[0].splitLog=[
      {ticker:'111111',id:'revA',from:3,to:1,planner:false,assets:true,exDate:'2000-06-01',appliedAt:'2000-06-01T00:00:00Z',plannerTrades:[],assetsTrades:[saleKey]},
      {ticker:'111111',id:'s0',from:1,to:2,planner:true,assets:true,exDate:'2001-01-01',appliedAt:'2001-01-01T00:00:00Z'},
    ];
    const onPair=plain(pair);
    onPair[1].allocation.trades[saleKey].qty=3.333334;
    onPair[1].allocation.trades[saleKey].items=[{id:'a',shares:-0.333334,qty:0.333334},{id:'b',shares:-3,qty:3}];
    const offPair=plain(pair);
    offPair[1].allocation.trades[saleKey].qty=3.333333;
    offPair[1].allocation.trades[saleKey].items=[{id:'a',shares:-0.333333,qty:0.333333},{id:'b',shares:-3,qty:3}];
    runner.ctx.lossyArg=[{planner:offPair[0],assets:offPair[1]},{base:{planner:onPair[0],assets:onPair[1]},remote:{planner:onPair[0],assets:onPair[1]}}];
    assert.doesNotThrow(()=>runTrade(runner,'linkedRecords.assertPaired(lossyArg[0])'),'단독 0.333333 허용');
    assert.throws(()=>runTrade(runner,'linkedRecords.assertPaired(lossyArg[0],lossyArg[1])'),pairedBlocked,'기준·원격이 s0=ON(0.333334) 잠근 뒤 0.333333(s0=OFF) 전환 차단');

    // 비축소 손실(revA 3:1 뒤 17건 비명시 공통): 정상 기준·원격은 조기 종료로 빠르게 통과하고 변조는 차단
    const lossy17=plain(pair);
    lossy17[0].plans[0].fills[0].execution.rows[0].qty=12;
    lossy17[0].plans[0].fills[0].execution.qty=15;
    lossy17[1].allocation.trades[saleKey].qty=7;
    lossy17[1].allocation.trades[saleKey].items=[{id:'a',shares:-4,qty:4},{id:'b',shares:-3,qty:3}];
    lossy17[0].splitLog=[
      {ticker:'111111',id:'revA',from:3,to:1,planner:false,assets:true,exDate:'2000-06-01',appliedAt:'2000-06-01T00:00:00Z',plannerTrades:[],assetsTrades:[saleKey]},
      ...Array.from({length:17},(_,i)=>{
        const date=new Date(Date.parse('2001-01-01')+i*45*86400000).toISOString().slice(0,10);
        return {ticker:'111111',id:'l'+i,from:i%2?1:2,to:i%2?2:1,planner:true,assets:true,exDate:date,appliedAt:date+'T00:00:00Z'};
      }),
    ];
    const lStart=performance.now();
    runner.ctx.l17Arg=[{planner:lossy17[0],assets:lossy17[1]},{base:{planner:lossy17[0],assets:lossy17[1]},remote:{planner:lossy17[0],assets:lossy17[1]}}];
    assert.doesNotThrow(()=>runTrade(runner,'linkedRecords.assertPaired(l17Arg[0],l17Arg[1])'),'손실 3:1 뒤 17건 비명시 정상 통과');
    const lElapsed=Math.round(performance.now()-lStart);
    t.diagnostic(`손실 3:1 뒤 17건 비명시 assertPaired ${lElapsed}ms`);
    assert.ok(lElapsed<1000,`손실 3:1 뒤 17건 검증 시간 ${lElapsed}ms`);
    const badEdited=plain(lossy17);
    badEdited[1].allocation.trades[saleKey].qty=8;
    badEdited[1].allocation.trades[saleKey].items[0].qty=5;
    runner.ctx.l17Bad=[{planner:badEdited[0],assets:badEdited[1]},{base:{planner:lossy17[0],assets:lossy17[1]},remote:{planner:lossy17[0],assets:lossy17[1]}}];
    assert.throws(()=>runTrade(runner,'linkedRecords.assertPaired(l17Bad[0],l17Bad[1])'),pairedBlocked,'손실 3:1 뒤 17건 편집 변조 차단');
  }
});


// 1차 보완 [1]: 자산 단독 역분할 뒤 반영량·보유량이 정수로 돌아와도 분할 이력(자산 누적 단위)으로 소수 정정 단위를 유지한다.
test('1차 보완 [1]: 최초 9주·1주 매도 뒤 3:1 역분할은 2→3→4→1주 정정과 취소에서 정수 경계를 지나도 소수점 보유량을 맞춘다',async()=>{
  const runner=splitRunner();
  const close=(a,b,msg)=>assert.ok(Math.abs(a-b)<1e-9,`${msg}: ${a} ≠ ${b}`);
  for(const scoped of [true,false])for(const [idx,[name,key,planner,allocation,pick,[,priceField]]] of splitFixtures(1,10000).entries()){
    const sign=idx>=3?1:-1,label=`${name}/${scoped?'새 이력':'옛 이력'}`;
    allocation.groups[0].items[0].shares=9+sign;
    if(idx===0)planner.plans[0].fills[0].plannedQty=10;
    if(idx===1)planner.plans[0].fills[0].execution.plannedQty=10;
    const split=applySplitSeq(runner,[planner,{version:1,allocation}],[[3,1,splitAOnly]],scoped,`nine${idx}`);
    const start=split[1].allocation.groups[0].items[0].shares,original=Number((start-sign*0.333333).toFixed(6));
    close(start,Number(((9+sign)/3).toFixed(6)),`${label} 분할 직후`);
    const h=openSplitPair(split);
    const edit=q=>{
      if(idx<=1)h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,q);
      else if(idx===2)h.ctx.applyRebuyCut(0,q?{shares:q,price:pick(split[0])[priceField],plannedShares:10,partial:true}:null);
      else h.ctx.applyRebuyBuy(0,0,q?{shares:q,price:pick(split[0])[priceField],plannedShares:10,partial:true}:null);
    };
    let prev=split;
    for(const [q,aQty] of [[2,0.666667],[3,1],[4,1.333333],[1,0.333333]]){
      edit(q);
      const cur=readPair(h),rec=cur[1].allocation.trades[key];
      assert.equal(rec.qty,aQty,`${label} ${q}주 자산 체결 수량`);
      assert.equal(rec.items[0].shares,sign*aQty,`${label} ${q}주 계좌 증감`);
      close(cur[1].allocation.groups[0].items[0].shares,original+sign*aQty,`${label} ${q}주 보유량`);
      assert.deepEqual(await lateSplitPublications(cur,prev),[1,1],`${label} ${q}주 양쪽 게시`);
      prev=cur;
    }
    edit(0);
    const cancelled=readPair(h);
    assert.equal(cancelled[1].allocation.trades?.[key],undefined,`${label} 취소 기록 삭제`);
    close(cancelled[1].allocation.groups[0].items[0].shares,original,`${label} 취소 보유량`);
    // 저장·재로드 뒤에도 같은 값이다.
    const reload=openSplitPair(cancelled);
    close(vm.runInContext('assetStore',reload.ctx).doc.allocation.groups[0].items[0].shares,original,`${label} 재로드 보유량`);
    assert.deepEqual(await lateSplitPublications(cancelled,prev),[1,1],`${label} 취소 양쪽 게시`);
  }
});

test('1차 보완 [1]: 처음부터 정수인 역분할 반영(9주·3주 매도→2주·-1주)과 통합 매도 여러 종목·같은 종목 다중 계좌도 소수 정정·취소를 맞춘다',async()=>{
  const runner=splitRunner();
  const close=(a,b,msg)=>assert.ok(Math.abs(a-b)<1e-9,`${msg}: ${a} ≠ ${b}`);
  // 일반 매도: 9주 → 3주 매도(6주) → 3:1 역분할(2주, -1주) → 4·6·1주 정정 → 취소(3주)
  {
    const [,key,planner,allocation]=splitFixtures(3,10000)[0];
    allocation.groups[0].items[0].shares=6;planner.plans[0].fills[0].plannedQty=10;
    const split=applySplitSeq(runner,[planner,{version:1,allocation}],[[3,1,splitAOnly]],true,'int');
    assert.deepEqual([split[1].allocation.groups[0].items[0].shares,split[1].allocation.trades[key].items[0].shares],[2,-1],'분할 뒤 모두 정수');
    const h=openSplitPair(split);let prev=split;
    for(const [q,held] of [[4,1.666667],[6,1],[1,2.666667]]){
      h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,q);
      const cur=readPair(h);
      close(cur[1].allocation.groups[0].items[0].shares,held,`정수 시작 ${q}주 보유량`);
      assert.deepEqual(await lateSplitPublications(cur,prev),[1,1],`정수 시작 ${q}주 양쪽 게시`);
      prev=cur;
    }
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,0);
    close(readPair(h)[1].allocation.groups[0].items[0].shares,3,'정수 시작 취소 보유량');
  }
  // 통합 매도: A(111111) 두 계좌 9·9주, B(069500) 20주 → A1 3·A2 1·B 2주 → A 3:1 역분할(자산 단독) → A 행 정정, B 보존
  {
    const gh=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111',{stages:1,checked:[false]})],alloc:testAllocation([
      testAsset('a1','111111',9),testAsset('a2','111111',9),{...testAsset('b','111111',20),tradeTicker:'069500'},
    ])});
    gh.ctx.recordPlanGroupFill(gh.ctx.state.plans[0],0,new Map([['a1',3],['a2',1],['b',2]]));
    const gBase=readPair(gh);gBase[1].allocation.trades[saleKey].at=splitAt;
    const gSplit=applySplitSeq(runner,gBase,[[3,1,splitAOnly]],true,'gint');
    const held=pair=>Object.fromEntries(pair[1].allocation.groups[0].items.map(it=>[it.id,it.shares]));
    assert.deepEqual(held(gSplit),{a1:2,a2:2.666667,b:18},'분할 직후');
    const h=openSplitPair(gSplit);let prev=gSplit;
    for(const [a1,a2,want] of [[4,2,{a1:1.666667,a2:2.333333,b:18}],[6,3,{a1:1,a2:2,b:18}],[1,4,{a1:2.666667,a2:1.666667,b:18}]]){
      h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a1',a1],['a2',a2]]));
      const cur=readPair(h),got=held(cur);
      for(const id of Object.keys(want))close(got[id],want[id],`통합 A1=${a1}·A2=${a2} ${id}`);
      assert.equal(cur[1].allocation.trades[saleKey].items.find(r=>r.id==='b').shares,-2,'B 행 보존');
      assert.deepEqual(await lateSplitPublications(cur,prev),[1,1],`통합 A1=${a1}·A2=${a2} 양쪽 게시`);
      prev=cur;
    }
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,0);
    const got=held(readPair(h));
    for(const [id,v] of Object.entries({a1:3,a2:3,b:20}))close(got[id],v,`통합 취소 ${id}`);
  }
  // 플래너만 분할(자산 미분할)은 정수 계약을 유지한다: 1:2 플래너 단독 분할 뒤 3주 정정 = 자산 1.5주 → 정수 반올림
  {
    const [,key,planner,allocation]=splitFixtures(1,10000)[0];
    allocation.groups[0].items[0].shares=9;planner.plans[0].fills[0].plannedQty=10;
    const split=applySplitSeq(runner,[planner,{version:1,allocation}],[[1,2,splitPOnly]],true,'pOnly');
    const h=openSplitPair(split);
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,3);
    const cur=readPair(h);
    assert.ok(Number.isInteger(cur[1].allocation.groups[0].items[0].shares),'플래너 단독 분할의 자산 보유량은 정수');
    assert.ok(Number.isInteger(cur[1].allocation.trades[key].items[0].shares),'플래너 단독 분할의 계좌 증감은 정수');
  }
  // 확정 자산 단측 1:2 뒤 옛 공통 3:1(범위 없음)은 '양쪽 적용'(자산 단위 2/3)과 '적용 안 함'(자산 단위 2) 후보가 같은 환산값으로 모두 성립한다.
  // 후보가 갈리면 소수 격자 근거로 쓰지 않고 기존 정수 배분을 유지한다(두 계좌 -4·-2주 → 플래너 2주 = 자산 4주 정정).
  {
    const planner={futures:{levels:[]},plans:[makeSellPlan('p1','111111',{holdings:[{shares:20}],checked:[true,false],fills:{0:{plannedQty:9,qty:9,price:10000}}})]};
    const allocation=testAllocation([testAsset('t1','111111',30),testAsset('t2','111111',30)],
      {'sell:p1:0':{label:'매도 1회',at:splitAt,qty:9,price:10000,value:null,items:[{id:'t1',shares:-6},{id:'t2',shares:-3}]}});
    const split=applySplitSeq(runner,[planner,{version:1,allocation}],[[1,2,splitAOnly],[3,1,{}]],true,'mixed');
    delete split[0].splitLog[1].plannerTrades;delete split[0].splitLog[1].assetsTrades;
    assert.deepEqual(split[1].allocation.trades['sell:p1:0'].items.map(r=>r.shares),[-4,-2],'분할 뒤 정수 반영');
    assert.equal(split[0].plans[0].fills[0].qty,3,'플래너 3주');
    const h=openSplitPair(split);
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,2);
    const cur=readPair(h);
    assert.equal(cur[1].allocation.trades['sell:p1:0'].qty,4,'자산 4주로 정정');
    assert.deepEqual(cur[1].allocation.trades['sell:p1:0'].items.map(r=>r.shares),[-3,-1],'후보가 갈리면 기존 정수 배분 유지');
  }
});

// 옛 일반 매도는 execution 없이 기준 ETF 수량을 저장하고, 계좌별 실제 ETF는 applyTrade가 converted로 표시한다.
function legacyConvertedSale(runner,qty,accounts){
  const key='sell:p:0';
  const planner={futures:{levels:[]},plans:[makeSellPlan('p','999999',{
    stages:1,startPrice:10000,endPrice:10000,holdings:[],valueKrw:8,checked:[false],
    fills:{0:{qty,plannedQty:8,price:10000,value:qty,plannedValue:8}},
  })]};
  const allocation=testAllocation(accounts.map(([id,ticker])=>({...testAsset(id,'999999',8),tradeTicker:ticker})));
  runner.ctx.legacySale={allocation,key,qty,picks:accounts.map(([id,,n])=>({id,unit:'shares',n}))};
  const applied=plain(runTrade(runner,`(()=>{
    const {allocation,key,qty,picks}=legacySale;
    const record=applyTrade(allocation,{},key,{ticker:"999999",sign:-1,qty,price:10000,value:qty},"매도",picks);
    record.at="2026-05-01T00:00:00Z";
    return allocation;
  })()`));
  return [planner,{version:1,allocation:applied}];
}

test('2차 보완: 옛 converted 매도는 실제 ETF만 역분할한 뒤 2→3→1주 정정과 취소를 저장·재로드·양쪽 게시한다',async()=>{
  const runner=splitRunner(),key='sell:p:0';
  const base=legacyConvertedSale(runner,1,[['a','111111',1]]);
  assert.deepEqual(base[1].allocation.trades[key].items,[{id:'a',shares:-1,converted:true}]);
  let pair=applySplitSeq(runner,base,[[2,1,splitAOnly]],true,'converted');
  assert.deepEqual(pair[0].splitLog[0].assetsTrades,[key]);
  assert.deepEqual(pair[0].splitLog[0].plannerTrades,[]);
  assert.equal(pair[0].plans[0].fills[0].qty,1);
  assert.equal(pair[1].allocation.trades[key].qty,1);
  assert.equal(pair[1].allocation.trades[key].items[0].shares,-0.5);
  assert.equal(pair[1].allocation.groups[0].items[0].shares,3.5);
  assert.deepEqual(await lateSplitPublications(pair,base),[1,1],'실제 ETF 역분할 게시');
  for(const [qty,held] of [[2,3],[3,2.5],[1,3.5],[0,4]]){
    const h=openSplitPair(pair);
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,qty);
    const next=readPair(h),rec=next[1].allocation.trades?.[key],fill=next[0].plans[0].fills?.[0];
    if(qty){
      assert.deepEqual([fill.qty,fill.price,fill.value,rec.qty,rec.price,rec.value],[qty,10000,qty,qty,10000,qty]);
      assert.deepEqual(rec.items,[{id:'a',shares:-qty/2,converted:true}],`${qty}주 정정`);
      assert.deepEqual(Object.keys(rec).sort(),Object.keys(pair[1].allocation.trades[key]).sort(),'계좌별 분할 근거는 저장하지 않는다');
    }else assert.deepEqual([rec,fill],[undefined,undefined],'양쪽 체결 취소');
    assert.equal(next[1].allocation.groups[0].items[0].shares,held,`${qty}주 정정 뒤 보유량`);
    assert.deepEqual(await lateSplitPublications(next,pair),[1,1],`${qty}주 양쪽 게시`);
    pair=next;
  }
  const reload=openSplitPair(pair);
  assert.equal(vm.runInContext('assetStore.doc.allocation.groups[0].items[0].shares',reload.ctx),4);
});

test('2차 보완: 명시된 실제 ETF 분할만 해당 계좌의 소수 단위를 바꾸고 미분할 계좌의 converted 내림·exact를 유지한다',async()=>{
  const runner=splitRunner(),key='sell:p:0';
  const base=legacyConvertedSale(runner,2,[['a1','111111',2],['a2','111111',2],['b','222222',2],['c','333333',1],['d','999999',2]]);
  // 같은 계좌에 2:1→1:2→2:1, 두 번째 ETF에는 4:1. 기준 ETF와 C는 미분할.
  let pair=applySplitSeq(runner,base,[[2,1,splitAOnly],[1,2,splitAOnly],[2,1,splitAOnly],[4,1,splitAOnly,'222222']],true,'multi');
  assert.deepEqual(pair[1].allocation.trades[key].items.map(r=>r.shares),[-1,-1,-0.5,-1,-2]);
  const shares=next=>next[1].allocation.groups[0].items.map(it=>it.shares);
  for(const [qty,deltas,held,exact] of [
    [4,[-2,-2,-1,-2,-4],[2,2,1,6,4],undefined],
    [3,[-1.5,-1.5,-0.75,-1,-3],[2.5,2.5,1.25,7,5],-1.5],
    [1,[-0.5,-0.5,-0.25,0,-1],[3.5,3.5,1.75,8,7],-0.5],
    [2,[-1,-1,-0.5,-1,-2],[3,3,1.5,7,6],undefined],
    [8,[-4,-4,-2,-4,-8],[0,0,0,4,0],undefined],
  ]){
    const h=openSplitPair(pair);
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,qty);
    const next=readPair(h),items=next[1].allocation.trades[key].items;
    assert.deepEqual(items.map(r=>r.shares),deltas,`${qty}주에서 계좌별 증감`);
    assert.equal(items.find(r=>r.id==='c').exact,exact,`${qty}주에서 미분할 converted exact`);
    assert.deepEqual(shares(next),held);
    assert.deepEqual(await lateSplitPublications(next,pair),[1,1]);
    pair=next;
  }
  const h=openSplitPair(pair);
  h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,0);
  const cancelled=readPair(h);
  assert.deepEqual(shares(cancelled),[4,4,2,8,8]);
  assert.deepEqual(await lateSplitPublications(cancelled,pair),[1,1]);

  // 기준 티커만 1:2로 분할: 자산 기록의 바깥 체결 단위는 그대로, 실제 ETF의 1.5주는 내림한다.
  const source=legacyConvertedSale(runner,2,[['a','111111',2]]);
  const split=applySplitSeq(runner,source,[[1,2,splitPOnly,'999999']],true,'source');
  const sourceTab=openSplitPair(split);
  sourceTab.ctx.recordPlanQuantity(sourceTab.ctx.state.plans[0],0,3);
  const edited=readPair(sourceTab),rec=edited[1].allocation.trades[key];
  assert.deepEqual([rec.qty,rec.price,rec.value],[1.5,10000,1.5]);
  assert.deepEqual(rec.items,[{id:'a',shares:-1,converted:true,exact:-1.5}]);
  assert.deepEqual(await lateSplitPublications(edited,split),[1,1]);

  const both=applySplitSeq(runner,source,[[1,2,splitPOnly,'999999'],[2,1,splitAOnly]],true,'both');
  const bothTab=openSplitPair(both);
  bothTab.ctx.recordPlanQuantity(bothTab.ctx.state.plans[0],0,3);
  const bothEdited=readPair(bothTab),fill=bothEdited[0].plans[0].fills[0],reflection=bothEdited[1].allocation.trades[key];
  assert.deepEqual([fill.qty,fill.price,reflection.qty,reflection.price,reflection.value],[3,5000,1.5,10000,1.5]);
  assert.deepEqual(reflection.items,[{id:'a',shares:-0.75,converted:true}]);
  assert.equal(bothEdited[1].allocation.groups[0].items[0].shares,3.25);
  assert.deepEqual(await lateSplitPublications(bothEdited,both),[1,1]);
});

test('2차 보완: 0주로 내림돼 exact만 남은 옛 환산 반영을 역분할한 뒤에도 다시 늘릴 수 있다',async()=>{
  const runner=splitRunner(),key='sell:p:0';
  const base=legacyConvertedSale(runner,2,[['a','111111',1]]);
  const originalTab=openSplitPair(base);
  originalTab.ctx.recordPlanQuantity(originalTab.ctx.state.plans[0],0,1);
  const rounded=readPair(originalTab);
  assert.deepEqual(rounded[1].allocation.trades[key].items,[{id:'a',shares:0,converted:true,exact:-0.5}]);
  const split=applySplitSeq(runner,rounded,[[2,1,splitAOnly]],true,'exact');
  assert.deepEqual(split[1].allocation.trades[key].items,[{id:'a',shares:0,converted:true,exact:-0.25}]);
  const h=openSplitPair(split);
  h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,2);
  const restored=readPair(h),rec=restored[1].allocation.trades[key];
  assert.deepEqual(rec.items,[{id:'a',shares:-0.5,converted:true}]);
  assert.equal(restored[1].allocation.groups[0].items[0].shares,3.5);
  assert.deepEqual(await lateSplitPublications(restored,split),[1,1]);
});

test('2차 보완: 실제 ETF의 비명시·명시 제외·반대 비율 후보로 정수 단위가 가능하면 소수 정정 근거로 쓰지 않는다',()=>{
  const runner=splitRunner(),key='sell:p:0';
  const base=legacyConvertedSale(runner,2,[['a','111111',2]]);
  const cases=[
    ['옛 단측 이력만',[[2,1,splitAOnly]],false,()=>{},-1],
    ['명시 제외',[[2,1,{...splitAOnly,trades:false}]],true,()=>{},-3],
    ['명시 역분할 + 비명시 분할',[[2,1,splitAOnly],[1,2,{...splitAOnly,trades:false}]],true,
      p=>delete p.splitLog[1].assetsTrades,-1],
    ['명시 역분할 + 비명시 역분할',[[2,1,splitAOnly],[2,1,{...splitAOnly,trades:false}]],true,
      p=>delete p.splitLog[1].assetsTrades,-1.5],
    ['명시 역분할 + 명시 적용 제외 분할',[[2,1,splitAOnly],[1,2,{...splitAOnly,trades:false}]],true,()=>{},-1.5],
    ['명시 역분할 + 명시 적용 분할',[[2,1,splitAOnly],[1,2,splitAOnly]],true,()=>{},-3],
  ];
  for(const [label,steps,scoped,legacy,expected] of cases){
    const pair=applySplitSeq(runner,base,steps,scoped,'candidate');
    legacy(pair[0]);
    const h=openSplitPair(pair);
    h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,3);
    assert.equal(readPair(h)[1].allocation.trades[key].items[0].shares,expected,label);
  }
  // 1/6 뒤 2/3과 3/2의 적용 여부가 갈려도 어떤 부분집합도 정수 단위를 만들지 않는다.
  const excluded={...splitAOnly,trades:false};
  const sixth=legacyConvertedSale(runner,6,[['a','111111',6]]);
  const ambiguous=applySplitSeq(runner,sixth,[[6,1,splitAOnly],[3,2,excluded],[2,3,excluded]],true,'sixth');
  for(const log of ambiguous[0].splitLog.slice(1))delete log.assetsTrades;
  const tab=openSplitPair(ambiguous);
  tab.ctx.recordPlanQuantity(tab.ctx.state.plans[0],0,3);
  assert.equal(readPair(tab)[1].allocation.trades[key].items[0].shares,-0.5);
});

test('2차 보완: 연결 코드가 같아도 분할 미리보기에서 제외된 실제 ETF 표기에는 소수 단위를 전파하지 않는다',()=>{
  const runner=splitRunner(),key='sell:p:0';
  const base=legacyConvertedSale(runner,2,[['a','111111',2],['b','A111111',1]]);
  const split=applySplitSeq(runner,base,[[2,1,splitAOnly]],true,'alias');
  assert.deepEqual(split[1].allocation.groups[0].items.map(it=>it.shares),[3,7]);
  assert.deepEqual(split[1].allocation.trades[key].items.map(r=>r.shares),[-1,-1]);
  const h=openSplitPair(split);
  h.ctx.recordPlanQuantity(h.ctx.state.plans[0],0,3);
  assert.deepEqual(readPair(h)[1].allocation.trades[key].items,[
    {id:'a',shares:-1.5,converted:true},{id:'b',shares:-1,converted:true,exact:-1.5},
  ]);
});

test('2차 보완: 옛 converted 손절·신구 재매수도 실제 ETF의 역분할 뒤 계좌 증감과 취소를 맞춘다',async()=>{
  const runner=splitRunner();
  for(const [label,key,planner,,,fields] of splitFixtures(1,10000).slice(2)){
    const sign=key.startsWith('cut:')?-1:1,[,priceField]=fields;
    planner.rebuy.items[0].ticker='999999';
    const asset={...testAsset('a','999999',8),tradeTicker:'111111',averagePrice:8000};
    runner.ctx.rebuySetup={allocation:testAllocation([asset]),key,sign};
    const allocation=plain(runTrade(runner,`(()=>{
      const {allocation,key,sign}=rebuySetup;
      const record=applyTrade(allocation,{},key,{ticker:"999999",sign,qty:1,price:10000},"재매수",[{id:"a",unit:"shares",n:1}]);
      record.at="2026-05-01T00:00:00Z";
      return allocation;
    })()`));
    let pair=applySplitSeq(runner,[planner,{version:1,allocation}],[[2,1,splitAOnly]],true,'rebuyTrack');
    for(const qty of [2,3,1,0]){
      const h=openSplitPair(pair),fill=qty?{shares:qty,[priceField]:10000,plannedShares:8,partial:true}:null;
      if(sign<0)h.ctx.applyRebuyCut(0,fill);
      else h.ctx.applyRebuyBuy(0,0,fill);
      const next=readPair(h),saved=next[1].allocation,it=saved.groups[0].items[0];
      assert.equal(it.shares,4+sign*qty/2,`${label} ${qty}주 보유`);
      assert.equal(it.averagePrice,16000,`${label} ${qty}주 기존 평균가`);
      if(qty)assert.deepEqual(saved.trades[key].items,[{id:'a',shares:sign*qty/2,converted:true}]);
      else assert.equal(saved.trades?.[key],undefined);
      assert.deepEqual(await lateSplitPublications(next,pair),[1,1],`${label} ${qty}주 게시`);
      pair=next;
    }
  }
});

test('2차 보완: 옛 converted 통합 매도는 정수로 시작한 실제 ETF 행만 소수점으로 재반영한다',async()=>{
  const runner=splitRunner();
  const assets=[{...testAsset('a','069500',8),tradeTicker:'111111'},testAsset('b','069500',8)];
  const h=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','069500',{stages:1,checked:[false]})],alloc:testAllocation(assets)});
  h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',2],['b',1]]));
  const base=readPair(h);
  runner.ctx.groupSetup={allocation:testAllocation(assets),key:saleKey};
  base[1].allocation=plain(runTrade(runner,`(()=>{
    const {allocation,key}=groupSetup;
    const record=applyTrade(allocation,{},key,{ticker:"069500",sign:-1,qty:3,price:10000},"통합 매도",[{id:"a",unit:"shares",n:2},{id:"b",unit:"shares",n:1}]);
    record.at="2026-05-01T00:00:00Z";
    return allocation;
  })()`));
  let pair=applySplitSeq(runner,base,[[2,1,splitAOnly]],true,'groupTrack');
  assert.deepEqual(pair[1].allocation.trades[saleKey].items,[{id:'a',shares:-1,converted:true},{id:'b',shares:-1}]);
  assert.deepEqual(pair[1].allocation.groups[0].items.map(r=>r.shares),[3,7]);
  for(const [qty,held] of [[3,2.5],[2,3],[1,3.5],[0,4]]){
    const tab=openSplitPair(pair);
    if(qty)tab.ctx.recordPlanGroupFill(tab.ctx.state.plans[0],0,new Map([['a',qty]]));
    else tab.ctx.recordPlanQuantity(tab.ctx.state.plans[0],0,0);
    const next=readPair(tab),saved=next[1].allocation;
    assert.deepEqual(saved.groups[0].items.map(it=>it.shares),[held,qty?7:8]);
    if(qty)assert.deepEqual(saved.trades[saleKey].items.map(r=>r.shares),[-qty/2,-1]);
    else assert.equal(saved.trades?.[saleKey],undefined);
    assert.deepEqual(await lateSplitPublications(next,pair),[1,1]);
    pair=next;
  }
});

test('2차 보완: 옛 converted 분할매수는 1순위 종목과 관계없이 실제 ETF를 정정·취소한다',async t=>{
  for(const leadTicker of ['222222','999999'])await t.test(leadTicker,async()=>{
    const runner=splitRunner(),key='buy:owner:s1';
    const owner=makeBuyItem('owner','999999',{tradeTicker:leadTicker,buyPlan:{
      stages:[{id:'s1',price:10000,tradeTicker:'999999',tradePrice:10000,tradeCurrency:'KRW',shares:1,plannedShares:8,actual:1,partial:true}],
    }});
    const other={...testAsset('other','999999',8),tradeTicker:'111111',averagePrice:8000};
    runner.ctx.buySetup={allocation:testAllocation([owner,other]),key};
    const allocation=plain(runTrade(runner,`(()=>{
      const {allocation,key}=buySetup;
      const record=applyTrade(allocation,{},key,{ticker:"999999",sign:1,qty:1,price:10000,value:1},"매수",[{id:"other",unit:"shares",n:1}]);
      record.at="2026-05-01T00:00:00Z";
      return allocation;
    })()`));
    const pair=applySplitSeq(runner,[{plans:[],futures:{levels:[]}},{version:1,allocation}],[[2,1,splitAOnly]],true,'purchase');
    assert.deepEqual(pair[0].splitLog[0].assetsTrades,[key]);
    assert.equal(pair[1].allocation.groups[0].items[0].buyPlan.stages[0].shares,1);
    assert.deepEqual(pair[1].allocation.trades[key].items,[{id:'other',shares:0.5,converted:true}]);
    const open=storage=>{
      const h=makePurchaseHarness({items:pair[1].allocation.groups[0].items,trades:pair[1].allocation.trades,realStorage:true,storage});
      vm.runInContext(loadFile('linked-records.js'),h.ctx,{filename:'linked-records.js'});
      h.ctx.state=pair[0];
      h.ctx.purchasePlanner.selectRecord(h.items()[0]);
      h.ctx.purchasePlanner.render();
      return h;
    };
    let storage,previous=pair;
    for(const [qty,held] of [[2,5],[3,5.5],[1,4.5],[0,4]]){
      const h=open(storage);
      const input=h.controls('[data-purchase-shares], [data-purchase-buy-shares]')[0];
      input.value=String(qty);input.dispatch('change');
      storage=h.storage;
      const savedDoc=JSON.parse(storage.getItem(assetTradeKey)),saved=savedDoc.allocation;
      const [plan,account]=saved.groups[0].items;
      assert.deepEqual([plan.shares,account.shares,account.averagePrice],[owner.shares,held,16000],`${qty}주 정정 후 저장`);
      if(qty)assert.deepEqual(saved.trades[key].items,[{id:'other',shares:qty/2,converted:true}]);
      else assert.equal(saved.trades?.[key],undefined);
      const next=[pair[0],savedDoc];
      assert.equal((await syncAssetOnly(next,previous,previous)).server.published.length,1);
      previous=next;
    }
    assert.equal(open(storage).items()[1].shares,4,'취소 후 재로드');
  });
});

// 1차 보완 [2]: 통합 매도 B(069500)·A(111111) 두 계좌, B 확정 자산 단측 3:1·B 비명시 공통 1:2·A 확정 플래너 단측 3:1·A 비명시 공통 2:1/1:2 교대.
function exhaustedLegacyGroup({commons=15,bStated=true,aStated=false}={}){
  const h=makePlanHarness({realStorage:true,plans:[makeSellPlan('p','111111',{stages:1,checked:[false]})],alloc:testAllocation([
    {...testAsset('b','111111',100),tradeTicker:'069500'},testAsset('a1','111111',100),testAsset('a2','111111',100),
  ])});
  h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['b',3],['a1',3],['a2',3]]));
  const base=readPair(h),key='sell:p:0',execution=base[0].plans[0].fills[0].execution;
  assert.deepEqual(execution.rows.map(r=>r.targetId),['b','a1','a2'],'행 순서 B, A-1, A-2');
  execution.rows.forEach(r=>{r.qty=r.targetId==='b'?3:1;});execution.qty=5;
  const rec=base[1].allocation.trades[key];
  rec.at='2026-01-01T00:00:00Z';rec.qty=7;
  rec.items=[{id:'b',shares:-1,...(bStated?{qty:1}:{})},{id:'a1',shares:-3,...(aStated?{qty:3}:{})},{id:'a2',shares:-3,...(aStated?{qty:3}:{})}];
  const day=i=>{const d=new Date(Date.parse('2026-02-01')+i*86400000).toISOString().slice(0,10);return {exDate:d,appliedAt:d+'T00:00:00Z'};};
  base[0].splitLog=[
    {ticker:'069500',id:'bRev',from:3,to:1,planner:false,assets:true,plannerTrades:[],assetsTrades:[key],...day(0)},
    {ticker:'069500',id:'bCommon',from:1,to:2,planner:true,assets:true,...day(1)},
    {ticker:'111111',id:'aRev',from:3,to:1,planner:true,assets:false,plannerTrades:[key],assetsTrades:[],...day(2)},
    ...Array.from({length:commons},(_,i)=>({ticker:'111111',id:'c'+i,from:i%2?1:2,to:i%2?2:1,planner:true,assets:true,...day(3+i)})),
  ];
  const edited=plain(base),erec=edited[1].allocation.trades[key];
  edited[0].plans[0].fills[0].execution.rows.forEach(r=>{r.qty=1;});edited[0].plans[0].fills[0].execution.qty=3;
  erec.qty=6.333333;erec.items[0].shares=-0.333333;if(bStated)erec.items[0].qty=0.333333;
  edited[1].allocation.groups[0].items[0].shares=Number((edited[1].allocation.groups[0].items[0].shares+0.666667).toFixed(6));
  return {base,edited,key};
}
test('1차 보완 [2]: 판정 예산 소진은 불일치가 아니다 — 15·16·17건 비명시 경계, 여러 종목·같은 종목 다중 계좌, 행 qty 명시·생략 혼합에서 정상 정정은 양쪽 게시하고 변조는 차단한다',async()=>{
  const runner=splitRunner();
  const paired=(pair,base)=>{
    runner.ctx.exArg=[{planner:pair[0],assets:pair[1]},{base:{planner:base[0],assets:base[1]},remote:{planner:base[0],assets:base[1]}}];
    try{runTrade(runner,'linkedRecords.assertPaired(exArg[0],exArg[1])');return 'ok';}catch(e){return e.message;}
  };
  // 지적 재현 그대로(비명시 16건): 정상 정정 게시, B=0.333335 변조 차단, 실제 양쪽 동기화 게시 1회·0회
  {
    const {base,edited,key}=exhaustedLegacyGroup();
    assert.equal(paired(edited,base),'ok','B 0.333333 정정 정상 통과');
    assert.deepEqual(await lateSplitPublications(edited,base),[1,1],'정상 정정 양쪽 게시');
    const bad=plain(edited),r=bad[1].allocation.trades[key];r.items[0].qty=0.333335;r.qty=6.333335;
    assert.match(paired(bad,base),pairedBlocked,'B 0.333335 변조 차단');
    assert.deepEqual(await lateSplitPublications(bad,base),[0,0],'변조 양쪽 게시 0회');
    // 모든 비명시 공통 이력을 명시적으로 제외한 같은 기록도 정상 증인으로 통과한다.
    const scope=pair=>{const out=plain(pair);for(const log of out[0].splitLog)if(!Array.isArray(log.plannerTrades)){log.plannerTrades=[];log.assetsTrades=[];}return out;};
    assert.equal(paired(scope(edited),scope(base)),'ok','명시 제외 증인 통과');
  }
  // 비명시 15·17건 경계(공통 14·16건)와 행 qty 명시·생략 혼합. A의 15건 손실 교대 경로는 ±0.000002주까지 반올림 역상 증인이 있어(BASE 동일) 0.00001주 변조로 확인한다.
  for(const [commons,tag,options,tamper] of [
    [14,'B 명시',{bStated:true},r=>{r.items[0].qty=0.333335;r.qty=6.333335;}],
    [16,'B 명시',{bStated:true},r=>{r.items[0].qty=0.333335;r.qty=6.333335;}],
    [15,'모두 명시',{bStated:true,aStated:true},r=>{r.items[1].qty=3.00001;r.qty=6.333343;}],
    [15,'A만 명시',{bStated:false,aStated:true},r=>{r.items[2].qty=2.99999;r.qty=6.333323;}],
    [15,'모두 생략',{bStated:false},r=>{r.qty=6.5;}],
  ]){
    const {base,edited,key}=exhaustedLegacyGroup({commons,...options});
    assert.equal(paired(edited,base),'ok',`공통 ${commons}건 ${tag} 정상 통과`);
    const bad=plain(edited);tamper(bad[1].allocation.trades[key]);
    assert.match(paired(bad,base),pairedBlocked,`공통 ${commons}건 ${tag} 변조 차단`);
  }
});

test('4차: 다른 탭 ETF 초기화·첫 손절 이후 예전 탭의 실제 메모 저장은 새 체결을 보존한다',()=>{
  const first=makeStorageRebuy(),second=makeStorageRebuy(true,first.storage);
  first.ctx.confirm=()=>true;first.ctx.renderRebuy();second.ctx.renderRebuy();
  first.nodes.rReset.dispatch('click');
  first.ctx.applyRebuyCut(0,{shares:10,price:10450});
  const before=readPair(first),fresh=before[0].rebuy.items[0];
  assert.ok(fresh.stopEpoch);
  assert.deepEqual(fresh.cuts,[{shares:10,price:10450}]);
  second.nodes.rNote.value='다른 탭에서 입력한 가상 메모';second.nodes.rSave.dispatch('click');
  const after=readPair(second);
  assert.deepEqual(after[0].rebuy.items[0].cuts,fresh.cuts);
  assert.equal(after[0].rebuy.items[0].stopEpoch,fresh.stopEpoch);
  assert.equal(after[0].rebuy.items[0].note,'다른 탭에서 입력한 가상 메모');
  assert.deepEqual(after[1],before[1]);
});

test('4차: 새 ETF 계획/옛 계획의 충돌 선택에서 연동 손절과 잔고가 같은 세대를 따른다',async()=>{
  for(const side of ['local','remote']){
    const [p,a]=readPair(makeStorageRebuy());
    const r=p.rebuy.items[0],old=plain([p,a]),fresh=plain([p,a]);
    r.cuts=[{shares:20,price:10000},{shares:20,price:10000}];
    a.allocation.trades={};a.allocation.groups[0].items[0].shares=100;
    for(const [q,b] of [old,fresh]){q.rebuy.items[0].cuts=plain(r.cuts);b.allocation.trades={};b.allocation.groups[0].items[0].shares=100;}
    Object.assign(fresh[0].rebuy.items[0],{stopEpoch:'generation-r4',cuts:[{shares:20,price:10450}]});
    old[0].rebuy.items[0].cuts.push({shares:5,price:9950});
    old[1].allocation.trades['cut:a:2']=tradeRecord('target',5);
    old[1].allocation.trades['cut:a:2'].price=9950;
    old[1].allocation.groups[0].items[0].shares=95;
    const server=gitRecords(old),h=makeStorageRebuy(true,makeStorage({[plannerTradeKey]:JSON.stringify(fresh[0]),[assetTradeKey]:JSON.stringify(fresh[1])}));
    connectRecords(h,server,[p,a]);
    const pending=h.ctx.syncNow();await eventually(()=>h.nodes.conflictDialog?.open);
    h.nodes[side==='local'?'keepLocal':'keepRemote'].dispatch('click');await pending;
    const [planner,assets]=recordsFiles.map(server.record),selected=side==='local'?fresh:old;
    assert.deepEqual(planner.rebuy.items[0].cuts,selected[0].rebuy.items[0].cuts);
    assert.equal(planner.rebuy.items[0].stopEpoch,selected[0].rebuy.items[0].stopEpoch);
    assert.equal(assets.allocation.groups[0].items[0].shares,side==='local'?100:95);
    assert.deepEqual(assets.allocation.trades??{},selected[1].allocation.trades);
    const writes=server.published.length;await h.ctx.syncNow();assert.equal(server.published.length,writes);
  }
});

test('4차: 옛 단일 ETF와 새 목록이 충돌하면 선택한 ETF와 다른 종목을 함께 보존한다',async()=>{
  for(const [side,legacyId] of [['remote','a'],['remote',undefined],['local','a']]){
    const [p,a]=readPair(makeStorageRebuy());
    const item=p.rebuy.items[0];p.rebuy={...item,id:legacyId,items:null,cuts:[{shares:20,price:10000},{shares:20,price:10000}]};
    a.allocation.trades={};
    const older=plain(p),fresh=plain(p),cardId=legacyId??'legacy-0';
    older.rebuy.cuts[1]={shares:4,price:10000};
    const {items,...oldCard}=fresh.rebuy;
    fresh.rebuy={items:[{...oldCard,id:cardId,stopEpoch:'generation-r4',cuts:[{shares:20,price:10450}]},{id:'other',ticker:'069500',cuts:[]}]};
    const server=gitRecords([older,a]),h=makeStorageRebuy(true,makeStorage({[plannerTradeKey]:JSON.stringify(fresh),[assetTradeKey]:JSON.stringify(a)}));
    connectRecords(h,server,[p,a]);
    const pending=h.ctx.syncNow();await eventually(()=>h.nodes.conflictDialog?.open);
    h.nodes[side==='local'?'keepLocal':'keepRemote'].dispatch('click');await pending;
    const selected=server.record(recordsFiles[0]).rebuy;
    assert.equal(selected.cuts,undefined);
    assert.deepEqual(selected.items.find(x=>x.id===cardId).cuts,(side==='remote'?older.rebuy:fresh.rebuy.items[0]).cuts);
    assert.equal(selected.items.find(x=>x.id===cardId).stopEpoch,side==='remote'?undefined:'generation-r4');
    assert.equal(selected.items.find(x=>x.id==='other').ticker,'069500');
    assert.deepEqual(readPair(h)[0].rebuy,selected);
  }
});

test('완료 평단은 Records ref 충돌을 재시도해도 회차·원장과 한 자산 파일 안에서 게시한다',async()=>{
  const init=makePlanHarness({realStorage:true,alloc:testAllocation([{...testAsset('acct','111111',1),averagePrice:10000,
    buyPlan:{stages:[{id:'s',price:10000,shares:1}]}}])});
  const base=readPair(init),server=gitRecords(base);
  const local=plain(base);const a=local[1].allocation,it=a.groups[0].items[0],at='2026-12-07T13:00:00.000Z';
  const photo=[at,[['acct','111111','KRW',2,10000]]],key='buy:acct:s';
  it.shares=2;Object.assign(it.buyPlan.stages[0],{done:true,actual:1,completionSnapshot:photo});
  a.trades={[key]:{at,qty:1,price:10000,value:1,items:[{id:'acct',shares:1,execPrice:10000}]}};
  const h=makePlanHarness({realStorage:true,storage:makeStorage({
    [plannerTradeKey]:JSON.stringify(local[0]),[assetTradeKey]:JSON.stringify(local[1]),
  })});
  vm.runInContext(loadFile('purchase-history.js'),h.ctx);
  connectRecords(h,server,base);
  server.beforeRef=()=>{
    server.beforeRef=null;const concurrent=plain(base[1]);concurrent.ledger={years:[{year:2026}]};
    server.change({[recordsFiles[1]]:concurrent});
  };
  await h.ctx.syncNow();
  assert.equal(server.requests.filter(x=>x.method==='PATCH').length,2);
  assert.equal(server.published.length,1);
  const posted=server.record(recordsFiles[1]);
  assert.deepEqual(posted.allocation.groups[0].items[0].buyPlan.stages[0].completionSnapshot,photo);
  assert.equal(posted.allocation.trades[key].qty,1);
  assert.deepEqual(posted.ledger,{years:[{year:2026,accounts:[],months:[]}]});
  assert.deepEqual(readPair(h)[1],posted);
});

test('다른 기기의 완료 이후 이전 원장 가격 정정이 선택되면 기존 완료 점은 승계하지 않는다',async()=>{
  const init=makePlanHarness({realStorage:true,alloc:testAllocation([{...testAsset('acct','111111',2),averagePrice:11000,
    buyPlan:{stages:[{id:'s',price:12000,shares:1,done:true,actual:1.2}]}}])});
  const base=readPair(init),a=base[1].allocation,it=a.groups[0].items[0];
  const at='2026-12-07T14:00:00.000Z',key='buy:acct:s';
  a.trades={[key]:{at,qty:1,price:12000,value:1.2,items:[{id:'acct',shares:1,execPrice:12000}]}};
  it.buyPlan.stages[0].completionSnapshot=[at,[['acct','111111','KRW',2,11000]]];
  const left=plain(base),right=plain(base);
  left[1].allocation.groups[0].items[0].note='메모 수정';
  // 필드를 모르는 이전 앱에서 체결가만 바꾼 경우도 과거 점을 보존하지 않는다.
  right[1].allocation.groups[0].items[0].buyPlan.stages[0].execPrice=9000;
  right[1].allocation.trades[key].items[0].execPrice=9000;
  const r=await syncAssetOnly(left,right,base,ctx=>vm.runInContext(loadFile('purchase-history.js'),ctx));
  assert.equal(r.status.state,'done');
  const posted=r.server.record(recordsFiles[1]),saved=posted.allocation.groups[0].items[0];
  assert.equal(saved.buyPlan.stages[0].completionSnapshot,undefined);
  assert.equal(saved.buyPlan.stages[0].execPrice,9000);
  assert.equal(saved.note,'메모 수정');
});

test('새 완료점과 다른 기기의 금액 보유·신규 연결 계좌가 충돌하면 과거점만 숨긴다',async()=>{
  for(const change of ['amount','linked','unrelated']){
    const init=makePlanHarness({realStorage:true,alloc:testAllocation([
      {...testAsset('acct','111111',1),averagePrice:10000,buyPlan:{stages:[{id:'s',price:10000,shares:1}]}},
      {id:'amount',ticker:'111111',amount:0},
    ])});
    const base=readPair(init),left=plain(base),right=plain(base);
    const item=pair=>pair[1].allocation.groups[0].items[0],at='2026-12-07T14:00:00.000Z';
    item(left).shares=2;
    item(left).buyPlan.stages[0].done=true;
    item(left).buyPlan.stages[0].completionSnapshot=[at,[['acct','111111','KRW',2,10000],['amount','111111','KRW',0,null]]];
    left[1].allocation.trades={'buy:acct:s':{at,qty:1,price:10000,value:1,items:[{id:'acct',shares:1,execPrice:10000}]}};
    if(change==='amount')right[1].allocation.groups[0].items[1].amount=5;
    else right[1].allocation.groups[0].items.push({id:'added',ticker:change==='linked'?'111111':'222222',shares:5,averagePrice:9000});
    const {server,status}=await syncAssetOnly(left,right,base,ctx=>vm.runInContext(loadFile('purchase-history.js'),ctx));
    assert.equal(status.state,'done',change);
    const posted=server.record(recordsFiles[1]),saved=posted.allocation.groups[0].items[0],stage=saved.buyPlan.stages[0];
    assert.equal(saved.shares,2,change);assert.equal(stage.done,true,change);
    if(change==='unrelated')assert.equal(stage.completionSnapshot[1][0][3],2,change);
    else assert.equal(stage.completionSnapshot,undefined,change);
    assert.equal(posted.allocation.groups[0].items[change==='amount'?1:2][change==='amount'?'amount':'shares'],5,change);
  }
});

for(const route of ['allocation','linked'])test(`4차: 전송 전 최신 문서 검증 실패 뒤 첫 ${route} 체결은 보류되지 않는다`,async()=>{
  const h=makeStorageSale(),base=readPair(h),server=gitRecords(base);
  connectRecords(h,server,base);
  const changed=plain(base[0]);changed.plans[0].name='합성 게시 대상 변경';
  const pubKey='etf-planner-linked-trade:publication';
  const revKey='etf-planner-linked-trade:revision';
  const revision=h.storage.getItem(revKey);
  h.ctx.injectOrdinarySave=()=>{
    h.assetStore.doc.allocation.groups[0].items[0].note='합성 메모';
    assert.equal(h.assetStore.saveSection('allocation'),true,'일반 로컬 기록만 변경');
    assert.equal(h.storage.getItem(revKey),revision);
    delete h.ctx.injectOrdinarySave;
  };
  h.ctx.nextFixture=changed;
  const pending=vm.runInContext(`(()=>{
    const original=tradeStorage.request;
    tradeStorage.request=(send,options)=>{
      if(options?.write)globalThis.injectOrdinarySave?.();
      return original(send,options);
    };
    return recordsSync.run({repo:"owner/fixture",token:"가짜 데이터"},recordsSync.stamp(),()=>({planner:nextFixture}),()=>true)
        .finally(()=>{tradeStorage.request=original;});
  })()`,h.ctx);
  await assert.rejects(pending,e=>e.stale===true);
  assert.equal(server.requests.filter(x=>x.method==='PATCH').length,0,'실제 Records ref 요청이 전송되기 전 반려');
  assert.equal(h.storage.getItem(pubKey),null,'사전 비교는 미확정 표식이나 실패 세대를 남기지 않음');
  if(route==='linked'){
    await cancelSale(h);
    assert.deepEqual(saleStorageOutcome(h),[0,20,false]);
  }else{
    assert.equal(await h.assetStore.saveAllocationTrade(()=>{
      h.assetStore.doc.allocation.groups[0].items[0].shares=11;
      return h.assetStore.saveSection('allocation');
    }),true);
    assert.equal(saleStorageOutcome(h)[1],11);
  }
});

for(const change of ['connection','token'])test(`4차: Records ${change}가 전송 전에 바뀌면 대기 체결에 실패 세대를 전달하지 않는다`,async()=>{
  const h=makeStorageSale(),base=readPair(h),server=gitRecords(base);
  connectRecords(h,server,base);
  const changed=plain(base[0]);changed.plans[0].name='합성 게시 대상 변경';
  h.ctx.nextFixture=changed;h.ctx.isCurrent=true;
  h.ctx.invalidateFixture=()=>{
    if(change==='connection')h.ctx.isCurrent=false;
    else h.storage.setItem('etf-planner-github-token','새 합성 토큰');
  };
  const pending=vm.runInContext(`(()=>{
    const original=tradeStorage.request;
    tradeStorage.request=(send,options)=>{
      if(options?.write)invalidateFixture();
      return original(send,options);
    };
    return recordsSync.run({repo:"owner/fixture",token:"가짜 데이터",current:()=>isCurrent},recordsSync.stamp(),()=>({planner:nextFixture}),()=>true)
        .finally(()=>{tradeStorage.request=original;});
  })()`,h.ctx);
  await assert.rejects(pending,/현재 연결된 데이터 저장소와 데이터 전용 토큰/);
  assert.equal(server.requests.filter(x=>x.method==='PATCH').length,0);
  assert.equal(h.storage.getItem('etf-planner-linked-trade:publication'),null);
});

test('달러선물 재시작 충돌은 자산 일괄 게시와 함께 처리해도 옛 세대 체결 전체를 보존한다',async()=>{
  for(const action of ['fill','cancel','cut','restart-only','quote','spot-end','both'])for(const reverse of [false,true]){
    const seed=makeStorageSale(),[base,assets]=readPair(seed);
    Object.assign(base.futures,{
      positions:[{month:'202612',contracts:1,settlementPrice:1300}],baselinePnl:5000,
      auto:{'25일선':1300},levels:[{days:25,unit:'일선',price:1300,contracts:2,tranches:[
        {slot:0,completed:true,price:1300,executionPrice:1300,mergedMonth:'202612'},
        {slot:1,completed:false,price:1310}]}],
      buyPlan:{startLine:'25일선',endPrice:1330,contracts:2,units:['일선']},
    });
    function restart(id){
      const doc=structuredClone(base),f=doc.futures;
      f.buyPlanArchive=[{id,archivedAt:'2026-12-08T08:30:00Z',rounds:[{line:'25일선',slot:0,executionPrice:1300,mergedMonth:'202612'}]}];
      f.buyPlanEpoch=id;f.buyPlan.contracts=1;
      f.levels[0].contracts=1;f.levels[0].tranches=[{slot:0,completed:false,price:1330}];
      return doc;
    }
    const restarted=restart('restart-left'),updated=action==='both'?restart('restart-right'):structuredClone(base);
    if(action==='fill'){
      updated.futures.positions[0]={month:'202612',contracts:2,settlementPrice:1305};
      Object.assign(updated.futures.levels[0].tranches[1],{completed:true,executionPrice:1310,mergedMonth:'202612'});
    }else if(action==='cancel'){
      updated.futures.positions=[];updated.futures.levels[0].tranches[0]={slot:0,completed:false,price:1300};
    }else if(action==='cut'){
      updated.futures.positions=[];updated.futures.baselinePnl=-45000;
      updated.futures.rebuy={cuts:[{contracts:1,price:1295,month:'202612',settlementPrice:1300}]};
    }
    if(action==='spot-end')for(const {futures:f} of [base,restarted,updated]){
      f.positions=[];
      f.rebuy={cuts:[{month:'202612',contracts:1,price:1250,settlementPrice:1280}]};
      Object.assign(f.buyPlan,{endLine:'2개월선',endPrice:1350,units:['일선','개월선']});
      f.auto['2개월선']=1350;f.levels.push({days:2,unit:'개월선',price:1350,contracts:0,tranches:[]});
    }
    const quoted=action==='quote'||action==='spot-end';
    let expectedQuote;
    if(quoted){
      // 비슷한 값의 실제 이전 자동 시세가 남은 상태에서 두 기기가 차례로 새 시세를 받는다.
      for(const doc of [base,restarted])doc.futures.auto['25일선']=doc.futures.levels[0].price=1298;
      const update=(doc,price,day)=>{
        const asOf=`2026-12-0${day}`,mon=day===7?1350:1360;
        seed.ctx.quoteInput={doc,prices:{updatedAt:`${asOf}T01:00:00Z`,
          fx:{USDKRW:{kind:'현물환율',asOf,close:mon,ma:{'25일선':price},...(action==='spot-end'?{closes:{M:[mon,mon]}}:{})}}}};
        assert.equal(runTrade(seed,'fillPrices(quoteInput.doc,quoteInput.prices)'),true);
      };
      update(base,1300,7);update(restarted,1300,7);
      Object.assign(updated.futures,structuredClone(base.futures));update(updated,1304,8);
      expectedQuote=structuredClone(restarted);update(expectedQuote,1304,8);
    }
    const [local,remote]=reverse?[updated,restarted]:[restarted,updated],winner=quoted?expectedQuote:action==='restart-only'?restarted:action==='both'?remote:updated;
    const server=gitRecords([remote,assets]);
    const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(local),[assetTradeKey]:JSON.stringify(assets)}));
    connectRecords(h,server,[base,assets]);
    await h.ctx.syncNow();
    const [p,a]=recordsFiles.map(server.record),localF=readPair(h)[0].futures;
    // 불러오기에서 공통 이동평균선만 덧붙일 수 있다. 첫 줄과 나머지 달러선물 원본은 똑같아야 한다.
    for(const actual of [p.futures,localF])
            assert.deepEqual(quoted?plain({...actual,levels:actual.levels.filter(l=>l.days===25&&l.unit==="일선"||l.planEnd||action==='spot-end'&&l.days===2&&l.unit==='개월선')}):{...actual,levels:actual.levels.slice(0,1)},plain(winner.futures),`${action} ${reverse}`);
    assert.deepEqual(a,assets);assert.notEqual(h.nodes.conflictDialog?.open,true);
    const backup=JSON.parse(h.storage.getItem('etf-planner-sync-recovery')||'[]');
    if(action==='restart-only'||quoted)assert.equal(backup.length,0);
    else{
      assert.equal(backup.length,1);
      const archived=backup[0].futures;
      assert.deepEqual({...archived,levels:archived.levels.slice(0,1)},(action==='both'?local:restarted).futures);
      assert.match(runTrade(h,'futureBuyRestartNotice'),/새로 시작을 취소했습니다/);
    }
  }
});

test('재완료 무효화 검증은 자산 화면과 플래너의 통합 기록 게시 양쪽을 통과한다',async()=>{
  const first='2026-12-04T15:00:00.000Z',oldAt='2026-12-09T15:00:00.000Z',newAt='2026-12-11T15:00:00.000Z';
  const key='buy:acct:s',marker=[oldAt,[['acct','111111','KRW',null,null]]],
    real=[newAt,[['acct','111111','KRW',2,9900]]],stage=d=>d.allocation.groups[0].items[0].buyPlan.stages[0];
  const init=makePlanHarness({realStorage:true,alloc:testAllocation([{...testAsset('acct','111111',2),
    averagePrice:9900,buyPlan:{stages:[{id:'s',price:10000,shares:2,done:true,actual:2,completionSnapshot:marker}]}}])});
  const base=readPair(init);
  base[1].allocation.trades={[key]:{at:first,qty:2,price:10000,value:2,items:[{id:'acct',shares:2,execPrice:10000}]}};
  const other='buy:acct:other',after='2026-12-11T16:00:00Z',before='2026-12-11T14:00:00Z';
  const trade=(at,qty,execPrice=10000)=>({at,qty,price:10000,value:qty,items:[{id:'acct',shares:qty,execPrice}]});
  for(const route of ['assets','planner'])for(const mode of ['fresh','holding','continued','moved-earlier','moved-later','unknown','cost-changed','no-selected-ledger'])for(const swap of [false,true]){
    const left=plain(base),right=plain(base);
    left[1].allocation.savedAt='2026-12-12T15:00:00.000Z';
    right[1].allocation.savedAt=newAt;
    right[1].allocation.trades[key].at=newAt;
    stage(right[1]).completionSnapshot=real;
    const shared=plain(base),wrong=mode==='holding';
    if(mode==='no-selected-ledger'){
      delete left[1].allocation.trades[key];
      right[1].allocation.trades[key].at=first;
    }
    if(['continued','moved-earlier','moved-later','unknown','cost-changed'].includes(mode)){
      const a=['moved-later','cost-changed'].includes(mode)?before:after,b=['moved-earlier','cost-changed'].includes(mode)?before:mode==='unknown'?'2026-12-11T16:00:00':after;
      for(const pair of [left,right,shared]){
        const acc=pair[1].allocation;
        acc.groups[0].items[0].buyPlan.stages.push({id:'other',price:10000,shares:1,plannedShares:2,partial:true,actual:1});
        acc.trades[other]=trade(a,1);
      }
      const acc=left[1].allocation,fill=acc.groups[0].items[0].buyPlan.stages[1];
      delete fill.partial;Object.assign(fill,{done:true,shares:2,actual:2});
      acc.trades[other]=trade(b,2,mode==='cost-changed'?11000:10000);
    }
    if(wrong)Object.assign(left[1].allocation.groups[0].items[0],{shares:3,averagePrice:11000});
    const [local,remote]=swap?[right,left]:[left,right];
    let server;
    if(route==='assets'){
      const r=await syncAssetOnly(local,remote,shared,ctx=>vm.runInContext(loadFile('purchase-history.js'),ctx));
      assert.equal(r.status.state,'done');server=r.server;
    }else{
      server=gitRecords(remote);
      const h=makePlanHarness({realStorage:true,storage:makeStorage({
        [plannerTradeKey]:JSON.stringify(local[0]),[assetTradeKey]:JSON.stringify(local[1]),
      })});
      vm.runInContext(loadFile('purchase-history.js'),h.ctx);
      connectRecords(h,server,shared);
      await h.ctx.syncNow();
      const device=readPair(h)[1],posted=server.record(recordsFiles[1]);
      assert.deepEqual(stage(device),stage(posted));
      assert.deepEqual(device.allocation.trades,posted.allocation.trades);
    }
    const posted=server.record(recordsFiles[1]);
    assert.equal(posted.allocation.trades?.[key]?.at,mode==='no-selected-ledger'?undefined:newAt);
    assert.equal(posted.allocation.groups[0].items[0].shares,wrong?3:2);
    const visible=['fresh','continued'].includes(mode);
    assert.deepEqual(stage(posted).completionSnapshot,visible?real:undefined,`${route}/${mode}/${swap}`);
  }
});

async function publishCurveCompletionFixture(route,local,remote,base){
  if(route==='assets'){
    let deviceStorage;
    const r=await syncAssetOnly(local,remote,base,(ctx,storage)=>{
      deviceStorage=storage;
      vm.runInContext(loadFile('split-adjust.js')+'\n'+loadFile('purchase-history.js'),ctx);
    });
    assert.equal(r.status.state,'done');
    const posted=r.server.record(recordsFiles[1]),device=JSON.parse(deviceStorage.getItem(assetTradeKey)).allocation;
    assert.deepEqual(device.groups,posted.allocation.groups);
    assert.deepEqual(device.trades,posted.allocation.trades);
    return posted;
  }
  const server=gitRecords(remote);
  const h=makePlanHarness({realStorage:true,storage:makeStorage({
    [plannerTradeKey]:JSON.stringify(local[0]),[assetTradeKey]:JSON.stringify(local[1]),
  })});
  vm.runInContext(loadFile('split-adjust.js')+'\n'+loadFile('purchase-history.js'),h.ctx);
  connectRecords(h,server,base);
  await h.ctx.syncNow();
  const posted=server.record(recordsFiles[1]);
  const device=readPair(h)[1].allocation;
  assert.deepEqual(device.groups,posted.allocation.groups);
  assert.deepEqual(device.trades,posted.allocation.trades);
  return posted;
}

test('4차 같은 절대 원장 시각인데 서로 다른 완료 평단이면 양쪽 통합 게시 모두 실측을 지운다',async t=>{
  const key='buy:acct:s',at='2026-12-11T15:00:00.000Z',offset='2026-12-12T00:00:00+09:00';
  const item=pair=>pair[1].allocation.groups[0].items[0];
  const init=makePlanHarness({realStorage:true,alloc:testAllocation([{...testAsset('acct','FAKEA',2),
    averagePrice:100,buyPlan:{stages:[{id:'s',price:99,shares:2,done:true,actual:0.0198}]}}])});
  const base=readPair(init);
  base[1].allocation.trades={[key]:{at:'2026-12-09T15:00:00.000Z',qty:2,price:99,items:[{id:'acct',shares:2,execPrice:99}]}};
  for(const route of ['assets','planner'])for(const swap of [false,true]){
    await t.test(`${route}/${swap}`,async()=>{
      const a=plain(base),b=plain(base);
      a[1].allocation.savedAt='2026-12-13T15:00:00.000Z';
      b[1].allocation.savedAt='2026-12-12T15:00:00.000Z';
      a[1].allocation.trades[key].at=at;
      b[1].allocation.trades[key].at=offset;
      item(a).averagePrice=99;item(b).averagePrice=98;
      for(const [pair,cost] of [[a,99],[b,98]])item(pair).buyPlan.stages[0].completionSnapshot=[at,[['acct','FAKEA','USD',2,cost]]];
      const posted=await publishCurveCompletionFixture(route,...(swap?[b,a]:[a,b]),base);
      assert.equal(posted.allocation.trades[key].at,at,`${route}/${swap}`);
      assert.equal(item([null,posted]).averagePrice,99,`${route}/${swap}`);
      assert.equal(item([null,posted]).buyPlan.stages[0].completionSnapshot,undefined,`${route}/${swap}`);
    });
  }
});

test('4차 연이은 실제 분할 중간본·최종본의 동일 완료 실측을 양쪽 통합 게시에서 보존한다',async t=>{
  const key='buy:acct:s',at='2026-11-09T15:00:00.000Z';
  const item=pair=>pair[1].allocation.groups[0].items[0];
  const photo=[at,[['acct','111111','KRW',3,100]]];
  const init=makePlanHarness({realStorage:true,alloc:testAllocation([{...testAsset('acct','111111',3),
    averagePrice:100,buyPlan:{stages:[{id:'s',price:100,shares:2,done:true,actual:0.02,completionSnapshot:photo}]}}])});
  const base=readPair(init);
  base[1].allocation.trades={[key]:{at,qty:2,price:100,value:0.02,items:[{id:'acct',shares:2,execPrice:100}]}};
  const runner=splitRunner(),steps=[[1,2,{}],[1,3,{}]];
  const pairs=[base,applySplitSeq(runner,plain(base),steps.slice(0,1),true,'curve'),applySplitSeq(runner,plain(base),steps,true,'curve')];
  assert.deepEqual(pairs.map(pair=>pair[1].allocation.trades[key].qty),[2,4,12]);
  assert.deepEqual(pairs.map(pair=>item(pair).buyPlan.stages[0].completionSnapshot[1][0][3]),[3,6,18]);
  for(const route of ['assets','planner'])for(const start of [1,0,2])for(const swap of [false,true]){
    await t.test(`${route}/${start}/${swap}`,async()=>{
      const a=plain(pairs[start]),b=plain(pairs[2]);
      a[1].allocation.savedAt='2026-12-12T15:00:00.000Z';
      b[1].allocation.savedAt='2026-12-13T15:00:00.000Z';
      const posted=await publishCurveCompletionFixture(route,...(swap?[b,a]:[a,b]),base);
      const stage=item([null,posted]).buyPlan.stages[0],expected=item(pairs[2]).buyPlan.stages[0];
      assert.equal(posted.allocation.trades[key].qty,12,`${route}/${start}/${swap}`);
      assert.equal(stage.shares,12,`${route}/${start}/${swap}`);
      assert.deepEqual(stage.completionSnapshot,expected.completionSnapshot,`${route}/${start}/${swap}`);
    });
  }
  for(const route of ['assets','planner'])for(const mode of ['mid-cost','copy-only','final-time'])for(const swap of [false,true]){
    await t.test(`${route}/${mode}/${swap}`,async()=>{
      const a=plain(pairs[mode==='mid-cost'?1:0]),b=plain(pairs[mode==='copy-only'?0:2]);
      a[1].allocation.savedAt='2026-12-12T15:00:00.000Z';
      b[1].allocation.savedAt='2026-12-13T15:00:00.000Z';
      if(mode==='mid-cost')a[1].allocation.trades[key].items[0].execPrice=99;
      if(mode==='copy-only')item(b).buyPlan.stages[0].completionSnapshot=plain(item(pairs[2]).buyPlan.stages[0].completionSnapshot);
      if(mode==='final-time')b[1].allocation.trades[key].at=at.replace('15:00','14:59');
      const posted=await publishCurveCompletionFixture(route,...(swap?[b,a]:[a,b]),base);
      const stage=item([null,posted]).buyPlan.stages[0],rec=posted.allocation.trades[key];
      assert.equal(rec.qty,mode==='copy-only'?2:12);
      assert.equal(stage.shares,rec.qty);
      assert.equal(rec.items[0].execPrice,b[1].allocation.trades[key].items[0].execPrice);
      assert.equal(rec.at,b[1].allocation.trades[key].at);
      assert.equal(stage.completionSnapshot,undefined);
    });
  }
});

test('자산 단독 자동 동기화는 기록이 같아도 새 시세의 근월물 누락을 화면 갱신으로 알린다',async()=>{
  const base=readPair(makeStorageSale()),events=[],month='202612',other='202701';
  const quote={kind:'달러선물',asOf:'2026-12-10',close:1320,ma:{}};
  const first={updatedAt:'2026-12-10T02:00:00Z',stocks:{},futures:{[month]:quote,[other]:quote}};
  const next={updatedAt:'2026-12-10T03:00:00Z',stocks:{},futures:{[other]:quote}};
  const {status,server}=await syncAssetOnly(base,base,base,(ctx)=>{
    ctx.first=first;
    vm.runInContext('assetStore.acceptPrices(assetStore.config(),first,"test-1")',ctx);
    ctx.track=type=>{if(type==='change')events.push(vm.runInContext('Object.keys(assetStore.prices.futures).join(",")',ctx));};
    vm.runInContext('assetStore.subscribe(track)',ctx);
    const fetch=ctx.fetch;
    ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
      Promise.resolve(new Response(JSON.stringify(next))):fetch(url,options);
  },false);
  assert.equal(status.state,'done');
  assert.equal(server.published.length,0,'기록 게시 없이 시세만 갱신');
  assert.deepEqual(events,[other],'손익 카드가 탭 전환 없이 새 시세를 그리게 한다');
});

test('일괄 동기화에서 증거금률 삭제와 재시작·체결이 충돌하면 고른 값(없음 포함)이 남는다',async()=>{
  for(const reverse of [false,true])for(const keep of ['local','remote']){
    const [base,assets]=readPair(makeStorageSale());
    const initial=[5,'2026-12-01T00:00:00.000Z'],updated=[7,'2026-12-03T00:00:00.000Z'];
    base.futures.marginRateRecord=initial;
    base.futures.positions=[{month:'202612',contracts:1,settlementPrice:1300}];
    const restarted=plain(base),filled=plain(base);
    restarted.futures.buyPlanEpoch='test-restart';
    restarted.futures.buyPlanArchive=[{id:'test-restart',archivedAt:'2026-12-02T01:00:00Z',rounds:[{line:'25일선',slot:0,executionPrice:1300,mergedMonth:'202612'}]}];
    delete restarted.futures.marginRateRecord;
    filled.futures.positions[0].contracts=2;
    filled.futures.marginRateRecord=updated;
    const [local,remote]=reverse?[filled,restarted]:[restarted,filled];
    const server=gitRecords([remote,assets]),h=makeStorageSale(true,makeStorage({
      [plannerTradeKey]:JSON.stringify(local),[assetTradeKey]:JSON.stringify(assets),
    }));
    connectRecords(h,server,[base,assets]);
    const sync=h.ctx.syncNow();
    await eventually(()=>h.nodes.conflictDialog?.open);
    h.nodes[keep==='local'?'keepLocal':'keepRemote'].dispatch('click');
    await sync;
    const chosen=keep==='local'?local:remote;
    for(const {futures:f} of [readPair(h)[0],server.record(recordsFiles[0])]){
      assert.deepEqual(f.positions,filled.futures.positions);
      assert.equal(f.buyPlanEpoch,undefined);
      assert.equal(Object.hasOwn(f,'marginRateRecord'),chosen===filled);
      assert.deepEqual(f.marginRateRecord,chosen.futures.marginRateRecord);
    }
  }
});

test('일괄 동기화도 저장소 시세의 출처를 확인해 자동값만으로 게시하거나 충돌을 만들지 않는다',async t=>{
  for(const mode of ['새 연결·기준 없음','새 연결·다른 기기 수정','같은 연결·503'])await t.test(mode,async()=>{
    const [planner,assets]=readPair(makeStorageSale());
    Object.assign(planner.plans[0],{startAuto:true,startLabel:'25일선',startPrice:9800});
    const remote=plain(planner);
    delete remote.tab;delete remote.selectedPlan;
    if(mode==='새 연결·다른 기기 수정')remote.plans[0].note='다른 기기에서 추가한 가상 메모';
    const anchor=mode==='새 연결·기준 없음'?undefined:[planner,assets];
    const server=gitRecords([remote,assets]);
    const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(planner),[assetTradeKey]:JSON.stringify(assets)}));
    const same=mode==='같은 연결·503',old=same?recordsRepo:'old/records';
    h.storage.setItem('etf-planner-data-repo',old);
    h.storage.setItem('etf-planner-github-token',dataToken);
    runTrade(h,'loadConfig()');
    const doc=price=>({updatedAt:'2026-12-10T03:00:00Z',stocks:{111111:{kind:'국내',asOf:'2026-12-10',close:price,ma:{'25일선':price}}},futures:{}});
    const priceFile='/contents/etf-planner-prices.json';
    h.ctx.fetch=async url=>{
      assert.equal(new URL(url).pathname,`/repos/${old}${priceFile}`);
      return new Response(JSON.stringify(doc(13500)),{headers:{ETag:'"synthetic-old"'}});
    };
    await h.ctx.readPrices();
    assert.equal(runTrade(h,'priceData?.marginCalendarRepo'),old);
    connectRecords(h,server,anchor);
    let status=503;
    h.ctx.fetch=async(url,options)=>url.endsWith(priceFile)?
      new Response(status===200?JSON.stringify(doc(14200)):null,{status,headers:{ETag:'"synthetic-new"'}}):server.fetch(url,options);
    const pending=h.ctx.syncNow();
    await eventually(()=>h.nodes.conflictDialog?.open||!runTrade(h,'sync.busy'));
    const conflict=!!h.nodes.conflictDialog?.open;
    if(conflict)h.nodes.conflictDialog.onclose();
    await pending;
    assert.equal(conflict,false);
    assert.equal(readPair(h)[0].plans[0].startPrice,same?13500:9800);
    assert.equal(server.record(recordsFiles[0]).plans[0].startPrice,same?13500:9800);
    assert.equal(server.published.length,same?1:0);
    if(mode==='새 연결·다른 기기 수정')assert.equal(readPair(h)[0].plans[0].note,remote.plans[0].note);
    status=200;await h.ctx.syncNow();
    assert.equal(readPair(h)[0].plans[0].startPrice,14200);
    assert.equal(server.record(recordsFiles[0]).plans[0].startPrice,14200);
    assert.equal(server.published.length,same?2:1);
  });
});

test('저장소 전환 직후 편집은 이전 저장소의 자동 기준가·시각을 붙이지 않고 새 시세를 기다린다',async()=>{
  const plan=makeSellPlan('stable','111111'),h=makePlanHarness({plans:[plan],realStorage:true});
  const doc=(at,price)=>({updatedAt:at,stocks:{111111:{kind:'국내',asOf:at.slice(0,10),close:price,ma:{'25일선':price}}},futures:{}});
  const previous=doc('2026-12-10T04:00:00Z',13500),fresh=doc('2026-12-10T03:00:00Z',14200);
  const priceFile='/contents/etf-planner-prices.json',before=readPair(h),server=gitRecords(before);
  h.storage.setItem('etf-planner-data-repo','old/records');
  h.storage.setItem('etf-planner-github-token',dataToken);
  runTrade(h,'loadConfig()');
  h.ctx.fetch=async url=>{
    assert.equal(new URL(url).pathname,`/repos/old/records${priceFile}`);
    return new Response(JSON.stringify(previous),{headers:{ETag:'"old"'}});
  };
  await h.ctx.readPrices();
  assert.equal(runTrade(h,'priceData?.marginCalendarRepo'),'old/records');
  connectRecords(h,server,before);
  let status=503;
  h.ctx.fetch=async(url,options)=>url.endsWith(priceFile)?
    new Response(status===200?JSON.stringify(fresh):null,{status,headers:{ETag:'"new"'}}):server.fetch(url,options);
  await h.ctx.readPrices();
  h.ctx.openPlanDialog(h.ctx.state.plans[0]);
  const form=h.nodes.planForm,fields=form.elements;
  fields.startN.value='25';fields.startUnit.value='일선';form.dispatch('input',{target:fields.startN});
  const shown=fields.startPrice.value;
  form.dispatch('submit');
  const edited=readPair(h)[0].plans[0];
  assert.equal(edited.startAuto,true);
  status=200;await h.ctx.syncNow();
  assert.deepEqual([shown,edited.startPrice,edited.auto?.at,readPair(h)[0].plans[0].startPrice,server.record(recordsFiles[0]).plans[0].startPrice],
    [String(plan.startPrice).replace(/\B(?=(\d{3})+(?!\d))/g,','),plan.startPrice,undefined,14200,14200]);
});

test('시·일·주·월선 추가는 ETF와 달러선물 모두 확인된 저장소 시세만 자동으로 저장한다',()=>{
  const r=rebuyForTrade('a','111111'),h=makePlanHarness({rebuy:{items:[r]},realStorage:true});
  vm.runInContext(loadFile("futures-plan.js"),h.ctx,{filename:"futures-plan.js"});
  const doc={updatedAt:'2026-12-10T04:00:00Z',stocks:{111111:{kind:'국내',asOf:'2026-12-10',close:12345,ma:{'25일선':12345}}},
    fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:1330,ma:{'25일선':1340}}}};
  const f=h.ctx.state.futures;
  f.positions=[{month:'202612',contracts:3,settlementPrice:1400}];
  f.rebuy={auto:{'25일선':1320},lowPrice:1400,floorPrice:1300,steps:2,stages:[{name:'25일선',price:1320}],cuts:[]};
  h.ctx.state.tab='rebuy';h.ctx.selectRebuyCard(h.ctx.state.rebuy.items[0]);h.ctx.save();
  h.ctx.fakeQuotes=doc;
  runTrade(h,'acceptPlannerPrices({repo:"old/records",token:"synthetic"},fakeQuotes,"old")');
  h.storage.setItem('etf-planner-data-repo',recordsRepo);
  h.ctx.renderRebuy();h.nodes.rTimeframes.onclick();
  for(const id of ["frCuts","frBuys"])(h.nodes[id]??=makeEl(id)).querySelector=()=>makeEl("summary");
  runTrade(h,'renderFutureRebuy(state.futures)');
  h.nodes.frTimeframes.onclick();
  const read=()=>{const d=readPair(h)[0];return [d.rebuy.items[0],d.futures.rebuy].map(x=>[x.stages.length,x.stages.find(v=>v.name==='25일선').price,x.auto?.at]);};
  assert.deepEqual(read().map(x=>x.slice(1)),[[9000,undefined],[1320,undefined]]);
  assert.ok(read().every(x=>x[0]>1));
  runTrade(h,'acceptPlannerPrices({repo:"owner/fixture",token:"synthetic"},fakeQuotes,"current")');
  h.nodes.rTimeframes.onclick();
  runTrade(h,'renderFutureRebuy(state.futures)');
  h.nodes.frTimeframes.onclick();
  assert.deepEqual(read().map(x=>x.slice(1)),[[12345,doc.updatedAt],[1340,doc.updatedAt]]);
});

test('매도 편집 창이 열려 있는 동안 저장소가 바뀌면 확인 전 자동값을 제출하지 않는다',()=>{
  const h=makePlanHarness({plans:[makeSellPlan('stable','111111')]});
  h.storage.setItem('etf-planner-data-repo','old/records');
  h.ctx.openPlanDialog(h.ctx.state.plans[0]);
  h.nodes.planForm.elements.title.value='가상 변경 제목';
  const before=h.storage.getItem(plannerTradeKey);
  h.storage.setItem('etf-planner-data-repo',recordsRepo);
  h.nodes.planForm.dispatch('submit');
  assert.equal(h.storage.getItem(plannerTradeKey),before);
  assert.equal(h.nodes.planDialog.open,true);
  assert.match(h.alerts.at(-1),/연결 설정이 바뀌었습니다/);
});

test('달러 계획 환율은 이전 저장소 현물이 아닌 화면에서 직접 입력한 값으로 저장한다',()=>{
  const h=makePlanHarness({plans:[makeSellPlan('usd','FAKEA',{currency:'USD',fx:1300})],realStorage:true});
  h.ctx.fxDoc={updatedAt:'2026-12-10T04:00:00Z',stocks:{},futures:{},
    fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:1450,ma:{}}}};
  runTrade(h,'acceptPlannerPrices({repo:"old/records",token:"synthetic"},fxDoc,"old")');
  h.storage.setItem('etf-planner-data-repo',recordsRepo);
  const edit=()=>h.ctx.openPlanDialog(h.ctx.state.plans[0]),form=h.nodes.planForm;
  edit();
  assert.match(h.nodes.planFxNote.textContent,/직접 입력/);
  form.elements.fx.value='1310';form.dispatch('input',{target:form.elements.fx});form.dispatch('submit');
  let saved=readPair(h)[0].plans[0];
  assert.equal(saved.fx,1310);
  assert.equal(saved.auto,undefined);
  runTrade(h,'acceptPlannerPrices({repo:"owner/fixture",token:"synthetic"},fxDoc,"current")');
  edit();form.elements.fx.value='1320';form.dispatch('input',{target:form.elements.fx});form.dispatch('submit');
  saved=readPair(h)[0].plans[0];
  assert.equal(saved.fx,1320);
  assert.deepEqual(saved.auto,{fx:1450,at:h.ctx.fxDoc.updatedAt},'같은 저장소의 다음 시세가 달라질 때까지 직접 입력 유지');
});
test('합성 A→B→A 연결 전환에서 열린 편집 창은 B 시세를 표시하거나 A에 저장하지 않는다',()=>{
  const h=makePlanHarness({plans:[makeSellPlan('stable','111111')],realStorage:true});
  h.storage.setItem('etf-planner-data-repo','old/records');h.fire('storage',{key:'etf-planner-data-repo'});
  h.ctx.openPlanDialog(h.ctx.state.plans[0]);
  const form=h.nodes.planForm,fields=form.elements;
  h.storage.setItem('etf-planner-data-repo',recordsRepo);h.fire('storage',{key:'etf-planner-data-repo'});
  h.ctx.otherDoc={updatedAt:'2026-12-10T04:00:00Z',stocks:{111111:{kind:'국내',asOf:'2026-12-10',close:13500,ma:{'25일선':13500}}},futures:{}};
  runTrade(h,'acceptPlannerPrices({repo:"owner/fixture",token:"synthetic"},otherDoc,"other")');
  assert.equal(runTrade(h,'planEditPrices()?.marginCalendarRepo'),recordsRepo);
  fields.startN.value='25';fields.startUnit.value='일선';form.dispatch('input',{target:fields.startN});
  assert.equal(fields.startPrice.value,'10,000','옛 창에 B 자동 기준가를 쓰지 않는다');
  h.storage.setItem('etf-planner-data-repo','old/records');h.fire('storage',{key:'etf-planner-data-repo'});
  form.dispatch('submit');
  assert.match(h.alerts.at(-1),/연결 설정이 바뀌었습니다/);
  assert.equal(readPair(h)[0].plans[0].startPrice,10000);
});

test('매도 창에 시세가 늦게 들어와도 자동 시작·종료가와 표식이 맞고 직접 입력은 보존된다',async t=>{
  for(const mode of ['양쪽 기준가 자동','시작가·환율 직접 입력','같은 기준선 종료가 직접 재입력'])await t.test(mode,async()=>{
    const unchanged=mode==='같은 기준선 종료가 직접 재입력',manual=mode==='시작가·환율 직접 입력';
    const ticker=manual?'FAKEA':'111111',kind=manual?'해외':'국내';
    const plan=makeSellPlan('stable',ticker,{currency:manual?'USD':'KRW',...(unchanged?{startAuto:true,startLabel:'25일선',endLabel:'42일선',auto:{at:'2026-12-09T03:00:00Z',startPrice:10000,endPrice:8000}}:{endLabel:'직접 종료'})});
    const h=makePlanHarness({plans:[plan],realStorage:true});
    h.ctx.state.futures.positions=[{month:'202612',contracts:1,settlementPrice:1300}];
    h.ctx.state.futures.levels=[{days:25,unit:'일선',price:1290,contracts:1,tranches:[]}];
    h.ctx.save();
    const before=readPair(h),server=gitRecords(before);
    const at='2026-12-10T03:00:00Z',priceFile='/contents/etf-planner-prices.json';
    const doc={updatedAt:at,stocks:{[ticker]:{kind,asOf:'2026-12-10',close:14000,ma:{'25일선':14200,'42일선':12000}}},
      futures:{202612:{kind:'달러선물',asOf:'2026-12-10',close:1330,ma:{'25일선':1340}}},
      fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:1450,ma:{}}}};
    let status=503;
    connectRecords(h,server,before);
    h.ctx.fetch=async(url,options)=>url.endsWith(priceFile)?
      new Response(status===200?JSON.stringify(doc):null,{status,headers:{ETag:'"new"'}}):server.fetch(url,options);
    await h.ctx.readPrices();
    h.ctx.openPlanDialog(h.ctx.state.plans[0]);
    const form=h.nodes.planForm,f=form.elements;
    if(!unchanged)for(const [key,n] of [['start','25'],['end','42']]){
      f[key+'Unit'].value='일선';f[key+'N'].value=n;
      form.dispatch('input',{target:f[key+'N']});
    }
    assert.deepEqual([f.startPrice.value,f.endPrice.value],['10,000','8,000']);
    if(manual){
      f.startPrice.value='13,500';form.dispatch('input',{target:f.startPrice});
      f.fx.value='1,360';form.dispatch('input',{target:f.fx});
    }
    if(unchanged){f.endPrice.value='8,000';form.dispatch('input',{target:f.endPrice});}
    status=200;await h.ctx.readPrices();
    form.dispatch('submit');
    const saved=readPair(h)[0].plans[0];
    assert.equal(readPair(h)[0].futures.levels[0].price,1290,'편집 표식 계산은 별개인 선물 기록을 채우지 않는다');
    const want=[manual?13500:14200,unchanged?8000:12000,manual?1360:1400];
    assert.deepEqual([saved.startPrice,saved.endPrice,saved.fx],want);
    assert.deepEqual(saved.auto,{at,startPrice:14200,endPrice:12000,...(manual?{fx:1450}:{})});
    await h.ctx.syncNow();
    const posted=server.record(recordsFiles[0]).plans[0];
    assert.deepEqual([posted.startPrice,posted.endPrice,posted.fx],want,'동일 시세를 다시 적용해도 직접 조정한 값은 유지');
  });
});

test('매도 삭제는 같은 연결에서만 저장되며 전환·왕복한 창은 닫지 않는다',async t=>{
  for(const mode of ['같은 연결','A→B','A→B→A','확인 중 A→B'])await t.test(mode,()=>{
    const h=makePlanHarness({plans:[makeSellPlan('stable','111111')],realStorage:true});
    const key='etf-planner-data-repo',connect=repo=>{h.storage.setItem(key,repo);h.fire('storage',{key});};
    connect('old/records');
    h.ctx.openPlanDialog(h.ctx.state.plans[0]);
    const before=h.storage.getItem(plannerTradeKey);
    if(mode==='A→B'||mode==='A→B→A')connect(recordsRepo);
    if(mode==='A→B→A')connect('old/records');
    if(mode==='확인 중 A→B')h.ctx.confirm=()=>{connect(recordsRepo);return true;};
    h.nodes.deletePlanBtn.onclick();
    const allowed=mode==='같은 연결';
    assert.equal(h.ctx.state.plans.length,allowed?0:1);
    assert.equal(h.nodes.planDialog.open,!allowed);
    if(!allowed){
      assert.equal(h.storage.getItem(plannerTradeKey),before);
      assert.match(h.alerts.at(-1),/연결 설정이 바뀌었습니다/);
      assert.equal(h.confirms.length,0);
    }else{
      assert.equal(readPair(h)[0].plans.length,0);
      assert.equal(h.confirms.length,1);
    }
  });
});

test('시세 대기 중 매도 창을 열어도 같은 자동 시세가 돌아오면 이미 저장된 직접 기준가는 유지한다',async()=>{
  const plan=makeSellPlan('stable','111111',{startAuto:true,startLabel:'25일선',startPrice:13000,endLabel:'42일선',endPrice:8500,
    auto:{at:'2026-12-09T03:00:00Z',startPrice:14000,endPrice:9000}});
  const h=makePlanHarness({plans:[plan],realStorage:true});
  const prev=readPair(h),server=gitRecords(prev);connectRecords(h,server,prev);
  const at='2026-12-10T03:00:00Z',priceFile='/contents/etf-planner-prices.json';
  const doc={updatedAt:at,stocks:{111111:{kind:'국내',asOf:'2026-12-10',close:15000,ma:{'25일선':14000,'42일선':9000}}},futures:{}};
  let status=503;
  h.ctx.fetch=async(url,options)=>url.endsWith(priceFile)?
      new Response(status===200?JSON.stringify(doc):null,{status,headers:{ETag:'"new"'}}):server.fetch(url,options);
  await h.ctx.readPrices();
  h.ctx.openPlanDialog(h.ctx.state.plans[0]);
  assert.equal(h.nodes.planForm.elements.startPrice.value,'13,000');
  h.nodes.planForm.elements.title.value='가상 제목만 변경';
  status=200;await h.ctx.readPrices();
  h.nodes.planForm.dispatch('submit');
  assert.deepEqual(readPair(h)[0].plans.map(p=>[p.startPrice,p.endPrice]),[[13000,8500]]);
  await h.ctx.syncNow();
  assert.deepEqual(server.record(recordsFiles[0]).plans.map(p=>[p.startPrice,p.endPrice]),[[13000,8500]]);
});

test('열린 매도 창은 일괄 동기화가 저장한 미편집 기준가를 되돌리지 않는다',async t=>{
  for(const mode of ['제목만 수정','시작선 변경','종료선 변경','시작가·환율 직접 입력','종료가 직접 입력','시세 반영 뒤 창 열기','저장 검증 실패 뒤 다시 동기화','다음 시세만 먼저 조회','같은 시작 MA의 저장된 직접값','검증 실패 뒤 양쪽 최초값','반복 검증 실패 뒤 한쪽 최초값','검증 실패 뒤 하락 시세만 조회','반복 검증 실패 뒤 종료가 최초값','새 단일 기준선에 시세 누락'])await t.test(mode,async()=>{
    const usd=mode==='시작가·환율 직접 입력',ticker=usd?'FAKEA':'111111',storedOverride=mode==='같은 시작 MA의 저장된 직접값';
    const plan=makeSellPlan('stable',ticker,{currency:usd?'USD':'KRW',startAuto:true,startLabel:'25일선',endLabel:'42일선',
      auto:{at:'2026-12-09T03:00:00Z',startPrice:storedOverride?14200:10000,endPrice:8000}});
    const h=makePlanHarness({plans:[plan],realStorage:true});
    const before=readPair(h),server=gitRecords(before);connectRecords(h,server,before);
    const at='2026-12-10T03:00:00Z',priceFile='/contents/etf-planner-prices.json';
    const doc={updatedAt:at,stocks:{[ticker]:{kind:usd?'해외':'국내',asOf:'2026-12-10',close:15000,
      ma:{'25일선':14200,'32일선':13700,'42일선':12000,'50일선':11500}}},
      fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:1450,ma:{}}},futures:{}};
    let status=503;
    h.ctx.fetch=async(url,options)=>url.endsWith(priceFile)?
      new Response(status===200?JSON.stringify(doc):null,{status,headers:{ETag:'"new"'}}):server.fetch(url,options);
    await h.ctx.readPrices();
    const form=h.nodes.planForm,f=form.elements,already=mode==='시세 반영 뒤 창 열기';
    const open=()=>h.ctx.openPlanDialog(h.ctx.state.plans[0]);
    if(!already)open();
    status=200;await h.ctx.syncNow();
    const readPairPrices=p=>[p.startPrice,p.endPrice];
    const current=[storedOverride?10000:14200,12000];
    assert.deepEqual(readPairPrices(readPair(h)[0].plans[0]),current,'일괄 동기화는 실제 기기 기록을 갱신');
    assert.deepEqual(readPairPrices(server.record(recordsFiles[0]).plans[0]),current);
    if(already)open();
    assert.deepEqual([f.startPrice.value,f.endPrice.value],current.map(v=>v.toLocaleString('en-US')),'열린 창의 미편집 칸도 최신 기기 기록과 맞는다');
    const input=(key,value)=>{f[key].value=value;form.dispatch('input',{target:f[key]});};
    if(mode==='시작선 변경')input('startN','32');
    if(mode==='종료선 변경')input('endN','50');
    if(usd){input('startPrice','13,500');input('fx','1,360');}
    if(mode==='종료가 직접 입력')input('endPrice','8,000');
    input('title','가상 새 제목');
    const restored=mode==='검증 실패 뒤 양쪽 최초값',endRestored=mode==='반복 검증 실패 뒤 종료가 최초값';
    const mixed=mode==='반복 검증 실패 뒤 한쪽 최초값'||endRestored, missing=mode==='새 단일 기준선에 시세 누락';
    const falling=mode==='검증 실패 뒤 하락 시세만 조회';
    const retry=mode==='저장 검증 실패 뒤 다시 동기화'||restored||mixed||falling;
    const quoteOnly=mode==='다음 시세만 먼저 조회'||falling;
    const setMA=(hour,[start,end])=>{
      doc.updatedAt=`2026-12-10T0${hour}:00:00Z`;
      Object.assign(doc.stocks[ticker].ma,{'25일선':start,'42일선':end});
    };
    const invalid=()=>{
      form.reportValidity=()=>false;
      form.dispatch('submit');
      assert.equal(readPair(h)[0].plans[0].title,plan.title,'검증 실패는 저장하지 않는다');
      assert.equal(h.nodes.planDialog.open,true);
      form.reportValidity=()=>true;
    };
    if(retry)invalid();
    if(mixed){
      setMA(4,[14500,11000]);
      await h.ctx.syncNow();invalid();
      assert.deepEqual([f.startPrice.value,f.endPrice.value],['14,500','11,000']);
    }
    const automatic=restored?[10000,8000]:mixed?(endRestored?[15000,8000]:[10000,11700]):falling?[13200,11300]:retry||quoteOnly?[14400,12300]:current;
    if(retry||quoteOnly){
      setMA(mixed?5:4,automatic);
      if(quoteOnly)await h.ctx.readPrices();else await h.ctx.syncNow();
    }
    if(missing){
      doc.updatedAt='2026-12-10T04:00:00Z';
      doc.stocks[ticker].ma={'25일선':14200};
      await h.ctx.readPrices();
      input('startN','32');
    }
    form.dispatch('submit');
    const want=[mode==='시작선 변경'?13700:usd?13500:missing?10000:automatic[0],mode==='종료선 변경'?11500:mode==='종료가 직접 입력'?8000:automatic[1]];
    const mark={at:missing?at:doc.updatedAt,...(missing?{}:{startPrice:mode==='시작선 변경'?13700:storedOverride?14200:automatic[0]}),
      endPrice:mode==='종료선 변경'?11500:automatic[1],...(usd?{fx:1450}:{})};
    function check(p){
      assert.equal(p.title,'가상 새 제목');
      assert.deepEqual(readPairPrices(p),want);
      assert.deepEqual(p.auto,mark);
      if(usd)assert.equal(p.fx,1360);
    }
    check(readPair(h)[0].plans[0]);
    await h.ctx.syncNow();
    check(server.record(recordsFiles[0]).plans[0]);
    check(readPair(h)[0].plans[0]);
  });
});

test('자동 기준가를 지운 입력은 시세가 없으면 비우고, 자동 채움 뒤에는 새 시세를 따른다',async t=>{
  for(const quoted of [false,true])await t.test(quoted?'지운 칸이 시세로 다시 채워진 뒤 더 새 시세':'시세 없이 명시적으로 비움',async()=>{
    const plan=makeSellPlan('stable','111111',{startAuto:true,startLabel:'25일선',endLabel:'42일선',
      auto:{at:'2026-12-09T03:00:00Z',startPrice:10000,endPrice:8000}});
    const h=makePlanHarness({plans:[plan],realStorage:true});
    const before=readPair(h),server=gitRecords(before);connectRecords(h,server,before);
    const doc={updatedAt:'2026-12-10T03:00:00Z',stocks:{111111:{kind:'국내',asOf:'2026-12-10',close:15000,ma:{'25일선':14200,'42일선':12000}}},futures:{}};
    h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
      Promise.resolve(new Response(quoted?JSON.stringify(doc):null,{status:quoted?200:503})):server.fetch(url,options);
    await h.ctx.readPrices();
    h.ctx.openPlanDialog(h.ctx.state.plans[0]);
    const form=h.nodes.planForm,el=form.elements.startPrice;
    el.value='';form.dispatch('input',{target:el});
    assert.equal(el.value,quoted?'14,200':'');
    if(quoted){
      doc.updatedAt='2026-12-10T04:00:00Z';
      doc.stocks[111111].ma['25일선']=14500;
      await h.ctx.readPrices();
    }
    form.dispatch('submit');
    const saved=readPair(h)[0].plans[0];
    assert.equal(saved.startPrice,quoted?14500:undefined);
    assert.equal(saved.auto?.startPrice,quoted?14500:undefined);
  });
});

test('비어 있던 미편집 자동 칸도 일괄 동기화가 받은 동일 MA의 직접값을 따른다',async()=>{
  const plan=makeSellPlan('stable','111111',{startAuto:true,startLabel:'25일선',endLabel:'42일선',startPrice:undefined});
  const h=makePlanHarness({plans:[plan],realStorage:true});
  delete h.ctx.state.plans[0].startPrice;h.ctx.save();
  const before=readPair(h),server=gitRecords(before);connectRecords(h,server,before);
  const at='2026-12-10T03:00:00Z',doc={updatedAt:at,stocks:{111111:{kind:'국내',asOf:'2026-12-10',close:15000,
    ma:{'25일선':14200,'42일선':12000}}},futures:{}};
  let status=503;
  h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
    Promise.resolve(new Response(status===200?JSON.stringify(doc):null,{status})):server.fetch(url,options);
  await h.ctx.readPrices();
  h.ctx.openPlanDialog(h.ctx.state.plans[0]);
  const form=h.nodes.planForm;
  assert.equal(form.elements.startPrice.value,'');
  const remote=plain(before[0]);
  Object.assign(remote.plans[0],{startPrice:13800,auto:{at,startPrice:14200}});
  server.change({[recordsFiles[0]]:remote});
  status=200;await h.ctx.syncNow();
  assert.equal(readPair(h)[0].plans[0].startPrice,13800);
  assert.equal(form.elements.startPrice.value,'13,800','원격 직접값이 적용되면 자동 칸의 임시 시세 표시도 교체한다');
  form.elements.title.value='가상 제목 변경';form.dispatch('submit');
  assert.equal(readPair(h)[0].plans[0].startPrice,13800);
  assert.equal(readPair(h)[0].plans[0].auto.startPrice,14200);
  await h.ctx.syncNow();
  assert.equal(server.record(recordsFiles[0]).plans[0].startPrice,13800);
});

test('매도 창의 미편집 자동 환율은 제출 때 최신 기록과 확인된 현물에서 다시 정한다',async t=>{
  for(const mode of ['일괄 반영','조회만','검증 실패 뒤 최초 환율 복귀','직접 입력','같은 값 직접 입력','지운 뒤 포커스 아웃','같은 표식의 기존 직접값','원화 숨은 값','다른 저장소 캐시'])await t.test(mode,async()=>{
    const krw=mode==='원화 숨은 값',ticker=krw?'111111':'FAKEA',at0='2026-12-09T03:00:00Z',at1='2026-12-10T03:00:00Z',at2='2026-12-10T04:00:00Z';
    const override=mode==='같은 표식의 기존 직접값'||mode==='지운 뒤 포커스 아웃';
    const plan=makeSellPlan('stable',ticker,{currency:krw?'KRW':'USD',fx:override?1360:1400,
      ...(!krw?{auto:{at:at0,fx:1400}}:{})});
    const h=makePlanHarness({plans:[plan],realStorage:true});
    const before=readPair(h),server=gitRecords(before);connectRecords(h,server,before);
    const doc={updatedAt:at1,stocks:{},futures:{},fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:override?1400:1450,ma:{}}}};
    let status=503;
    if(mode==='다른 저장소 캐시'){
      h.ctx.foreign={...doc,fx:{USDKRW:{...doc.fx.USDKRW,close:1590}}};
      h.ctx.priceCollectionLate=()=>false;
      runTrade(h,'acceptPlannerPrices({repo:"old/records",token:"synthetic"},foreign,"foreign")');
    }
    h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
      Promise.resolve(new Response(status===200?JSON.stringify(doc):null,{status})):server.fetch(url,options);
    await h.ctx.readPrices();
    h.ctx.openPlanDialog(h.ctx.state.plans[0]);
    const form=h.nodes.planForm,f=form.elements;
    const type=(k,value)=>{f[k].value=value;form.dispatch('input',{target:f[k]});};
    const input=mode==='직접 입력'||mode==='같은 값 직접 입력';
    type('title','가상 새 제목');
    h.ctx.document.activeElement=f.title;
    if(input)type('fx',mode==='직접 입력'?'1,360':'1,400');
    if(mode==='다른 저장소 캐시'){
      assert.match(h.nodes.planFxNote.textContent,/직접 입력/);
    }else{
      status=200;
      if(['일괄 반영','검증 실패 뒤 최초 환율 복귀'].includes(mode)){
        await h.ctx.syncNow();
        assert.equal(readPair(h)[0].plans[0].fx,1450);
        assert.equal(f.fx.value,'1,450');
      }else await h.ctx.readPrices();
      if(!krw&&!input&&mode!=='같은 표식의 기존 직접값'&&mode!=='지운 뒤 포커스 아웃'){
        assert.equal(f.fx.value,'1,450','저장 전 화면 표시까지 갱신한다');
        assert.equal(h.nodes.planFxNote.textContent,'');
        assert.equal(h.nodes.planFxAuto.hidden,false);
        assert.equal(h.ctx.document.activeElement,f.title);
      }
    }
    if(mode==='검증 실패 뒤 최초 환율 복귀'){
      form.reportValidity=()=>false;form.dispatch('submit');
      assert.equal(f.fx.value,'1,450');
      assert.equal(readPair(h)[0].plans[0].title,plan.title);
      doc.updatedAt=at2;doc.fx.USDKRW.close=1400;
      await h.ctx.syncNow();
      form.reportValidity=()=>true;
    }
    if(mode==='지운 뒤 포커스 아웃'){
      type('fx','');assert.equal(f.fx.value,'');
      form.dispatch('focusout',{target:f.fx});
      assert.equal(f.fx.value,'1,400');
      form.reportValidity=()=>false;form.dispatch('submit');form.reportValidity=()=>true;
    }
    form.dispatch('submit');
    const want=mode==='직접 입력'||mode==='같은 표식의 기존 직접값'?1360:
      ['일괄 반영','조회만'].includes(mode)?1450:1400;
    const wantMark=krw?undefined:mode==='검증 실패 뒤 최초 환율 복귀'?{at:at2,fx:1400}:
      ['다른 저장소 캐시','같은 표식의 기존 직접값'].includes(mode)?{at:at0,fx:1400}:
      {at:at1,fx:override?1400:1450};
    function check(p){
      assert.equal(p.title,'가상 새 제목');
      assert.equal(p.fx,want);
      assert.deepEqual(p.auto,wantMark);
    }
    check(readPair(h)[0].plans[0]);
    // 캐시 출처 테스트는 다음 503에서도 가짜 원격 게시에 오염이 없는지 본다.
    await h.ctx.syncNow();
    check(readPair(h)[0].plans[0]);check(server.record(recordsFiles[0]).plans[0]);
  });
});

test('열린 매도 창의 백그라운드 표시만 갱신하고 현재 입력·지운 값·검색 결과는 보존한다',async t=>{
  for(const mode of ['환율 포커스','시작가 포커스','직접 입력과 빈 종료가','같은 시세의 원격 직접값','확인된 404','연결 변경','연결 바꾼 뒤 지운 환율에서 나옴'])await t.test(mode,async()=>{
    const at='2026-12-10T03:00:00Z',at0='2026-12-09T03:00:00Z';
    const plan=makeSellPlan('stable','FAKEA',{currency:'USD',fx:1400,startAuto:true,startLabel:'25일선',endLabel:'42일선',
      auto:{at:at0,fx:1400,startPrice:10000,endPrice:8000}});
    const h=makePlanHarness({plans:[plan],realStorage:true});
    const before=readPair(h),server=gitRecords(before);connectRecords(h,server,before);
    const doc={updatedAt:at,stocks:{FAKEA:{kind:'해외',asOf:'2026-12-10',close:15000,ma:{'25일선':14200,'42일선':12000}}},
      fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:1450,ma:{}}},futures:{}};
    let status=503,renders=0;
    h.ctx.itemSearch.create=()=>({render(){renders++;},clear(){},focus(){}});
    h.ctx.priceCollectionLate=()=>false;
    h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
      Promise.resolve(new Response(status===200?JSON.stringify(doc):null,{status})):server.fetch(url,options);
    await h.ctx.readPrices();
    h.ctx.openPlanDialog(h.ctx.state.plans[0]);
    const form=h.nodes.planForm,f=form.elements, input=(key,value)=>{f[key].value=value;form.dispatch('input',{target:f[key]});};
    input('title','가상 새 제목');
    if(mode==='직접 입력과 빈 종료가'){input('fx','1360');input('startPrice','13000');input('endPrice','');}
    const changedScope=mode.startsWith('연결');
    const clearedOnSwitch=mode==='연결 바꾼 뒤 지운 환율에서 나옴';
    if(clearedOnSwitch)input('fx','');
    const active=mode==='환율 포커스'||clearedOnSwitch?f.fx:mode==='시작가 포커스'?f.startPrice:f.title;
    h.ctx.document.activeElement=active;
    const previousRenders=renders;
    if(changedScope){h.storage.setItem('etf-planner-data-repo','other/local-records');h.fire('storage',{key:'etf-planner-data-repo'});}
    status=200;
    if(mode==='같은 시세의 원격 직접값'){
      await h.ctx.readPrices();
      assert.equal(f.fx.value,'1,450');
      const remote=plain(before[0]);
      Object.assign(remote.plans[0],{fx:1375,auto:{at,fx:1450,startPrice:14200,endPrice:12000},startPrice:13600,endPrice:11900});
      server.change({[recordsFiles[0]]:remote});
      await h.ctx.syncNow();
      assert.equal(f.fx.value,'1,450','입력 중에는 기존 동기화 보류를 유지한다');
      h.ctx.document.activeElement=null;
      form.dispatch('focusout',{target:f.title});
      await h.ctx.syncNow();
    }else {
      await h.ctx.readPrices();
      if(changedScope)assert.equal(runTrade(h,'planEditPrices()?.marginCalendarRepo'),'other/local-records');
      if(mode==='확인된 404'){
        assert.equal(f.fx.value,'1,450');
        status=404;await h.ctx.readPrices();
        assert.equal(h.nodes.planFxAuto.hidden,true);
        assert.match(h.nodes.planFxNote.textContent,/현물 시세 대기/);
      }
    }
    const current=()=>{
      const raw=[f.fx.value,f.startPrice.value,f.endPrice.value];
      return raw.map(x=>x===''?null:Number(x.replaceAll(',','')));
    };
    const shown=mode==='환율 포커스'?[1400,14200,12000]:mode==='시작가 포커스'?[1450,10000,12000]:
      mode==='직접 입력과 빈 종료가'?[1360,13000,null]:mode==='같은 시세의 원격 직접값'?[1375,13600,11900]:[clearedOnSwitch?null:1400,10000,8000];
    assert.deepEqual(current(),shown);
    assert.equal(h.ctx.document.activeElement,mode==='같은 시세의 원격 직접값'?null:active);
    assert.equal(renders,previousRenders,'백그라운드 표시 갱신은 검색 목록을 다시 그리지 않는다');
    if(mode==='환율 포커스'||mode==='시작가 포커스'){
      h.ctx.document.activeElement=f.title;
      form.dispatch('focusout',{target:active,relatedTarget:f.title});
      assert.deepEqual(current(),[1450,14200,12000]);
      assert.equal(renders,previousRenders);
    }
    if(changedScope){
      if(clearedOnSwitch){
        h.ctx.document.activeElement=f.title;
        form.dispatch('focusout',{target:f.fx,relatedTarget:f.title});
        assert.equal(f.fx.value,'');
        input('title','가상 제목 재입력');
        assert.deepEqual(current(),shown,'열린 옛 연결에는 새 연결의 시세를 표시하지 않는다');
      }
      form.dispatch('submit');
      assert.match(h.alerts.at(-1),/연결 설정이 바뀌었습니다/);
      return;
    }
    form.dispatch('submit');
    const saved=readPair(h)[0].plans[0], wanted=mode==='직접 입력과 빈 종료가'?[1360,13000,12000]:
      ['같은 시세의 원격 직접값','확인된 404'].includes(mode)?shown:[1450,14200,12000];
    assert.deepEqual([saved.fx,saved.startPrice,saved.endPrice],wanted);
    await h.ctx.syncNow();
    const posted=server.record(recordsFiles[0]).plans[0];
    assert.deepEqual([posted.fx,posted.startPrice,posted.endPrice],wanted);
  });
});

test('옛 USD 환율은 열린 창에서 같은 연결의 현물임을 확인한 경우에만 다음 시세를 따른다',async t=>{
  for(const matches of [true,false])await t.test(matches?'현물과 일치한 옛 값':'현물과 다른 옛 직접값',async()=>{
    const at='2026-12-10T04:00:00Z';
    const plan=makeSellPlan('stable','FAKEA',{currency:'USD',fx:1400});
    const h=makePlanHarness({plans:[plan],realStorage:true});
    const before=readPair(h),server=gitRecords(before);connectRecords(h,server,before);
    const doc={updatedAt:'2026-12-10T03:00:00Z',stocks:{},futures:{},
      fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:matches?1400:1390,ma:{}}}};
    h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
      Promise.resolve(new Response(JSON.stringify(doc))):server.fetch(url,options);
    await h.ctx.readPrices();h.ctx.openPlanDialog(h.ctx.state.plans[0]);
    const form=h.nodes.planForm,f=form.elements;
    assert.equal(h.nodes.planFxAuto.hidden,!matches);
    doc.updatedAt=at;doc.fx.USDKRW.close=1450;
    await h.ctx.readPrices();
    f.title.value='가상 새 제목';form.dispatch('input',{target:f.title});form.dispatch('submit');
    const saved=readPair(h)[0].plans[0];
    assert.deepEqual([saved.fx,saved.auto],[matches?1450:1400,matches?{at,fx:1450}:undefined]);
    // 기존에 표식이 없는 직접값은 이후 실제 일괄 동기화의 기존 처리를 그대로 따른다.
    await h.ctx.syncNow();
    assert.equal(server.record(recordsFiles[0]).plans[0].fx,1450);
  });
});

test('시세 없이 지운 시작·종료 칸은 제출 때 같은 MA의 기존 직접값 대신 새로 확인한 자동값을 채운다',async t=>{
  for(const k of ['start','end'])await t.test(k,async()=>{
    const at0='2026-12-09T03:00:00Z',at1='2026-12-10T03:00:00Z',at2='2026-12-10T04:00:00Z';
    const key=k+'Price',values=k==='start'?[14200,14500]:[12000,12300],line=k==='start'?'25일선':'42일선';
    const plan=makeSellPlan('stable','111111',{startAuto:true,startLabel:'25일선',endLabel:'42일선',
      startPrice:13700,endPrice:11700,auto:{at:at0,startPrice:14200,endPrice:12000}});
    const h=makePlanHarness({plans:[plan],realStorage:true});
    const before=readPair(h),server=gitRecords(before);connectRecords(h,server,before);
    const doc={updatedAt:at1,stocks:{111111:{kind:'국내',asOf:'2026-12-10',close:15000,
      ma:{'25일선':14200,'42일선':12000}}},futures:{}};
    let status=503;
    h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
      Promise.resolve(new Response(status===200?JSON.stringify(doc):null,{status})):server.fetch(url,options);
    await h.ctx.readPrices();
    h.ctx.openPlanDialog(h.ctx.state.plans[0]);
    const form=h.nodes.planForm,f=form.elements;
    f.title.value='가상 새 제목';form.dispatch('input',{target:f.title});
    f[key].value='';form.dispatch('input',{target:f[key]});
    assert.equal(f[key].value,'');
    status=200;await h.ctx.readPrices();
    // 실제 저장과 재시도 경로를 각각 검사: 첫 시세가 직접 수정 표시를 해제해야 한다.
    form.reportValidity=()=>false;form.dispatch('submit');
    assert.equal(f[key].value,new Intl.NumberFormat('en-US').format(values[0]));
    assert.equal(readPair(h)[0].plans[0][key],plan[key],'검증 실패는 저장하지 않는다');
    doc.updatedAt=at2;doc.stocks[111111].ma[line]=values[1];await h.ctx.readPrices();
    form.reportValidity=()=>true;form.dispatch('submit');
    function check(p){
      assert.equal(p.title,'가상 새 제목');
      assert.equal(p[key],values[1]);
      assert.equal(p.auto[key],values[1]);
      assert.equal(p.auto.at,at2);
      assert.equal(p[k==='start'?'endPrice':'startPrice'],k==='start'?11700:13700);
    }
    check(readPair(h)[0].plans[0]);await h.ctx.syncNow();
    check(server.record(recordsFiles[0]).plans[0]);check(readPair(h)[0].plans[0]);
  });
});

test('새 매도 창은 앞 계획에서 확인한 옛 USD 현물을 물려받지 않는다',async()=>{
  const pA=makeSellPlan('plan-a','FAKEA',{currency:'USD',fx:1400}),
    pB=makeSellPlan('plan-b','FAKEB',{currency:'USD',fx:1400});
  const h=makePlanHarness({plans:[pA,pB],realStorage:true});
  const before=readPair(h),server=gitRecords(before);connectRecords(h,server,before);
  const doc={updatedAt:'2026-12-10T03:00:00Z',stocks:{},futures:{},
    fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:1400,ma:{}}}};
  h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
    Promise.resolve(new Response(JSON.stringify(doc))):server.fetch(url,options);
  await h.ctx.readPrices();
  h.ctx.openPlanDialog(h.ctx.state.plans[0]);
  assert.equal(h.nodes.planFxAuto.hidden,false);
  h.nodes.planDialog.close();
  doc.updatedAt='2026-12-10T04:00:00Z';doc.fx.USDKRW.close=1450;
  await h.ctx.readPrices();
  h.ctx.openPlanDialog(h.ctx.state.plans[1]);
  const form=h.nodes.planForm,f=form.elements;
  assert.equal(f.fx.value,'1,400');
  assert.equal(h.nodes.planFxAuto.hidden,true);
  f.title.value='가상 둘째 계획 수정';form.dispatch('input',{target:f.title});form.dispatch('submit');
  const local=readPair(h)[0].plans;
  assert.deepEqual(local.map(p=>[p.fx,p.auto]),[[1400,undefined],[1400,undefined]]);
  assert.equal(local[1].title,'가상 둘째 계획 수정');
  // 현물이 다음 조회에도 없는 경우 자동 동기화가 별도로 환율을 채우지 않는다.
  doc.updatedAt='2026-12-10T05:00:00Z';doc.fx={};
  await h.ctx.syncNow();
  const remote=server.record(recordsFiles[0]).plans;
  assert.deepEqual(remote.map(p=>[p.fx,p.auto]),[[1400,undefined],[1400,undefined]]);
  assert.equal(remote[1].title,'가상 둘째 계획 수정');
});

test('시세 503 동안 비운 USD 환율은 200과 포커스 아웃 중 나중에 일어난 단계에서 복구한다',async t=>{
  for(const mode of ['포커스 아웃 후 조회','조회 후 포커스 아웃','편집 중 명시 제출'])await t.test(mode,async()=>{
    const at0='2026-12-09T03:00:00Z',at1='2026-12-10T03:00:00Z';
    const plan=makeSellPlan('stable','FAKEA',{currency:'USD',fx:1360,auto:{at:at0,fx:1450}});
    const h=makePlanHarness({plans:[plan],realStorage:true});
    const before=readPair(h),server=gitRecords(before);connectRecords(h,server,before);
    const doc={updatedAt:at1,stocks:{FAKEA:{kind:'해외',asOf:'2026-12-10',close:15000,ma:{}}},futures:{},
      fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:1450,ma:{}}}};
    let status=503,renders=0;
    h.ctx.itemSearch.create=()=>({render(){renders++;},clear(){},focus(){}});
    h.ctx.priceCollectionLate=()=>false;
    h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
      Promise.resolve(new Response(status===200?JSON.stringify(doc):null,{status})):server.fetch(url,options);
    await h.ctx.readPrices();h.ctx.openPlanDialog(h.ctx.state.plans[0]);
    const form=h.nodes.planForm,f=form.elements;
    const blur=()=>{h.ctx.document.activeElement=f.title;form.dispatch('focusout',{target:f.fx,relatedTarget:f.title});};
    const show=(fx,worth,auto)=>assert.deepEqual([f.fx.value,f.valueKrw.value,h.nodes.planFxAuto.hidden],[fx,worth,!auto]);
    h.ctx.document.activeElement=f.title;f.title.value='가상 환율 초기화';form.dispatch('input',{target:f.title});
    h.ctx.document.activeElement=f.fx;f.fx.value='';form.dispatch('input',{target:f.fx});
    if(mode==='포커스 아웃 후 조회')blur();
    show('','',false);assert.equal(f.fx.required,true);
    form.reportValidity=()=>!f.fx.required||f.fx.value.trim()!=='';
    form.dispatch('submit');
    assert.equal(h.nodes.planDialog.open,true);
    assert.deepEqual(readPair(h)[0].plans[0],before[0].plans[0]);
    let writes=0,value=f.fx.value;
    Object.defineProperty(f.fx,'value',{get:()=>value,set:v=>{writes++;value=v;},configurable:true});
    const prevRenders=renders;
    const active=h.ctx.document.activeElement;
    status=200;await h.ctx.readPrices();
    assert.equal(h.ctx.document.activeElement,active);assert.equal(renders,prevRenders);
    assert.equal(f.fx.required,false);assert.equal(h.nodes.planFxNote.textContent,'');
    if(mode!=='포커스 아웃 후 조회'){
      show('','',false);assert.equal(writes,0);
      if(mode==='조회 후 포커스 아웃'){blur();assert.equal(renders,prevRenders);}
    }
    if(mode!=='편집 중 명시 제출'){
      show('1,450','43,500',true); // 제목을 추가 입력하기 전에 표시까지 바뀌어야 한다.
      f.title.value+=' 완료';form.dispatch('input',{target:f.title});
      show('1,450','43,500',true);
    }
    assert.deepEqual(readPair(h)[0].plans[0],before[0].plans[0]);
    assert.deepEqual(server.record(recordsFiles[0]).plans[0],before[0].plans[0]);
    form.dispatch('submit');assert.equal(h.nodes.planDialog.open,false);
    const check=p=>assert.deepEqual([p.title,p.fx,p.auto],[f.title.value,1450,{at:at1,fx:1450}]);
    check(readPair(h)[0].plans[0]);await h.ctx.syncNow();
    check(readPair(h)[0].plans[0]);check(server.record(recordsFiles[0]).plans[0]);
  });
});

test('동일한 열린 USD 계획에서 다른 기기의 직접 환율 A→B→A는 옛 자동 근거를 되살리지 않는다',async()=>{
  const plan=makeSellPlan('stable','FAKEA',{currency:'USD',fx:1400});
  const open=makePlanHarness({plans:[plan],realStorage:true}),peer=makePlanHarness({plans:[plan],realStorage:true});
  const before=readPair(open),server=gitRecords(before);
  const doc={updatedAt:'2026-12-10T03:00:00Z',stocks:{},futures:{},
    fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:1400,ma:{}}}};
  for(const h of [open,peer]){
    connectRecords(h,server,before);
    h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
      Promise.resolve(new Response(JSON.stringify(doc))):server.fetch(url,options);
  }
  await open.ctx.readPrices();open.ctx.openPlanDialog(open.ctx.state.plans[0]);
  assert.equal(open.nodes.planFxAuto.hidden,false);
  doc.updatedAt='2026-12-10T04:00:00Z';doc.fx={};
  await peer.ctx.readPrices();
  const form=open.nodes.planForm,f=form.elements,other=peer.nodes.planForm;
  const type=(form,key,value)=>{const target=form.elements[key];target.value=value;form.dispatch('input',{target});};
  for(const fx of [1360,1400]){
    // 다른 기기의 일반 편집/제출로 현물 없는 직접값을 실제 게시한다.
    peer.ctx.openPlanDialog(peer.ctx.state.plans[0]);type(other,'fx',String(fx));other.dispatch('submit');
    await peer.ctx.syncNow();
    assert.deepEqual([server.record(recordsFiles[0]).plans[0].fx,server.record(recordsFiles[0]).plans[0].auto],[fx,undefined]);
    // 제목은 아직 저장하지 않으며 열린 창에서 최신 기록의 변경을 실제 입력으로 확인한다.
    await open.ctx.syncNow();
    assert.deepEqual([readPair(open)[0].plans[0].fx,readPair(open)[0].plans[0].auto],[fx,undefined]);
    type(form,'title',fx===1360?'가상 열린 제목 초안':'가상 열린 제목 수정');
    assert.equal(f.fx.value,new Intl.NumberFormat('en-US').format(fx));
  }
  doc.updatedAt='2026-12-10T05:00:00Z';doc.fx.USDKRW={kind:'현물환율',asOf:'2026-12-10',close:1450,ma:{}};
  await open.ctx.readPrices();
  form.dispatch('submit');
  const saved=readPair(open)[0].plans[0];
  assert.deepEqual([saved.title,saved.fx,saved.auto],['가상 열린 제목 수정',1400,undefined]);
  // 시세가 없으면 게시 경로에서도 열린 창이 값을 덮지 않았음을 확인한다.
  doc.updatedAt='2026-12-10T06:00:00Z';doc.fx={};
  await open.ctx.syncNow();
  const remote=server.record(recordsFiles[0]).plans[0];
  assert.deepEqual([remote.title,remote.fx,remote.auto],['가상 열린 제목 수정',1400,undefined]);
});

test('열린 매도 창은 보호한 입력값과 별개로 시세 표시 및 읽기 전용 평가액을 갱신한다',async t=>{
  for(const mode of ['직접값','환율 포커스','시작가 포커스','종료가 포커스','지운 값','직접 평가액'])await t.test(mode,async()=>{
    const at='2026-12-10T03:00:00Z',at0='2026-12-09T03:00:00Z';
    const directWorth=mode==='직접 평가액';
    const plan=makeSellPlan('stable','FAKEA',{currency:'USD',fx:1400,startAuto:true,startLabel:'25일선',endLabel:'42일선',
      auto:{at:at0,fx:1400,startPrice:10000,endPrice:8000},...(directWorth?{holdings:[],valueKrw:77}: {})});
    const h=makePlanHarness({plans:[plan],realStorage:true});
    const before=readPair(h),server=gitRecords(before);connectRecords(h,server,before);
    const doc={updatedAt:at,stocks:{FAKEA:{kind:'해외',asOf:'2026-12-10',close:15000,ma:{'25일선':14200,'42일선':12000}}},
      fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:1450,ma:{}}},futures:{}};
    let status=503,renders=0;
    h.ctx.itemSearch.create=()=>({render(){renders++;},clear(){},focus(){}});
    h.ctx.priceCollectionLate=()=>false;
    h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
      Promise.resolve(new Response(status===200?JSON.stringify(doc):null,{status})):server.fetch(url,options);
    await h.ctx.readPrices();h.ctx.openPlanDialog(h.ctx.state.plans[0]);
    const form=h.nodes.planForm,f=form.elements;
    const input=(key,value)=>{f[key].value=value;form.dispatch('input',{target:f[key]});};
    const active=f.title;h.ctx.document.activeElement=active;
    const worth=()=>assert.equal(f.valueKrw.value,directWorth?'77':status===200?(f.fx.value?'43,500':''):'');
    const note=()=>assert.equal(h.nodes.worthNote.textContent,!directWorth&&status===200&&f.fx.value?'보유 수량 × 현재가 자동':'');
    assert.equal(f.valueKrw.readOnly,!directWorth);
    worth();note();
    const initialRenders=renders;
    status=200;await h.ctx.readPrices();
    assert.equal(f.fx.value,'1,450');worth();note(); // 제목을 더 입력하기 전
    assert.equal(renders,initialRenders);
    if(mode==='직접값'){
      input('fx','1,450');input('startPrice','14,200');input('endPrice','12,000');
    }
    const focused=mode==='환율 포커스'?f.fx:mode==='시작가 포커스'?f.startPrice:mode==='종료가 포커스'?f.endPrice:active;
    h.ctx.document.activeElement=focused;
    assert.equal(h.nodes.planFxAuto.hidden,false);
    assert.match(h.nodes.startNote.textContent,/시세.*자동/);
    assert.match(h.nodes.endNote.textContent,/시세.*자동/);
    const savedRenders=renders, protectedFields=mode==='직접값'?[f.fx,f.startPrice,f.endPrice]:focused===active?[]:[focused];
    // 값 대입 자체가 커서/선택 영역을 바꾸므로 동일값 대입도 검출한다.
    let writes=0;
    for(const el of protectedFields){
      let value=el.value;
      Object.defineProperty(el,'value',{configurable:true,get:()=>value,set:v=>{writes++;value=v;}});
    }
    status=404;await h.ctx.readPrices();
    assert.equal(h.nodes.planFxAuto.hidden,true);
    assert.equal(f.fx.classList.contains('auto-filled'),false);
    assert.match(h.nodes.planFxNote.textContent,/현물 시세 대기/);
    assert.equal(f.fx.required,true);
    for(const key of ['start','end'])assert.match(h.nodes[key+'Note'].textContent,/다음 시세 수집 때 자동/);
    worth();note();assert.equal(writes,0);
    assert.equal(h.ctx.document.activeElement,focused);assert.equal(renders,savedRenders);
    if(mode==='지운 값'){
      input('startPrice','');input('endPrice','');
      h.ctx.document.activeElement=f.fx;input('fx','');
    }
    const beforeValues=protectedFields.map(el=>el.value), beforeRenders=renders;
    status=503;await h.ctx.readPrices();
    status=200;await h.ctx.readPrices();
    assert.deepEqual(protectedFields.map(el=>el.value),beforeValues);
    assert.equal(writes,0);assert.equal(renders,beforeRenders);
    assert.equal(f.fx.required,false);assert.equal(h.nodes.planFxNote.textContent,'');
    if(mode==='지운 값'){
      assert.deepEqual([f.fx.value,f.startPrice.value,f.endPrice.value],['','','']);
      assert.equal(h.nodes.planFxAuto.hidden,true);
      assert.equal(h.nodes.startNote.textContent,'');assert.equal(h.nodes.endNote.textContent,'');
    }else{
      assert.equal(h.nodes.planFxAuto.hidden,false);
      for(const key of ['start','end'])assert.match(h.nodes[key+'Note'].textContent,/시세.*자동/);
    }
    worth();note();assert.deepEqual(readPair(h)[0],before[0],'표시만 갱신하고 기기 기록은 저장하지 않는다');
    assert.deepEqual(server.record(recordsFiles[0]),before[0]);
  });
});

test('자동 복구된 USD 환율과 보유 평가액은 저장 전에 다음 현물을 따른다',async t=>{
  for(const mode of ['연속 현물','검증 실패와 503·404','복구 뒤 직접 입력','복구 뒤 재삭제'])await t.test(mode,async()=>{
    const at0='2026-12-09T03:00:00Z',at1='2026-12-10T03:00:00Z',at2='2026-12-10T04:00:00Z';
    // 자동 표식과 같은 기존 현물에서도, 비우기 전의 직접값(1360)으로 돌아가면 안 된다.
    const plan=makeSellPlan('stable','FAKEA',{currency:'USD',fx:1360,auto:{at:at0,fx:1450}});
    const h=makePlanHarness({plans:[plan],realStorage:true});
    const before=readPair(h),server=gitRecords(before);connectRecords(h,server,before);
    const doc={updatedAt:at1,stocks:{FAKEA:{kind:'해외',asOf:'2026-12-10',close:15000,ma:{}}},
      fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:1450,ma:{}}},futures:{}};
    let status=200,renders=0;
    h.ctx.itemSearch.create=()=>({render(){renders++;},clear(){},focus(){}});
    h.ctx.priceCollectionLate=()=>false;
    h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
      Promise.resolve(new Response(status===200?JSON.stringify(doc):null,{status})):server.fetch(url,options);
    await h.ctx.readPrices();h.ctx.openPlanDialog(h.ctx.state.plans[0]);
    const form=h.nodes.planForm,f=form.elements;
    const input=(key,value)=>{f[key].value=value;form.dispatch('input',{target:f[key]});};
    const show=(fx,worth,auto)=>assert.deepEqual([f.fx.value,f.valueKrw.value,h.nodes.planFxAuto.hidden],[fx,worth,!auto]);
    show('1,360','40,800',false);
    h.ctx.document.activeElement=f.fx;input('fx','');
    show('','',false);
    h.ctx.document.activeElement=f.title;form.dispatch('focusout',{target:f.fx,relatedTarget:f.title});
    show('1,450','43,500',true);
    if(mode==='검증 실패와 503·404'){
      form.reportValidity=()=>false;form.dispatch('submit');form.reportValidity=()=>true;
      assert.equal(h.nodes.planDialog.open,true);
      status=503;await h.ctx.readPrices();show('1,450','43,500',true);
      status=404;await h.ctx.readPrices();show('','',false);
      assert.equal(f.fx.required,true);
      assert.match(h.nodes.planFxNote.textContent,/현물 시세 대기/);
      // 같은 자동 표식의 시세가 돌아와도 비우기 전 직접값이 아닌 현물을 고른다.
      status=200;await h.ctx.readPrices();show('1,450','43,500',true);
      // 복구한 필드에 커서가 있으면 다음 생시세가 와도 값 쓰기는 focusout까지 미룬다.
      h.ctx.document.activeElement=f.fx;
    }
    if(mode==='복구 뒤 직접 입력')input('fx','1,470');
    if(mode==='복구 뒤 재삭제'){h.ctx.document.activeElement=f.fx;input('fx','');}
    const active=h.ctx.document.activeElement,prevRenders=renders;
    const watchFocus=active===f.fx;
    let writes=0;
    if(watchFocus){
      let value=f.fx.value;
      Object.defineProperty(f.fx,'value',{get:()=>value,set:v=>{writes++;value=v;},configurable:true});
    }
    doc.updatedAt=at2;doc.fx.USDKRW.close=1500;
    await h.ctx.readPrices();
    assert.equal(h.ctx.document.activeElement,active);assert.equal(renders,prevRenders);
    if(watchFocus){
      if(mode==='복구 뒤 재삭제')show('','',false);else show('1,450','43,500',false);
      assert.equal(writes,0);
      h.ctx.document.activeElement=f.title;form.dispatch('focusout',{target:f.fx,relatedTarget:f.title});
    }
    if(mode==='복구 뒤 직접 입력')show('1,470','44,100',false);
    else show('1,500','45,000',true);
    assert.equal(f.fx.required,false);assert.equal(h.nodes.planFxNote.textContent,'');
    assert.deepEqual(readPair(h)[0],before[0]);assert.deepEqual(server.record(recordsFiles[0]),before[0]);
    form.dispatch('submit');assert.equal(h.nodes.planDialog.open,false);
    const check=p=>assert.deepEqual([p.fx,p.auto],[mode==='복구 뒤 직접 입력'?1470:1500,{at:at2,fx:1500}]);
    check(readPair(h)[0].plans[0]);await h.ctx.syncNow();
    check(readPair(h)[0].plans[0]);check(server.record(recordsFiles[0]).plans[0]);
  });
});

test('새 USD 매도 창에서도 복구한 환율과 읽기 전용 평가액은 다음 현물을 따른다',async()=>{
  const h=makePlanHarness({plans:[],realStorage:true});
  const before=readPair(h),server=gitRecords(before);connectRecords(h,server,before);
  const doc={updatedAt:'2026-12-10T03:00:00Z',
    stocks:{FAKEA:{kind:'해외',asOf:'2026-12-10',close:15000,ma:{'42일선':12000}}},
    fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:1450,ma:{}}},futures:{}};
  h.ctx.priceCollectionLate=()=>false;
  h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
    Promise.resolve(new Response(JSON.stringify(doc))):server.fetch(url,options);
  await h.ctx.readPrices();h.ctx.openPlanDialog();
  const form=h.nodes.planForm,f=form.elements;
  const input=(key,value)=>{f[key].form=form;f[key].value=value;form.dispatch('input',{target:f[key]});};
  input('currency','USD');input('ticker','FAKEA');input('title','가상 새 계획');input('shares','20');
  input('startPrice','14000');input('endN','42');input('endUnit','일선');
  h.ctx.document.activeElement=f.fx;input('fx','');
  h.ctx.document.activeElement=f.title;form.dispatch('focusout',{target:f.fx,relatedTarget:f.title});
  assert.deepEqual([f.fx.value,f.valueKrw.value],['1,450','43,500']);
  doc.updatedAt='2026-12-10T04:00:00Z';doc.fx.USDKRW.close=1500;
  await h.ctx.readPrices();
  assert.deepEqual([f.fx.value,f.valueKrw.value,h.nodes.planFxAuto.hidden],['1,500','45,000',false]);
  assert.deepEqual(readPair(h)[0].plans,[]);
  form.dispatch('submit');assert.equal(h.nodes.planDialog.open,false);
  assert.equal(readPair(h)[0].plans[0].fx,1500);
});

test('분할매도 버튼으로 포커스를 옮겨도 안내 자리가 유지되고 첫 제출에 자동값이 저장된다',async t=>{
  // 가짜 DOM은 좌표를 계산하지 않는다. 실제 스타일/마크업의 한 줄 확보 계약을 확인하고,
  // 화면의 mousedown→mouseup 좌표와 click 대상은 Chromium의 실제 탭으로 별도 확인한다.
  const css=fs.readFileSync(path.join(root,'css','purchases.css'),'utf8');
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  assert.match(css,/#planDialog \.field-hint:empty\s*\{display:none\}[\s\S]*?#planDialog :is\(#planFxNote,#startNote,#endNote\),\s*#planDialog input\[name="valueKrw"\]\[readonly\]\+#worthNote\s*\{display:block;min-block-size:1lh\}/,
    '빈 안내를 접는 기본 스타일보다 뒤에서 시세 안내 자리를 항상 한 줄 확보한다');
  for(const id of ['planFxNote','startNote','endNote','worthNote'])
    assert.match(html,new RegExp('<small class="field-hint" id="'+id+'"></small>'),id+'는 텍스트를 넣기 전부터 같은 노드다');
  assert.match(html,/<input name="valueKrw"[^>]*\/><small class="field-hint" id="worthNote">/,'읽기 전용 평가액 바로 뒤가 안내 자리다');

  for(const name of ['fx','startPrice','endPrice'])await t.test(name,async()=>{
    const at0='2026-12-09T03:00:00Z',at='2026-12-10T03:00:00Z';
    const plan=makeSellPlan('stable','FAKEA',{currency:'USD',fx:1360,startAuto:true,startLabel:'25일선',endLabel:'42일선',
      auto:{at:at0,fx:1450,startPrice:10000,endPrice:8000}});
    const h=makePlanHarness({plans:[plan],realStorage:true});
    const before=readPair(h),server=gitRecords(before);connectRecords(h,server,before);
    const doc={updatedAt:at,stocks:{FAKEA:{kind:'해외',asOf:'2026-12-10',close:15000,ma:{'25일선':14200,'42일선':12000}}},
      fx:{USDKRW:{kind:'현물환율',asOf:'2026-12-10',close:1450,ma:{}}},futures:{}};
    let status=503,renders=0;
    h.ctx.itemSearch.create=()=>({render(){renders++;},clear(){},focus(){}});
    h.ctx.priceCollectionLate=()=>false;
    h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
      Promise.resolve(new Response(status===200?JSON.stringify(doc):null,{status})):server.fetch(url,options);
    await h.ctx.readPrices();h.ctx.openPlanDialog(h.ctx.state.plans[0]);
    const form=h.nodes.planForm,f=form.elements,field=f[name],save=runTrade(h,'$("savePlanBtn")');
    const hint=name==='fx'?h.nodes.worthNote:h.nodes[name==='startPrice'?'startNote':'endNote'];
    h.ctx.document.activeElement=field;
    if(name==='fx'){field.value='';form.dispatch('input',{target:field});}
    status=200;await h.ctx.readPrices();
    assert.equal(hint.textContent,'');
    if(name==='fx')assert.deepEqual([f.fx.value,f.valueKrw.value,f.valueKrw.readOnly],['','',true]);
    const prevRenders=renders;
    h.ctx.document.activeElement=save;
    form.dispatch('focusout',{target:field,relatedTarget:save});
    assert.equal(renders,prevRenders,'검색·보유량 버튼을 다시 만들지 않는다');
    assert.match(hint.textContent,/자동$/);
    assert.deepEqual(readPair(h)[0],before[0],'포커스 이탈은 저장하지 않는다');
    assert.deepEqual(server.record(recordsFiles[0]),before[0]);
    form.dispatch('submit');assert.equal(h.nodes.planDialog.open,false,'한 번의 제출로 닫힌다');
    const check=p=>assert.deepEqual([p.fx,p.auto.fx,p.auto.at,p.startPrice,p.endPrice],[name==='fx'?1450:1360,1450,at,14200,12000]);
    check(readPair(h)[0].plans[0]);await h.ctx.syncNow();
    check(readPair(h)[0].plans[0]);check(server.record(recordsFiles[0]).plans[0]);
  });
});

test('선물 입력 저장·실제 시세 읽기·두 기기 동기화: 첫 월초 원값만 기기와 가짜 원격에 남는다',async()=>{
  const a=makePlanHarness({realStorage:true}),b=makePlanHarness({realStorage:true});
  const day='2027-01-04',at='2027-01-04T03:00:00.000Z';
  const init=h=>{
    h.ctx.Date=class extends Date{static now(){return Date.parse(at);}};
    runTrade(h,`Object.assign(state.futures,{positions:[{month:"202701",contracts:3,settlementPrice:1010}],baselinePnl:33000,
      marginRateRecord:[5,"${at}"]});state.futures.monthPnlCheck={month:"2026-12",raw:futuresPnlRaw(state.futures)};save();`);
  };
  init(a);init(b);
  const before=readPair(a),server=gitRecords(before),p={updatedAt:at,stocks:{},
    futures:{'202701':{kind:'달러선물',asOf:day,close:1023,ma:{}}},
    usdFuturesCalendar:{days:{'2026-12-30':true,'2026-12-31':false,'2027-01-01':false,'2027-01-04':true}}};
  for(const h of [a,b]){
    connectRecords(h,server,before);
    h.ctx.priceCollectionLate=()=>false;
    h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
      Promise.resolve(new Response(JSON.stringify(p),{status:200})):server.fetch(url,options);
    await h.ctx.readPrices();
    assert.equal(runTrade(h,'futuresMarginContribution(state.futures,priceData).reason'),'월초 정산가 대기');
    assert.equal(readPair(h)[0].futures.monthPnlStarts,undefined);
  }
  p.usdFuturesSettlements={'2026-12-30':{'202701':1020}};
  for(const h of [a,b])await h.ctx.readPrices();
  assert.equal(runTrade(a,'futuresMarginContribution(state.futures,priceData).profit'),90000);
  const write=(h,v)=>runTrade(h,`state.futures.baselinePnl=${v};save(undefined,"futures");`);
  await write(a,34000);await write(a,35000);
  const first=readPair(a)[0].futures.monthPnlStarts['2027-01'];
  assert.equal(first.raw.baselinePnl,33000);
  await a.ctx.syncNow();
  assert.deepEqual(server.record(recordsFiles[0]).futures.monthPnlStarts['2027-01'],first);
  // 뒤늦은 탭은 선물 원값과 무관한 값을 편집한다. 공통 시작점은 사라지지 않는다.
  await runTrade(b,'state.futures.note="다른 기기 메모";save(undefined,"futures");');
  await b.ctx.syncNow();
  const remote=server.record(recordsFiles[0]);
  assert.equal(remote.futures.note,'다른 기기 메모');
  assert.deepEqual(remote.futures.monthPnlStarts['2027-01'],first);
  assert.equal(runTrade(b,'futuresMarginContribution(state.futures,priceData).profit'),92000);
  // 구버전은 알 수 없는 필드를 그대로 둔 채 T 원값만 바꾼다.
  remote.futures.baselinePnl=37000;server.change({[recordsFiles[0]]:remote});
  await b.ctx.syncNow();
  assert.equal(runTrade(b,'futuresMarginContribution(state.futures,priceData).reason'),'이번 달 기준 없음');
  assert.deepEqual(readPair(b)[0].futures.monthPnlStarts['2027-01'],first);
});

test('선물 월초 병합은 공통 시작점·먼저 만든 시작점과 유효한 현재 확인 값만 쓴다',()=>{
  const h=makePlanHarness();
  runTrade(h,`globalThis.monthBase={plans:[],futures:{positions:[{month:"202701",contracts:3,settlementPrice:1010}],levels:[],baselinePnl:1000}};
    monthBase.futures.monthPnlCheck={month:"2026-12",raw:futuresPnlRaw(monthBase.futures)};
    const collected={updatedAt:"2027-01-04T00:20:00Z"};
    globalThis.later={...monthBase,futures:futuresPnlCapture(monthBase.futures,{...monthBase.futures,baselinePnl:2000},Date.parse("2027-01-04T04:00:00Z"),collected)};
    globalThis.earlier={...monthBase,futures:futuresPnlCapture(monthBase.futures,{...monthBase.futures,baselinePnl:3000},Date.parse("2027-01-04T03:00:00Z"),collected)};`);
  for(const preference of [true,false]){
    assert.equal(runTrade(h,`mergePlannerFutures(later,earlier,monthBase,${preference}).value.futures.monthPnlStarts["2027-01"].at`),'2027-01-04T03:00:00.000Z');
    assert.equal(runTrade(h,`mergePlannerFutures(later,earlier,later,${preference}).value.futures.monthPnlStarts["2027-01"].at`),'2027-01-04T03:00:00.000Z');
  }
  assert.equal(runTrade(h,`const noProof={...monthBase,futures:{...monthBase.futures}};delete noProof.futures.monthPnlCheck;
    mergePlannerFutures(noProof,noProof,monthBase,true).value.futures.monthPnlCheck`),undefined);
});

test('선물 백업 복원은 같은 보유의 기기 기준을 보존하고, 실제 보유가 바뀌면 백업 확인 값으로 달을 열지 않는다',async()=>{
  const h=makePlanHarness({realStorage:true});
  runTrade(h,`const monthNow=Date.parse("2027-01-04T03:00:00Z");
    const f=state.futures;Object.assign(f,{positions:[{month:"202701",contracts:3,settlementPrice:1010}],baselinePnl:33000});
    f.monthPnlCheck={month:"2026-12",raw:futuresPnlRaw(f)};
    state.futures=futuresPnlCapture(f,{...f,baselinePnl:35000},monthNow,{updatedAt:"2027-01-04T00:20:00Z"});save();`);
  const before=readPair(h)[0],anchor=before.futures.monthPnlStarts['2027-01'];
  const restore=async value=>{
    const e={target:{files:[{text:async()=>JSON.stringify(value)}],value:'selected'}};
    await h.nodes.importInput.onchange(e);
    assert.equal(e.target.value,'');
    assert.equal(h.alerts.at(-1),'백업을 복원했습니다.');
  };
  const same=structuredClone(before);same.futures.monthPnlStarts['2027-01'].raw.baselinePnl=99999;
  await restore(same);
  assert.deepEqual(readPair(h)[0].futures.monthPnlStarts['2027-01'],anchor);
  assert.deepEqual(readPair(h)[0].futures.monthPnlCheck,before.futures.monthPnlCheck);
  const other=structuredClone(same);other.futures.baselinePnl=38000;other.futures.monthPnlCheck.raw.baselinePnl=38000;
  await restore(other);
  assert.equal(readPair(h)[0].futures.monthPnlCheck,undefined);
  assert.equal(runTrade(h,'futuresPnlAtStart(state.futures,null,monthNow).reason'),'이번 달 기준 없음');
});

const pnlR1Before='2027-01-04T04:00:00.000Z',pnlR1After='2027-01-04T08:00:00.000Z';
const pnlR1Official={'2026-12-30':{'202701':1021}};
const pnlR1Quotes=(official)=>({updatedAt:pnlR1After,stocks:{},
  futures:{'202701':{kind:'달러선물',asOf:'2027-01-04',close:1023,ma:{}}},
  usdFuturesCalendar:{days:{'2026-12-30':true,'2026-12-31':false,'2027-01-01':false,'2027-01-04':true}},
  ...(official?{usdFuturesSettlements:official}:{})});
const pnlR1Clock=(h,at)=>{h.ctx.Date=class extends Date{static now(){return Date.parse(at);}};};
const pnlR1Restore=async(h,value)=>{
  const e={target:{files:[{text:async()=>JSON.stringify(value)}],value:'selected'}};
  await h.nodes.importInput.onchange(e);
  assert.equal(e.target.value,'');
  assert.equal(h.alerts.at(-1),'백업을 복원했습니다.');
};
// 정상 기기는 그달에 수집한 시세 파일을 이미 받아 두었다. 수집 시각은 기기 시각보다 앞서고 같은 KST 달이다.
const pnlR1Collected=at=>{
  const collected=new Date(Date.parse(at)-3*36e5).toISOString(),month=t=>new Date(Date.parse(t)+9*36e5).toISOString().slice(0,7);
  assert.equal(month(collected),month(at));
  return collected;
};
async function pnlR1Seed(h,at=pnlR1After){
  pnlR1Clock(h,at);
  await runTrade(h,`Object.assign(state.futures,{positions:[{month:"202701",contracts:3,settlementPrice:1010}],baselinePnl:33000,
      marginRateRecord:[5,"2027-01-04T00:00:00.000Z"]});state.futures.monthPnlCheck={month:"2026-12",raw:futuresPnlRaw(state.futures)};save();
      priceData={...priceData,updatedAt:"${pnlR1Collected(at)}"};`);
}
function pnlR1Prices(h,server,getQuotes){
  h.ctx.priceCollectionLate=()=>false;
  h.ctx.fetch=(url,options)=>url.endsWith('/contents/etf-planner-prices.json')?
    Promise.resolve(new Response(JSON.stringify(getQuotes()),{status:200})):server.fetch(url,options);
}
const pnlR1Check=(h)=>runTrade(h,'futuresMarginContribution(state.futures,priceData)');
const pnlR1Start='2027-01';

test('R1 새 기기 정상 백업은 월초 원값·예비 정산가를 보존하되 백업 확인 값으로 합계를 열지 않는다',async()=>{
  const a=makePlanHarness({realStorage:true}),fresh=makePlanHarness({realStorage:true}),direct=makePlanHarness({realStorage:true});
  await pnlR1Seed(a);
  await runTrade(a,'state.futures.baselinePnl=35000;save(undefined,"futures");');
  a.ctx.quotes=pnlR1Quotes();
  await runTrade(a,'setFuturesPnlManual(state.futures,quotes,"202701",1020)&&save();');
  const backup=readPair(a)[0],saved=backup.futures.monthPnlStarts[pnlR1Start];
  assert.equal(saved.settlements['202701'],1020);
  pnlR1Clock(fresh,pnlR1After);
  await pnlR1Restore(fresh,{...backup,exportedAt:pnlR1After});
  assert.equal(saved.confirmed,true);
  const {confirmed,...backupStart}=saved;
  assert.deepEqual(readPair(fresh)[0].futures.monthPnlStarts[pnlR1Start],backupStart);
  assert.equal(readPair(fresh)[0].futures.monthPnlCheck,undefined);
  fresh.ctx.quotes=pnlR1Quotes(pnlR1Official);runTrade(fresh,'priceData=quotes;');
  assert.equal(pnlR1Check(fresh).reason,'이번 달 기준 없음','공식 가격이 있어도 복원만으로 현재 보유를 승인하지 않음');
  const server=gitRecords([backup,readPair(a)[1]]);
  for(const h of [fresh,direct]){
    pnlR1Clock(h,pnlR1After);connectRecords(h,server,null);pnlR1Prices(h,server,()=>pnlR1Quotes(pnlR1Official));
    const syncing=h.ctx.syncNow();
    if(h===fresh){
      await eventually(()=>h.nodes.conflictDialog.open);
      h.nodes.keepRemote.onclick();
    }
    await syncing;
    assert.equal(pnlR1Check(h).profit,62000,'가짜 저장소의 정상 기준과 확인값을 받으면 합계가 열린다');
    assert.deepEqual(readPair(h)[0].futures.monthPnlStarts[pnlR1Start],saved);
  }
});

test('R1 현재 보유가 맞아도 새 백업의 다른 월초 원값·수동값을 확인한 것으로 취급하지 않는다',async()=>{
  for(const sameRaw of [true,false]){
    const h=makePlanHarness({realStorage:true});await pnlR1Seed(h);
    const backup=readPair(h)[0],raw=backup.futures.monthPnlCheck.raw;
    backup.futures.monthPnlStarts={'2027-01':{at:pnlR1Before,raw:sameRaw?raw:{...raw,baselinePnl:30000},
      ...(sameRaw?{settlements:{'202701':900}}:{})}};
    await pnlR1Restore(h,backup);
    assert.deepEqual(readPair(h)[0].futures.monthPnlStarts,backup.futures.monthPnlStarts);
    assert.deepEqual(readPair(h)[0].futures.monthPnlCheck,backup.futures.monthPnlCheck,
      '그대로인 보유의 기기 확인값만 유지하고 가져온 기준을 확정하지 않음');
    h.ctx.quotes=pnlR1Quotes(pnlR1Official);runTrade(h,'priceData=quotes;');
    assert.equal(pnlR1Check(h).reason,'이번 달 기준 없음');
  }
});

test('R1 복원 뒤 최초 동기화는 확인된 원격 시작점·명시 삭제를 옛 파일의 빠른 시각이나 수동값으로 바꾸지 않는다',async()=>{
  for(const sameRaw of [true,false]){
    const remote=makePlanHarness({realStorage:true}),restored=makePlanHarness({realStorage:true});
    await pnlR1Seed(remote);
    await runTrade(remote,'state.futures.baselinePnl=35000;save(undefined,"futures");');
    const original=readPair(remote),backup=structuredClone(original[0]),start=backup.futures.monthPnlStarts['2027-01'];
    start.at=pnlR1Before;if(!sameRaw)start.raw.baselinePnl=14000;
    start.settlements={'202701':900};
    pnlR1Clock(restored,pnlR1After);
    await pnlR1Restore(restored,backup);
    const server=gitRecords(original);
    connectRecords(restored,server,null);pnlR1Prices(restored,server,()=>pnlR1Quotes());
    const syncing=restored.ctx.syncNow();
    await eventually(()=>restored.nodes.conflictDialog.open);
    restored.nodes.keepRemote.onclick();await syncing;
    const result=server.record(recordsFiles[0]).futures.monthPnlStarts['2027-01'];
    const canonical=original[0].futures.monthPnlStarts['2027-01'];
    assert.deepEqual(result.raw,canonical.raw);
    assert.equal(result.at,canonical.at);
    assert.equal(result.settlements,undefined);
    assert.equal(pnlR1Check(restored).reason,'월초 정산가 대기');
  }
});

test('R1 실제 저장·두 기기·옛 복사본·가짜 게시: 다른 시각의 예비값 보존, 명시 삭제와 공식값 우선',async()=>{
  const a=makePlanHarness({realStorage:true}),b=makePlanHarness({realStorage:true}),old=makePlanHarness({realStorage:true});
  for(const h of [a,b,old])await pnlR1Seed(h,h===a?pnlR1Before:pnlR1After);
  const before=readPair(a),server=gitRecords(before);
  let quote=pnlR1Quotes();
  for(const h of [a,b]){
    // A는 13:00에 장중 수집본(09:20)을, B는 17:00에 장 마감 뒤 수집본을 받는다.
    connectRecords(h,server,before);pnlR1Prices(h,server,()=>h===a?{...quote,updatedAt:"2027-01-04T00:20:00.000Z"}:quote);
    await h.ctx.readPrices();
  }
  await runTrade(a,'state.futures.baselinePnl=35000;save(undefined,"futures");');
  await runTrade(b,'setFuturesPnlManual(state.futures,priceData,"202701",1020)&&save();');
  assert.equal(readPair(b)[0].futures.monthPnlStarts[pnlR1Start].at,pnlR1After);
  await a.ctx.syncNow();await b.ctx.syncNow();
  const published=[server.record(recordsFiles[0]),server.record(recordsFiles[1])];
  const merged=published[0].futures.monthPnlStarts[pnlR1Start];
  assert.equal(merged.at,pnlR1Before);
  assert.deepEqual(merged.settlements,{'202701':1020});
  assert.deepEqual(readPair(b)[0].futures.monthPnlStarts[pnlR1Start],merged);
  assert.equal(pnlR1Check(b).profit,92000);
  await runTrade(old,`state=JSON.parse(${JSON.stringify(JSON.stringify(published[0]))});state.futures.monthPnlStarts["2027-01"].at="${pnlR1After}";save();`);
  connectRecords(old,server,published);pnlR1Prices(old,server,()=>quote);await old.ctx.readPrices();
  await runTrade(old,'state.futures.note="늦은 기기의 메모";save();');
  await runTrade(b,'setFuturesPnlManual(state.futures,priceData,"202701",null)&&save();');
  assert.equal(readPair(b)[0].futures.monthPnlStarts[pnlR1Start].settlements,undefined);
  await b.ctx.syncNow();await old.ctx.syncNow();
  const after=server.record(recordsFiles[0]).futures;
  assert.equal(after.note,'늦은 기기의 메모');
  assert.equal(after.monthPnlStarts[pnlR1Start].settlements,undefined);
  assert.equal(pnlR1Check(old).reason,'월초 정산가 대기');
  quote=pnlR1Quotes(pnlR1Official);
  await old.ctx.readPrices();
  assert.equal(pnlR1Check(old).profit,62000);
  assert.equal(server.record(recordsFiles[0]).futures.monthPnlStarts[pnlR1Start].settlements,undefined);
});

test('R1 복원에서 월별 로컬 원값은 보존하고, 기존 원값이 없는 지난달만 빈자리를 채운다',async()=>{
  const h=makePlanHarness({realStorage:true});await pnlR1Seed(h);
  await runTrade(h,'state.futures.baselinePnl=35000;save(undefined,"futures");');
  const backup=readPair(h)[0],local=structuredClone(backup);
  const jan=local.futures.monthPnlStarts['2027-01'],r=jan.raw;
  await runTrade(h,`state.futures.monthPnlStarts["2026-10"]={at:"2026-10-02T09:00:00.000Z",raw:${JSON.stringify(r)}};save();`);
  backup.futures.monthPnlStarts={
    '2026-11':{at:'2026-11-02T09:00:00.000Z',raw:r},
    '2026-12':{at:'2026-12-02T09:00:00.000Z',raw:r},
    '2027-01':{...jan,settlements:{'202701':1000}},
  };
  await pnlR1Restore(h,backup);
  const f=readPair(h)[0].futures;
  assert.deepEqual(Object.keys(f.monthPnlStarts).sort(),['2026-10','2026-12','2027-01']);
  assert.deepEqual(f.monthPnlStarts['2027-01'],jan);
  assert.deepEqual(f.monthPnlCheck,local.futures.monthPnlCheck);
});

test('R1 같은 월초 원값의 수동 정산가만 양방향 합치고 원값 순서·시각은 수동값 동등성에 영향 없다',async()=>{
  const h=makePlanHarness({realStorage:true});await pnlR1Seed(h);
  const f=readPair(h)[0].futures;
  f.positions.push({month:'202702',contracts:1,settlementPrice:1040});
  const lots=[{month:'202701',contracts:3,price:1010},{month:'202702',contracts:1,price:1040}];
  const raw={baselinePnl:f.baselinePnl,lots};
  f.monthPnlCheck.raw=raw;
  const side=(at,r,settlements)=>({...f,monthPnlStarts:{'2027-01':{at,raw:r,confirmed:true,...(settlements?{settlements}:{})}}});
  const prior=side(pnlR1After,raw,{'202701':1020,'202702':1042}),
    local=side(pnlR1Before,{...raw,lots:[...lots].reverse()},{'202702':1042}),
    remote=side(pnlR1After,raw,{'202701':1020,'202702':1044});
  const merge=(l,r,b)=>{h.ctx.mergeFixture={l,r,b};return runTrade(h,'futuresPnlMerge(mergeFixture.l,mergeFixture.l,mergeFixture.r,mergeFixture.b,false).monthPnlStarts["2027-01"]');};
  for(const [a,b] of [[local,remote],[remote,local]]){
    const result=merge(a,b,prior);
    assert.equal(result.at,b.monthPnlStarts['2027-01'].at,'원값이 같으면 원격의 게시 시각을 유지');
    assert.deepEqual(plain(result.settlements),{'202702':1044},'시각이 다른 기기의 삭제와 상대 수정이 모두 남는다');
  }
  const wrong=side(pnlR1Before,{...raw,baselinePnl:12345},{'202701':900});
  assert.deepEqual(plain(merge(wrong,remote,prior).settlements),{'202701':1020,'202702':1044});
  assert.deepEqual(plain(merge(f,remote,prior).settlements),{'202701':1020,'202702':1044},'시작점 자체가 없는 기기는 삭제하지 않음');
});

test('R1 새 기기 복원 뒤 정상 원격의 미편집 월초 계산을 백업 원값으로 막지 않는다',async()=>{
  for(const sameRaw of [false,true]){
    const r=makePlanHarness({realStorage:true}),h=makePlanHarness({realStorage:true});await pnlR1Seed(r);
    const original=readPair(r),backup=structuredClone(original[0]),raw=backup.futures.monthPnlCheck.raw;
    const historical=Object.fromEntries(['2026-10','2026-11','2026-12'].map(month=>[month,{at:month+'-09T04:00:00.000Z',raw}]));
    original[0].futures.monthPnlStarts=historical;
    backup.futures.monthPnlStarts={'2027-01':{at:pnlR1Before,raw:sameRaw?raw:{...raw,baselinePnl:8000},settlements:{'202701':900}}};
    pnlR1Clock(h,pnlR1After);await pnlR1Restore(h,backup);
    assert.deepEqual(readPair(h)[0].futures.monthPnlStarts,backup.futures.monthPnlStarts);
    const server=gitRecords(original);
    connectRecords(h,server,null);pnlR1Prices(h,server,()=>pnlR1Quotes(pnlR1Official));
    const syncing=h.ctx.syncNow();await eventually(()=>h.nodes.conflictDialog.open);
    h.nodes.keepRemote.onclick();await syncing;
    assert.equal(pnlR1Check(h).profit,60000);
    assert.deepEqual(readPair(h)[0].futures.monthPnlStarts,historical);
    assert.deepEqual(server.record(recordsFiles[0]).futures.monthPnlStarts,historical);
  }
});

test('R2 미확인 백업 게시가 공통 기준이 돼도 정상 원값·확인값·손익과 과다 게시 회귀를 막는다',async()=>{
  for(const direction of ['정상 원격 받기','정상 로컬 올리기','같은 원값의 미확인 예비가']){
    const fromBackup=direction==='같은 원값의 미확인 예비가'?33000:10000;
    const a=makePlanHarness({realStorage:true}),b=makePlanHarness({realStorage:true}),old=makePlanHarness({realStorage:true});
    for(const h of [a,b,old])await pnlR1Seed(h);
    const initial=readPair(a),server=gitRecords(initial);
    for(const h of [a,b]){
      connectRecords(h,server,initial);
      pnlR1Prices(h,server,()=>pnlR1Quotes(pnlR1Official));
    }
    const backup=structuredClone(initial[0]),raw=backup.futures.monthPnlCheck.raw;
    backup.futures.baselinePnl=35000;
    backup.futures.monthPnlStarts={'2027-01':{at:pnlR1Before,raw:{...raw,baselinePnl:fromBackup},settlements:{'202701':900}}};
    delete backup.futures.monthPnlCheck;
    await pnlR1Restore(b,backup);
    await b.ctx.syncNow();
    const stale=[server.record(recordsFiles[0]),server.record(recordsFiles[1])];
    assert.equal(stale[0].futures.monthPnlStarts['2027-01'].raw.baselinePnl,fromBackup);
    assert.equal(stale[0].futures.monthPnlCheck,undefined);
    assert.equal(pnlR1Check(b).reason,'이번 달 기준 없음');
    assert.equal(runTrade(b,`recordsSync.base({repo:"${recordsRepo}"},"planner").futures.monthPnlStarts["2027-01"].raw.baselinePnl`),fromBackup);
    // 옛 탭은 미확인 게시 상태를 열어 둔다. 정상 기기가 올린 뒤 메모만 저장한다.
    old.ctx.fixture=structuredClone(stale[0]);await runTrade(old,'state=fixture;save();');
    connectRecords(old,server,stale);pnlR1Prices(old,server,()=>pnlR1Quotes(pnlR1Official));
    await a.ctx.readPrices(); // 연결한 저장소의 이번 달 시세를 받은 뒤 보유를 바꾼다.
    await runTrade(a,'state.futures.baselinePnl=35000;save(undefined,"futures");');
    const confirmed=readPair(a)[0];
    assert.equal(confirmed.futures.monthPnlStarts['2027-01'].raw.baselinePnl,33000);
    if(direction==='정상 로컬 올리기'){
      // 공통 기준을 미확인 게시로 바꾼 뒤 원격의 무관한 필드 수정까지 있게 한다.
      a.storage.setItem('etf-planner-sync-base:'+recordsRepo,JSON.stringify(stale[0]));
      runTrade(a,'loadConfig()');
      const remark=structuredClone(stale[0]);remark.futures.targetPrice=1501;
      server.change({[recordsFiles[0]]:remark});
    }
    await a.ctx.syncNow();
    assert.equal(pnlR1Check(a).profit,62000,'정상 원값으로 게시');
    assert.equal(server.record(recordsFiles[0]).futures.monthPnlStarts['2027-01'].raw.baselinePnl,33000);
    const commits=server.published.length;
    await b.ctx.syncNow();await b.ctx.syncNow();
    assert.equal(pnlR1Check(b).profit,62000,'아무것도 수정하지 않은 B 재동기화 후에도 손익 정상');
    assert.equal(server.published.length,commits,'정상 게시를 되돌리는 새 ref 갱신 없음');
    assert.deepEqual(readPair(b)[0].futures.monthPnlStarts,confirmed.futures.monthPnlStarts);
    await runTrade(old,'state.futures.note="오래 열어 둔 화면의 메모";save();');
    await old.ctx.syncNow();await b.ctx.syncNow();
    const published=server.record(recordsFiles[0]).futures;
    assert.equal(published.note,'오래 열어 둔 화면의 메모');
    assert.deepEqual(published.monthPnlStarts,confirmed.futures.monthPnlStarts);
    assert.deepEqual(published.monthPnlCheck,confirmed.futures.monthPnlCheck);
    assert.equal(pnlR1Check(b).profit,62000);
    assert.equal(pnlR1Check(old).profit,62000);
  }
});

test('R2 신뢰된 공통 시작점은 다른 원값의 더 빠른 기기 시각보다 우선',async()=>{
  const h=makePlanHarness({realStorage:true});await pnlR1Seed(h);
  const seed=readPair(h)[0].futures,raw=seed.monthPnlCheck.raw;
  const withStart=(at,value,price)=>({...seed,monthPnlStarts:{'2027-01':{at,raw:{...raw,baselinePnl:value},confirmed:true,settlements:{'202701':price}}}});
  const base=withStart(pnlR1After,33000,1020),different=withStart(pnlR1Before,10000,900);
  const same=structuredClone(base);delete same.monthPnlStarts['2027-01'].settlements;
  for(const [l,r] of [[same,different],[different,same]]){
    h.ctx.fixture={l,r,base};
    const out=runTrade(h,'futuresPnlMerge(fixture.l,fixture.l,fixture.r,fixture.base,true)');
    assert.deepEqual(plain(out.monthPnlStarts),same.monthPnlStarts);
    assert.deepEqual(plain(out.monthPnlCheck),base.monthPnlCheck);
  }
});

test('R2 공유된 미확인 원값·예비가만 있는 기록이 신뢰된 미편집 월초를 닫지 않는다',async()=>{
  for(const baselinePnl of [10000,33000]){
    const h=makePlanHarness({realStorage:true});await pnlR1Seed(h);
    const initial=readPair(h),confirmed=initial[0].futures,raw=confirmed.monthPnlCheck.raw;
    const unknown=structuredClone(initial[0]);
    unknown.futures.monthPnlStarts={'2027-01':{at:pnlR1Before,raw:{...raw,baselinePnl},settlements:{'202701':900}}};
    delete unknown.futures.monthPnlCheck;
    const server=gitRecords([unknown,initial[1]]);
    // 온전한 현재 보유 확인 값을 유지한 기기가, 다른 기기의 미확인 공통값을 뒤늦게 받는다.
    connectRecords(h,server,[unknown,initial[1]]);
    server.change({[recordsFiles[0]]:{...unknown,futures:{...unknown.futures,note:'다른 기기 메모'}}});
    pnlR1Prices(h,server,()=>pnlR1Quotes(pnlR1Official));
    await h.ctx.syncNow();
    assert.equal(pnlR1Check(h).profit,60000);
    const after=server.record(recordsFiles[0]).futures;
    assert.equal(after.monthPnlStarts,undefined);
    assert.deepEqual(after.monthPnlCheck,confirmed.monthPnlCheck);
    assert.equal(after.note,'다른 기기 메모');
  }
});

test('R2 같은 원값에서 늦은 미확인 예비가는 확인된 시작점과 미편집 월초 계산 모두를 막지 않는다',async()=>{
  for(const explicit of [false,true]){
    const h=makePlanHarness({realStorage:true});await pnlR1Seed(h);
    const original=readPair(h),f=original[0].futures,raw=f.monthPnlCheck.raw;
    const anchor={at:pnlR1Before,raw};
    if(explicit)f.monthPnlStarts={'2027-01':{...anchor,confirmed:true}};
    const common=structuredClone(original[0]);delete common.futures.monthPnlCheck;
    common.futures.monthPnlStarts={'2027-01':anchor};
    const stale=structuredClone(common);
    stale.futures.monthPnlStarts['2027-01'].at=pnlR1After;
    stale.futures.monthPnlStarts['2027-01'].settlements={'202701':900};
    // 확인되지 않은 다른 시작점이 실제 백업에서 들어온 기기.
    const other=makePlanHarness({realStorage:true});pnlR1Clock(other,pnlR1After);
    await pnlR1Restore(other,stale);
    const server=gitRecords(original);
    connectRecords(other,server,[common,original[1]]);pnlR1Prices(other,server,()=>pnlR1Quotes(pnlR1Official));
    await other.ctx.syncNow();
    assert.equal(pnlR1Check(other).profit,60000);
    const result=server.record(recordsFiles[0]).futures;
    assert.deepEqual(result.monthPnlCheck,f.monthPnlCheck);
    assert.deepEqual(result.monthPnlStarts,f.monthPnlStarts);
  }
});

test('R3 보유가 같은 복원 기기의 메모 저장은 새 차단을 만들지 않고 확인된 원격 손익을 받는다',async()=>{
  const verified=makePlanHarness({realStorage:true}),restored=makePlanHarness({realStorage:true});
  await pnlR1Seed(verified);
  await runTrade(verified,'state.futures.baselinePnl=35000;save(undefined,"futures");');
  pnlR1Clock(restored,pnlR1After);
  const published=readPair(verified),common=structuredClone(published);
  delete common[0].futures.monthPnlCheck;
  await pnlR1Restore(restored,published[0]);
  restored.ctx.quotes=pnlR1Quotes(pnlR1Official);
  runTrade(restored,'priceData=quotes;');
  assert.equal(pnlR1Check(restored).reason,'이번 달 기준 없음');
  await runTrade(restored,'state.futures.note="보유 수정 없는 메모";save(undefined,"futures");');
  const recorded=readPair(restored)[0].futures;
  assert.equal(recorded.note,'보유 수정 없는 메모');
  assert.notEqual(recorded.monthPnlCheck?.blocked,true,'변경하지 않은 보유는 실제 변경 차단을 만들지 않음');
  assert.equal(pnlR1Check(restored).reason,'이번 달 기준 없음','메모만으로 합계를 열지 않음');
  const server=gitRecords(published);
  connectRecords(restored,server,common);pnlR1Prices(restored,server,()=>pnlR1Quotes(pnlR1Official));
  await restored.ctx.syncNow();
  const final=server.record(recordsFiles[0]).futures;
  assert.equal(final.note,'보유 수정 없는 메모');
  assert.deepEqual(final.monthPnlCheck,published[0].futures.monthPnlCheck);
  assert.deepEqual(final.monthPnlStarts,published[0].futures.monthPnlStarts);
  assert.equal(pnlR1Check(restored).profit,62000);
});

test('R3 이미 저장된 단독 차단은 같은 최종 보유를 확인한 기기의 당월 기준을 가리지 않는다',async t=>{
  for(const direction of ['정상 원격 받기','정상 로컬 올리기'])await t.test(direction,async()=>{
    const verified=makePlanHarness({realStorage:true}),blocked=makePlanHarness({realStorage:true});
    await pnlR1Seed(verified);
    await runTrade(verified,'state.futures.baselinePnl=35000;save(undefined,"futures");');
    const good=readPair(verified),common=structuredClone(good),bad=structuredClone(good);
    delete common[0].futures.monthPnlCheck;
    bad[0].futures.monthPnlCheck.blocked=true;
    bad[0].futures.note='옛 차단 기기의 메모';
    pnlR1Clock(blocked,pnlR1After);blocked.ctx.oldDoc=bad[0];await runTrade(blocked,'state=oldDoc;save();');
    blocked.ctx.quotes=pnlR1Quotes(pnlR1Official);runTrade(blocked,'priceData=quotes;');
    assert.equal(pnlR1Check(blocked).reason,'이번 달 기준 없음');
    const [writer,remote]=direction==='정상 원격 받기'?[blocked,good]:[verified,bad];
    const server=gitRecords(remote);
    connectRecords(writer,server,common);pnlR1Prices(writer,server,()=>pnlR1Quotes(pnlR1Official));
    await writer.ctx.syncNow();await writer.ctx.syncNow();
    const final=server.record(recordsFiles[0]).futures;
    assert.equal(final.note,'옛 차단 기기의 메모');
    assert.deepEqual(final.monthPnlCheck,good[0].futures.monthPnlCheck);
    assert.deepEqual(final.monthPnlStarts,good[0].futures.monthPnlStarts);
    assert.equal(pnlR1Check(writer).profit,62000);
  });
});

test('R3 보유 원값이 실제 바뀌고 같은 보유를 확인한 기기가 없으면 합계를 계속 닫는다',async()=>{
  const verified=makePlanHarness({realStorage:true}),changed=makePlanHarness({realStorage:true});
  await pnlR1Seed(verified);
  await runTrade(verified,'state.futures.baselinePnl=35000;save(undefined,"futures");');
  pnlR1Clock(changed,pnlR1After);
  const good=readPair(verified),common=structuredClone(good);
  await pnlR1Restore(changed,good[0]);
  await runTrade(changed,'state.futures.baselinePnl=45000;save(undefined,"futures");');
  const local=readPair(changed)[0].futures;
  assert.equal(local.monthPnlCheck?.blocked,true);
  assert.equal(local.monthPnlCheck.raw.baselinePnl,45000);
  const server=gitRecords(good);
  connectRecords(changed,server,common);pnlR1Prices(changed,server,()=>pnlR1Quotes(pnlR1Official));
  await changed.ctx.syncNow();
  const final=server.record(recordsFiles[0]).futures;
  assert.equal(final.baselinePnl,45000);
  assert.equal(final.monthPnlCheck?.blocked,true,'다른 보유 원값의 정상 증거는 넘어오지 않음');
  assert.equal(final.monthPnlCheck.raw.baselinePnl,45000);
  assert.equal(pnlR1Check(changed).reason,'이번 달 기준 없음');
});

test('R3 옛 탭이 현재 확인을 무효화해도 확정 월초와 수동값을 더 이른 JSON 복원보다 우선한다',async t=>{
  for(const direction of ['정상 원격 받기','정상 로컬 올리기'])await t.test(direction,async()=>{
    const a=makePlanHarness({realStorage:true}),b=makePlanHarness({realStorage:true}),old=makePlanHarness({realStorage:true});
    await pnlR1Seed(a);pnlR1Clock(b,pnlR1After);pnlR1Clock(old,pnlR1After);
    const initial=readPair(a),server=gitRecords(initial);
    for(const h of [a,b]){
      connectRecords(h,server,initial);pnlR1Prices(h,server,()=>pnlR1Quotes(pnlR1Official));
    }
    await a.ctx.readPrices(); // 연결한 저장소의 이번 달 시세를 받은 뒤 보유를 바꾼다.
    await runTrade(a,'state.futures.baselinePnl=35000;save(undefined,"futures");');
    a.ctx.manualQuotes=pnlR1Quotes();
    await runTrade(a,'setFuturesPnlManual(state.futures,manualQuotes,"202701",1020)&&save();');
    await a.ctx.syncNow();
    assert.equal(pnlR1Check(a).profit,62000);
    const canonical=readPair(a);
    const point=canonical[0].futures.monthPnlStarts[pnlR1Start];
    assert.equal(point.confirmed,true);assert.deepEqual(point.settlements,{'202701':1020});
    // 옛 탭의 원값 저장은 새 앱의 캡처를 실행하지 않고 미지의 필드는 그대로 둔다.
    old.ctx.oldDoc=structuredClone(canonical[0]);
    await runTrade(old,'state=oldDoc;state.futures.baselinePnl=37000;save();');
    const edited=readPair(old)[0];
    assert.deepEqual(edited.futures.monthPnlStarts[pnlR1Start],point);
    assert.equal(edited.futures.monthPnlCheck.raw.baselinePnl,35000);
    server.change({[recordsFiles[0]]:edited});
    await a.ctx.syncNow();assert.equal(pnlR1Check(a).reason,'이번 달 기준 없음');
    const restored=structuredClone(edited);
    restored.futures.monthPnlStarts[pnlR1Start]={...point,at:pnlR1Before,
      raw:{...point.raw,baselinePnl:10000},settlements:{'202701':901}};
    await pnlR1Restore(b,restored);
    assert.equal(readPair(b)[0].futures.monthPnlStarts[pnlR1Start].confirmed,undefined);
    if(direction==='정상 로컬 올리기'){
      const fakeShared=readPair(b)[0];
      server.change({[recordsFiles[0]]:fakeShared});
      a.storage.setItem('etf-planner-sync-base:'+recordsRepo,JSON.stringify(fakeShared));
      runTrade(a,'loadConfig()');
      await a.ctx.syncNow();
    }
    await b.ctx.syncNow();await a.ctx.syncNow();await b.ctx.syncNow();
    const final=server.record(recordsFiles[0]).futures;
    assert.equal(final.baselinePnl,37000);
    assert.deepEqual(final.monthPnlStarts[pnlR1Start],point);
    assert.equal(final.monthPnlCheck,undefined);
    for(const h of [a,b]){
      assert.deepEqual(readPair(h)[0].futures.monthPnlStarts[pnlR1Start],point);
      assert.equal(pnlR1Check(h).reason,'이번 달 기준 없음');
    }
  });
});

test('R3 표식 없는 월초는 보관해도 현재 확인값만으로 확정하거나 수동 입력으로 승격하지 않는다',async()=>{
  const h=makePlanHarness({realStorage:true});await pnlR1Seed(h);
  await runTrade(h,'state.futures.baselinePnl=35000;save(undefined,"futures");');
  const doc=readPair(h)[0],rawStart=doc.futures.monthPnlStarts[pnlR1Start];
  delete rawStart.confirmed;
  h.ctx.oldDoc=doc;h.ctx.quotes=pnlR1Quotes();
  await runTrade(h,'state=oldDoc;save();priceData=quotes;');
  assert.equal(pnlR1Check(h).reason,'이번 달 기준 없음');
  assert.equal(runTrade(h,'setFuturesPnlManual(state.futures,priceData,"202701",1020)'),false);
  await runTrade(h,'state.futures.baselinePnl=36000;save(undefined,"futures");');
  assert.deepEqual(readPair(h)[0].futures.monthPnlStarts[pnlR1Start],rawStart);
  const before=readPair(h),server=gitRecords(before);
  connectRecords(h,server,before);pnlR1Prices(h,server,()=>pnlR1Quotes(pnlR1Official));
  await h.ctx.syncNow();
  assert.deepEqual(server.record(recordsFiles[0]).futures.monthPnlStarts[pnlR1Start],rawStart);
  assert.equal(pnlR1Check(h).reason,'이번 달 기준 없음');
});

test('R4 전월 확인과 확정 월초가 당월의 복원 후 원위치 차단보다 우선한다',async t=>{
  for(const direction of ['정상 원격 받기','정상 로컬 올리기'])await t.test(direction,async()=>{
    const a=makePlanHarness({realStorage:true}),b=makePlanHarness({realStorage:true});
    await pnlR1Seed(a);
    pnlR1Clock(b,pnlR1After);
    const initial=readPair(a);
    a.ctx.manualQuotes=pnlR1Quotes();
    assert.equal(await runTrade(a,'setFuturesPnlManual(state.futures,manualQuotes,"202701",1020)&&save();'),true);
    const verified=readPair(a),point=verified[0].futures.monthPnlStarts[pnlR1Start],priorCheck=verified[0].futures.monthPnlCheck;
    assert.equal(point.confirmed,true);
    assert.equal(priorCheck.month,'2026-12');
    a.ctx.official=pnlR1Quotes(pnlR1Official);runTrade(a,'priceData=official;');
    assert.equal(pnlR1Check(a).profit,60000);
    await pnlR1Restore(b,verified[0]);
    assert.equal(readPair(b)[0].futures.monthPnlStarts[pnlR1Start].confirmed,undefined);
    for(const v of [45000,33000]){
      await runTrade(b,`state.futures.baselinePnl=${v};save(undefined,"futures");`);
      assert.equal(readPair(b)[0].futures.monthPnlCheck.blocked,true);
    }
    const restored=readPair(b);
    assert.equal(restored[0].futures.monthPnlCheck.month,'2027-01');
    assert.deepEqual(restored[0].futures.monthPnlCheck.raw,priorCheck.raw);
    b.ctx.official=pnlR1Quotes(pnlR1Official);runTrade(b,'priceData=official;');
    assert.equal(pnlR1Check(b).reason,'이번 달 기준 없음');
    const first=direction==='정상 원격 받기'?b:a;
    const server=gitRecords(first===a?restored:verified);
    for(const h of [a,b]){
      connectRecords(h,server,initial);
      pnlR1Prices(h,server,()=>pnlR1Quotes(pnlR1Official));
    }
    await first.ctx.syncNow();
    assert.equal(pnlR1Check(first).profit,60000,'당월에 유효한 전월 확인이 당월 차단값을 이김');
    const peer=first===a?b:a;
    await peer.ctx.syncNow();await first.ctx.syncNow();await peer.ctx.syncNow();
    for(const f of [server.record(recordsFiles[0]).futures,readPair(a)[0].futures,readPair(b)[0].futures]){
      assert.deepEqual(f.monthPnlStarts[pnlR1Start],point);
      assert.deepEqual(f.monthPnlCheck,priorCheck,'병합은 확인 시각이나 형식을 새로 만들지 않음');
    }
    assert.equal(pnlR1Check(peer).profit,60000);
  });
});

test('R4 당월 기준을 열지 못하는 확인값은 정상 확인값보다 우선하지 않는다',async()=>{
  const h=makePlanHarness({realStorage:true});await pnlR1Seed(h);
  const f=readPair(h)[0].futures,check=f.monthPnlCheck;
  const results=[
    [{...check,month:'2027-02'},false,'미래 확인값'],
    [{...check,month:'2027-01'},false,'확정 시작점 없이 같은 달에 남긴 확인값'],
    [{...check,month:'2027-01',blocked:true},true,'당월 차단값'],
  ];
  for(const [invalid,explicit,label] of results){
    const starts=explicit?{'2027-01':{at:pnlR1Before,raw:check.raw,confirmed:true}}:undefined;
    const left={...f,monthPnlStarts:starts};
    const right={...left,monthPnlCheck:invalid};
    h.ctx.fixture={left,right,quotes:pnlR1Quotes(pnlR1Official)};
    for(const sides of ['fixture.left,fixture.right','fixture.right,fixture.left']){
      const merged=runTrade(h,`futuresPnlMerge(fixture.left,${sides},fixture.left,false)`);
      assert.deepEqual(plain(merged.monthPnlCheck),check,label);
      h.ctx.result=merged;
      assert.equal(runTrade(h,'futuresMarginContribution(result,fixture.quotes).profit'),60000,label);
    }
  }
});

test('첫 달인 2026-12에는 11월 확인이 있어도 실제 보유 저장이 월초를 확정하지 않는다',async()=>{
  const h=makePlanHarness({realStorage:true});await pnlR1Seed(h,'2026-12-11T04:00:00.000Z');
  await runTrade(h,'state.futures.monthPnlCheck.month="2026-11";save();');
  assert.equal(readPair(h)[0].futures.monthPnlCheck.month,'2026-11');
  await runTrade(h,'state.futures.baselinePnl=35000;save(undefined,"futures");');
  const saved=readPair(h)[0].futures;
  assert.equal(saved.baselinePnl,35000);
  assert.equal(saved.monthPnlCheck.month,'2026-12');
  assert.equal(saved.monthPnlCheck.blocked,undefined,'11월 확인은 실제 원값과 맞았음');
  assert.equal(saved.monthPnlStarts?.['2026-12'],undefined);
  assert.equal(runTrade(h,'futuresPnlAtStart(state.futures,null,Date.now()).reason'),'이번 달 기준 없음');
});

test('KST 자정 앞뒤로 갈린 두 기기의 실제 복원·저장은 미래의 차단 확인을 당월에 게시하지 않는다',async t=>{
  for(const direction of ['정상 원격 받기','정상 로컬 올리기'])await t.test(direction,async()=>{
    const jan=makePlanHarness({realStorage:true}),fast=makePlanHarness({realStorage:true}),source=makePlanHarness({realStorage:true});
    const janAt='2027-01-31T14:58:00.000Z',febAt='2027-01-31T15:03:00.000Z';
    await pnlR1Seed(source,janAt);
    const fixture=readPair(source);
    fixture[0].futures.positions[0].month='202702';
    delete fixture[0].futures.monthPnlCheck;
    // 수집 시각은 실제 시각의 하한이다. 실제는 1월 말이므로 1월 31일(일) 21:40 수집본이다.
    const prices={updatedAt:'2027-01-31T12:40:00.000Z',stocks:{},futures:{'202702':{kind:'달러선물',asOf:'2027-01-29',close:1023,ma:{}}},
      usdFuturesCalendar:{days:{'2027-01-29':true,'2027-02-01':true}},
      usdFuturesSettlements:{'2027-01-29':{'202702':1021}}};
    for(const h of [jan,fast]){
      pnlR1Clock(h,h===jan?janAt:febAt);
      await pnlR1Restore(h,fixture[0]);
      assert.equal(readPair(h)[0].futures.monthPnlCheck,undefined);
      await runTrade(h,'state.futures.baselinePnl=35000;save(undefined,"futures");');
    }
    assert.equal(readPair(jan)[0].futures.monthPnlCheck.month,'2027-01');
    assert.equal(readPair(jan)[0].futures.monthPnlCheck.blocked,true);
    assert.equal(readPair(fast)[0].futures.monthPnlCheck.month,'2027-02','주입한 미래 필드가 아니라 빠른 기기의 실제 저장으로 생김');
    assert.equal(readPair(fast)[0].futures.monthPnlCheck.blocked,true);
    const janProof=readPair(jan)[0].futures.monthPnlCheck,fastProof=readPair(fast)[0].futures.monthPnlCheck;
    assert.deepEqual(janProof.raw,fastProof.raw);
    const writer=direction==='정상 원격 받기'?fast:jan;
    // 기기 시각을 바로잡은 뒤 두 방향 모두 실제 1월에 병합한다.
    pnlR1Clock(fast,janAt);
    const server=gitRecords(writer===jan?readPair(fast):readPair(jan));
    for(const h of [jan,fast]){
      connectRecords(h,server,fixture);
      pnlR1Prices(h,server,()=>prices);
    }
    await writer.ctx.syncNow();
    const peer=writer===jan?fast:jan;
    await peer.ctx.syncNow();await writer.ctx.syncNow();
    for(const h of [jan,fast]){
      assert.equal(pnlR1Check(h).reason,'이번 달 기준 없음','1월 차단은 유지');
      pnlR1Clock(h,febAt);
      assert.equal(pnlR1Check(h).profit,60000,'2월이 되면 1월 확인으로 월초 평가 가능');
      assert.deepEqual(readPair(h)[0].futures.monthPnlCheck,janProof);
    }
    assert.deepEqual(server.record(recordsFiles[0]).futures.monthPnlCheck,janProof);
  });
});

test('홀로 남은 미래 확인은 병합에서 지우지 않되 그달 전에는 계산·저장 근거가 되지 않는다',async()=>{
  const h=makePlanHarness({realStorage:true});await pnlR1Seed(h);
  const plainRecord=readPair(h)[0].futures;
  delete plainRecord.monthPnlCheck;
  const raw={baselinePnl:33000,lots:[{month:'202701',contracts:3,price:1010}]};
  const blocked={...plainRecord,monthPnlCheck:{month:'2027-02',raw,blocked:true}};
  const open={...plainRecord,monthPnlCheck:{month:'2027-02',raw}};
  h.ctx.fixture={plainRecord,blocked,open};
  for(const at of ['2027-01-31T14:59:00.000Z','2027-01-31T15:00:00.000Z']){
    pnlR1Clock(h,at);
    for(const name of ['blocked','open']){
      // 어느 쪽에서 받든 같은 결과여야 두 기기가 번갈아 게시하지 않는다.
      for(const order of [['plainRecord',name],[name,'plainRecord']]){
        const merged=runTrade(h,`futuresPnlMerge(fixture.plainRecord,fixture.${order[0]},fixture.${order[1]},null,false)`);
        assert.deepEqual(merged.monthPnlCheck,h.ctx.fixture[name].monthPnlCheck,`${at} ${name} ${order}`);
      }
    }
  }
  pnlR1Clock(h,'2027-01-31T14:59:00.000Z');
  runTrade(h,'state.futures=fixture.open;');
  assert.equal(runTrade(h,'futuresPnlAtStart(state.futures,null,Date.now()).reason'),'이번 달 기준 없음','미래 확인은 1월을 열지 않음');
  const captured=runTrade(h,'futuresPnlCapture(fixture.open,{...fixture.open,baselinePnl:35000},Date.now())');
  assert.equal(captured.monthPnlCheck.month,'2027-01');
  assert.equal(captured.monthPnlCheck.blocked,true,'미래 확인은 1월 보유 변경을 확인된 변경으로 만들지 않음');
  assert.equal(captured.monthPnlStarts?.['2027-01'],undefined);
});

test('시계가 앞선 기기만 보유를 바꾸고 시계를 그대로 둔 채 두 기기가 거듭 동기화해도 같은 확인으로 한 번만 게시한다',async()=>{
  const jan=makePlanHarness({realStorage:true}),fast=makePlanHarness({realStorage:true}),source=makePlanHarness({realStorage:true});
  const janAt='2027-01-31T14:58:00.000Z',febAt='2027-01-31T15:03:00.000Z';
  await pnlR1Seed(source,janAt);
  const fixture=readPair(source);
  fixture[0].futures.positions[0].month='202702';
  delete fixture[0].futures.monthPnlCheck;
  // 수집 시각은 실제 시각의 하한이다. 실제는 1월 말이므로 1월 31일(일) 21:40 수집본이다.
  const prices={updatedAt:'2027-01-31T12:40:00.000Z',stocks:{},futures:{'202702':{kind:'달러선물',asOf:'2027-01-29',close:1023,ma:{}}},
    usdFuturesCalendar:{days:{'2027-01-29':true,'2027-02-01':true}},usdFuturesSettlements:{'2027-01-29':{'202702':1021}}};
  const server=gitRecords(fixture);
  for(const h of [jan,fast]){
    pnlR1Clock(h,h===jan?janAt:febAt);connectRecords(h,server,null);pnlR1Prices(h,server,()=>prices);await h.ctx.syncNow();
  }
  await runTrade(fast,'state.futures.baselinePnl=35000;save(undefined,"futures");');
  const proof=readPair(fast)[0].futures.monthPnlCheck;
  assert.equal(proof.month,'2027-02');
  await fast.ctx.syncNow();await jan.ctx.syncNow();
  const published=server.published.length;
  for(let i=0;i<3;i++){await fast.ctx.syncNow();await jan.ctx.syncNow();}
  assert.equal(server.published.length,published,'확인값을 지웠다 되살리는 게시가 반복되지 않음');
  assert.deepEqual(server.record(recordsFiles[0]).futures.monthPnlCheck,proof);
  for(const h of [jan,fast])assert.deepEqual(readPair(h)[0].futures.monthPnlCheck,proof);
  assert.equal(pnlR1Check(jan).reason,'이번 달 기준 없음','1월 기기에서 미래 확인은 쓰이지 않음');
});

test('시계가 늦은 기기가 실제 당월의 확인된 보유 변경과 병합해도 그 확인을 지우거나 번갈아 게시하지 않는다',async t=>{
  for(const edit of ['메모만 수정','같은 보유 수정'])await t.test(edit,async()=>{
    const slow=makePlanHarness({realStorage:true}),ok=makePlanHarness({realStorage:true}),source=makePlanHarness({realStorage:true});
    const slowAt='2027-01-31T14:58:00.000Z',okAt='2027-01-31T15:03:00.000Z',realFeb='2027-02-01T03:00:00.000Z';
    await pnlR1Seed(source,slowAt);
    const fixture=readPair(source);
    fixture[0].futures.positions[0].month='202702';
    fixture[0].futures.monthPnlCheck={month:'2027-01',raw:{baselinePnl:33000,lots:[{month:'202702',contracts:3,price:1010}]}};
    const prices={updatedAt:okAt,stocks:{},futures:{'202702':{kind:'달러선물',asOf:'2027-02-01',close:1023,ma:{}}},
      usdFuturesCalendar:{days:{'2027-01-29':true,'2027-02-01':true}},usdFuturesSettlements:{'2027-01-29':{'202702':1021}}};
    const server=gitRecords(fixture);
    for(const h of [slow,ok]){
      pnlR1Clock(h,h===slow?slowAt:okAt);connectRecords(h,server,null);pnlR1Prices(h,server,()=>prices);await h.ctx.syncNow();
    }
    await runTrade(ok,'state.futures.baselinePnl=35000;save(undefined,"futures");');
    const proof=readPair(ok)[0].futures.monthPnlCheck,start=readPair(ok)[0].futures.monthPnlStarts['2027-02'];
    assert.equal(proof.month,'2027-02');assert.equal(proof.blocked,undefined);assert.equal(start.confirmed,true);
    await ok.ctx.syncNow();
    await runTrade(slow,edit==='메모만 수정'?'state.futures.note="메모";save(undefined,"futures");':
      'state.futures.baselinePnl=35000;save(undefined,"futures");');
    await slow.ctx.syncNow();await ok.ctx.syncNow();
    const published=server.published.length;
    for(let i=0;i<2;i++){await slow.ctx.syncNow();await ok.ctx.syncNow();}
    assert.equal(server.published.length,published,'두 기기가 번갈아 게시하지 않음');
    assert.deepEqual(server.record(recordsFiles[0]).futures.monthPnlCheck,proof);
    for(const h of [slow,ok]){
      assert.deepEqual(readPair(h)[0].futures.monthPnlCheck,proof);
      pnlR1Clock(h,realFeb);
      assert.equal(pnlR1Check(h).profit,62000,'실제 2월 월초 보유(33,000) 기준');
    }
  });
});

test('파일 복원은 이 기기 달보다 뒤인 월초 시작점을 가져오지 않는다',async()=>{
  const h=makePlanHarness({realStorage:true});await pnlR1Seed(h,'2027-01-31T14:58:00.000Z');
  const backup=readPair(h)[0];
  backup.futures.monthPnlStarts={'2027-02':{at:'2027-01-31T15:03:00.000Z',raw:{baselinePnl:33000,lots:[{month:'202701',contracts:3,price:1010}]},confirmed:true}};
  await pnlR1Restore(h,backup);
  assert.equal(readPair(h)[0].futures.monthPnlStarts?.['2027-02'],undefined);
  pnlR1Clock(h,'2027-01-31T15:03:00.000Z');
  await pnlR1Restore(h,backup);
  const restored=readPair(h)[0].futures.monthPnlStarts['2027-02'];
  assert.equal(restored.raw.baselinePnl,33000);
  assert.equal(restored.confirmed,undefined,'복원한 월초는 확정 표식 없이');
});

// 수집 시각 증거 회귀: 2027-01-29(금)이 1월 마지막 정규장, 2027-02-01(월)이 2월 첫 정규장이다.
// 시세 파일 updatedAt은 수집기 서버 시각이라 실제 시각의 하한이고, 기기 시계는 앞서거나 늦을 수 있다.
const pnlProofRaw=baseline=>({baselinePnl:baseline,lots:[{month:'202702',contracts:3,price:1010}]});
const pnlProofJan='2027-01-31T12:40:00.000Z',pnlProofFeb='2027-02-02T00:20:00.000Z',pnlProofNow='2027-02-02T01:00:00.000Z';
const pnlProofPrices=(updatedAt,official=true)=>({updatedAt,stocks:{},
  futures:{'202702':{kind:'달러선물',asOf:updatedAt<'2027-01-31T15:00:00.000Z'?'2027-01-29':'2027-02-01',close:1023,ma:{}}},
  usdFuturesCalendar:{days:{'2027-01-28':true,'2027-01-29':true,'2027-02-01':true}},
  ...(official?{usdFuturesSettlements:{'2027-01-29':{'202702':1021}}}:{})});
async function pnlProofServer(){
  const source=makePlanHarness({realStorage:true});await pnlR1Seed(source,'2027-01-31T14:00:00.000Z');
  const fixture=readPair(source);
  fixture[0].futures.positions[0].month='202702';
  fixture[0].futures.monthPnlCheck={month:'2027-01',raw:pnlProofRaw(33000)};
  return gitRecords(fixture);
}
async function pnlProofDevice(server,at,file){
  const h=makePlanHarness({realStorage:true});pnlR1Clock(h,at);
  connectRecords(h,server,null);pnlR1Prices(h,server,file);await h.ctx.syncNow();
  return h;
}
const pnlProofEdit=h=>runTrade(h,'state.futures.baselinePnl=35000;save(undefined,"futures");');

test('수집 시각 증거: 시계가 앞선 기기 혼자 전월 말에 보유를 바꾸면 새 달 월초를 확정하지 않고, 실제 1월 기기도 같은 변경을 확인하면 정답을 쓴다',async t=>{
  for(const edit of ['앞선 기기만 변경','두 기기 모두 같은 변경'])await t.test(edit,async()=>{
    // 실제 1월 31일 23:58, 앞선 기기는 2월 1일 00:03으로 본다. 두 기기 모두 1월 수집본만 받았다.
    const realAt='2027-01-31T14:58:00.000Z',fastAt='2027-01-31T15:03:00.000Z',server=await pnlProofServer();
    let file=pnlProofPrices(pnlProofJan);
    const jan=await pnlProofDevice(server,realAt,()=>file),fast=await pnlProofDevice(server,fastAt,()=>file);
    await pnlProofEdit(fast);
    const saved=readPair(fast)[0].futures;
    assert.deepEqual(plain(saved.monthPnlCheck),{month:'2027-02',raw:pnlProofRaw(35000),blocked:true},'증거 없는 2월 확인은 차단');
    assert.equal(saved.monthPnlStarts?.['2027-02'],undefined,'전월 말 변경 전 보유로 2월 월초를 확정하지 않음');
    if(edit==='두 기기 모두 같은 변경'){
      await pnlProofEdit(jan);
      assert.deepEqual(plain(readPair(jan)[0].futures.monthPnlCheck),{month:'2027-01',raw:pnlProofRaw(35000)});
    }
    for(let i=0;i<2;i++){await fast.ctx.syncNow();await jan.ctx.syncNow();}
    const published=server.published.length;
    // 실제 2월 2일: 첫 정규장 다음 날 아침 수집본에 1/29 공식 정산가가 있다.
    file=pnlProofPrices(pnlProofFeb);
    for(const h of [jan,fast]){pnlR1Clock(h,pnlProofNow);await h.ctx.syncNow();}
    assert.equal(server.published.length,published,'두 기기가 번갈아 게시하지 않음');
    const remote=server.record(recordsFiles[0]).futures;
    assert.equal(remote.monthPnlStarts?.['2027-02'],undefined);
    for(const h of [jan,fast]){
      assert.deepEqual(readPair(h)[0].futures.monthPnlCheck,remote.monthPnlCheck);
      if(edit==='앞선 기기만 변경')assert.equal(pnlR1Check(h).reason,'이번 달 기준 없음','틀린 62,000 대신 제외');
      else assert.equal(pnlR1Check(h).profit,60000,'실제 2월 월초 보유(35,000) 기준');
    }
  });
});

test('수집 시각 증거: 새 달 수집본을 받은 기기의 보유 변경은 그달 월초를 확정하고 다른 기기도 같은 값을 쓴다',async()=>{
  const server=await pnlProofServer(),file=()=>pnlProofPrices(pnlProofFeb);
  const a=await pnlProofDevice(server,pnlProofNow,file),b=await pnlProofDevice(server,pnlProofNow,file);
  assert.equal(pnlR1Check(a).profit,60000,'변경 전: 전월 확인과 그대로인 보유');
  await pnlProofEdit(a);
  const saved=readPair(a)[0].futures;
  assert.deepEqual(plain(saved.monthPnlStarts['2027-02']),{at:pnlProofNow,raw:pnlProofRaw(33000),confirmed:true});
  assert.deepEqual(plain(saved.monthPnlCheck),{month:'2027-02',raw:pnlProofRaw(35000)});
  await a.ctx.syncNow();await b.ctx.syncNow();
  assert.deepEqual(server.record(recordsFiles[0]).futures.monthPnlStarts['2027-02'],saved.monthPnlStarts['2027-02']);
  for(const h of [a,b])assert.equal(pnlR1Check(h).profit,62000,'2월 중 변경: 월초 보유(33,000) 기준');
});

test('수집 시각 증거: 시계가 늦은 기기도 새 달 수집본을 받았으면 새 달로 기록하고 수집 시각으로 월초를 확정한다',async()=>{
  const slowAt='2027-01-31T14:50:00.000Z',server=await pnlProofServer(),file=()=>pnlProofPrices(pnlProofFeb);
  const slow=await pnlProofDevice(server,slowAt,file),ok=await pnlProofDevice(server,pnlProofNow,file);
  await pnlProofEdit(slow);
  const saved=readPair(slow)[0].futures;
  assert.deepEqual(plain(saved.monthPnlCheck),{month:'2027-02',raw:pnlProofRaw(35000)},'기기 달(1월)이 아니라 수집 시각의 달');
  assert.deepEqual(plain(saved.monthPnlStarts['2027-02']),{at:pnlProofFeb,raw:pnlProofRaw(33000),confirmed:true},
    '월초 시각은 기기 시각과 수집 시각 중 늦은 쪽(저장 검증: 키와 같은 KST 달)');
  await slow.ctx.syncNow();await ok.ctx.syncNow();
  const remote=server.record(recordsFiles[0]).futures;
  assert.deepEqual(remote.monthPnlStarts['2027-02'],saved.monthPnlStarts['2027-02']);
  assert.deepEqual(remote.monthPnlCheck,saved.monthPnlCheck);
  assert.equal(pnlR1Check(ok).profit,62000);
  pnlR1Clock(slow,pnlProofNow);
  assert.equal(pnlR1Check(slow).profit,62000);
});

test('수집 시각 증거: 시작점이 없으면 수동 정산가는 그달 첫 정규장 종료 뒤 수집본이 있어야 새 월초를 만든다',async()=>{
  // 2월 1일(월) 17:00 기기. 1/29 공식 정산가 수집이 실패해 수동 입력이 필요한 상태다.
  const at='2027-02-01T08:00:00.000Z',server=await pnlProofServer();
  let file=pnlProofPrices(pnlProofJan,false);
  const h=await pnlProofDevice(server,at,()=>file);
  const manual=()=>[...runTrade(h,'futuresPnlManualMonths(state.futures,plannerEditPrices())')];
  for(const [collected,label] of [[pnlProofJan,'1월 수집본: 기기 시계가 앞섰을 수 있음'],
    ['2027-02-01T00:20:00.000Z','2월 첫 정규장 중 수집본'],['2027-02-01T07:29:59.999Z','첫 정규장 종료 직전 수집본']]){
    file=pnlProofPrices(collected,false);await h.ctx.readPrices(true);
    assert.equal(runTrade(h,'priceData.updatedAt'),collected);
    assert.deepEqual(manual(),[],label);
    assert.equal(runTrade(h,'setFuturesPnlManual(state.futures,plannerEditPrices(),"202702",1021)'),false,label);
    assert.equal(readPair(h)[0].futures.monthPnlStarts?.['2027-02'],undefined,label);
  }
  file=pnlProofPrices('2027-02-01T07:40:00.000Z',false);await h.ctx.readPrices(true); // 16:40 마감 뒤 수집
  assert.deepEqual(manual(),['202702']);
  assert.equal(await runTrade(h,'setFuturesPnlManual(state.futures,plannerEditPrices(),"202702",1021)&&save()'),true);
  const start=readPair(h)[0].futures.monthPnlStarts['2027-02'];
  assert.deepEqual(plain(start),{at,raw:pnlProofRaw(33000),confirmed:true,settlements:{'202702':1021}});
  assert.equal(pnlR1Check(h).profit,60000);
  await h.ctx.syncNow();
  assert.deepEqual(server.record(recordsFiles[0]).futures.monthPnlStarts['2027-02'],start);
});

test('수집 시각 증거: 같은 저장소의 자산 화면 시세가 더 최신이면 그 수집 시각을 증거로 쓴다',async()=>{
  const server=await pnlProofServer(),h=await pnlProofDevice(server,pnlProofNow,()=>pnlProofPrices(pnlProofJan));
  // 자산 화면이 그 뒤 새 달 수집본을 받았고 플래너 탭은 아직 1월 수집본을 들고 있다.
  h.ctx.assetFile=pnlProofPrices(pnlProofFeb);
  runTrade(h,'assetStore.acceptPrices(assetStore.config(),assetFile,"",false)');
  assert.equal(runTrade(h,'assetStore.prices.updatedAt'),pnlProofFeb);
  assert.equal(runTrade(h,'priceData.updatedAt'),pnlProofJan);
  await pnlProofEdit(h);
  const saved=readPair(h)[0].futures;
  assert.deepEqual(plain(saved.monthPnlStarts['2027-02']),{at:pnlProofNow,raw:pnlProofRaw(33000),confirmed:true});
  assert.equal(saved.monthPnlCheck.blocked,undefined);
});

test('서로 받지 못한 두 기기가 월 경계 앞뒤로 보유를 바꾸고 충돌에서 원격을 고르면 어긋난 월초로 계산하지 않는다',async t=>{
  for(const keep of ['keepRemote','keepLocal'])await t.test(keep,async()=>{
    const server=await pnlProofServer(),realJan='2027-01-31T14:58:00.000Z';
    let fileB=pnlProofPrices(pnlProofJan);
    const a=await pnlProofDevice(server,realJan,()=>pnlProofPrices(pnlProofJan)),b=await pnlProofDevice(server,realJan,()=>fileB);
    await pnlProofEdit(a);await a.ctx.syncNow(); // A: 실제 1월 31일 23:58에 35,000으로 바꾸고 게시
    // B는 A의 변경을 받지 못한 채(오프라인) 실제 2월 2일 새 달 수집본으로 34,000으로 바꾼다.
    pnlR1Clock(b,pnlProofNow);fileB=pnlProofPrices(pnlProofFeb);
    b.ctx.fetch=url=>url.endsWith('/contents/etf-planner-prices.json')?
      Promise.resolve(new Response(JSON.stringify(fileB),{status:200})):Promise.reject(new Error('오프라인'));
    await b.ctx.readPrices(true);
    await runTrade(b,'state.futures.baselinePnl=34000;save(undefined,"futures");');
    assert.deepEqual(plain(readPair(b)[0].futures.monthPnlStarts['2027-02'].raw),pnlProofRaw(33000));
    pnlR1Prices(b,server,()=>fileB);
    const syncing=b.ctx.syncNow();
    await eventually(()=>b.nodes.conflictDialog?.open);
    b.nodes[keep].onclick();await syncing;
    const f=readPair(b)[0].futures;
    if(keep==='keepRemote'){
      // A의 1월 확인(35,000)과 B의 2월 월초(33,000)가 어긋난다. 정답(60,000)도 틀린 62,000도 증명할 수 없다.
      assert.deepEqual(plain(f.monthPnlCheck),{month:'2027-01',raw:pnlProofRaw(35000)});
      assert.equal(pnlR1Check(b).reason,'이번 달 기준 없음');
      assert.equal(runTrade(b,'futuresPnlManualMonths(state.futures,plannerEditPrices())').length,0);
      await runTrade(b,'state.futures.baselinePnl=36000;save(undefined,"futures");');
      assert.equal(readPair(b)[0].futures.monthPnlCheck.blocked,true,'어긋난 월초 위에 새 변경을 확인된 변경으로 쌓지 않음');
      assert.equal(pnlR1Check(b).reason,'이번 달 기준 없음');
    }else{
      // A의 변경을 버린 기록에서는 B의 월초(33,000)와 2월 변경(34,000)이 그대로 맞다.
      assert.deepEqual(plain(f.monthPnlCheck),{month:'2027-02',raw:pnlProofRaw(34000)});
      assert.equal(pnlR1Check(b).profit,61000);
    }
  });
});

test('보완3: 같은 수집본의 서로 다른 월초 시각으로 반복 게시하지 않는다',async t=>{
  for(const order of ['정상 먼저','느린 먼저'])await t.test(order,async()=>{
    const server=await pnlProofServer(),slowAt='2027-01-31T14:58:00.000Z',
      okAt='2027-01-31T16:05:00.000Z',priceAt='2027-01-31T16:00:00.000Z';
    const file=()=>pnlProofPrices(priceAt);
    const slow=await pnlProofDevice(server,slowAt,file),ok=await pnlProofDevice(server,okAt,file);
    for(const h of [slow,ok])await pnlProofEdit(h);
    assert.equal(readPair(slow)[0].futures.monthPnlStarts['2027-02'].at,priceAt);
    assert.equal(readPair(ok)[0].futures.monthPnlStarts['2027-02'].at,okAt);
    const devices=order==='정상 먼저'?[ok,slow]:[slow,ok];
    const counts=[],before=server.published.length;
    for(let i=0;i<8;i++){
      if(i===2)for(const h of devices)pnlR1Clock(h,pnlProofNow);
      await devices[i%2].ctx.syncNow();
      counts.push(server.published.length-before);
    }
    assert.deepEqual(counts,Array(8).fill(1));
    for(const h of devices){
      assert.deepEqual(readPair(h)[0].futures.monthPnlStarts,server.record(recordsFiles[0]).futures.monthPnlStarts);
      assert.equal(pnlR1Check(h).profit,62000);
    }
  });
});

async function pnl601Set(h,baseline){
  await runTrade(h,`state.futures.baselinePnl=${baseline};save(undefined,"futures");`);
}
async function pnl601Choose(h,keep){
  const syncing=h.ctx.syncNow();
  await eventually(()=>h.nodes.conflictDialog?.open);
  h.nodes[keep].onclick();await syncing;
}
const pnl601Read=h=>{const x=pnlR1Check(h);return x.profit??x.reason;};
const pnl601NoBasis='이번 달 기준 없음';
async function pnl601Fork(single=false){
  const server=await pnlProofServer(),jan='2027-01-31T14:58:00.000Z';
  if(single){
    const doc=server.record(recordsFiles[0]);
    doc.futures.positions[0].contracts=1;
    doc.futures.monthPnlCheck.raw.lots[0].contracts=1;
    server.change({[recordsFiles[0]]:doc});
  }
  const proof=at=>{
    const doc=pnlProofPrices(at);
    if(single)doc.futures['202702'].close=1027;
    return doc;
  };
  let aFile=proof(pnlProofJan),bFile=aFile;
  const a=await pnlProofDevice(server,jan,()=>aFile),b=await pnlProofDevice(server,jan,()=>bFile);
  await pnl601Set(a,35000);await a.ctx.syncNow();
  async function febA(){pnlR1Clock(a,'2027-02-02T01:10:00.000Z');aFile=proof(pnlProofFeb);await a.ctx.readPrices(true);}
  async function offlineB(baseline){
    pnlR1Clock(b,pnlProofNow);bFile=proof(pnlProofFeb);
    b.ctx.fetch=url=>url.endsWith('/contents/etf-planner-prices.json')?
      Promise.resolve(new Response(JSON.stringify(bFile),{status:200})):Promise.reject(new Error('오프라인'));
    await b.ctx.readPrices(true);await pnl601Set(b,baseline);
    assert.deepEqual(plain(readPair(b)[0].futures.monthPnlStarts['2027-02'].raw),({...pnlProofRaw(33000),lots:[{...pnlProofRaw(33000).lots[0],contracts:single?1:3}]}));
    pnlR1Prices(b,server,()=>bFile);
  }
  return {server,a,b,febA,offlineB};
}
test('601 월초 계보: 기기 A가 재선택 결과를 받기 전에 다시 수정해도 B의 옛 원값을 붙이지 않는다',async()=>{
  const {server,a,b,febA,offlineB}=await pnl601Fork();
  await offlineB(34000);await pnl601Choose(b,'keepRemote');
  assert.equal(pnl601Read(b),pnl601NoBasis);
  await febA();await pnl601Set(a,36000);await a.ctx.syncNow();
  await b.ctx.syncNow();await a.ctx.syncNow();
  const result=[pnl601Read(a),pnl601Read(b)];
  assert.deepEqual(result,[result[0],result[0]],'기기 결과 일치');
  assert.ok([61000,pnl601NoBasis].includes(result[0]),JSON.stringify(result));
  assert.equal(server.record(recordsFiles[0]).futures.baselinePnl,36000);
});
test('601 월초 계보: 보유 최종값이 같아도 변경한 달이 다른 두 기기의 원값을 섞지 않는다',async()=>{
  const {server,a,b,febA,offlineB}=await pnl601Fork();
  await offlineB(35000);await b.ctx.syncNow();
  await febA();await a.ctx.syncNow();await b.ctx.syncNow();
  const result=[pnl601Read(a),pnl601Read(b)];
  assert.deepEqual(result,[result[0],result[0]],'기기 결과 일치');
  assert.ok([60000,pnl601NoBasis].includes(result[0]),JSON.stringify(result));
  assert.equal(server.record(recordsFiles[0]).futures.baselinePnl,35000);
});
test('601 월초 계보: 양쪽이 다른 2월 원값으로 저장한 뒤 실제 충돌 선택·병합이 수렴한다',async t=>{
  for(const keep of ['keepRemote','keepLocal'])await t.test(keep,async()=>{
    const {server,a,b,febA,offlineB}=await pnl601Fork();
    await offlineB(34000);
    await febA();await pnl601Set(a,36000);await a.ctx.syncNow();
    await pnl601Choose(b,keep);
    for(let i=0;i<2;i++){await a.ctx.syncNow();await b.ctx.syncNow();}
    const expected=61000;
    const holding=keep==='keepRemote'?36000:34000;
    const result=[pnl601Read(a),pnl601Read(b)];
    assert.deepEqual(result,[result[0],result[0]],'기기 결과 일치');
    assert.ok([expected,pnl601NoBasis].includes(result[0]),JSON.stringify(result));
    assert.equal(server.record(recordsFiles[0]).futures.baselinePnl,holding);
    const publications=server.published.length;
    for(let i=0;i<3;i++){await a.ctx.syncNow();await b.ctx.syncNow();}
    assert.equal(server.published.length,publications,'6회 재시도에서 다시 게시하지 않는다');
  });
});

test('601 월 경계 한계: 새 달 수집본 없이 수정하면 차단되나 별도 기기에서 같은 변경을 확인하면 월초를 계산한다',async()=>{
  const server=await pnlProofServer();
  let aFile=pnlProofPrices(pnlProofJan);
  const a=await pnlProofDevice(server,pnlProofNow,()=>aFile),b=await pnlProofDevice(server,pnlProofNow,()=>pnlProofPrices(pnlProofFeb));
  await pnlProofEdit(a);await a.ctx.syncNow();
  aFile=pnlProofPrices(pnlProofFeb);await a.ctx.readPrices(true);
  assert.equal(pnlR1Check(a).reason,'이번 달 기준 없음');
  // B는 A의 수정을 받지 않은 상태에서 2월 수집본으로 같은 변경을 독립 저장한다.
  await pnlProofEdit(b);await b.ctx.syncNow();await a.ctx.syncNow();await b.ctx.syncNow();
  assert.equal(pnlR1Check(a).profit,62000);assert.equal(pnlR1Check(b).profit,62000);
});
test('601 월 경계 한계: 기기와 마지막 수집이 모두 전월이면 실제 새 달 변경을 알아낼 수 없다',async()=>{
  const server=await pnlProofServer();
  let file=pnlProofPrices(pnlProofJan);
  const slow=await pnlProofDevice(server,'2027-01-31T14:58:00.000Z',()=>file);
  // 실제 시각은 이미 2월이지만, 앱이 아는 두 시각은 1월이다.
  await pnlProofEdit(slow);await slow.ctx.syncNow();
  assert.deepEqual(plain(readPair(slow)[0].futures.monthPnlCheck),{month:'2027-01',raw:pnlProofRaw(35000)});
  pnlR1Clock(slow,pnlProofNow);file=pnlProofPrices(pnlProofFeb);await slow.ctx.syncNow();
  const other=await pnlProofDevice(server,pnlProofNow,()=>file);
  assert.equal(pnlR1Check(slow).profit,60000);
  assert.equal(pnlR1Check(other).profit,60000);
});
test('R3 수집 증거는 연결 전환 직후 옛 플래너 시세를 쓰지 않는다',async()=>{
  const server=await pnlProofServer(),h=await pnlProofDevice(server,pnlProofNow,()=>pnlProofPrices(pnlProofFeb));
  const old=runTrade(h,'priceData.marginCalendarRepo'),next='owner/next-fixture';
  assert.equal(old,recordsRepo);
  assert.equal(runTrade(h,'priceData.updatedAt'),pnlProofFeb);
  h.storage.setItem('etf-planner-data-repo',next);
  // 연결 전환 알림을 아직 받지 않은 탭에서도 제출 순간 저장소를 확인한다.
  assert.equal(runTrade(h,'priceData.marginCalendarRepo'),old);
  await pnlProofEdit(h);
  const blocked=readPair(h)[0].futures;
  assert.equal(blocked.monthPnlStarts?.['2027-02'],undefined);
  assert.deepEqual(plain(blocked.monthPnlCheck),{month:'2027-02',raw:pnlProofRaw(35000),blocked:true});
  runTrade(h,'loadConfig()');
  // 별도의 합성 저장소는 이번 달 파일이 없고 양쪽 기록의 공통 기준은 초기 기록이다.
  const prior=server.record(recordsFiles[0]),nextServer=gitRecords([prior,server.record(recordsFiles[1])]);
  h.storage.setItem('etf-planner-sync-base:'+next,JSON.stringify(prior));
  h.storage.setItem('etf-planner-assets-sync-base:'+next,JSON.stringify(server.record(recordsFiles[1])));
  runTrade(h,'loadConfig()');
  h.ctx.fetch=async(url,options)=>{
    if(new URL(url).pathname==='/repos/'+next)
      return new Response(JSON.stringify({private:true,full_name:next,default_branch:'main'}));
    if(url.endsWith('/contents/etf-planner-prices.json'))
      return new Response(JSON.stringify(pnlProofPrices(pnlProofJan)));
    return nextServer.fetch(url.replace('/repos/'+next,'/repos/'+recordsRepo),options);
  };
  await h.ctx.readPrices(true);await h.ctx.syncNow();
  assert.equal(runTrade(h,'priceData.marginCalendarRepo'),next);
  assert.equal(runTrade(h,'priceData.updatedAt'),pnlProofJan);
  const posted=nextServer.record(recordsFiles[0]).futures;
  assert.deepEqual(posted.monthPnlCheck,blocked.monthPnlCheck);
  assert.equal(posted.monthPnlStarts?.['2027-02'],undefined);
  assert.equal(server.record(recordsFiles[0]).futures.baselinePnl,33000,'옛 저장소의 기록은 바꾸지 않는다');
});

test('R3 같은 저장소에서 자산 응답이 나중에 끝나도 더 새 수집본인 플래너 시세를 쓴다',async()=>{
  const server=await pnlProofServer(),h=await pnlProofDevice(server,pnlProofNow,()=>pnlProofPrices(pnlProofFeb));
  h.ctx.assetFile=pnlProofPrices(pnlProofJan);
  runTrade(h,'assetStore.acceptPrices(assetStore.config(),assetFile,"",false)');
  assert.equal(runTrade(h,'priceData.updatedAt'),pnlProofFeb);
  assert.equal(runTrade(h,'assetStore.prices.updatedAt'),pnlProofJan);
  await pnlProofEdit(h);
  const saved=readPair(h)[0].futures;
  assert.deepEqual(plain(saved.monthPnlStarts?.['2027-02']??null),{at:pnlProofNow,raw:pnlProofRaw(33000),confirmed:true});
  assert.deepEqual(plain(saved.monthPnlCheck),{month:'2027-02',raw:pnlProofRaw(35000)});
  await h.ctx.syncNow();
  assert.deepEqual(server.record(recordsFiles[0]).futures.monthPnlStarts,saved.monthPnlStarts);
  assert.deepEqual(server.record(recordsFiles[0]).futures.monthPnlCheck,saved.monthPnlCheck);
});

test('R3 선물 입력을 포함한 원자적 연동 저장에서도 수집 증거로 월초를 한 번 캡처한다',async()=>{
  const h=makeStorageSale(false);await pnlR1Seed(h,'2027-01-31T14:00:00.000Z');
  await runTrade(h,`state.futures.positions[0].month="202702";
    state.futures.monthPnlCheck={month:"2027-01",raw:futuresPnlRaw(state.futures)};save();`);
  const before=readPair(h),server=gitRecords(before);
  pnlR1Clock(h,pnlProofNow);connectRecords(h,server,before);pnlR1Prices(h,server,()=>pnlProofPrices(pnlProofFeb));
  await h.ctx.readPrices(true);
  // 합성 콜백이지만 실제 두 기록 staging/commit 및 플래너 save()에 의존한다.
  assert.equal(await runTrade(h,`saveLinkedTrade(()=>{
    const next=JSON.parse(JSON.stringify(assetStore.doc.allocation));next.cashFx=1234;
    if(!assetStore.saveSection("allocation",next))return false;
    state.futures.baselinePnl=35000;return save(undefined,"futures");
  })`),true);
  const saved=readPair(h);
  assert.equal(saved[1].allocation.cashFx,1234);
  assert.deepEqual(plain(saved[0].futures.monthPnlCheck),{month:'2027-02',raw:pnlProofRaw(35000)});
  assert.deepEqual(plain(saved[0].futures.monthPnlStarts?.['2027-02']??null),{at:pnlProofNow,raw:pnlProofRaw(33000),confirmed:true});
  await h.ctx.syncNow();
  assert.equal(server.record(recordsFiles[1]).allocation.cashFx,1234);
  assert.deepEqual(server.record(recordsFiles[0]).futures.monthPnlStarts,saved[0].futures.monthPnlStarts);
  assert.deepEqual(server.record(recordsFiles[0]).futures.monthPnlCheck,saved[0].futures.monthPnlCheck);
});

test('보완3: 수집된 원본 updatedAt의 날짜·타입·시간대를 검증하고 재시작 뒤에도 지킨다',async t=>{
  const at='2027-02-01T08:00:00.000Z',z='2027-02-01T07:40:00.000Z',kst='2027-02-01T16:40:00+09:00';
  for(const source of ['플래너','독립 자산'])for(const [label,stamp,valid] of [
    ['배열',[z],false],['숫자',20270201,false],['없는 날짜','2027-02-30T13:40:00+09:00',false],
    ['시간대 없음','2027-02-01T07:40:00',false],['잘못된 오프셋','2027-02-01T07:40:00+09:77',false],
    ['Z',z,true],['+09:00',kst,true]
  ])await t.test(source+' '+label,async()=>{
    const server=await pnlProofServer();let file=pnlProofPrices(pnlProofJan,false);
    const h=await pnlProofDevice(server,at,()=>file);
    file=pnlProofPrices(stamp,false);
    if(source==='플래너')await h.ctx.readPrices(true);
    else await runTrade(h,'syncPlannerRecords=undefined;assetStore.sync()');
    const cache=JSON.parse(h.storage.getItem('etf-planner-assets-prices'));
    const checked=(dev)=>runTrade(dev, 'futuresPnlProvenMonth(plannerPnlEvidence())');
    assert.equal(checked(h),valid?'2027-02':source==='플래너'?'':'2027-01');
    const reload=makePlanHarness({realStorage:true,storage:h.storage,prices:cache});pnlR1Clock(reload,at);
    assert.equal(checked(reload),valid?'2027-02':source==='플래너'?'':'2027-01');
    assert.deepEqual([...runTrade(h,'futuresPnlManualMonths(state.futures,plannerPnlEvidence())')],valid?['202702']:[]);
    await pnlProofEdit(h);
    const f=readPair(h)[0].futures;
    assert.equal(f.monthPnlStarts?.['2027-02']?.confirmed,valid?true:undefined);
    assert.equal(f.monthPnlCheck.month,'2027-02','잘못된 날짜가 3월로 넘어가지 않음');
    assert.equal(f.monthPnlCheck.blocked,valid?undefined:true);
  });
});

test('보완3: 다른 최종 보유의 충돌 양쪽 선택도 이미 게시한 같은 월초 시각을 되살리지 않는다',async t=>{
  for(const keep of ['keepRemote','keepLocal'])await t.test(keep,async()=>{
    const server=await pnlProofServer(),slowAt='2027-01-31T14:58:00.000Z',
      okAt='2027-01-31T16:05:00.000Z',priceAt='2027-01-31T16:00:00.000Z';
    const file=()=>pnlProofPrices(priceAt);
    const slow=await pnlProofDevice(server,slowAt,file),ok=await pnlProofDevice(server,okAt,file);
    await pnl601Set(ok,35000);await pnl601Set(slow,34000);
    assert.equal(readPair(slow)[0].futures.monthPnlStarts['2027-02'].at,priceAt);
    await ok.ctx.syncNow();await pnl601Choose(slow,keep);
    const latest=server.record(recordsFiles[0]).futures, count=server.published.length;
    assert.equal(latest.monthPnlStarts['2027-02'].at,okAt);
    assert.equal(latest.baselinePnl,keep==='keepRemote'?35000:34000);
    for(const h of [ok,slow])pnlR1Clock(h,pnlProofNow);
    for(let i=0;i<4;i++){await ok.ctx.syncNow();await slow.ctx.syncNow();}
    assert.equal(server.published.length,count);
    for(const h of [ok,slow]){
      assert.deepEqual(readPair(h)[0].futures.monthPnlStarts,latest.monthPnlStarts);
      assert.equal(pnlR1Check(h).profit,keep==='keepRemote'?62000:61000);
    }
  });
});

test('보완3: 원본 검증 전 캐시의 수집 시각은 ETag 없이 재조회해야 증거가 된다',async()=>{
  const at='2027-02-01T08:00:00.000Z',z='2027-02-01T07:40:00.000Z',etag='"synthetic-legacy"';
  const server=await pnlProofServer(),h=await pnlProofDevice(server,at,()=>pnlProofPrices(z,false));
  for(const k of ['etf-planner-prices','etf-planner-assets-prices']){
    const cache=JSON.parse(h.storage.getItem(k));
    delete cache.futuresPnlCollectedAt;cache.etag=etag;
    h.storage.setItem(k,JSON.stringify(cache));
  }
  runTrade(h,`splitAuto.remember(localStorage,"${recordsRepo}",'${etag}',{corporateActions:[]})`);
  const cache=JSON.parse(h.storage.getItem('etf-planner-assets-prices'));
  const reloaded=makePlanHarness({realStorage:true,storage:h.storage,prices:cache});pnlR1Clock(reloaded,at);
  assert.equal(runTrade(reloaded,'futuresPnlProvenMonth(plannerPnlEvidence())'),'');
  connectRecords(reloaded,server,null);
  const requests=[];
  reloaded.ctx.fetch=(url,options)=>{
    if(!url.endsWith('/contents/etf-planner-prices.json'))return server.fetch(url,options);
    requests.push(options?.headers?.['If-None-Match']??null);
    return Promise.resolve(new Response(JSON.stringify(pnlProofPrices(z,false)),{status:200,headers:{ETag:etag}}));
  };
  await reloaded.ctx.readPrices(false);
  assert.deepEqual(requests,[null]);
  assert.equal(runTrade(reloaded,'futuresPnlProvenMonth(plannerPnlEvidence())'),'2027-02');
});

async function pnl601R4Fork(bFinal){
  const server=await pnlProofServer();
  const planner=server.record(recordsFiles[0]);
  planner.futures.positions[0].contracts=1;
  planner.futures.monthPnlCheck.raw.lots[0].contracts=1;
  server.change({[recordsFiles[0]]:planner});
  const price=at=>{const doc=pnlProofPrices(at);doc.futures['202702'].close=1027;doc.futures['202702'].asOf='2027-02-26';return doc;};
  const jan='2027-01-31T14:58:00.000Z';
  let aFile=pnlProofPrices(pnlProofJan),bFile=aFile;
  const a=await pnlProofDevice(server,jan,()=>aFile),b=await pnlProofDevice(server,jan,()=>bFile);
  await pnl601Set(a,35000);await a.ctx.syncNow();
  pnlR1Clock(b,pnlProofNow);bFile=price(pnlProofFeb);
  b.ctx.fetch=url=>url.endsWith('/contents/etf-planner-prices.json')?
    Promise.resolve(new Response(JSON.stringify(bFile),{status:200})):Promise.reject(new Error('오프라인'));
  await b.ctx.readPrices(true);await pnl601Set(b,bFinal);
  assert.equal(readPair(b)[0].futures.monthPnlStarts['2027-02'].raw.baselinePnl,33000);
  pnlR1Prices(b,server,()=>bFile);
  aFile=price('2027-02-26T06:00:00.000Z');bFile=aFile;
  return {server,a,b};
}
test('601 R4 월초 계보: 미래 시계가 2월의 과거 계보 충돌을 건너뛰지 않는다',async t=>{
  for(const [label,fast,bFirst,bFinal,keep] of [
    ['두 기기 빠름 B먼저', 'both', true,35000,null],
    ['두 기기 빠름 A먼저', 'both', false,35000,null],
    ['A만 빠름 A먼저', 'a', false,35000,null],
    ['B만 빠름 B먼저', 'b', true,35000,null],
    ['서로 다른 보유 원격 선택', 'both', true,34000,'keepRemote'],
    ['서로 다른 보유 로컬 선택', 'both', true,34000,'keepLocal']
  ])await t.test(label,async()=>{
    const {server,a,b}=await pnl601R4Fork(bFinal);
    const late='2027-02-28T14:58:00.000Z',ahead='2027-02-28T15:01:00.000Z';
    pnlR1Clock(a,fast==='both'||fast==='a'?ahead:late);
    pnlR1Clock(b,fast==='both'||fast==='b'?ahead:late);
    const sequence=bFirst?[b,a]:[a,b];
    for(const h of sequence){
      if(h===b&&keep)await pnl601Choose(b,keep);
      else await h.ctx.syncNow();
      if(h===b&&fast==='both'&&bFirst&&!keep){
        const published=server.record(recordsFiles[0]).futures;
        assert.notEqual(published.monthPnlStarts?.['2027-02']?.confirmed,true,'계보가 어긋난 2월 원값은 3월 순위에서도 미확정');
        assert.equal(published.monthPnlCheck.month,'2027-01','3월 순위라도 검증에서 탈락한 2월 확인을 게시하지 않음');
      }
    }
    for(const h of [a,b])pnlR1Clock(h,late);
    for(let i=0;i<2;i++)for(const h of [...sequence].reverse())await h.ctx.syncNow();
    const result=[pnl601Read(a),pnl601Read(b)],expected=keep==='keepLocal'?61000:60000;
    const holding=keep==='keepLocal'?34000:35000;
    assert.deepEqual(result,[result[0],result[0]],'기기 결과 일치');
    assert.ok([expected,pnl601NoBasis].includes(result[0]),JSON.stringify(result));
    assert.equal(server.record(recordsFiles[0]).futures.baselinePnl,holding);
    const publications=server.published.length;
    for(let i=0;i<8;i++)await sequence[i%2].ctx.syncNow();
    assert.equal(server.published.length,publications,'교차 동기화 8회에서 재게시 0');
  });
});

test('601 R4 월초 계보: 시계 보정 뒤 후속 편집도 격리한 2월 원값을 다시 쓰지 않는다',async()=>{
  const {server,a,b}=await pnl601R4Fork(35000);
  const ahead='2027-02-28T15:01:00.000Z',correct='2027-02-28T14:58:00.000Z';
  for(const h of [a,b])pnlR1Clock(h,ahead);
  await b.ctx.syncNow();await a.ctx.syncNow();
  for(const h of [a,b])pnlR1Clock(h,correct);
  await pnl601Set(a,36000);await a.ctx.syncNow();await b.ctx.syncNow();
  assert.equal(server.record(recordsFiles[0]).futures.baselinePnl,36000);
  const result=[pnl601Read(a),pnl601Read(b)];
  assert.deepEqual(result,[result[0],result[0]]);
  assert.ok([61000,pnl601NoBasis].includes(result[0]),JSON.stringify(result));
  const count=server.published.length;
  for(let i=0;i<8;i++)await [a,b][i%2].ctx.syncNow();
  assert.equal(server.published.length,count);
});

test('601 R4 월초 계보: 실제 비교 대상으로 주장하지 않은 과거 확정 시작점은 유지한다',async()=>{
  const h=makePlanHarness({realStorage:true});
  await pnlR1Seed(h,'2027-03-02T04:00:00.000Z');
  const source=readPair(h)[0].futures,now=pnlProofRaw(35000),start={at:pnlProofNow,raw:pnlProofRaw(33000),confirmed:true};
  const past={...source,positions:[{month:'202702',contracts:3,settlementPrice:1010}],baselinePnl:35000};
  const remote={...past,monthPnlCheck:{month:'2027-03',raw:now},monthPnlStarts:{'2027-02':start}};
  const stale={...past,monthPnlCheck:{month:'2027-01',raw:now}};
  h.ctx.historyFixture={remote,stale};
  const result=runTrade(h,'futuresPnlMerge(historyFixture.remote,historyFixture.stale,historyFixture.remote,null,false)');
  assert.deepEqual(plain(result.monthPnlStarts['2027-02']),start);
});


function pnl601R5Point(f){return f.monthPnlStarts?.['2027-02'];}
function pnl601R5AssertDisputed(f){
  assert.equal(pnl601R5Point(f)?.disputed,true);
  assert.equal(pnl601R5Point(f)?.confirmed,undefined);
}

test('601 R5 격리한 원값은 아직 수신하지 않은 기기가 다시 확정하지 못한다',async t=>{
  for(const [label,first,bFinal,choice,fast] of [
    ['같은 최종 보유 A 먼저, 무충돌', 'a',36000,null,'none'],
    ['같은 최종 보유 B 먼저, A의 2월 값은 아직 기기에만 있음','b',36000,'keepLocal','none'],
    ['같은 최종 보유 B 먼저, A만 3월 시계 후 보정','b',36000,'keepLocal','a'],
    ['같은 최종 보유 A 먼저, 두 기기 3월 시계 후 보정','a',36000,null,'both'],
    ['다른 최종 보유, 원격 선택','a',34000,'keepRemote','none'],
    ['다른 최종 보유, 로컬 선택','a',34000,'keepLocal','both']
  ])await t.test(label,async()=>{
    const {server,a,b,febA,offlineB}=await pnl601Fork(true);
    await febA();await pnl601Set(a,36000);await offlineB(bFinal);
    const ahead='2027-02-28T15:01:00.000Z',correct='2027-02-28T14:58:00.000Z';
    if(fast!=='none')pnlR1Clock(a,ahead);
    if(fast==='both')pnlR1Clock(b,ahead);
    const syncB=async()=>{
      if(choice)await pnl601Choose(b,choice);
      else {
        await b.ctx.syncNow();
        assert.notEqual(b.nodes.conflictDialog?.open,true,'같은 최종 보유가 게시된 뒤에는 선택 창 없음');
        assert.equal(runTrade(b,'sync.blocked'),false);
      }
    };
    if(first==='a'){await a.ctx.syncNow();await syncB();}
    else{await syncB();await a.ctx.syncNow();}
    for(const h of [a,b])pnlR1Clock(h,correct);
    const afterFirst=server.record(recordsFiles[0]).futures;
    if(bFinal===36000)pnl601R5AssertDisputed(afterFirst);
    for(let i=0;i<4;i++)await [b,a][i%2].ctx.syncNow();
    const results=[pnl601Read(a),pnl601Read(b)];
    assert.deepEqual(results,[results[0],results[0]]);
    assert.ok([61000,pnl601NoBasis].includes(results[0]),JSON.stringify(results));
    assert.equal(server.record(recordsFiles[0]).futures.baselinePnl,choice==='keepLocal'?bFinal:36000);
    const count=server.published.length;
    for(let i=0;i<8;i++){
      await [a,b][i%2].ctx.syncNow();
      assert.notEqual(pnl601Read([a,b][i%2]),63000);
    }
    assert.equal(server.published.length,count,'8회에서 추가 게시 0');
    if(bFinal===36000){
      await pnl601Set(a,37000);await a.ctx.syncNow();await b.ctx.syncNow();
      for(const h of [a,b]){
        pnl601R5AssertDisputed(readPair(h)[0].futures);
        assert.equal(pnl601Read(h),pnl601NoBasis);
      }
      assert.equal(server.record(recordsFiles[0]).futures.baselinePnl,37000);
    }
  });
});

test('601 R5 JSON 복원: 분쟁을 양쪽에서 보존하되 일반 차단의 독립 확인은 회복한다',async()=>{
  const {server,a,b,febA,offlineB}=await pnl601Fork(true);
  await febA();await pnl601Set(a,36000);
  await offlineB(36000);await pnl601Choose(b,'keepLocal');
  const stale=readPair(b)[0];
  await a.ctx.syncNow();
  const isolated=server.record(recordsFiles[0]);pnl601R5AssertDisputed(isolated.futures);
  const fresh=makePlanHarness({realStorage:true});pnlR1Clock(fresh,pnlProofNow);
  await pnlR1Restore(fresh,isolated);
  pnl601R5AssertDisputed(readPair(fresh)[0].futures);
  await pnlR1Restore(fresh,stale);
  pnl601R5AssertDisputed(readPair(fresh)[0].futures);
  const ordinary=makePlanHarness({realStorage:true});pnlR1Clock(ordinary,pnlProofNow);
  await pnlR1Restore(ordinary,stale);
  await pnl601Set(ordinary,45000);await pnl601Set(ordinary,36000);
  const restored=readPair(ordinary)[0];
  assert.equal(pnl601R5Point(restored.futures).disputed,undefined);
  assert.equal(restored.futures.monthPnlCheck.blocked,true);
  const pair=readPair(b),quote=pnlProofPrices(pnlProofFeb);quote.futures['202702'].close=1027;
  const ordinaryServer=gitRecords(pair);
  connectRecords(ordinary,ordinaryServer,pair);pnlR1Prices(ordinary,ordinaryServer,()=>quote);
  await ordinary.ctx.syncNow();
  assert.equal(pnl601Read(ordinary),63000,'일반 복원 차단은 격리가 아니어서 독립 확인으로 회복');
  const isolatedPair=[isolated,pair[1]];
  ordinaryServer.change({[recordsFiles[0]]:isolated});
  await pnlR1Restore(ordinary,stale);
  await ordinary.ctx.syncNow();
  pnl601R5AssertDisputed(readPair(ordinary)[0].futures);
  assert.equal(pnl601Read(ordinary),pnl601NoBasis);
  // 구 버전이 같은 월의 확정으로 서버를 덮어도 신 버전이 보유한 부정 증거가 우선한다.
  server.change({[recordsFiles[0]]:stale});
  connectRecords(fresh,server,isolatedPair);pnlR1Prices(fresh,server,()=>quote);
  await fresh.ctx.syncNow();
  pnl601R5AssertDisputed(server.record(recordsFiles[0]).futures);
});

test('601 R5 후속 저장은 전월 정상 확인이 있더라도 분쟁 월초를 다시 캡처하지 않는다',async()=>{
  const {server,a,b,offlineB}=await pnl601Fork(true);
  const before=readPair(a)[0];
  await offlineB(35000);await b.ctx.syncNow();
  const isolated=server.record(recordsFiles[0]);
  pnl601R5AssertDisputed(isolated.futures);
  assert.equal(isolated.futures.monthPnlCheck.month,'2027-01');
  // 이미 분쟁을 수신한 달에 과거 원값으로 복원. 현재값이 같은 별도 기기의 전월 확인은
  // 복원에서 유지된다. 기존 원값과 맞아도 격리는 보유 캡처로 정정을 허용하지 않는다.
  const h=makePlanHarness({realStorage:true});pnlR1Clock(h,pnlProofNow);
  const legit=structuredClone(before);
  legit.futures.baselinePnl=33000;legit.futures.monthPnlCheck.raw.baselinePnl=33000;
  h.ctx.r5Legit=legit;await runTrade(h,'state=r5Legit;save();');
  const backup=structuredClone(isolated);backup.futures.baselinePnl=33000;
  await pnlR1Restore(h,backup);
  const got=readPair(h)[0].futures;
  assert.equal(got.monthPnlCheck.month,'2027-01');
  assert.equal(pnl601R5Point(got).raw.baselinePnl,33000);
  const quotes=pnlProofPrices(pnlProofFeb);
  connectRecords(h,server,readPair(b));pnlR1Prices(h,server,()=>quotes);await h.ctx.readPrices(true);
  await pnl601Set(h,36000);
  pnl601R5AssertDisputed(readPair(h)[0].futures);
  assert.equal(pnl601Read(h),pnl601NoBasis);
});

async function pnl601R6Backup(){
  const result=await pnl601Fork(true),{server,a,b,febA,offlineB}=result;
  await febA();await pnl601Set(a,36000);
  await offlineB(36000);await pnl601Choose(b,'keepLocal');
  const stale=readPair(b)[0];
  assert.equal(pnl601Read(b),63000);
  await a.ctx.syncNow();
  const isolated=server.record(recordsFiles[0]);
  pnl601R5AssertDisputed(isolated.futures);
  return {...result,stale,isolated};
}

test('601 R6 늦은 시계의 실제 JSON 복원도 다음 달 분쟁을 유지한다',async t=>{
  for(const staleRemote of [false,true])await t.test(staleRemote?'옛 확정 원격 재병합':'정상 원격 재수신',async()=>{
    const {server,a,b,stale,isolated}=await pnl601R6Backup();
    const raw=isolated.futures.monthPnlStarts['2027-02'].raw;
    const older={
      '2026-12':{raw,at:'2026-12-02T00:00:00.000Z',confirmed:true},
      '2027-01':{raw,at:'2027-01-04T00:00:00.000Z',confirmed:true}
    };
    const full=structuredClone(stale);
    Object.assign(full.futures.monthPnlStarts,older);
    b.ctx.oldDoc=full;
    await runTrade(b,'state=oldDoc;save();');
    assert.equal(Object.keys(readPair(b)[0].futures.monthPnlStarts).length,3);
    pnlR1Clock(b,'2027-01-31T14:58:00.000Z');
    await pnlR1Restore(b,isolated);
    pnlR1Clock(b,pnlProofNow);
    assert.equal(pnl601Read(b),pnl601NoBasis,'정상 시계로 돌아온 오프라인 기기는 63,000원을 표시하지 않음');
    const starts=readPair(b)[0].futures.monthPnlStarts;
    pnl601R5AssertDisputed({monthPnlStarts:starts});
    for(const [month,start] of Object.entries(older))assert.deepEqual(starts[month],start);
    if(staleRemote)server.change({[recordsFiles[0]]:stale});
    await b.ctx.syncNow();await a.ctx.syncNow();
    pnl601R5AssertDisputed(server.record(recordsFiles[0]).futures);
    assert.deepEqual([pnl601Read(a),pnl601Read(b)],[pnl601NoBasis,pnl601NoBasis]);
    await pnl601Set(b,37000);await b.ctx.syncNow();await a.ctx.syncNow();
    assert.equal(server.record(recordsFiles[0]).futures.baselinePnl,37000);
    const count=server.published.length;
    for(let i=0;i<8;i++)await [b,a][i%2].ctx.syncNow();
    assert.equal(server.published.length,count);
    for(const h of [a,b])assert.equal(pnl601Read(h),pnl601NoBasis);
  });
});

test('601 R6 새 기기와 꽉 찬 기기는 분쟁을 받아도 미래 일반 원값을 복원하지 않는다',async t=>{
  for(const full of [false,true])await t.test(full?'기존 3개':'빈 기기',async()=>{
    const {isolated,stale}=await pnl601R6Backup();
    const h=makePlanHarness({realStorage:true});pnlR1Clock(h,'2027-01-31T14:58:00.000Z');
    const raw=isolated.futures.monthPnlStarts['2027-02'].raw;
    const older={
      '2026-11':{raw,at:'2026-11-02T00:00:00.000Z'},
      '2026-12':{raw,at:'2026-12-02T00:00:00.000Z',disputed:true},
      '2027-01':{raw,at:'2027-01-04T00:00:00.000Z'}
    };
    if(full){
      const doc=structuredClone(stale);doc.futures.monthPnlStarts=older;
      await pnlR1Restore(h,doc);
      assert.deepEqual(Object.keys(readPair(h)[0].futures.monthPnlStarts).sort(),Object.keys(older));
    }
    const importDoc=structuredClone(isolated);
    importDoc.futures.monthPnlStarts['2027-03']={raw,at:'2027-03-02T00:00:00.000Z',confirmed:true};
    importDoc.futures.monthPnlStarts['2027-04']={raw,at:'2027-04-02T00:00:00.000Z'};
    await pnlR1Restore(h,importDoc);
    const f=readPair(h)[0].futures;
    pnl601R5AssertDisputed(f);
    assert.deepEqual(Object.keys(f.monthPnlStarts).sort(),full?['2026-12','2027-01','2027-02']:['2027-02']);
    assert.equal(f.monthPnlCheck,undefined,'백업의 현재 보유 확인은 신뢰하지 않음');
    if(full)assert.deepEqual(f.monthPnlStarts['2026-12'],older['2026-12']);
    await pnlR1Restore(h,stale);
    pnl601R5AssertDisputed(readPair(h)[0].futures);
    pnlR1Clock(h,pnlProofNow);
    const baseServer=gitRecords([stale,null]);
    const quote=pnlProofPrices(pnlProofFeb);quote.futures['202702'].close=1027;
    connectRecords(h,baseServer,[stale,null]);pnlR1Prices(h,baseServer,()=>quote);
    await h.ctx.syncNow();
    assert.equal(pnl601Read(h),pnl601NoBasis);
    pnl601R5AssertDisputed(baseServer.record(recordsFiles[0]).futures);
    if(full)assert.deepEqual(baseServer.record(recordsFiles[0]).futures.monthPnlStarts['2026-12'],older['2026-12']);
  });
});

test('삭제 계좌가 있는 정정·분할과 전체 취소가 충돌하면 선택된 정상 쌍을 게시한다',async()=>{
  const base=savedSplitSaleGroup();
  base[1].allocation.groups[0].items.shift();
  const correct=openSplitPair(base),cancel=openSplitPair(base);
  correct.ctx.recordPlanGroupFill(correct.ctx.state.plans[0],0,new Map([['b',5]]));
  cancel.ctx.recordPlanQuantity(cancel.ctx.state.plans[0],0,0);
  const corrected=readPair(correct), cancelled=readPair(cancel);
  assert.equal(corrected[0].plans[0].fills[0].execution.rows.find(row=>row.targetId==="b").qty,5);
  assert.equal(cancelled[1].allocation.trades?.[saleKey],undefined);
  const split=applySplitSeq(splitRunner(),base,[[1,2,{}]],true,'choose-split');
  async function choose(left,right,side,expected){
    const h=makeStorageSale(true,makeStorage({
      [plannerTradeKey]:JSON.stringify(left[0]),[assetTradeKey]:JSON.stringify(left[1]),
    }));
    const server=gitRecords(right);
    connectRecords(h,server,base);
    vm.runInContext(loadFile('split-adjust.js'),h.ctx);
    const wait=h.ctx.syncNow();
    await eventually(()=>h.nodes.conflictDialog?.open);
    h.nodes[side==='local'?'keepLocal':'keepRemote'].dispatch('click');await wait;
    if(expected){
      assert.ok(side==='local'?server.published.length===1:server.published.length<=1,h.nodes.syncStatus.textContent);
      assert.deepEqual(server.record(recordsFiles[0]).plans[0].fills,expected[0].plans[0].fills);
      assert.deepEqual(server.record(recordsFiles[1]).allocation.trades?.[saleKey],expected[1].allocation.trades?.[saleKey]);
      assert.deepEqual(readPair(h)[1].allocation.trades?.[saleKey],expected[1].allocation.trades?.[saleKey]);
      const assetsOnly=await syncAssetOnly(readPair(h),recordsFiles.map(server.record),base,ctx=>vm.runInContext(loadFile('split-adjust.js'),ctx));
      assert.equal(assetsOnly.status.state,'done',assetsOnly.status.message);
      assert.equal(h.assetStore.status.state,'done');
    }else{
      assert.equal(server.published.length,0);
      assert.match(h.nodes.syncStatus.textContent,/보유량을 함께 맞출 수 없어/);
    }
  }
  const plannerOnly=applySplitSeq(splitRunner(),base,[[1,2,splitPOnly]],true,'choose-planner-only');
  assert.deepEqual(plannerOnly[1].allocation.trades[saleKey],base[1].allocation.trades[saleKey]);
  assert.notDeepEqual(plannerOnly[0].plans[0].fills[0].execution.rows[0],base[0].plans[0].fills[0].execution.rows[0]);
  for(const retained of [corrected,split,plannerOnly]){
    for(const [left,right] of [[retained,cancelled],[cancelled,retained]]){
      await choose(left,right,'local',left);await choose(left,right,'remote',right);
    }
  }
  const bad=plain(corrected);bad[1].allocation.trades[saleKey].items[0].shares--;
  for(const [left,right] of [[bad,cancelled],[cancelled,bad]])for(const side of ['local','remote'])await choose(left,right,side,null);
  for(const field of ['ticker','qty','price']){
    const bad=plain(corrected), row=bad[0].plans[0].fills[0].execution.rows.find(row=>row.targetId==='a');
    row[field]=field==='ticker'?'111112':row[field]+1;
    assert.deepEqual(bad[1].allocation.trades[saleKey].items[0],base[1].allocation.trades[saleKey].items[0]);
    for(const [left,right] of [[bad,cancelled],[cancelled,bad]])for(const side of ['local','remote'])await choose(left,right,side,null);
  }
});

function detachedDirectSale(){
  const [,key,planner,allocation]=splitFixtures(5,10000)[0];
  allocation.groups[0].items=[];
  Object.assign(allocation.trades[key].items[0],{ticker:'111111',qty:5});
  return {key,pair:[planner,{version:1,allocation}]};
}

test('execution 없는 삭제 계좌의 직접 매도 분할은 실제 양쪽 동기화와 짝 저장으로 반영한다',async()=>{
  const {key,pair:base}=detachedDirectSale();
  const setup=ctx=>{for(const file of ['split-adjust.js','purchase-history.js'])vm.runInContext(loadFile(file),ctx);};
  for(const [ratio,groups,scoped] of [[[1,2],{},true],[[2,1],{},true],[[1,2],splitAOnly,false]]){
    const [from,to]=ratio;
    const converted=applySplitSeq(splitRunner(),base,[[from,to,groups]],scoped,'direct');
    assert.notEqual(converted[1].allocation.trades[key].items[0].shares,-5);
    const withSavings=plain(converted);
    withSavings[1].savings={savedAt:'2026-11-13T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
    const assets=await syncAssetOnly(withSavings,converted,base,setup);
    assert.equal(assets.server.published.length,1,assets.status.message);
    const planner=await syncTradePair(converted,base,h=>setup(h.ctx));
    assert.equal(planner.server.published.length,1,planner.h.nodes.syncStatus.textContent);
    for(const mode of ['normal','row','fill','receipt','second-write']){
      const h=openSplitPair(base),before=diskPair(h), next=plain(converted);
      setup(h.ctx);
      if(mode==='row')next[1].allocation.trades[key].items[0].shares--;
      if(mode==='fill')next[0].plans[0].fills[0].plannedQty++;
      if(mode==='receipt')next[1].allocation.trades[key].plannedQty=123;
      const recover=failTradeWrite(h,k=>mode==='second-write'&&k===plannerTradeKey);
      h.ctx.testSplit=next;
      const save=runTrade(h,`saveLinkedTrade(()=>assetStore.saveSection('allocation',testSplit[1].allocation,
        {before:state,after:testSplit[0]})===true&&save(testSplit[0])===true)`);
      recover();
      assert.equal(save,mode==='normal',mode);
      if(save)assert.deepEqual(readPair(h)[1].allocation.trades[key],next[1].allocation.trades[key]);
      else assert.deepEqual(diskPair(h),before,mode);
    }
  }
});

test('삭제 계좌 분할 재생은 새 분할 및 기준 반영 시각이 모두 유효해야 한다',()=>{
  const base=savedSplitSaleGroup();
  base[1].allocation.groups[0].items.shift();
  const runner=splitRunner(), converted=applySplitSeq(runner,base,[[1,2,{}]],true,'dated');
  for(const mode of ['step','record']){
    const before=plain(base),after=plain(converted);
    if(mode==='step')after[0].splitLog[0].appliedAt='invalid-date';
    else before[1].allocation.trades[saleKey].at=after[1].allocation.trades[saleKey].at='invalid-date';
    runner.ctx.dates=[before,after];
    assert.throws(()=>runTrade(runner,`(()=>{
      const [base,side]=dates.map(([planner,assets])=>({planner,assets}));
      return mergeAssets(side.assets,side.assets,base.assets,undefined,linkedRecords.detachedSaleTransition(base,side,side));
    })()`),/보유량을 함께 맞출 수 없어/,mode);
  }
});


test('두 화면은 원장에 아무 변경이 없어도 양쪽에 같은 삭제 계좌 원본 변조를 게시하지 않는다',async()=>{
  const base=savedSplitSaleGroup();
  base[1].allocation.groups[0].items.shift();
  const setup=ctx=>vm.runInContext(loadFile('split-adjust.js'),ctx);
  for(const kind of ['group','legacy']){
    const basis=kind==='group'?base:detachedDirectSale().pair;
    const bad=plain(basis), fill=bad[0].plans[0].fills[0];
    if(kind==='group')fill.execution.rows.find(row=>row.targetId==='a').ticker='111112';
    else fill.plannedQty++;
    assert.deepEqual(bad[1],basis[1]);
    const local=plain(bad);
    local[1].savings={savedAt:'2026-11-13T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
    const [planner,assets]=await Promise.all([
      syncTradePair(local,basis,h=>setup(h.ctx),bad),syncAssetOnly(local,bad,basis,setup),
    ]);
    assert.equal(planner.server.published.length,0);
    assert.equal(assets.server.published.length,0);
    assert.match(planner.h.nodes.syncStatus.textContent,/보유량을 함께 맞출 수 없어/);
    assert.match(assets.status.message,/보유량을 함께 맞출 수 없어/);
  }
  for(const kind of ['group','legacy']){
    const basis=kind==='group'?base:detachedDirectSale().pair;
    const actual=applySplitSeq(splitRunner(),basis,[[1,2,splitPOnly],[2,3,splitPOnly]],true,'unchanged-assets');
    assert.deepEqual(actual[1],basis[1]);
    const withSavings=pair=>{
      const local=plain(pair);
      local[1].savings={savedAt:'2026-11-13T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
      return local;
    };
    const saved=await syncAssetOnly(withSavings(actual),actual,basis,setup);
    assert.equal(saved.server.published.length,1,saved.status.message);
    assert.equal(saved.status.state,'done');
    const bad=plain(actual),fill=bad[0].plans[0].fills[0];
    if(kind==='group')fill.execution.rows.find(row=>row.targetId==='a').price++;
    else fill.plannedQty++;
    const reject=await syncAssetOnly(withSavings(bad),bad,basis,setup);
    assert.equal(reject.server.published.length,0);
    assert.match(reject.status.message,/보유량을 함께 맞출 수 없어/);
  }
});


function historicalDetachedSale(receipt){
  const base=savedSplitSaleGroup();
  base[1].allocation.groups[0].items.shift();
  const trades=base[1].allocation.trades;
  if(receipt)trades[saleKey].items=trades[saleKey].items.filter(row=>row.id!=='a');
  else delete trades[saleKey];
  return base;
}

test('원본만 남은 삭제 계좌를 정정 대 취소의 두 선택과 양쪽 동기화에서 검증한다',async()=>{
  const setup=ctx=>vm.runInContext(loadFile('split-adjust.js'),ctx);
  for(const receipt of [true,false]){
    const base=historicalDetachedSale(receipt), correct=openSplitPair(base), cancel=openSplitPair(base);
    correct.ctx.recordPlanGroupFill(correct.ctx.state.plans[0],0,new Map([['b',5]]));
    cancel.ctx.recordPlanQuantity(cancel.ctx.state.plans[0],0,0);
    const corrected=readPair(correct), cancelled=readPair(cancel);
    const row=pair=>pair[0].plans[0].fills[0].execution.rows.find(row=>row.targetId==='a');
    assert.deepEqual(row(corrected),row(base));
    assert.ok(!corrected[1].allocation.trades[saleKey].items.some(row=>row.id==='a'));
    assert.ok(!cancelled[0].plans[0].fills?.[0]);assert.ok(!cancelled[1].allocation.trades?.[saleKey]);
    const check=openSplitPair(base);
    check.ctx.recordPlanGroupFill(check.ctx.state.plans[0],0,new Map(base[0].plans[0].fills[0].execution.rows.map(r=>[r.targetId,r.plannedQty])),true);
    const checked=readPair(check);
    assert.deepEqual(row(checked),row(base));
    assert.ok(checked[1].allocation.trades[saleKey].items.some(row=>row.id==='b')&&!checked[1].allocation.trades[saleKey].items.some(row=>row.id==='a'));
    const checkedSync=await syncTradePair(checked,base,h=>setup(h.ctx));
    assert.equal(checkedSync.server.published.length,1,checkedSync.h.nodes.syncStatus.textContent);
    const clear=await syncTradePair(cancelled,base,h=>setup(h.ctx));
    assert.equal(clear.server.published.length,1,clear.h.nodes.syncStatus.textContent);
    async function choice(L,R,side,allowed){
      const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(L[0]),[assetTradeKey]:JSON.stringify(L[1])}));
      const server=gitRecords(R);
      connectRecords(h,server,base);setup(h.ctx);
      const wait=h.ctx.syncNow();
      await eventually(()=>h.nodes.conflictDialog?.open);
      h.nodes[side==='local'?'keepLocal':'keepRemote'].dispatch('click');
      await wait;
      if(allowed){
        const expected=side==='local'?L:R;
        assert.equal(h.assetStore.status.state,'done',h.nodes.syncStatus.textContent);
        assert.deepEqual(readPair(h)[0].plans[0].fills,expected[0].plans[0].fills);
        assert.deepEqual(server.record(recordsFiles[1]).allocation.trades?.[saleKey]?.items,expected[1].allocation.trades?.[saleKey]?.items);
      }else{
        assert.equal(server.published.length,0);
        assert.match(h.nodes.syncStatus.textContent,/보유량을 함께 맞출 수 없어/);
      }
    }
    for(const [L,R] of [[corrected,cancelled],[cancelled,corrected]])for(const side of ['local','remote'])await choice(L,R,side,true);
    for(const field of ['ticker','qty','price']){
      const bad=plain(corrected);row(bad)[field]=field==='ticker'?'111112':row(bad)[field]+1;
      for(const [L,R] of [[bad,cancelled],[cancelled,bad]])for(const side of ['local','remote'])await choice(L,R,side,false);
      const local=plain(bad);local[1].savings={savedAt:'2026-11-13T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
      const planner=await syncTradePair(local,base,h=>setup(h.ctx),bad), assets=await syncAssetOnly(local,bad,base,setup);
      assert.equal(planner.server.published.length,0);assert.equal(assets.server.published.length,0);
      assert.match(planner.h.nodes.syncStatus.textContent,/보유량을 함께 맞출 수 없어/);
      assert.match(assets.status.message,/보유량을 함께 맞출 수 없어/);
    }
  }
});

test('정상 분할로 바뀐 원본만 있는 삭제 계좌는 원장을 새로 만들지 않는다',async()=>{
  const setup=ctx=>vm.runInContext(loadFile('split-adjust.js'),ctx);
  for(const receipt of [true,false]){
    const base=historicalDetachedSale(receipt);
    for(const steps of [[[1,2,{}]],[[2,1,splitPOnly]],[[1,2,splitPOnly],[2,3,splitPOnly]],[[1,2,splitAOnly,'069500']]]){
      const pair=applySplitSeq(splitRunner(),base,steps,true,'source-only');
      if(!pair[0].splitLog?.length)continue;
      assert.ok(!pair[1].allocation.trades?.[saleKey]?.items.some(row=>row.id==='a'));
      const planner=await syncTradePair(pair,base,h=>setup(h.ctx));
      assert.equal(planner.server.published.length,1,planner.h.nodes.syncStatus.textContent);
      const local=plain(pair);local[1].savings={savedAt:'2026-11-13T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
      const assets=await syncAssetOnly(local,pair,base,setup);
      assert.equal(assets.server.published.length,1,assets.status.message);
      if(!receipt){
        assert.ok(!assets.server.record(recordsFiles[1]).allocation.trades?.[saleKey]);
        if(pair[0].splitLog.some(step=>step.plannerTrades.includes(saleKey))){
          const pending=await syncAssetOnly(pair,base,base,setup);
          assert.equal(pending.server.published.length,0);
          assert.match(pending.status.message,/플래너 화면에서 체결과 자산 기록을 함께 동기화/);
        }
      }
    }
  }
});

function detachedCorrectionThenSplit(mode, reverse=false){
  const runner=splitRunner();
  let base;
  if(mode==='separate-symbols'){
    const h=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111')],alloc:testAllocation([
      testAsset('a','111111',24),{...testAsset('b','111111',40),tradeTicker:'069500'},
    ])});
    h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',12],['b',0]]));
    base=readPair(h);
    base[1].allocation.groups[0].items.shift();
    base[1].allocation.trades[saleKey].at=splitAt;
    assert.deepEqual(base[1].allocation.trades[saleKey].items.map(row=>row.id),['a']);
  }else{
    base=historicalDetachedSale(mode==='legacy-total');
    if(mode==='missing'){
      delete base[1].allocation.groups[0].items[0].tradeTicker;
      base[0].plans[0].fills[0].execution.rows.find(row=>row.targetId==='b').ticker='111111';
    }else delete base[1].allocation.trades[saleKey].qty;
  }
  const scopes=(pair)=>pair[0].splitLog.map(s=>s.assetsTrades.includes(saleKey));
  const first=reverse?applySplitSeq(runner,base,[[1,2,{}]],true,'before-edit'):base;
  const edit=openSplitPair(first);
  edit.ctx.recordPlanGroupFill(edit.ctx.state.plans[0],0,new Map([['b',5]]));
  const edited=readPair(edit);
  assert.equal(edited[0].plans[0].fills[0].execution.rows.find(row=>row.targetId==='b').qty,5,mode);
  const steps=mode==='missing'?[[1,2,{}]]:reverse?[[1,2,{},'069500']]:[[1,2,{},'069500'],[1,2,{}]];
  const result=applySplitSeq(runner,edited,steps,true,'after-edit');
  assert.ok(scopes(result).every(Boolean),mode);
  return {base,result};
}

test('6차: 생존 계좌 정정과 정상 분할을 두 화면과 다른 탭에서 받아들인다',async t=>{
  const setup=ctx=>vm.runInContext(loadFile('split-adjust.js'),ctx);
  for(const [mode,reverse] of [['missing',false],['legacy-total',false],['separate-symbols',false],['separate-symbols',true]]){
    await t.test(mode+(reverse?' 역순':''),async()=>{
      const {base,result}=detachedCorrectionThenSplit(mode,reverse);
      const archived=pair=>pair[1].allocation.trades?.[saleKey]?.items.find(row=>row.id==='a');
      const source=pair=>pair[0].plans[0].fills[0].execution.rows.find(row=>row.targetId==='a');
      assert.equal(source(result).qty,source(base).qty*2);
      assert.equal(archived(result)?.shares,mode==='separate-symbols'?archived(base).shares*2:undefined);
      const withSavings=plain(result);withSavings[1].savings={savedAt:'2026-11-24T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
      const planner=await syncTradePair(result,base,h=>setup(h.ctx));
      const assets=await syncAssetOnly(withSavings,result,base,setup);
      assert.equal(planner.server.published.length,1,planner.h.nodes.syncStatus.textContent);
      assert.equal(assets.server.published.length,1,assets.status.message);
      for(const run of [planner,assets]){
        const published=recordsFiles.map(run.server.record);
        assert.deepEqual(archived(published),archived(result));
        assert.deepEqual(source(published),source(result));
      }
      const h=makePlanHarness({realStorage:true,storage:makeStorage({[plannerTradeKey]:JSON.stringify(base[0]),[assetTradeKey]:JSON.stringify(base[1])})});
      for(const file of ['linked-records.js','split-adjust.js'])vm.runInContext(loadFile(file),h.ctx);
      h.storage.setItem(plannerTradeKey,JSON.stringify(result[0]));h.storage.setItem(assetTradeKey,JSON.stringify(result[1]));
      assert.equal(h.assetStore.absorbLocal(),true);
      assert.deepEqual(plain(h.assetStore.doc.allocation.trades),result[1].allocation.trades);

      const cancel=openSplitPair(base);cancel.ctx.recordPlanQuantity(cancel.ctx.state.plans[0],0,0);
      const cancelled=readPair(cancel);
      for(const [toggle,mine,theirs] of [
        ['keepLocal',result,cancelled],['keepRemote',result,cancelled],
        ['keepLocal',cancelled,result],['keepRemote',cancelled,result],
      ]){
        const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(mine[0]),[assetTradeKey]:JSON.stringify(mine[1])}));
        const server=gitRecords(theirs);
        connectRecords(h,server,base);setup(h.ctx);
        const wait=h.ctx.syncNow();await eventually(()=>h.nodes.conflictDialog?.open);
        h.nodes[toggle].dispatch('click');await wait;
        const expected=toggle==='keepLocal'?mine:theirs;
        assert.equal(h.assetStore.status.state,'done',h.nodes.syncStatus.textContent);
        assert.deepEqual(readPair(h)[0].plans[0].fills,expected[0].plans[0].fills);
        assert.deepEqual(server.record(recordsFiles[1]).allocation.trades?.[saleKey]?.items,expected[1].allocation.trades?.[saleKey]?.items);
      }
    });
  }
});

test('6차: 회차 이력은 제외된 삭제 원장이나 수정된 출처를 증명하지 않는다',async()=>{
  const {base,result}=detachedCorrectionThenSplit('separate-symbols');
  const setup=ctx=>vm.runInContext(loadFile('split-adjust.js'),ctx);
  const receipt=pair=>pair[1].allocation.trades[saleKey];
  const archived=pair=>receipt(pair).items.find(row=>row.id==='a');
  const source=pair=>pair[0].plans[0].fills[0].execution.rows.find(row=>row.targetId==='a');
  const rejected=[
    ['정상 변경이 필요한 자산 쪽만 이력에서 제외',pair=>{pair[0].splitLog.at(-1).assetsTrades=[];}],
    ['정상 변경이 필요한 플래너 쪽만 이력에서 제외',pair=>{pair[0].splitLog.at(-1).plannerTrades=[];}],
    ['정상 분할 이력 날짜 위조',pair=>{pair[0].splitLog.at(-1).appliedAt='2026-10-01T00:00:00Z';}],
    ['원장 시각',pair=>{receipt(pair).at='2026-11-02T00:00:00Z';}],
    ['원장 반영량',pair=>{archived(pair).shares--;}],
    ['출처를 다른 회차로 이동',pair=>{pair[1].allocation.trades['sell:stable:1']=receipt(pair);delete pair[1].allocation.trades[saleKey];}],
    ...['ticker','qty','price'].map(field=>['실행 원본 '+field,pair=>{source(pair)[field]=field==='ticker'?'111112':source(pair)[field]+1;}]),
  ];
  const cancel=openSplitPair(base);cancel.ctx.recordPlanQuantity(cancel.ctx.state.plans[0],0,0);
  const cancelled=readPair(cancel);
  for(const [label,alter] of rejected){
    const bad=plain(result);alter(bad);
    const withSavings=plain(bad);withSavings[1].savings={savedAt:'2026-11-24T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
    assert.equal((await syncTradePair(withSavings,base,h=>setup(h.ctx),bad)).server.published.length,0,label);
    assert.equal((await syncAssetOnly(withSavings,bad,base,setup)).server.published.length,0,label);
    for(const toggle of ['keepLocal','keepRemote']){
      const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(bad[0]),[assetTradeKey]:JSON.stringify(bad[1])}));
      const server=gitRecords(cancelled);
      connectRecords(h,server,base);setup(h.ctx);
      const wait=h.ctx.syncNow();await eventually(()=>h.nodes.conflictDialog?.open);
      h.nodes[toggle].dispatch('click');await wait;
      assert.equal(server.published.length,0,label+'/'+toggle);
      assert.match(h.nodes.syncStatus.textContent,/보유량을 함께 맞출 수 없어/,label+'/'+toggle);
    }
  }
});

test('시세·연결 종목이 갱신된 0주 계좌와 삭제 계좌의 연속 분할을 동기화한다',async t=>{
  const loadSplit=ctx=>vm.runInContext(loadFile('split-adjust.js'),ctx);
  for(const refreshed of ['price','ticker'])await t.test(refreshed,async()=>{
    const item={...testAsset('c','111111',0),tradeTicker:refreshed==='price'?'777777':'069500'};
    const h=makePlanHarness({realStorage:true,plans:[makeSellPlan('stable','111111')],alloc:testAllocation([
      testAsset('a','111111',24),testAsset('b','111111',40),item,
    ])});
    h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',12],['b',3]]));
    const base=readPair(h), row=(pair,id)=>pair[0].plans[0].fills[0].execution.rows.find(x=>x.targetId===id);
    base[1].allocation.groups[0].items.shift();
    base[1].allocation.trades[saleKey].at=splitAt;
    assert.deepEqual([row(base,'c').qty,row(base,'c').plannedQty],[0,0]);
    const beforeEdit=plain(base), third=beforeEdit[1].allocation.groups[0].items.find(x=>x.id==='c');
    third.tradeTicker='777777';
    const edit=openSplitPair(beforeEdit);
    runTrade(edit,"priceData={...priceData,stocks:{...assetStore.prices.stocks,'777777':{kind:'국내',asOf:'2026-10-09',close:12000}}}");
    edit.ctx.recordPlanGroupFill(edit.ctx.state.plans[0],0,new Map([['b',5]]));
    const edited=readPair(edit);
    assert.equal(row(edited,'b').qty,5);
    assert.equal(row(edited,'c').ticker,'777777');
    assert.equal(row(edited,'c').price,12000);
    if(refreshed==='price')assert.equal(row(base,'c').price,null);
    else assert.notEqual(row(base,'c').ticker,row(edited,'c').ticker);
    const steps=[[1,2,{},'777777'],[1,2,{}]];
    const result=applySplitSeq(splitRunner(),edited,steps,true,'zero-live');
    assert.ok(result[0].splitLog[0].plannerTrades.includes(saleKey));
    assert.ok(!result[0].splitLog[0].assetsTrades.includes(saleKey));
    assert.equal(row(result,'a').qty,row(base,'a').qty*2);
    assert.equal(row(result,'c').price,6000);
    const ledger=pair=>pair[1].allocation.trades[saleKey].items.find(r=>r.id==='a');
    async function verifyBoth(pair,expected){
      const local=plain(pair);
      local[1].savings={savedAt:'2026-11-24T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
      const planner=await syncTradePair(pair,base,c=>loadSplit(c.ctx));
      const assets=await syncAssetOnly(local,pair,base,loadSplit);
      assert.equal(planner.server.published.length,expected,planner.h.nodes.syncStatus.textContent);
      assert.equal(assets.server.published.length,expected,assets.status.message);
      if(expected)for(const run of [planner,assets]){
        const published=recordsFiles.map(run.server.record);
        assert.deepEqual(row(published,'a'),row(result,'a'));
        assert.deepEqual(ledger(published),ledger(result));
      }
    }
    await verifyBoth(result,1);
    // 짝 검증이 먼저 차단하더라도 삭제 계좌 재생기 자체가 명시적으로 제외된 분할을 인정하면 안 된다.
    const noPlannerScope=plain(result);noPlannerScope[0].splitLog[1].plannerTrades=[];
    const check=vm.runInContext(`(b,c)=>{
      const pair=([planner,assets])=>({planner,assets});
      return linkedRecords.detachedSaleTransition(pair(b),pair(c),pair(b)).check(0,'sell:stable:0','a',false,true);
    }`,splitRunner().ctx);
    assert.equal(check(base,result),'split');
    assert.equal(check(base,noPlannerScope),null);
    for(const change of [
      pair=>{pair[0].splitLog[1].plannerTrades=[];},
      pair=>{pair[0].splitLog[1].assetsTrades=[];},
      pair=>{pair[0].splitLog[1].appliedAt='2026-10-01T00:00:00Z';},
      pair=>{row(pair,'a').price++;},
      pair=>{ledger(pair).shares--;},
    ]){
      const bad=plain(result);change(bad);await verifyBoth(bad,0);
    }
  });
});

test('저축 최단 기록은 다른 탭의 정상 삭제 계좌 분할을 보존하고 불일치는 저장하지 않는다',()=>{
  const {key,pair:base}=detachedDirectSale();
  base[1].savings={savedAt:'2026-01-01',actual:[{ym:'2026-01',total:100}]};
  const converted=applySplitSeq(splitRunner(),base,[[1,2,{}]],true,'savings');
  assert.notEqual(converted[1].allocation.trades[key].items[0].shares,base[1].allocation.trades[key].items[0].shares);
  for(const valid of [true,false]){
    const h=makePlanHarness({realStorage:true,storage:makeStorage({
      [plannerTradeKey]:JSON.stringify(base[0]),[assetTradeKey]:JSON.stringify(base[1]),
    })});
    for(const file of ['linked-records.js','split-adjust.js'])vm.runInContext(loadFile(file),h.ctx);
    const [planner,assets]=plain(converted);
    if(!valid)assets.allocation.trades[key].items[0].shares--;
    h.storage.setItem(plannerTradeKey,JSON.stringify(planner));
    h.storage.setItem(assetTradeKey,JSON.stringify(assets));
    const before=diskPair(h), prior=plain(h.assetStore.doc);
    assert.equal(h.assetStore.saveSavingsMilestone({ym:'2030-12',age:36}),valid);
    assert.equal(h.storage.getItem(plannerTradeKey),before[0]);
    if(valid){
      assert.deepEqual(plain(h.assetStore.doc.allocation.trades[key]),assets.allocation.trades[key]);
      assert.deepEqual(JSON.parse(h.storage.getItem(assetTradeKey)).savings.milestoneRecord,{ym:'2030-12',age:36});
      assert.equal(h.assetStore.localSaveFailed,false);
    }else{
      assert.deepEqual(diskPair(h),before);
      assert.deepEqual(plain(h.assetStore.doc),prior);
      assert.equal(h.assetStore.localSaveFailed,true);
      assert.equal(h.assetStore.status.state,'error');
      assert.match(h.assetStore.status.message,/보유량을 함께 맞출 수 없어/);
    }
  }
});

test('누락을 설명할 생존 계좌가 없는 통합 매도의 가짜 분할 적용 범위를 거부한다',async t=>{
  for(const liveOfSameRound of [false,true])await t.test(liveOfSameRound?'다른 종목의 생존 계좌':'두 계좌 모두 삭제',async()=>{
    const h=makePlanHarness({realStorage:true,plans:[
      makeSellPlan('stable','111111'),makeSellPlan('other','069500'),
    ],alloc:testAllocation([
      testAsset('a','111111',24),testAsset('b','111111',40),testAsset('c','069500',20),
      ...(liveOfSameRound?[{...testAsset('d','111111',0),tradeTicker:'777777'}]:[]),
    ])});
    h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['a',12],['b',3]]));
    const base=readPair(h);
    base[1].allocation.groups[0].items=base[1].allocation.groups[0].items.filter(r=>!['a','b'].includes(r.id));
    base[1].allocation.trades[saleKey].at=splitAt;
    const runner=splitRunner();
    const result=applySplitSeq(runner,base,[[1,2,{},'069500'],[1,2,{}]],true,'unrelated');
    const apply=result[0].splitLog[0];
    assert.equal(apply.planner,true);assert.equal(apply.assets,true);
    assert.ok(!apply.plannerTrades.includes(saleKey)&&!apply.assetsTrades.includes(saleKey));
    assert.ok(result[0].splitLog[1].plannerTrades.includes(saleKey));
    const prove=vm.runInContext(`(b,c)=>{
      const pair=([planner,assets])=>({planner,assets});
      return linkedRecords.detachedSaleTransition(pair(b),pair(c),pair(b)).check(0,'sell:stable:0','a',false,true);
    }`,runner.ctx);
    const loadSplit=ctx=>vm.runInContext(loadFile('split-adjust.js'),ctx);
    async function syncBoth(pair, expected){
      const local=plain(pair);
      local[1].savings={savedAt:'2026-11-24T00:00:00Z',actual:[{ym:'2026-11',amount:100}]};
      const planner=await syncTradePair(pair,base,h=>loadSplit(h.ctx));
      const assets=await syncAssetOnly(local,pair,base,loadSplit);
      assert.equal(planner.server.published.length,expected,planner.h.nodes.syncStatus.textContent);
      assert.equal(assets.server.published.length,expected,assets.status.message);
    }
    assert.equal(prove(base,result),'split');
    await syncBoth(result,1);
    for(const docs of [['plannerTrades'],['assetsTrades'],['plannerTrades','assetsTrades']]){
      const bad=plain(result);
      for(const doc of docs)bad[0].splitLog[0][doc].push(saleKey);
      assert.equal(prove(base,bad),null,docs.join('/'));
      await syncBoth(bad,0);
    }
  });
});

function zeroedSurvivorSplit(mode, liveTicker='069500'){
  const withLedger=!mode.startsWith('legacy-');
  const runner=splitRunner(), init=makePlanHarness({realStorage:true,
    plans:[makeSellPlan('stable','111111'),makeSellPlan('other','069500')],
    alloc:testAllocation([testAsset('a','111111',24),{...testAsset('b','111111',40),tradeTicker:liveTicker},testAsset('c','069500',10)]),
  });
  init.ctx.recordPlanGroupFill(init.ctx.state.plans[0],0,new Map([['a',12],['b',0]]));
  const base=readPair(init), item=base[1].allocation.trades[saleKey];
  base[1].allocation.groups[0].items.shift();item.at=splitAt;
  if(!withLedger){delete item.qty;item.items=[];}
  base[1].savings={savedAt:'2026-01-01T00:00:00Z',actual:[{ym:'2026-01',amount:100}]};
  const enter=(pair,count)=>{
    const h=openSplitPair(pair);h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['b',count]]));
    const saved=readPair(h);saved[1].savings=base[1].savings;
    assert.equal(saved[0].plans[0].fills[0].execution.rows.find(row=>row.targetId==='b').qty,count);
    return saved;
  };
  let current=enter(base,5);
  if(mode==='before-second'){
    current=applySplitSeq(runner,current,[[1,2,{},'069500']],true,'first');
    assert.ok(current[0].splitLog[0].assetsTrades.includes(saleKey));
    current=enter(current,0);
    current=applySplitSeq(runner,current,[[1,2,{}]],true,'second');
  }else{
    current=applySplitSeq(runner,current,!withLedger?[[1,2,{}]]:[[1,2,{},mode==='unrelated-scope'?'069500':liveTicker],[1,2,{}]],true,'both');
    const receiptBeforeZero=current[1].allocation.trades[saleKey];
    current=enter(current,0);
    // 저장 경로에 따라 총계가 남은 옛 기록도 불러올 수 있어, 행 없는 총계를 별도 입력으로 대조한다.
    if(mode==='legacy-retained'){
      const qty=current[0].plans[0].fills[0].execution.rows.find(r=>r.targetId==='a').qty;
      current[1].allocation.trades={[saleKey]:{...receiptBeforeZero,qty,items:[]}};
    }
  }
  assert.equal(!!current[1].allocation.trades?.[saleKey]?.items.some(row=>row.id==='b'),false);
  if(withLedger)assert.equal(current[1].allocation.trades[saleKey].items.find(row=>row.id==='a')?.shares,-24);
  else if(mode==='legacy-retained')assert.deepEqual([current[1].allocation.trades[saleKey].qty,current[1].allocation.trades[saleKey].items],[24,[]]);
  else assert.ok(!current[1].allocation.trades?.[saleKey]);
  return {base,current};
}

test('생존 계좌 입력·분할 후 0으로 정정하면 삭제 계좌의 분할을 두 화면과 로컬에서 보존한다',async t=>{
  const loadSplit=ctx=>vm.runInContext(loadFile('split-adjust.js'),ctx);
  const prove=vm.runInContext(`(b,c)=>{
    const pair=([planner,assets])=>({planner,assets});
    return linkedRecords.detachedSaleTransition(pair(b),pair(c),pair(b)).check(0,'sell:stable:0','a',false,!!b[1].allocation.trades?.['sell:stable:0']?.items.some(row=>row.id==='a'));
  }`,splitRunner().ctx);
  for(const mode of ['before-second','after-both','legacy-total','legacy-retained'])await t.test(mode,async()=>{
    const {base,current}=zeroedSurvivorSplit(mode);
    const mine=plain(current);mine[1].savings={...base[1].savings,milestoneRecord:{ym:'2030-12'}};
    assert.equal(prove(base,current),'split');
    const planner=await syncTradePair(current,base,h=>loadSplit(h.ctx));
    const assets=await syncAssetOnly(mine,current,base,loadSplit);
    assert.equal(planner.server.published.length,1,planner.h.nodes.syncStatus.textContent);
    assert.equal(assets.server.published.length,1,assets.status.message);
    for(const result of [planner,assets])
      assert.deepEqual(result.server.record(recordsFiles[1]).allocation.trades?.[saleKey],current[1].allocation.trades?.[saleKey]);
    for(const op of ['absorbLocal','saveSavingsMilestone']){
      const h=makePlanHarness({realStorage:true,storage:makeStorage({
        [plannerTradeKey]:JSON.stringify(base[0]),[assetTradeKey]:JSON.stringify(base[1]),
      })});
      for(const file of ['linked-records.js','split-adjust.js'])vm.runInContext(loadFile(file),h.ctx);
      h.storage.setItem(plannerTradeKey,JSON.stringify(current[0]));
      h.storage.setItem(assetTradeKey,JSON.stringify(current[1]));
      assert.equal(await h.assetStore[op]({ym:'2030-12',age:36}),true,op);
      const saved=readPair(h);
      assert.deepEqual(saved[1].allocation.trades?.[saleKey],current[1].allocation.trades?.[saleKey]);
      if(op==='saveSavingsMilestone')assert.deepEqual(saved[1].savings.milestoneRecord,{ym:'2030-12',age:36});
    }
  });
});

test('0으로 되돌린 생존 계좌도 무관한 종목의 분할 범위 근거는 아니다',async()=>{
  const {base,current}=zeroedSurvivorSplit('unrelated-scope','111111');
  const first=current[0].splitLog[0];
  assert.equal(first.ticker,'069500');
  assert.ok(!first.plannerTrades.includes(saleKey)&&!first.assetsTrades.includes(saleKey));
  const loadSplit=ctx=>vm.runInContext(loadFile('split-adjust.js'),ctx);
  const check=vm.runInContext(`(b,c)=>{
    const pair=([planner,assets])=>({planner,assets});
    return linkedRecords.detachedSaleTransition(pair(b),pair(c),pair(b)).check(0,'sell:stable:0','a',false,true);
  }`,splitRunner().ctx);
  assert.equal(check(base,current),'split');
  for(const scopes of [['plannerTrades'],['assetsTrades'],['plannerTrades','assetsTrades']]){
    const bad=plain(current);
    for(const name of scopes)bad[0].splitLog[0][name].push(saleKey);
    assert.equal(check(base,bad),null,scopes.join('/'));
    const mine=plain(bad);mine[1].savings={...base[1].savings,milestoneRecord:{ym:'2030-12'}};
    assert.equal((await syncTradePair(bad,base,h=>loadSplit(h.ctx))).server.published.length,0);
    assert.equal((await syncAssetOnly(mine,bad,base,loadSplit)).server.published.length,0);
  }
});

async function splitThenChangeCurrentAccount(mode){
  const base=mode==='X4'?zeroedSurvivorSplit('after-both').base:historicalDetachedSale(mode!=='X1');
  if(mode==='X2'||mode==='X3')delete base[1].allocation.trades[saleKey].qty;
  base[1].savings={savedAt:'2026-01-01T00:00:00Z',actual:[{ym:'2026-01',amount:100}]};
  const step=(input,n)=>{
    const h=openSplitPair(input);
    assert.equal(h.ctx.recordPlanGroupFill(h.ctx.state.plans[0],0,new Map([['b',n]])),true);
    const saved=readPair(h);saved[1].savings=base[1].savings;
    assert.equal(saved[0].plans[0].fills[0].execution.rows.find(row=>row.targetId==='b').qty,n);
    return saved;
  };
  const added=step(base,5);
  const adjusted=applySplitSeq(splitRunner(),added,mode==='X3'?[[1,2,{}]]:[[1,2,{},'069500'],[1,2,{}]],true,'sequence');
  const settled=step(adjusted,0);
  if(mode!=='X4')return {base,settled};
  const edit=openSplitPair(settled);
  const allocation=plain(edit.assetStore.doc.allocation);
  allocation.groups[0].items.find(row=>row.id==='b').tradeTicker='777777';
  assert.equal(await edit.assetStore.saveSection('allocation',allocation),true);
  const saved=readPair(edit);saved[1].savings=base[1].savings;
  assert.equal(saved[1].allocation.groups[0].items.find(row=>row.id==='b').tradeTicker,'777777');
  return {base,settled:saved};
}

test('과거 체결 정정·분할 뒤 0주 또는 연결 ETF 변경을 실제 기록 흐름에서 보존한다',async t=>{
  const loadSplit=ctx=>vm.runInContext(loadFile('split-adjust.js'),ctx);
  const check=vm.runInContext(`(b,c)=>{
    const pair=([planner,assets])=>({planner,assets});
    return linkedRecords.detachedSaleTransition(pair(b),pair(c),pair(b)).check(0,'sell:stable:0','a',false,
      !!b[1].allocation.trades?.['sell:stable:0']?.items.some(row=>row.id==='a'));
  }`,splitRunner().ctx);
  for(const mode of ['X1','X2','X3','X4'])await t.test(mode,async()=>{
    const {base,settled}=await splitThenChangeCurrentAccount(mode);
    assert.equal(check(base,settled),'split');
    const local=plain(settled);local[1].savings={...base[1].savings,milestoneRecord:{ym:'2030-12'}};
    const planner=await syncTradePair(settled,base,h=>loadSplit(h.ctx));
    const assets=await syncAssetOnly(local,settled,base,loadSplit);
    assert.equal(planner.server.published.length,1,planner.h.nodes.syncStatus.textContent);
    assert.equal(assets.server.published.length,1,assets.status.message);
    for(const run of [planner,assets])assert.deepEqual(run.server.record(recordsFiles[1]).allocation.trades?.[saleKey],
      settled[1].allocation.trades?.[saleKey]);
    for(const op of ['absorbLocal','saveSavingsMilestone']){
      const h=makePlanHarness({realStorage:true,storage:makeStorage({
        [plannerTradeKey]:JSON.stringify(base[0]),[assetTradeKey]:JSON.stringify(base[1]),
      })});
      for(const file of ['linked-records.js','split-adjust.js'])vm.runInContext(loadFile(file),h.ctx);
      h.storage.setItem(plannerTradeKey,JSON.stringify(settled[0]));h.storage.setItem(assetTradeKey,JSON.stringify(settled[1]));
      assert.equal(await h.assetStore[op]({ym:'2030-12',age:36}),true,op);
      const saved=readPair(h);
      assert.deepEqual(saved[1].allocation.trades?.[saleKey],settled[1].allocation.trades?.[saleKey]);
      if(op==='saveSavingsMilestone')assert.deepEqual(saved[1].savings.milestoneRecord,{ym:'2030-12',age:36});
    }
  });
});

test('나중에 바꾼 연결 ETF를 과거 체결 원장의 분할 적용 근거로 쓰지 않는다',async()=>{
  const {base,settled}=await splitThenChangeCurrentAccount('X4');
  // 새 연결 ETF의 보유량만 바뀌는 정상 이력을 만든 뒤 원장 적용 범위만 바꿔 대조한다.
  const runner=splitRunner();
  const legit=applySplitSeq(runner,settled,[[1,2,{},'777777']],true,'new-link');
  const last=legit[0].splitLog.at(-1);
  assert.equal(last.assets,true);
  assert.ok(!last.assetsTrades.includes(saleKey));
  const equivalent=vm.runInContext(`(b,c)=>{
    const pair=([planner,assets])=>({planner,assets});
    return linkedRecords.detachedSaleTransition(pair(b),pair(c),pair(b)).check(0,'sell:stable:0','a',false,true);
  }`,runner.ctx);
  assert.equal(equivalent(base,legit),'split');
  const bad=plain(legit);bad[0].splitLog.at(-1).assetsTrades.push(saleKey);
  assert.equal(equivalent(base,bad),null);
  const loadSplit=ctx=>vm.runInContext(loadFile('split-adjust.js'),ctx);
  const mine=plain(bad);mine[1].savings={...base[1].savings,milestoneRecord:{ym:'2030-12'}};
  assert.equal((await syncTradePair(bad,base,h=>loadSplit(h.ctx))).server.published.length,0);
  assert.equal((await syncAssetOnly(mine,bad,base,loadSplit)).server.published.length,0);
});

test('플래너와 자산의 pagehide는 하나의 Git 기록 게시를 공유한다',async()=>{
  const h=makeStorageSale(),base=readPair(h),server=gitRecords(base);
  connectRecords(h,server,base);
  vm.runInContext(loadFile('page-leave.js'),h.ctx);
  const original=server.fetch,refs=[];
  h.ctx.fetch=(url,options)=>{
    if(options.method==='PATCH')refs.push(options.keepalive);
    return original(url,options);
  };
  await h.ctx.syncNow();
  refs.length=0;server.published.length=0;
  h.ctx.recordPlanFill(h.ctx.state.plans[0],0,5);
  assert.equal(runTrade(h,'pageLeave.hasPending("planner",sync.repo)&&pageLeave.hasPending("assets",sync.repo)'),true);
  h.fire('pagehide',{});h.fire('pagehide',{});
  await runTrade(h,'sync.running');
  assert.deepEqual(refs,[true]);
  assert.equal(server.published.length,1);
  assert.deepEqual(recordsOutcome(server),[5,15,5]);
  assert.equal(runTrade(h,'pageLeave.hasPending("planner",sync.repo)||pageLeave.hasPending("assets",sync.repo)'),false);
});

test('가려진 화면의 충돌은 대기열을 보존하고 돌아와 기존 선택으로 동기화한다',async()=>{
  const h=makeStorageSale(),base=readPair(h),server=gitRecords(base);
  connectRecords(h,server,base);
  vm.runInContext(loadFile('page-leave.js'),h.ctx);
  await h.ctx.syncNow();
  server.published.length=0;
  h.ctx.state.plans[0].note='이 기기의 가상 메모';
  h.ctx.save();
  const other=plain(server.record(recordsFiles[0]));other.plans[0].note='다른 기기의 가상 메모';
  server.change({[recordsFiles[0]]:other});
  h.fire('pagehide',{});
  await runTrade(h,'sync.running');
  assert.equal(server.published.length,0);
  assert.equal(h.nodes.conflictDialog.open,false);
  assert.equal(runTrade(h,'pageLeave.hasPending("planner",sync.repo)'),true);
  const work=h.ctx.syncNow();
  await eventually(()=>h.nodes.conflictDialog?.open);
  h.nodes.keepLocal.dispatch('click');
  await work;
  assert.equal(server.published.length,1);
  assert.equal(server.record(recordsFiles[0]).plans[0].note,'이 기기의 가상 메모');
  assert.equal(runTrade(h,'pageLeave.hasPending("planner",sync.repo)'),false);
});

test('공유 동기화도 자산만 대기 중이면 503보다 먼저 온 온라인 신호로 실제 ref 게시 한 번을 재개한다',async()=>{
  const h=makeStorageSale(),base=readPair(h),server=gitRecords(base);
  connectRecords(h,server,base);vm.runInContext(loadFile('page-leave.js'),h.ctx);
  runTrade(h,'assetStore.start()');await runTrade(h,'sync.running');
  const key='pageLeave.hasPending("assets",sync.repo)';server.published.length=0;server.requests.length=0;
  await runTrade(h,'(assetStore.doc.allocation.groups[0].items[0].target=55,assetStore.saveSection("allocation"))');
  assert.equal(runTrade(h,key),true);
  assert.equal(runTrade(h,'pageLeave.hasPending("planner",sync.repo)'),false);
  let release;
  server.beforeRef=async()=>{server.beforeRef=null;await new Promise(resolve=>release=resolve);return new Response('{}',{status:503});};
  h.ctx.document.hidden=true;h.fire('pagehide',{});await eventually(()=>!!release);
  h.fire('online',{});h.fire('online',{});release();
  await runTrade(h,'sync.running');for(let i=0;i<12;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(server.requests.filter(r=>r.method==='PATCH').length,2);
  assert.equal(server.published.length,1);assert.equal(runTrade(h,key),false);
});

test('가려진 공유 탭의 자산만 재연결은 충돌 창 없이 보이는 화면의 선택으로 넘긴다',async()=>{
  let h=makeStorageSale();const base=readPair(h);
  const changed=plain(base[1]);changed.allocation.groups[0].items[0].target=77;
  const server=gitRecords([base[0],changed]);
  connectRecords(h,server,null);
  h.storage.setItem('etf-planner-sync-base:'+recordsRepo,JSON.stringify(base[0]));
  runTrade(h,'loadConfig()');
  vm.runInContext(loadFile('page-leave.js'),h.ctx);
  h.ctx.document.hidden=true;h.ctx.navigator.onLine=false;
  runTrade(h,'assetStore.start()');
  h.ctx.navigator.onLine=true;runTrade(h,'pageLeave.markPending("assets",sync.repo)');
  server.requests.length=0;h.fire('online',{});
  for(let i=0;i<12;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.nodes.conflictDialog.open,false);
  assert.equal(server.requests.some(r=>r.path.startsWith('/contents/')),false);
  assert.equal(server.published.length,0);
  assert.equal(runTrade(h,'pageLeave.hasPending("assets",sync.repo)'),true);
  h.ctx.document.hidden=false;const work=h.ctx.syncNow();await eventually(()=>h.nodes.conflictDialog.open);
  h.nodes.keepLocal.dispatch('click');await work;assert.equal(server.published.length,1);
});

test('자산 재연결 조회가 끝나기 전에 플래너 탭이 보이면 숨은 충돌을 이어서 선택할 수 있다',async()=>{
  const h=makeStorageSale(),base=readPair(h);
  const other=plain(base[1]);other.allocation.groups[0].items[0].target=81;
  const server=gitRecords([base[0],other]);connectRecords(h,server,null);
  h.storage.setItem('etf-planner-sync-base:'+recordsRepo,JSON.stringify(base[0]));
  runTrade(h,'loadConfig()');
  vm.runInContext(loadFile('page-leave.js'),h.ctx);
  h.ctx.document.hidden=true;h.ctx.navigator.onLine=false;runTrade(h,'assetStore.start()');h.ctx.navigator.onLine=true;
  runTrade(h,'pageLeave.markPending("assets",sync.repo)');
  const read=server.fetch;let release;
  h.ctx.fetch=async(url,options)=>{
    if(!release&&url.includes('/git/ref/heads/main'))await new Promise(resolve=>release=resolve);
    return read(url,options);
  };
  h.fire('online',{});await eventually(()=>!!release);
  assert.equal(h.nodes.conflictDialog.open,false);
  h.ctx.document.hidden=false;h.fireDocument('visibilitychange',{});
  release();await eventually(()=>h.nodes.conflictDialog.open);
  const pending=runTrade(h,'plannerResumeRunning');
  h.nodes.keepLocal.dispatch('click');await pending;
  assert.equal(server.published.length,1);
  assert.equal(runTrade(h,'pageLeave.hasPending("assets",sync.repo)'),false);
});

test('플래너 자산 복구의 조회 중 숨기면 기존 충돌 창을 다음 표시까지 보류한다',async()=>{
  const h=makeStorageSale(),base=readPair(h);
  const other=plain(base[1]);other.allocation.groups[0].items[0].target=91;
  const server=gitRecords([base[0],other]);connectRecords(h,server,null);
  h.storage.setItem('etf-planner-sync-base:'+recordsRepo,JSON.stringify(base[0]));runTrade(h,'loadConfig()');
  vm.runInContext(loadFile('page-leave.js'),h.ctx);
  h.ctx.navigator.onLine=false;runTrade(h,'assetStore.start()');h.ctx.navigator.onLine=true;
  runTrade(h,'pageLeave.markPending("assets",sync.repo)');
  const read=server.fetch;let release,paused=false;
  h.ctx.fetch=async(url,options)=>{
    if(!paused&&url.includes('/git/ref/heads/main')){paused=true;await new Promise(resolve=>release=resolve);}
    return read(url,options);
  };
  h.fire('online',{});await eventually(()=>!!release);
  const inFlight=runTrade(h,'sync.running');
  h.ctx.document.hidden=true;h.fireDocument('visibilitychange',{});release();
  for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));
  if(h.nodes.conflictDialog.open){h.nodes.keepLocal.dispatch('click');await inFlight;assert.fail('숨은 화면에서 충돌을 묻지 않는다');}
  await inFlight;
  assert.equal(server.published.length,0);
  h.ctx.document.hidden=false;h.fireDocument('visibilitychange',{});await eventually(()=>h.nodes.conflictDialog.open);
  const visible=runTrade(h,'sync.running');h.nodes.keepLocal.dispatch('click');await visible;
  assert.equal(server.published.length,1);
});

test('다른 탭 저장으로 오래된 플래너 조회를 다시 실행해도 숨은 동안 시세와 충돌을 열지 않는다',async()=>{
  const h=makeStorageSale(),base=readPair(h),server=gitRecords(base);
  connectRecords(h,server,base);vm.runInContext(loadFile('page-leave.js'),h.ctx);
  await h.ctx.syncNow();
  const other=plain(base[0]);other.plans[0].note='원격의 가상 수정';
  server.change({[recordsFiles[0]]:other});
  h.ctx.state.plans[0].note='이 기기의 가상 수정';h.ctx.save();
  h.ctx.document.hidden=true;let follow,release,paused=false;
  h.ctx.setTimeout=(callback,delay)=>{if(delay===300)follow=callback;return 1;};
  const request=server.fetch;
  h.ctx.fetch=async(url,options)=>{
    if(!paused&&url.includes('/git/ref/heads/main')){paused=true;await new Promise(resolve=>release=resolve);}
    return request(url,options);
  };
  server.requests.length=0;server.published.length=0;h.fire('online',{});await eventually(()=>!!release);
  const pending=runTrade(h,'sync.running');
  const peer=JSON.parse(h.storage.getItem(plannerTradeKey));peer.plans[0].note='다른 탭의 가상 최신 수정';
  h.storage.setItem(plannerTradeKey,JSON.stringify(peer));release();await pending;
  assert.equal(typeof follow,'function');
  follow();const retry=runTrade(h,'sync.running');
  for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));
  const hiddenConflict=h.nodes.conflictDialog.open;
  if(hiddenConflict)h.nodes.keepLocal.dispatch('click');
  await retry;
  assert.equal(server.requests.some(r=>r.path.startsWith('/contents/')),false);
  assert.equal(hiddenConflict,false);assert.equal(server.published.length,0);
  h.ctx.document.hidden=false;const visible=h.ctx.syncNow();await eventually(()=>h.nodes.conflictDialog.open);
  h.nodes.keepLocal.dispatch('click');await visible;assert.equal(server.published.length,1);
});

test('다른 탭 저장 뒤 자산 단독 재시도도 숨은 동안 시세와 최초 선택을 보류한다',async()=>{
  const base=readPair(makeStorageSale()),local=plain(base),remote=plain(base);
  local[1].allocation.groups[0].items[0].target=55;
  remote[1].allocation.groups[0].items[0].target=95;
  let ctx,follow,readiness,changed=false;
  const {server,status}=await syncAssetOnly(local,remote,[base[0],null],(context,store)=>{
    ctx=context;ctx.document.hidden=true;
    ctx.setTimeout=(fn,delay)=>{if(delay===300)follow=fn;return 1;};ctx.clearTimeout=()=>{};
    const read=ctx.fetch;
    ctx.fetch=async(url,options)=>{
      const response=await read(url,options);
      if(!changed&&url.includes('/git/ref/heads/main')){
        changed=true;
        const peer=JSON.parse(store.getItem(assetTradeKey));
        peer.allocation.groups[0].items[0].target=61;
        store.setItem(assetTradeKey,JSON.stringify(peer));
      }
      return response;
    };
    readiness=()=>vm.runInContext('assetStore.status',ctx);
  });
  assert.equal(changed,true);assert.equal(status.state,'pending');assert.equal(typeof follow,'function');
  server.requests.length=0;follow();await eventually(()=>!readiness().busy);
  assert.equal(server.requests.filter(r=>r.path.startsWith('/contents/')).length,0);
  assert.equal(readiness().choice,false);assert.equal(server.published.length,0);
  ctx.document.hidden=false;await vm.runInContext('assetStore.sync()',ctx);
  assert.equal(readiness().choice,true);
});

test('공유 게시 중 숨은 재충돌은 복귀 후 다시 선택할 수 있다',async t=>{
  for(const onlyAsset of [false,true])await t.test(onlyAsset?'자산만':'플래너만',async()=>{
    const h=makeStorageSale(),base=readPair(h),server=gitRecords(base);
    connectRecords(h,server,onlyAsset?null:base);
    if(onlyAsset)h.storage.setItem('etf-planner-sync-base:'+recordsRepo,JSON.stringify(base[0]));
    runTrade(h,'loadConfig()');
    vm.runInContext(loadFile('page-leave.js'),h.ctx);
    const idx=onlyAsset?1:0,name=recordsFiles[idx],remote=plain(base[idx]);
    const edit=(doc,step)=>{if(onlyAsset)doc.allocation.groups[0].items[0].target=step;else doc.plans[0].note='가상 메모 '+step;};
    edit(remote,61);server.change({[name]:remote});
    if(onlyAsset)await runTrade(h,'(assetStore.doc.allocation.groups[0].items[0].target=56,assetStore.saveSection("allocation"))');
    else {edit(h.ctx.state,56);h.ctx.save();}
    let pause=false,release;
    const fetch=server.fetch;
    h.ctx.fetch=async(url,options)=>{
      if(pause&&url.includes('/git/ref/heads/main')){
        pause=false;await new Promise(resolve=>release=resolve);
      }
      return fetch(url,options);
    };
    const first=h.ctx.syncNow();await eventually(()=>h.nodes.conflictDialog.open);
    pause=true;h.nodes.keepLocal.dispatch('click');await eventually(()=>!!release);
    const changed=plain(remote);edit(changed,72);server.change({[name]:changed});
    h.ctx.document.hidden=true;h.fireDocument('visibilitychange',{});release();await first;
    assert.equal(h.nodes.conflictDialog.open,false);assert.equal(server.published.length,0);
    h.ctx.document.hidden=false;h.fireDocument('visibilitychange',{});await eventually(()=>h.nodes.conflictDialog.open);
    const visible=runTrade(h,'sync.running');h.nodes.keepLocal.dispatch('click');await visible;
    assert.equal(server.published.length,1);
  });
});

test('플래너와 자산의 자동 시세 잠금이 기다리는 사이 숨기면 발송하지 않는다',async t=>{
  for(const onlyAsset of [false,true])for(const stage of ['cache','lease'])await t.test((onlyAsset?'자산 단독':'플래너')+' '+stage,async()=>{
    const base=readPair(makeStorageSale());
    let hold,release,requests;
    const capture=(ctx,store,server)=>{
      requests=server.requests;
      const original=store.locks.request.bind(store.locks);
      if(stage==='cache')hold=original('etf-planner-assets-prices',()=>new Promise(resolve=>release=resolve));
      else store.locks.query=async()=>({held:[]});
      store.locks.request=(name,...args)=>{
        if(stage==='lease'&&name.startsWith('etf-planner-assets-prices:read:')&&!release){
          return new Promise(resolve=>{
            release=()=>{ctx.document.hidden=true;resolve(original(name,...args));};
          });
        }
        const ready=original(name,...args);
        if(stage==='cache'&&name==='etf-planner-assets-prices'&&!ctx.document.hidden)ctx.document.hidden=true;
        return ready;
      };
    };
    let done;
    if(onlyAsset)done=syncAssetOnly(base,base,base,capture,false);
    else{
      const h=makeStorageSale(),server=gitRecords(base);connectRecords(h,server,base);capture(h.ctx,h.storage,server);
      done=h.ctx.syncNow();
    }
    await eventually(()=>!!release);
    for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));
    release();await hold;await done;
    assert.equal(requests.filter(r=>r.path==='/contents/etf-planner-prices.json').length,0);
  });
});

const leavePrompt=h=>{
  const event={preventDefault(){this.defaultPrevented=true;}};
  h.fire('beforeunload',event);
  assert.equal(event.returnValue,event.defaultPrevented?'':undefined);
  return !!event.defaultPrevented;
};

function queuedWriteHarness(){
  const h=makePlanHarness({realStorage:true,realLeave:true,
    plans:[makeSellPlan('stable','111111')],alloc:testAllocation([testAsset('a','111111',20)])});
  const asset=readPair(h)[1];
  asset.savings={};
  h.storage.setItem(assetTradeKey,JSON.stringify(asset));
  assert.equal(h.assetStore.absorbLocal(),true);
  return h;
}

function startLinkedFill(h){
  return runTrade(h,`(()=>{
    const original=saveLinkedTrade;let pending;
    saveLinkedTrade=(...args)=>(pending=original(...args));
    try{recordPlanFill(state.plans[0],0,4);return pending;}
    finally{saveLinkedTrade=original;}
  })()`);
}
const pendingLocalWrites=[
  ['연동 체결',startLinkedFill],
  ['분할매수 체결 구역',h=>h.assetStore.saveAllocationTrade(()=>{
    h.assetStore.doc.allocation.groups[0].items[0].shares=21;
    return h.assetStore.saveSection('allocation');
  })],
  ['저축 최단 기록',h=>h.assetStore.saveSavingsMilestone({ym:'2030-12',age:35})],
  ['자산 백업 복원',h=>{
    const incoming=readPair(h)[1];
    incoming.allocation.groups[0].items[0].shares=32;
    return h.assetStore.restore(incoming);
  }],
  ['플래너 백업·알림 보관 공통 저장',h=>{
    const next=readPair(h)[0];
    next.plans[0].note='합성 보관 메모';
    return h.ctx.storePlanner(next);
  }],
];

for(const [name,write] of pendingLocalWrites)test(`8차 Web Lock: ${name} 대기부터 확정 또는 실패 원복까지 보호한다`,async()=>{
  for(const failure of [false,true]){
    const h=queuedWriteHarness();
    h.ctx.navigator.onLine=false;
    assert.equal(leavePrompt(h),false,'대기 전에는 경고 없음');
    const before=diskPair(h),restore=failure?failTradeWrite(h,key=>[plannerTradeKey,assetTradeKey].includes(key)):()=>{};
    let release;
    const holder=h.storage.locks.request('etf-planner-linked-trade',{},()=>new Promise(resolve=>{release=resolve;}));
    const save=write(h);
    const finished=Promise.resolve(save).catch(()=>false);
    try{
      assert.equal(leavePrompt(h),true,'저장을 제출한 즉시 오프라인이어도 보호');
      await Promise.resolve();await Promise.resolve();
      assert.deepEqual(diskPair(h),before,'다른 탭의 잠금이 쓰기보다 먼저');
      assert.equal(leavePrompt(h),true,'기기 기록이 바뀌기 전 경고 유지');
    }finally{
      release();await holder;await finished;restore();
    }
    assert.equal(leavePrompt(h),false,'기기 쓰기 성공 또는 실패 뒤 대기 보호 해제');
    if(failure)assert.deepEqual(diskPair(h),before,'실패한 기기 쓰기는 원복');
    else assert.notDeepEqual(diskPair(h),before,'잠금을 얻으면 실제 기기 기록 갱신');
  }
});

test('8차 Web Lock: 연동 체결이 대기 중이면 내부 링크 4초 만료도 경고를 우회하지 않는다',async()=>{
  const h=queuedWriteHarness(),elapsed=new Map();
  h.ctx.setTimeout=(fn,ms)=>{elapsed.set(ms,fn);return ms;};
  h.ctx.clearTimeout=ms=>elapsed.delete(ms);
  h.ctx.URL=URL;
  h.ctx.location.assign=()=>{promptOnAssign=leavePrompt(h);};
  let promptOnAssign;
  runTrade(h,`sync.repo="example/private-records";sync.token="fake-token";sync.failed=false;sync.running=new Promise(()=>{})`);
  let release;
  const held=h.storage.locks.request('etf-planner-linked-trade',{},()=>new Promise(resolve=>{release=resolve;}));
  const save=startLinkedFill(h);
  const link={closest:s=>s==='a[href]'?link:null,hasAttribute:()=>false,getAttribute:()=>'/assets.html'};
  const click={button:0,target:link,preventDefault(){this.defaultPrevented=true;}};
  try{
    h.fireDocument('click',click);
    assert.equal(click.defaultPrevented,true);
    elapsed.get(4000)();
    for(let i=0;i<12;i++)await Promise.resolve();
    assert.equal(promptOnAssign,true);
  }finally{release();await held;await save;}
  assert.deepEqual(saleStorageOutcome(h),[4,16,true]);
});

test('8차 Web Lock: 원격 실패·충돌·기기 오류는 연동 체결의 로컬 대기 보호를 끄지 않는다',async()=>{
  for(const field of ['failed','blocked','localFailed']){
    const h=queuedWriteHarness();
    runTrade(h,`sync.repo="example/private-records";sync.token="fake-token";sync.${field}=true`);
    let release;
    const held=h.storage.locks.request('etf-planner-linked-trade',{},()=>new Promise(resolve=>{release=resolve;}));
    const save=startLinkedFill(h);
    try{assert.ok(save?.then);assert.equal(leavePrompt(h),true,field);}
    finally{release();await held;await save;}
    assert.deepEqual(saleStorageOutcome(h),[4,16,true]);
  }
});

function submitLockedFutureRebuy(h){
  vm.runInContext(loadFile("futures-plan.js"),h.ctx);
  h.ctx.state.futures.positions=[{month:"202612",contracts:4,settlementPrice:1450}];
  h.ctx.state.futures.rebuy={lowPrice:1400,floorPrice:1300,contracts:4,steps:2};
  assert.equal(h.ctx.save(),true);
  const dialog=h.ctx.document.getElementById('futureRebuyDialog'),fields=new Map();
  Object.defineProperty(dialog,'innerHTML',{set(html){
    for(const m of html.matchAll(/<input data-fr-field="([^"]+)"[^>]*>/g)){
      const input=makeEl('','input');
      input.dataset.frField=m[1];
      input.value=parseAttr(m[0],"value")||"";
      if(/\bdata-money(?=\s)/.test(m[0]))input.setAttribute('data-money','');
      fields.set(m[1],input);
    }
  }});
  dialog.querySelectorAll=selector=>selector==='[data-fr-field]'?[...fields.values()]:[];
  dialog.querySelector=selector=>selector==='[data-fr-field="floorPrice"]'?fields.get('floorPrice'):null;
  for(const id of ['frCuts','frBuys','toggleFutureBuys','toggleFutureCuts','toggleFutureStages'])
    h.ctx.document.getElementById(id).querySelector=()=>makeEl();
  h.ctx.openFutureRebuyDialog();
  fields.get('lowPrice').value='1410';
  return ()=>h.ctx.document.getElementById('futureRebuyForm').onsubmit({preventDefault(){}});
}
function submitLockedSplit(h){
  for(const file of ['split-adjust.js','split-dialog.js'])vm.runInContext(loadFile(file),h.ctx);
  runTrade(h,'splitDialog.initialize();splitDialog.open("111111")');
  h.ctx.document.getElementById('splitForm').onsubmit({preventDefault(){}});
  assert.equal(h.ctx.document.getElementById('splitApply').disabled,false);
  return ()=>h.ctx.document.getElementById('splitApply').onclick();
}
function submitFuturePlanStorage(h){
  vm.runInContext(loadFile('futures-plan.js'),h.ctx);
  return ()=>runTrade(h,'saveFutureBuyPlanWhenReady(()=>savePlannerNow({...state,futures:{...state.futures,note:"합성 선물 메모"}},"futures"))');
}
for(const [name,prepare] of [['달러선물 손절·재매수 제출',submitLockedFutureRebuy],
  ['액면분할 반영',submitLockedSplit],['달러선물 분할매수 저장',submitFuturePlanStorage]]){
  test(`8차 Web Lock: ${name}의 바깥 잠금 대기에 이탈 경고가 뜬다`,async()=>{
    const h=queuedWriteHarness(),submit=prepare(h),before=diskPair(h);
    let release;
    const locked=h.storage.locks.request('etf-planner-linked-trade',{},()=>new Promise(resolve=>{release=resolve;}));
    const saved=submit();
    try{
      assert.ok(saved?.then);
      assert.equal(leavePrompt(h),true);
      assert.deepEqual(diskPair(h),before);
    }finally{release();await locked;await saved;}
    assert.notDeepEqual(diskPair(h),before);
    assert.equal(leavePrompt(h),false);
  });
}

const leaveLockKey='etf-planner-linked-trade';

test('저장 보호: 읽기 전용 잠금 대기는 로컬 경고를 켜지 않는다',async()=>{
  const h=queuedWriteHarness();
  let release;
  const held=h.storage.locks.request(leaveLockKey,{},()=>new Promise(resolve=>release=resolve));
  let reads=0;h.ctx.didRead=()=>reads++;
  const read=runTrade(h,'tradeStorage.run(didRead)');
  try{
    assert.ok(read?.then);
    assert.equal(reads,0,'읽기는 실제 저장 잠금 뒤에서 대기');
    assert.equal(leavePrompt(h),false);
  }finally{release();await held;await read;}
  assert.equal(reads,1);
  assert.equal(leavePrompt(h),false);
});

test('저장 보호: 두 화면의 원격 조회가 잠금 대기 중 오프라인이 되어도 로컬 경고가 남지 않는다',async t=>{
  for(const screen of ['플래너','자산 단독'])await t.test(screen,async()=>{
    const planner=queuedWriteHarness(),base=readPair(planner),server=gitRecords(base);
    let tab,release,held,queued=0,job;
    const check=(ctx,storage,remote,fire)=>{
      tab={ctx,fire};
      const request=storage.locks.request.bind(storage.locks);
      held=request(leaveLockKey,{},()=>new Promise(resolve=>release=resolve));
      storage.locks.request=(name,...args)=>{
        if(name===leaveLockKey)queued++;
        return request(name,...args);
      };
      assert.equal(remote.requests.length,0);
    };
    if(screen==='플래너'){
      connectRecords(planner,server,base);
      check(planner.ctx,planner.storage,server,planner.fire);
      job=runTrade(planner,'syncPlannerRecords(false,true)');
    }else job=syncAssetOnly(base,base,base,check,true,true);
    try{
      await eventually(()=>queued>0);
      assert.equal(leavePrompt(tab),true,'온라인 원격 동기화 상태의 기존 보호는 유지');
      tab.ctx.navigator.onLine=false;
      tab.fire('offline',{});
      assert.equal(leavePrompt(tab),false,'오프라인에서는 원격 상태만 풀리고 로컬 저장 대기는 생기지 않는다');
    }finally{release();await held;await job;}
    assert.equal(leavePrompt(tab),false);
  });
});

test('저장 보호: 자동 감지 제외 확인은 잠금을 기다리는 동안 이탈 경고를 유지한다',async()=>{
  const h=queuedWriteHarness(),before=diskPair(h);
  h.ctx.document.body.classList={contains:()=>false};
  const detectedAt=new Date(Date.now()-1000).toISOString(),exDate=detectedAt.slice(0,10);
  h.ctx.actionFixture={ticker:'111111',kind:'split',from:1,to:2,basisThrough:exDate,detectedAt,exDate,id:`111111:${exDate}:1:2`};
  runTrade(h,'plannerActionsCache=splitAuto.remember(localStorage,sync.repo||localStorage.getItem(REPO_KEY),priceData?.etag,{corporateActions:[actionFixture]})');
  for(const file of ['split-adjust.js','split-notices.js'])vm.runInContext(loadFile(file),h.ctx,{filename:file});
  assert.equal(runTrade(h,'splitNotices.initialize();splitNotices.dismiss(actionFixture)'),true);
  assert.equal(h.nodes.splitDismissDialog.open,true);
  assert.equal(leavePrompt(h),false,'확인 열기만으로는 쓰기 대기가 아니다');
  let release;
  const held=h.storage.locks.request(leaveLockKey,{},()=>new Promise(resolve=>release=resolve));
  const saved=h.nodes.splitDismissConfirm.onclick();
  try{
    assert.ok(saved?.then);
    assert.equal(leavePrompt(h),true);
    assert.deepEqual(diskPair(h),before);
    assert.equal(h.nodes.splitDismissDialog.open,true);
  }finally{release();await held;await saved;}
  const [after,assets]=diskPair(h),[entry]=JSON.parse(after).splitLog;
  assert.equal(assets,before[1]);
  assert.equal(entry.actionId,h.ctx.actionFixture.id);
  assert.equal(entry.dismissed,true);
  assert.equal(h.nodes.splitDismissDialog.open,false);
  assert.equal(leavePrompt(h),false);
});

test('저장 보호: 명시적으로 닫고 다시 연 자동 감지 제외를 이전 잠금 요청이 확정하지 않는다',async()=>{
  const h=queuedWriteHarness(),before=diskPair(h);
  h.ctx.document.body.classList={contains:()=>false};
  const detectedAt=new Date(Date.now()-1000).toISOString(),exDate=detectedAt.slice(0,10);
  h.ctx.pendingActions=['111111','222222'].map(ticker=>({ticker,kind:'split',from:1,to:2,basisThrough:exDate,detectedAt,exDate,id:`${ticker}:${exDate}:1:2`}));
  runTrade(h,'plannerActionsCache=splitAuto.remember(localStorage,sync.repo||localStorage.getItem(REPO_KEY),priceData?.etag,{corporateActions:pendingActions})');
  for(const file of ['split-adjust.js','split-notices.js'])vm.runInContext(loadFile(file),h.ctx,{filename:file});
  assert.equal(runTrade(h,'splitNotices.initialize();splitNotices.dismiss(pendingActions[0])'),true);
  let release;
  const held=h.storage.locks.request(leaveLockKey,{},()=>new Promise(resolve=>release=resolve));
  const old=h.nodes.splitDismissConfirm.onclick();
  try{
    h.nodes.splitDismissDialog.close();
    assert.equal(runTrade(h,'splitNotices.dismiss(pendingActions[1])'),true);
  }finally{release();await held;await old;}
  assert.deepEqual(diskPair(h),before);
  assert.equal(h.nodes.splitDismissDialog.open,true);
  await h.nodes.splitDismissConfirm.onclick();
  assert.equal(JSON.parse(diskPair(h)[0]).splitLog[0].actionId,h.ctx.pendingActions[1].id);
});

test('쌍 동기화는 정산·재시작 충돌의 실제 선택으로 버린 재시작만 보관한다',async t=>{
  for(const kind of ['one-restart','different-restarts','shared-restart'])for(const reverse of [false,true])for(const keep of ['keepLocal','keepRemote'])await t.test(`${kind} ${reverse} ${keep}`,async()=>{
    const base=readPair(makeStorageSale());
    const month='202701',oldEpoch='base-epoch';
    const archived=id=>({id,archivedAt:'2027-01-02T01:00:00.000Z',rounds:[{line:'25일선',slot:0,executionPrice:1000,mergedMonth:month}]});
    Object.assign(base[0].futures,{positions:[{month,contracts:2,settlementPrice:1000}],baselinePnl:5000,
      baselinePnlWindow:{start:'2026-02',asOf:'2027-01-03',amount:5000,carry:0,averages:[[month,2,1000]]},
      buyPlanEpoch:oldEpoch,buyPlanArchive:[archived(oldEpoch)]});
    const restart=(pair,id)=>{const f=pair[0].futures;f.buyPlanEpoch=id;f.buyPlanArchive.push(archived(id));};
    const restarted=structuredClone(base),other=structuredClone(base);
    restart(restarted,'first-restart');
    if(kind==='different-restarts')restart(other,'second-restart');
    if(kind==='shared-restart'){
      restart(other,'first-restart');
      restarted[0].futures.positions[0].contracts=3;
    }
    other[0].futures.baselinePnl=8000;
    other[0].futures.baselinePnlWindow.amount=8000;
    const [local,remote]=reverse?[other,restarted]:[restarted,other];
    const [chosen,loser]=keep==='keepLocal'?[local,remote]:[remote,local];
    const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(local[0]),[assetTradeKey]:JSON.stringify(local[1])}));
    const server=gitRecords(remote);
    connectRecords(h,server,base);await pnl601Choose(h,keep);
    const serverFuture=server.record(recordsFiles[0]).futures,localFuture=readPair(h)[0].futures;
    for(const f of [serverFuture,localFuture])assert.deepEqual(f,chosen[0].futures);
    const note=runTrade(h,'futureBuyRestartNotice'),reason=runTrade(h,'futureBuyRestartBackupReason');
    const backups=JSON.parse(h.storage.getItem('etf-planner-sync-recovery')||'[]').filter(item=>item.recoveryReason===reason);
    if(kind==='shared-restart'||loser[0].futures.buyPlanEpoch===oldEpoch){assert.deepEqual(backups,[]);assert.equal(note,'');}
    else{
      assert.equal(backups.length,1);
      assert.equal(backups[0].futures.buyPlanEpoch,loser[0].futures.buyPlanEpoch);
      assert.deepEqual(backups[0].futures.buyPlanArchive,loser[0].futures.buyPlanArchive);
      assert.match(note,/새로 시작을 취소했습니다/);
    }
  });
});

function subsectionFixture(){
  const h=makePlanHarness({realStorage:true,alloc:testAllocation([testAsset('one','111111',10)])});
  const pair=readPair(h),g=pair[1].allocation.groups[0];
  g.sections=[{name:'빈 분류',target:25,note:'합성 설정'},{name:'다른 분류',target:15},{name:'보유 분류'}];
  g.items[0].section='보유 분류';
  return pair;
}
const subsectionGroup=pair=>pair[1].allocation.groups[0];

test('소분류 삭제 3방향 병합: 무관한 설정 수정과 삭제를 합치고, 새 종목이나 같은 설정 수정은 보호한다',async()=>{
  for(const path of ['assets','planner'])for(const mode of ['untouched','other-edit','same-edit','new-item','move-item'])for(const reverse of [false,true]){
    const base=subsectionFixture(),deleted=plain(base),other=plain(base);
    deleted[1].allocation.savedAt='2026-12-02T00:00:00Z';
    subsectionGroup(deleted).sections.shift();
    const rg=subsectionGroup(other);
    if(mode==='other-edit')rg.sections[1].target=30;
    if(mode==='same-edit')rg.sections[0].target=31;
    if(mode==='new-item')rg.items.push({...testAsset('two','069500',4),section:'빈 분류'});
    if(mode==='move-item')rg.items[0].section='빈 분류';
    const [left,right]=reverse?[other,deleted]:[deleted,other];
    const setup=ctx=>vm.runInContext(loadFile('purchase-history.js'),ctx);
    let server,notice,recoveries;
    if(path==='assets'){
      const r=await syncAssetOnly(left,right,base,setup);
      assert.equal(r.status.state,'done',mode);server=r.server;notice=r.notice;recoveries=r.recoveries;
    }else{
      const r=await syncTradePair(left,base,h=>setup(h.ctx),right);
      assert.doesNotMatch(r.h.nodes.syncStatus.textContent,/보류/,mode);server=r.server;notice=r.h.assetStore.notice;
      recoveries=JSON.parse(r.h.storage.getItem("etf-planner-assets-recovery")||"[]");
    }
    const saved=subsectionGroup(recordsFiles.map(server.record)),target=saved.sections.find(s=>s.name==='빈 분류');
    assert.equal(saved.sections.find(s=>s.name==='다른 분류').target,mode==='other-edit'?30:15,mode);
    assert.equal(target?.target,mode==='same-edit'?31:['new-item','move-item'].includes(mode)?25:undefined,mode);
    assert.equal(notice?.kind??null,['same-edit','new-item','move-item'].includes(mode)?'merged':null,[path,mode,reverse].join('/'));
    assert.equal(recoveries.length,notice?1:0,mode);
    if(notice)assert.deepEqual({...recoveries[0].data,classes:[],cash:[]},{...deleted[1].allocation,classes:[],cash:[]},mode);
    if(['new-item','move-item'].includes(mode)){
      assert.ok(saved.items.some(i=>i.section==='빈 분류'),mode);
      assert.equal(target.note,'합성 설정');
    }
  }
});

test('소분류 저장 직전 원격 종목이 있으면 쓰기 없이 거절하며 정상 삭제는 로컬에만 먼저 저장한다',async()=>{
  for(const occupied of [true,false]){
    const base=subsectionFixture(),remote=plain(base),initial=subsectionGroup(base);
    if(occupied)subsectionGroup(remote).items[0].section='빈 분류';
    const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(base[0]),[assetTradeKey]:JSON.stringify(base[1])}));
    const server=gitRecords(remote);connectRecords(h,server,base);
    vm.runInContext(loadFile('purchase-history.js'),h.ctx);
    h.ctx.groupId=initial.id;
    const save=()=>vm.runInContext(`assetStore.saveGroupSectionEdit(groupId,{explicit:["빈 분류"],automatic:[]},a=>{
      a.groups[0].sections.shift();return assetStore.saveSection("allocation");
    },()=>true)`,h.ctx);
    if(occupied){
      await assert.rejects(save,/다른 기기.*저장하지 않았습니다/);
      assert.deepEqual(readPair(h)[1],base[1]);
    }else{
      assert.equal(await save(),true);
      assert.equal(subsectionGroup(readPair(h)).sections.some(s=>s.name==='빈 분류'),false);
    }
    assert.equal(server.published.length,0,'검증 요청은 원격에 쓰지 않는다');
    assert.ok(server.requests.every(r=>r.method==='GET'));
  }
});

test('소분류 사전 확인은 groups 또는 items가 비어 있는 옛 원격 기록도 허용한다',async()=>{
  for(const sparse of ['groups','items']){
    const base=subsectionFixture(),remote=plain(base);
    if(sparse==='groups')delete remote[1].allocation.groups;
    else delete subsectionGroup(remote).items;
    const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(base[0]),[assetTradeKey]:JSON.stringify(base[1])}));
    const server=gitRecords(remote);connectRecords(h,server,base);
    h.ctx.groupId=subsectionGroup(base).id;
    assert.equal(await vm.runInContext(`assetStore.saveGroupSectionEdit(groupId,{explicit:["빈 분류"],automatic:[]},a=>{
      a.groups[0].sections.shift();return assetStore.saveSection("allocation");
    },()=>true)`,h.ctx),true,sparse);
    assert.equal(server.published.length,0);
    assert.equal(subsectionGroup(readPair(h)).sections.some(s=>s.name==='빈 분류'),false);
  }
});

test('소분류 저장이 잠금을 기다리는 동안 연결이 바뀌면 기기 기록도 바꾸지 않는다',async()=>{
  const base=subsectionFixture();
  const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(base[0]),[assetTradeKey]:JSON.stringify(base[1])}));
  const server=gitRecords(base);connectRecords(h,server,base);
  h.ctx.groupId=subsectionGroup(base).id;
  const original=h.storage.locks.request.bind(h.storage.locks);
  let held,release,waiting=false;
  h.storage.locks.request=(name,options,callback)=>{
    // 원격 조회 6개를 마친 첫 기기 쓰기 시도만 다른 탭 대기로 보낸다.
    if(name===journalTradeKey&&server.requests.length===6){
      if(options?.ifAvailable&&!held)held=original(name,{},()=>new Promise(resolve=>{release=resolve;}));
      else if(held&&!options?.ifAvailable)waiting=true;
    }
    return original(name,options,callback);
  };
  const saving=vm.runInContext(`assetStore.saveGroupSectionEdit(groupId,{explicit:["빈 분류"],automatic:[]},a=>{
    a.groups[0].sections.shift();return assetStore.saveSection("allocation");
  },()=>true)`,h.ctx);
  try{
    await eventually(()=>waiting);
    h.storage.setItem('etf-planner-data-repo','owner/new-repo');
  }finally{release?.();await held;}
  assert.equal(await saving,false);
  assert.equal(server.requests.length,6);
  assert.deepEqual(readPair(h)[1],base[1]);
  assert.equal(server.published.length,0);
});

test('첫 동기화에서 소분류 설정 없는 옛 기록을 고르면 두 화면 모두 설정을 되살리지 않는다',async()=>{
  for(const path of ['assets','planner'])for(const side of ['local','remote']){
    const current=subsectionFixture(),legacy=plain(current);
    delete subsectionGroup(legacy).sections;
    const [local,remote]=side==='local'?[legacy,current]:[current,legacy];
    let server;
    if(path==='assets'){
      const r=await syncAssetOnly(local,remote,null,ctx=>vm.runInContext(loadFile('purchase-history.js'),ctx),true,false,side);
      assert.equal(r.status.state,'done');server=r.server;
    }else{
      const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(local[0]),[assetTradeKey]:JSON.stringify(local[1])}));
      server=gitRecords(remote);connectRecords(h,server,null);
      vm.runInContext(loadFile('purchase-history.js'),h.ctx);
      const task=h.ctx.syncNow();await eventually(()=>h.nodes.conflictDialog?.open);
      h.nodes[side==='local'?'keepLocal':'keepRemote'].dispatch('click');await task;
      assert.equal('sections' in subsectionGroup(readPair(h)),false,`${side} 기기`);
    }
    assert.equal('sections' in subsectionGroup(recordsFiles.map(server.record)),false,[path,side].join('/'));
  }
});

test('소분류 설정 없는 옛 백업을 복원하고 동기화해도 두 화면 모두 설정을 되살리지 않는다',async()=>{
  for(const path of ['assets','planner']){
    const current=subsectionFixture(),legacy=plain(current);
    delete subsectionGroup(legacy).sections;
    let server;
    if(path==='assets'){
      // 실제 복원 API를 거친 뒤 syncAssetRecords에 이어 준다.
      const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(current[0]),[assetTradeKey]:JSON.stringify(current[1])}));
      vm.runInContext(loadFile('purchase-history.js'),h.ctx);
      assert.equal(await h.assetStore.restore(legacy[1]),true);
      const r=await syncAssetOnly(readPair(h),current,current,ctx=>vm.runInContext(loadFile('purchase-history.js'),ctx));
      assert.equal(r.status.state,'done');server=r.server;
    }else{
      const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(current[0]),[assetTradeKey]:JSON.stringify(current[1])}));
      server=gitRecords(current);connectRecords(h,server,current);
      vm.runInContext(loadFile('purchase-history.js'),h.ctx);
      assert.equal(await h.assetStore.restore(legacy[1]),true);
      await h.ctx.syncNow();
      assert.equal('sections' in subsectionGroup(readPair(h)),false);
    }
    assert.equal('sections' in subsectionGroup(recordsFiles.map(server.record)),false,path);
    assert.equal(server.published.length,1,path);
  }
});

function subsectionEditPage({connected=true,online=true,occupied,fail,beforeReply,failWrite=false,prepare,realLeave=false}={}){
  const base=subsectionFixture(),group=subsectionGroup(base);
  Object.assign(base[1].allocation,{classes:[{id:'c',name:'기본',region:'국내'}],cash:[]});
  group.classId='c';group.sections.push({name:'자동 정리 1'},{name:'자동 정리 2'});
  prepare?.(group);
  const remote=plain(base);
  if(occupied)subsectionGroup(remote).items.push({...testAsset('remote','069500',4),section:occupied});
  const server=gitRecords(remote),storage=makeStorage({
    [assetTradeKey]:JSON.stringify(base[1]),[plannerTradeKey]:JSON.stringify(base[0]),
    ...(connected?{'etf-planner-data-repo':recordsRepo,'etf-planner-github-token':dataToken}:{})
  });
  const alerts=[],nodes=new Map(),controls=new Map(),requests=[],windowEvents={};
  const node=id=>{if(!nodes.has(id))nodes.set(id,makeEl(id));return nodes.get(id);};
  const form=node('groupForm');
  Object.assign(form,{name:{},note:{},classId:{},target:{},
    querySelector(sel){if(!controls.has(sel))controls.set(sel,makeEl());return controls.get(sel);}
  });
  const ctx=vm.createContext({
    queueMicrotask,
    console,Response,URL,URLSearchParams,AbortController,AbortSignal,TextEncoder,TextDecoder,btoa,atob,crypto,
    document:{hidden:false,activeElement:null,getElementById:node,querySelector:node,querySelectorAll:()=>[],addEventListener(){}},
    navigator:{onLine:online,locks:storage.locks},localStorage:storage,addEventListener(type,fn){windowEvents[type]=fn;},removeEventListener(){},
    location:{hash:'#alloc'},history:{replaceState(){}},scrollTo(){},alert:m=>alerts.push(m),
    setTimeout:()=>0,clearTimeout(){},
    async fetch(url,options){
      requests.push(options?.method||'GET');
      if(beforeReply)await beforeReply(storage,url);
      if(fail==='network')throw new TypeError('Failed to fetch');
      if(fail==='http')return new Response('{}',{status:503});
      return server.fetch(url,options);
    }
  });
  if(realLeave)vm.runInContext(loadFile('page-leave.js'),ctx);
  for(const file of ['ma-ladder.js','prices.js','futures-holdings.js','assets-calc.js','member-link.js','money-input.js','data-validation.js','repo-security.js','trade-storage.js','records-sync.js','linked-records.js','price-collection.js','assets-store.js','ui-folds.js','assets.js']){
    vm.runInContext(loadFile(file),ctx,{filename:file});
  }
  ctx.groupId=group.id;
  vm.runInContext('openGroup(groupId)',ctx);
  const remove=()=>form.querySelector('[data-sec-remove="0"]').dispatch('click');
  const revision=JSON.parse(storage.getItem(assetTradeKey));
  const read=()=>subsectionGroup([null,JSON.parse(storage.getItem(assetTradeKey))]);
  const reopen=()=>vm.runInContext('doc=assetStore.doc;openGroup(groupId)',ctx);
  async function submit({failStorage=failWrite}={}){
    form.name.value='일반 그룹 편집';
    const write=storage.setItem;
    if(failStorage)storage.setItem=(k,v)=>{if(k===assetTradeKey)throw Error('local fixture');return write(k,v);};
    try{
      await form.onsubmit({preventDefault(){}});
    }finally{storage.setItem=write;}
    assert.equal(server.published.length,0,'원격 확인은 쓰기가 아니다');
    assert.ok(requests.every(method=>method==='GET'));
  }
  return {submit,remove,read,reopen,alerts,form,ctx,requests,revision,storage,protectedExit(){
    let prevented=false;windowEvents.beforeunload({preventDefault(){prevented=true;}});return prevented;
  },open:()=>node('groupDialog').open};
}

test('2차 원격 조회 실패·자동 후보 원격 사용 중에도 실제 그룹 편집은 기기에 저장한다',async()=>{
  for(const [options,kept] of [
    [{fail:'http'},['자동 정리 1','자동 정리 2']],
    [{fail:'network'},['자동 정리 1','자동 정리 2']],
    [{online:false},['자동 정리 1','자동 정리 2']],
    [{occupied:'자동 정리 1'},['자동 정리 1']],
    [{},[]],
    [{connected:false,online:false},[]],
  ]){
    const h=subsectionEditPage(options);
    await h.submit();
    const g=h.read();
    assert.equal(g.name,'일반 그룹 편집',JSON.stringify(options));
    assert.deepEqual(g.sections.filter(s=>s.name.startsWith('자동 정리')).map(s=>s.name),kept);
    assert.deepEqual(h.alerts,[]);
    assert.equal(h.open(),false);
    assert.equal(h.requests.length>0,options.connected!==false&&options.online!==false);
  }
});

test('2차 명시 삭제는 필요 근거만 확인하며 다른 이름의 자동 정리 보류와 구분한다',async()=>{
  for(const [options,ok] of [
    [{occupied:'자동 정리 1'},true],
    [{occupied:'빈 분류'},false],
    [{fail:'http'},false],
    [{fail:'network'},false],
    [{online:false},false],
  ]){
    const h=subsectionEditPage(options);
    h.remove();
    await h.submit();
    assert.equal(h.read().name==='일반 그룹 편집',ok,JSON.stringify(options));
    assert.equal(h.open(),!ok);
    if(ok){
      assert.deepEqual(h.read().sections.map(s=>s.name),['다른 분류','보유 분류','자동 정리 1']);
      assert.deepEqual(h.alerts,[]);
    }else{
      assert.deepEqual(h.read(),subsectionGroup([null,h.revision]));
      assert.equal(h.alerts.length,1);
    }
  }
});

test('2차 자동 정리 조회 실패가 다른 탭·연결 변경 또는 기기 쓰기 실패를 우회하지 않는다',async()=>{
  for(const mode of ['planner','assets','repo','token','local-write']){
    const h=subsectionEditPage(mode==='local-write'?{failWrite:true}:{fail:'network',beforeReply:storage=>{
      if(mode==='assets'||mode==='planner'){
        const key=mode==='assets'?assetTradeKey:plannerTradeKey,value=JSON.parse(storage.getItem(key));
        if(mode==='assets')subsectionGroup([null,value]).name='다른 탭 기록';
        else value.plans.push({id:'synthetic'});
        storage.setItem(key,JSON.stringify(value));
      }else{
        storage.setItem(mode==='repo'?'etf-planner-data-repo':'etf-planner-github-token',mode==='repo'?'owner/another':'바뀐 토큰');
      }
    }});
    await h.submit();
    assert.equal(h.open(),true,mode);
    assert.equal(h.read().name,mode==='assets'?'다른 탭 기록':subsectionGroup([null,h.revision]).name,mode);
    assert.deepEqual(h.read().sections,subsectionGroup([null,h.revision]).sections,mode);
    assert.equal(h.alerts.length,1,mode);
  }
});

function groupFieldFixture({automatic=true,linked=false}={}){
  return group=>{
    group.target=18;group.note='합성 그룹 메모';
    for(const section of group.sections)delete section.target;
    if(linked)group.items[0].target=12;
    if(!automatic)group.sections=group.sections.filter(s=>!s.name.startsWith('자동 정리'));
    group.sections.find(s=>s.name==='다른 분류').note='다른 소분류 메모';
  };
}
test('3차 비운 그룹 메모와 직접 목표는 기기 저장본과 다시 연 창에서 사라진다',async()=>{
  for(const [options,automatic,explicit] of [
    [{},false,false],[{},true,false],[{fail:'http'},true,false],[{online:false},true,false],
    [{occupied:'자동 정리 1'},true,true],[{connected:false,online:false},false,true],
  ]){
    const h=subsectionEditPage({...options,prepare:groupFieldFixture({automatic})});
    const before=subsectionGroup([null,h.revision]);
    assert.equal(h.form.target.disabled,false);
    h.form.target.value='';h.form.note.value='   ';
    if(explicit)h.remove();
    await h.submit();
    const after=h.read();
    assert.equal(h.open(),false);
    for(const key of ['target','note'])assert.equal(Object.hasOwn(after,key),false,key);
    assert.deepEqual(after.items,before.items);
    const expected=before.sections.filter(s=>!(explicit&&s.name==='빈 분류')&&
      (!s.name.startsWith('자동 정리')||options.fail||options.online===false||s.name===options.occupied));
    assert.deepEqual(after.sections,expected);
    assert.equal(after.classId,before.classId);
    h.reopen();
    assert.equal(String(h.form.target.value),'');
    assert.equal(h.form.note.value,'');
  }
});

test('3차 그룹 목표·메모의 지정과 한 칸씩 비우기, 자동 합산 목표 보호',async()=>{
  for(const target of [null,0,23.5]){
    const h=subsectionEditPage({prepare:groupFieldFixture()});
    h.form.target.value=target===null?'':String(target);
    h.form.note.value='새 메모';
    await h.submit(); h.reopen();
    assert.equal(h.read().target,target===null?undefined:target);
    assert.equal(h.form.note.value,'새 메모');
    h.form.note.value='';
    await h.submit(); h.reopen();
    assert.equal(h.read().target,target===null?undefined:target);
    assert.equal(Object.hasOwn(h.read(),'note'),false);
    assert.equal(String(h.form.target.value),target===null?'':String(target));
  }
  const empty=subsectionEditPage({prepare:group=>{group.sections=[];}});
  empty.form.target.value='8.5';empty.form.note.value='처음 넣은 메모';
  await empty.submit();empty.reopen();
  assert.equal(empty.read().target,8.5);
  assert.equal(empty.read().note,'처음 넣은 메모');
  const linked=subsectionEditPage({prepare:groupFieldFixture({linked:true})});
  assert.equal(linked.form.target.disabled,true);
  linked.form.target.value='';linked.form.note.value='';
  await linked.submit();linked.reopen();
  assert.equal(linked.read().target,18,'하위 합산 중 입력 불가인 기존 목표는 수정하지 않는다');
  assert.equal(Object.hasOwn(linked.read(),'note'),false);
  assert.equal(linked.form.target.disabled,true);
  assert.equal(String(linked.form.target.value),'12');
});

test('3차 그룹 선택 필드 삭제의 기기 쓰기 실패와 원격 읽기 중 경합은 저장본을 보존한다',async()=>{
  const prepare=groupFieldFixture();
  for(const options of [
    {failWrite:true},
    {beforeReply:storage=>{
      const next=JSON.parse(storage.getItem(assetTradeKey));
      subsectionGroup([null,next]).note='다른 탭의 메모';
      storage.setItem(assetTradeKey,JSON.stringify(next));
    }},
    {occupied:'빈 분류'},
  ]){
    const h=subsectionEditPage({...options,prepare});
    h.form.target.value='';h.form.note.value='';
    if(options.occupied)h.remove();
    await h.submit();
    assert.equal(h.open(),true);
    assert.equal(h.read().target,18);
    assert.equal(h.read().note,options.beforeReply?'다른 탭의 메모':'합성 그룹 메모');
    assert.deepEqual(h.read().sections,subsectionGroup([null,h.revision]).sections);
    assert.equal(h.alerts.length,1);
  }
});

test('자동 정리 없는 그룹은 기기 쓰기 실패 후 편집과 저장 전 화면을 유지하며 같은 입력을 재시도한다',async()=>{
  const h=subsectionEditPage({prepare:groupFieldFixture({automatic:false})});
  const before=h.storage.getItem(assetTradeKey);
  h.form.target.value='';h.form.note.value='재시도할 메모';
  await h.submit({failStorage:true});
  assert.equal(h.open(),true,'쓰기 실패를 저장 성공으로 표시하지 않는다');
  assert.equal(h.form.target.value,'');
  assert.equal(h.form.note.value,'재시도할 메모');
  assert.equal(h.storage.getItem(assetTradeKey),before);
  assert.equal(vm.runInContext('JSON.stringify(doc.allocation)',h.ctx),JSON.stringify(h.revision.allocation));
  assert.equal(vm.runInContext('JSON.stringify(assetStore.doc.allocation)',h.ctx),JSON.stringify(h.revision.allocation));
  assert.equal(h.alerts.length,1);
  await h.submit();
  assert.equal(h.open(),false);
  assert.equal(h.read().note,'재시도할 메모');
  assert.equal(Object.hasOwn(h.read(),'target'),false);
});

test('일반 그룹 저장 잠금 대기 중 발생한 기록·연결 변경이나 편집 취소는 뒤늦게 쓰지 않는다',async()=>{
  for(const mode of ['records','repo','token','cancel']){
    const h=subsectionEditPage({prepare:groupFieldFixture({automatic:false})});
    let release;
    const locked=h.storage.locks.request(journalTradeKey,{},()=>new Promise(resolve=>{release=resolve;}));
    const submit=h.submit();
    assert.notEqual(h.form.inert,true,"닫기와 취소가 든 폼 전체는 잠그지 않는다");
    assert.equal(h.form.querySelector(".dialog-grid").inert,true,mode);
    if(mode==='records'){
      const latest=JSON.parse(h.storage.getItem(assetTradeKey));
      subsectionGroup([null,latest]).note='다른 탭';
      h.storage.setItem(assetTradeKey,JSON.stringify(latest));
    }else if(mode==='repo')h.storage.setItem('etf-planner-data-repo','owner/different');
    else if(mode==='token')h.storage.setItem('etf-planner-github-token','another-connection');
    else h.ctx.document.getElementById('groupDialog').close();
    const expected=h.storage.getItem(assetTradeKey);
    release();await locked;await submit;
    assert.equal(h.storage.getItem(assetTradeKey),expected,mode);
    assert.equal(h.open(),mode!=='cancel',mode);
    assert.equal(h.alerts.length,mode==='cancel'?0:1,mode);
  }
});

for(const explicit of [true,false])test(`소분류 ${explicit?'명시 삭제':'자동 정리'} 취소는 해당 잠금 대기만 즉시 해제하고 늦게 쓰지 않는다`,async()=>{
  const h=subsectionEditPage({realLeave:true});
  const request=h.storage.locks.request;
  let release,taken,queued,finished=false;
  h.storage.locks.request=(name,options,callback)=>{
    if(name!==journalTradeKey)return request(name,options,callback);
    // 저장소·ref·커밋·트리·블롭 2개를 읽은 뒤 첫 기기 쓰기에서 다른 탭이 잠금을 얻는다.
    if(options?.ifAvailable&&h.requests.length===6&&!taken){
      taken=request(name,{},()=>new Promise(resolve=>{release=resolve;}));
    }else if(release&&!options?.ifAvailable){
      queued=options?.signal;
    }
    return request(name,options,callback);
  };
  const before=h.storage.getItem(assetTradeKey);
  if(explicit)h.remove();
  const saving=h.submit().then(()=>{finished=true;});
  try{
    await eventually(()=>queued);
    const status=h.form.querySelector("[data-asset-save-status]");
    assert.equal(status.textContent,"저장 대기 중…");
    assert.equal(h.protectedExit(),true);
    h.ctx.document.getElementById('groupDialog').close();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(queued.aborted,true,'닫은 요청의 잠금만 취소한다');
    assert.equal(finished,true,'다른 탭의 잠금을 기다리지 않고 취소가 끝난다');
    assert.equal(status.textContent,'');
    assert.equal(h.protectedExit(),false,'취소된 요청은 탭 이탈을 막지 않는다');
    h.reopen();
    assert.equal(h.open(),true);
    assert.equal(h.storage.getItem(assetTradeKey),before);
  }finally{
    release?.();await taken;await saving;
  }
  assert.equal(h.storage.getItem(assetTradeKey),before,'늦은 잠금 콜백으로 쓰지 않는다');
  assert.deepEqual(h.alerts,[]);
});

for(const [explicit,mode] of [[true,'cancel'],[false,'cancel'],[true,'release'],[false,'release'],[false,'offline'],[true,'timeout'],[false,'timeout'],[true,'connection'],[false,'connection']])test(
  `소분류 원격 확인 잠금 ${explicit?'명시 삭제':'자동 정리'} ${mode}`,async()=>{
    const connected=mode!=='offline',h=subsectionEditPage({realLeave:true,connected,online:connected});
    const request=h.storage.locks.request,before=h.storage.getItem(assetTradeKey);
    let release,queued,finished=false,expire,queueCount=0;
    h.ctx.setTimeout=(fn,ms)=>{if(ms>=27500&&ms<=30000)expire=fn;return 0;};
    const held=request(journalTradeKey,{},()=>new Promise(resolve=>{release=resolve;}));
    h.storage.locks.request=(name,options,callback)=>{
      if(name!==journalTradeKey||options?.ifAvailable)return request(name,options,callback);
      queueCount++;
      const call={signal:options?.signal};
      queued??=call;
      const grant=request(name,options,callback); // 이미 예약된 늦은 콜백도 안전해야 한다.
      if(!call.signal)return grant;
      return Promise.race([grant,new Promise((_,reject)=>{
        const signal=call.signal;
        signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
      })]);
    };
    if(explicit)h.remove();
    const saving=h.submit().then(()=>{finished=true;});
    const status=h.form.querySelector('[data-asset-save-status]');
    let whileWaiting,afterClose;
    try{
      await eventually(()=>queued);
      whileWaiting={status:status.textContent,protectedExit:h.protectedExit(),requests:h.requests.length};
      if(mode==='cancel'){
        h.ctx.document.getElementById('groupDialog').close();
        await new Promise(resolve=>setImmediate(resolve));
        afterClose={aborted:queued.signal?.aborted,finished,status:status.textContent,protectedExit:h.protectedExit()};
        h.reopen();
        assert.equal(h.open(),true);
      }else if(mode==='timeout'){
        assert.equal(typeof expire,'function');
        expire();
        await new Promise(resolve=>setImmediate(resolve));
        afterClose={aborted:queued.signal?.aborted,finished,status:status.textContent,protectedExit:h.protectedExit()};
      }else if(mode==='connection'){
        h.storage.setItem('etf-planner-data-repo','owner/new-repo');
        h.storage.setItem('etf-planner-github-token','synthetic-reconnected-token');
      }
    }finally{release();await held;await saving;}
    if(mode==='cancel'||mode==='timeout'){
      assert.equal(h.requests.length,0,'취소·시간 초과 뒤 뒤늦게 읽지 않는다');
      assert.equal(h.storage.getItem(assetTradeKey),before);
      assert.deepEqual(afterClose,{aborted:true,finished:true,status:'',protectedExit:false});
      assert.equal(queueCount,1,'취소·시간 초과한 읽기가 기기 쓰기 대기를 새로 만들지 않는다');
      assert.equal(h.open(),true);
    }else if(mode==='connection'){
      assert.equal(h.requests.length,0,'바뀐 연결의 예전 토큰으로 읽지 않는다');
      assert.equal(h.storage.getItem(assetTradeKey),before);
      assert.equal(queueCount,1);
      assert.equal(h.open(),true);
    }else{
      assert.equal(h.requests.length>0,connected);
      assert.equal(h.open(),false);
      assert.equal(h.read().name,'일반 그룹 편집');
      assert.equal(h.read().sections.some(section=>section.name==='자동 정리 1'),false);
      if(explicit)assert.equal(h.read().sections.some(section=>section.name==='빈 분류'),false);
    }
    assert.deepEqual(whileWaiting,{status:'저장 대기 중…',protectedExit:!connected,requests:0});
    assert.equal(status.textContent,'');
    assert.equal(h.alerts.length,Number(mode==='timeout'||mode==='connection'));
  });

for(const explicit of [true,false])for(const blob of [false,true])test(
  `소분류 ${explicit?'명시 삭제':'자동 정리'}: ${blob?'첫 블롭':'첫 GET'} 응답 중 취소하면 후속 조회 없이 새 편집을 유지한다`,async()=>{
    let release,awaitingResponse=false;
    const response=new Promise(resolve=>{release=resolve;});
    const h=subsectionEditPage({realLeave:true,beforeReply(_storage,url){
      const path=new URL(url).pathname;
      if(!awaitingResponse&&(blob?path.includes('/git/blobs/'):path===`/repos/${recordsRepo}`)){
        awaitingResponse=true;
        return response;
      }
    }});
    const keys=[assetTradeKey,plannerTradeKey], before=keys.map(key=>h.storage.getItem(key)),writes=[];
    const write=h.storage.setItem;
    h.storage.setItem=(key,value)=>{if(keys.includes(key))writes.push(key);return write(key,value);};
    const status=h.form.querySelector('[data-asset-save-status]'),grid=h.form.querySelector('.dialog-grid');
    if(explicit)h.remove();
    const saving=h.submit();
    let reopenedSubmit;
    try{
      await eventually(()=>awaitingResponse);
      assert.equal(h.requests.length,blob?5:1,'지연하는 첫 응답에 도달한다');
      assert.equal(grid.inert,true,'제출한 초안만 잠근다');
      assert.equal(status.textContent,'','발송된 응답 대기는 Web Lock 대기와 구별한다');
      assert.equal(h.protectedExit(),false,'읽기를 기기 쓰기로 간주하지 않는다');
      h.ctx.document.getElementById('groupDialog').close();
      assert.equal(h.open(),false);
      h.reopen();
      h.form.name.value='다시 연 창의 그룹 이름';
      h.form.note.value='다시 연 창의 메모';
      reopenedSubmit=h.form.onsubmit;
    }finally{release();await saving;}
    assert.equal(h.requests.length,blob?5:1,'응답 뒤 다음 GET을 보내지 않는다');
    assert.deepEqual(writes,[]);
    assert.deepEqual(keys.map(key=>h.storage.getItem(key)),before);
    assert.equal(h.open(),true);
    assert.equal(h.form.onsubmit,reopenedSubmit);
    assert.equal(h.form.name.value,'다시 연 창의 그룹 이름');
    assert.equal(h.form.note.value,'다시 연 창의 메모');
    assert.equal(grid.inert,false);
    assert.equal(status.textContent,'');
    assert.equal(h.protectedExit(),false);
    assert.deepEqual(h.alerts,[]);
  });

test('플래너·자산 쌍 동기화는 구형 기기의 자동 선물값을 현물로 표시만 하고 실제 편집만 게시한다',async()=>{
  const first=makeStorageSale(),base=readPair(first),month='202612';
  first.ctx.fixtureLocal=base[0];base[0]=JSON.parse(runTrade(first,'snapshotOf(fixtureLocal)'));
  const defaults=base[0].futures.levels;
  const mark=(n,doc)=>{
    const day='2026-12-16',at=day+`T0${n}:00:00Z`,value=1320+n,spot=1350+n;
    Object.assign(doc.futures,{positions:[{month,contracts:1,settlementPrice:1300}],
      auto:{at,'2일선':value},levels:[{days:2,unit:'일선',price:value,contracts:1,tranches:[{price:value,completed:false,slot:0}]},...structuredClone(defaults)]});
    return {raw:{updatedAt:at,stocks:{},futures:{[month]:{kind:'달러선물',asOf:day,close:value,ma:{'2일선':value}}},
      fx:{USDKRW:{kind:'현물환율',asOf:day,close:spot,ma:{},daily:[['2026-12-15',null,null,null,spot,null],[day,null,null,null,spot,null]]}}},spot,value};
  };
  mark(1,base[0]);
  const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(base[0]),[assetTradeKey]:JSON.stringify(base[1])}));
  const server=gitRecords(base);connectRecords(h,server,base);
  for(let n=1;n<=3;n++){
    const doc=structuredClone(base[0]),{raw,spot,value}=mark(n,doc);
    if(n>1)server.change({[recordsFiles[0]]:doc});
    h.ctx.fixtureSpotPrices=raw;h.ctx.fixtureRecordsRepo=recordsRepo;
    runTrade(h,'priceData={...slimPrices(fixtureSpotPrices),marginCalendarRepo:fixtureRecordsRepo}');
    await runTrade(h,'syncPlannerRecords(false,true)');
    assert.match(h.nodes.syncStatus.textContent,/동기화 완료/);
    assert.equal(server.published.length,0,'현물 환율을 화면에만 다시 반영한 경우 공유 기록은 올리지 않는다');
    assert.equal(readPair(h)[0].futures.levels[0].price,spot);
    assert.equal(server.record(recordsFiles[0]).futures.levels[0].price,value);
    assert.deepEqual(server.record(recordsFiles[1]),base[1]);
  }
  assert.equal(await runTrade(h,'state.futures.levels[0].price=1390;save()'),true);
  await runTrade(h,'syncPlannerRecords(false,true)');
  assert.equal(server.published.length,1);
  assert.equal(server.record(recordsFiles[0]).futures.levels[0].price,1390);
  assert.equal(server.record(recordsFiles[0]).futures.positions[0].settlementPrice,1300);
});

test('선물 메모만 저장하는 실제 쌍 동기화는 시세 대기 중 물리적 회차의 알림 근거를 지우지 않는다',async t=>{
  for(const unavailable of ['현물 지연','종료 주봉 부족','종료 주봉 부족·일봉 갱신','알림 끄기','기준가 직접 수정','옛 sparse 기록','교차 뒤 현물 지연','교차 뒤 주봉 부족','교차 뒤 주봉 부족·일봉 하락'])await t.test(unavailable,async()=>{
    const seed=makeStorageSale(),base=readPair(seed),day='2026-12-16',month='202612';
    const at=n=>day+`T0${n}:00:00Z`,prices=(n,mode)=>({format:7,updatedAt:at(n),stocks:{},futures:{},
      fx:{USDKRW:{kind:'현물환율',asOf:day,close:1360,ma:{},closes:{D:[mode==='종료 주봉 부족·일봉 갱신'?1510:1480,1320,1340],W:mode?.startsWith('종료 주봉 부족')?[1380]:[1380,1400]},...(mode&&!mode.startsWith('종료 주봉 부족')?{stale:true}:{})}}});
    seed.ctx.fixtureBase=base[0];seed.ctx.fixtureGood=prices(1);
    base[0]=JSON.parse(runTrade(seed,`(()=>{
      const f=fixtureBase.futures;
      Object.assign(f,{positions:[{month:'202612',contracts:1,settlementPrice:1300}],levels:[
        {days:2,unit:'일선',price:1330,contracts:0,tranches:[]},
        {days:3,unit:'일선',price:1380,contracts:0,tranches:[]},{days:2,unit:'주선',price:1390,contracts:0,tranches:[]}],auto:{at:fixtureGood.updatedAt,'2일선':1330,'3일선':1380,'2주선':1390,'buyPlanEnd:2주선':1390},
        buyPlan:{startLine:'2일선',endLine:'2주선',endPrice:1390,contracts:3,units:['일선','주선']},notify:{levels:true},
        buyPlanEpoch:'test-epoch',buyPlanArchive:[{id:'test-epoch',archivedAt:'2026-12-15T00:00:00Z',rounds:[{line:'2일선',slot:0,executionPrice:1300,mergedMonth:'202612'}]}]});
      applyFutureAutoBuyPlan(f);return snapshotOf(fixtureBase);
    })()`));
    const server=gitRecords(base),
      h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(base[0]),[assetTradeKey]:JSON.stringify(base[1])}));
    connectRecords(h,server,base);
    h.ctx.fixtureRecordsRepo=recordsRepo;h.ctx.fixturePrices=prices(2,unavailable.startsWith('교차 뒤 주봉 부족')?'종료 주봉 부족':unavailable);h.ctx.fixtureGood=prices(4);if(unavailable.startsWith('교차'))h.ctx.fixturePrices.updatedAt=at(3);
    if(unavailable==='교차 뒤 주봉 부족·일봉 하락')h.ctx.fixturePrices.fx.USDKRW.closes.D=[1160,1120,1140];h.ctx.fixtureInitial=prices(1);
    runTrade(h,'priceData={...fixtureInitial,marginCalendarRepo:fixtureRecordsRepo}');
    await runTrade(h,'syncPlannerRecords(false,true)');
    if(unavailable.startsWith('교차')){
      h.ctx.fixtureCross=prices(2);h.ctx.fixtureCross.fx.USDKRW.closes.W=[1280,1300];
      runTrade(h,'priceData={...fixtureCross,marginCalendarRepo:fixtureRecordsRepo}');
      assert.equal(await runTrade(h,'state.futures.note="교차 시 메모";save()'),true);
      await runTrade(h,'syncPlannerRecords(false,true)');
      assert.equal(server.record(recordsFiles[0]).futures.buyPlan.endPrice,1290);
    }
    const start=server.published.length,legacy=server.record(recordsFiles[0]).futures;
    assert.equal(legacy.buyPlan.endPrice,unavailable.startsWith('교차')?1290:1390);
    if(unavailable==='옛 sparse 기록')server.change({[recordsFiles[0]]:base[0]});
    runTrade(h,'priceData={...fixturePrices,marginCalendarRepo:fixtureRecordsRepo}');
    await runTrade(h,'syncPlannerRecords(false,true)');
    assert.match(h.nodes.syncStatus.textContent,/동기화 완료/);
    const parked=server.published.length;
    if(unavailable!=='옛 sparse 기록')assert.equal(parked,start);
    assert.equal(readPair(h)[0].futures.buyPlan.endPrice,0,'기기 기록의 대기 상태는 풀지 않는다');
    const edit=unavailable==='알림 끄기'?'state.futures.levels[0].tranches[0].notify=false;':
      unavailable==='기준가 직접 수정'?'state.futures.levels[0].price=1337;markFutureManualLine(state.futures,"2일선",1337);':'';
    assert.equal(await runTrade(h,edit+'state.futures.note="가상 메모";save()'),true);
    await runTrade(h,'syncPlannerRecords(false,true)');
    assert.match(h.nodes.syncStatus.textContent,/동기화 완료/);
    assert.equal(server.published.length,parked+1);
    const published=server.record(recordsFiles[0]);
    assert.equal(published.futures.note,'가상 메모');
    const want=structuredClone(unavailable==='옛 sparse 기록'?base[0].futures.levels:legacy.levels);
    if(unavailable==='기준가 직접 수정'){
      assert.equal(published.futures.levels[0].price,1337);
      assert.equal(published.futures.buyPlan.endPrice,0,'사용자가 기준을 바꿨으므로 옛 계획의 자동 종료가를 되살리지 않는다');
      return;
    }
    if(unavailable==='종료 주봉 부족·일봉 갱신')want[1].price=1390;
    if(unavailable==='알림 끄기')want[0].tranches[0].notify=false;
    assert.deepEqual(published.futures.levels.slice(0,want.length),want);
    assert.ok(published.futures.levels.slice(want.length).every(x=>x.price===0&&!x.contracts&&!x.tranches.length));
    assert.deepEqual(published.futures.buyPlan,legacy.buyPlan,'현물 시세가 빠졌을 때 기존 알림 이력 근거를 기기 메모 저장과 함께 지우지 않는다');
    assert.equal(readPair(h)[0].futures.buyPlan.endPrice,0);
    if(unavailable==='교차 뒤 주봉 부족·일봉 하락')assert.equal(readPair(h)[0].futures.levels[0].price,1130);
    await runTrade(h,'syncPlannerRecords(false,true)');
    assert.equal(server.published.length,parked+1,'같은 대기 상태를 다시 게시하지 않는다');
    h.ctx.fixturePublished=published;
    assert.deepEqual(JSON.parse(runTrade(h,'JSON.stringify(buildTradeAlertRules(fixturePublished,fixturePrices))')),[]);
    assert.deepEqual(JSON.parse(runTrade(h,`JSON.stringify(buildTradeAlertRules(fixturePublished,{...fixturePrices,
      updatedAt:"2026-12-16T00:00:00Z",fx:{USDKRW:{...fixturePrices.fx.USDKRW,stale:false,closes:{D:[1320,1340]}}}}))`)),[],
      '은행 현물가는 있어도 수집 시각이 뒤진 시세에서 빠진 주봉으로 알리지 않는다');
    const rules=JSON.parse(runTrade(h,'JSON.stringify(buildTradeAlertRules(fixturePublished,fixtureGood))'));
    if(unavailable.startsWith('교차'))h.ctx.fixturePublished=base[0];
    const before=JSON.parse(runTrade(h,'JSON.stringify(buildTradeAlertRules(fixturePublished,null))'));
    assert.equal(rules.length,unavailable==='알림 끄기'?2:3);assert.deepEqual(rules.map(x=>x.id),before.map(x=>x.id));
  });
});

test('실제 쌍 동기화는 신뢰할 수 있는 중지 근거만 메모와 함께 게시한다',async t=>{
  for(const [kind,priorEnd] of [
    ['신뢰할 수 있는 시작선 교차',1390],['종료가와 같은 직접가',1390],
    ['자동 표시가 있는 종료 상향',1390],['오래된 시세',null],['직전 종료가 초과',null],
    ['자동 표시 없는 시작값',null],['자동 표시 없는 종료 상향',null],['계획과 다른 잔여 계약',null],
    ['정상 시세 갱신',null],['정상 알림 끄기',null],['정상 시작가 직접 수정',null]
  ])await t.test(kind,async()=>{
    const healthy=kind.startsWith('정상'),seed=makeStorageSale(),base=readPair(seed),day='2026-12-16',quoteAt=day+'T02:00:00Z';
    seed.ctx.fixtureBase=base[0];seed.ctx.kind=kind;
    base[0]=JSON.parse(runTrade(seed,`(()=>{
      const f=fixtureBase.futures;
      Object.assign(f,{positions:[{month:'202612',contracts:1,settlementPrice:1300}],levels:[
        {days:2,unit:'일선',price:1330,contracts:0,tranches:[]},
        {days:3,unit:'일선',price:1380,contracts:0,tranches:[]},{days:2,unit:'주선',price:1390,contracts:0,tranches:[]}],
        auto:{at:'2026-12-16T02:00:00Z','2일선':1330,'3일선':1380,'2주선':1390,'buyPlanEnd:2주선':1390},
        buyPlan:{startLine:'2일선',endLine:'2주선',endPrice:1390,contracts:3,units:['일선','주선']},notify:{levels:true}});
      applyFutureAutoBuyPlan(f);
      if(!kind.startsWith('정상'))f.levels[0].price=f.auto['2일선']=1420;
      if(kind==='오래된 시세')f.auto.at='2026-12-16T02:00:01Z';
      if(kind==='종료가와 같은 직접가'||kind==='직전 종료가 초과')
        f.levels[0].tranches[0].priceOverride=kind==='직전 종료가 초과'?1391:1390;
      if(kind==='자동 표시 없는 시작값')delete f.auto['2일선'];
      if(kind.endsWith('종료 상향')){
        f.buyPlan.endPrice=1400;
        if(kind.startsWith('자동 표시가'))f.auto['buyPlanEnd:2주선']=1400;
      }
      if(kind==='계획과 다른 잔여 계약')f.buyPlan.contracts++;
      return snapshotOf(fixtureBase);
    })()`));
    const server=gitRecords(base),prices={format:7,updatedAt:healthy?day+'T03:00:00Z':quoteAt,stocks:{},futures:{},
      fx:{USDKRW:{kind:'현물환율',asOf:day,close:1360,ma:{},
        closes:healthy?{D:[1480,1320,1360],W:[1380,1420]}:{D:[1320,1340]},stale:!healthy}}};
    const device=()=>{
      const h=makeStorageSale(true,makeStorage({[plannerTradeKey]:JSON.stringify(base[0]),[assetTradeKey]:JSON.stringify(base[1])}));
      connectRecords(h,server,base);
      h.ctx.fixturePrices={...prices,marginCalendarRepo:recordsRepo};
      runTrade(h,'priceData=fixturePrices');
      return h;
    };
    const h=device(),other=device();
    if(healthy){
      await runTrade(h,'syncPlannerRecords(false,true)');
      await runTrade(other,'syncPlannerRecords(false,true)');
    }
    const initialPublications=server.published.length;
    if(kind==='정상 시작가 직접 수정')vm.runInContext(loadFile("futures-plan.js"),h.ctx);
    const edit=kind==='정상 알림 끄기'?'state.futures.notify.levels=false;':kind==='정상 시작가 직접 수정'?
      '{const f=state.futures,edited=JSON.parse(JSON.stringify(f.levels));edited[0].price=1337;if(!applyFuturePlanEdits(f,f.levels,edited,[],[0]))throw Error("계획 편집 실패");}':'';
    assert.equal(await runTrade(h,edit+'state.futures.note="합성 메모";save()'),true);
    await runTrade(h,'syncPlannerRecords(false,true)');
    assert.match(h.nodes.syncStatus.textContent,/동기화 완료/);
    assert.equal(server.published.length,initialPublications+1);
    const posted=server.record(recordsFiles[0]),original=base[0].futures;
    assert.equal(posted.futures.note,'합성 메모');
    assert.equal(posted.futures.buyPlan.endPrice,healthy?1400:priorEnd!==null||kind==='오래된 시세'?original.buyPlan.endPrice:0);
    assert.equal(posted.futures.levels.flatMap(l=>l.tranches).length,3,'중지 여부와 무관하게 물리 회차를 보존한다');
    h.ctx.posted=posted;
    const evidence=JSON.parse(runTrade(h,'JSON.stringify(futurePausedBuyPlanEvidence(posted.futures,Date.parse(fixturePrices.updatedAt)))'));
    assert.deepEqual(evidence,priorEnd===null?null:{priorEnd});
    const active=JSON.parse(runTrade(h,'JSON.stringify(buildTradeAlertRules(posted,fixturePrices))'));
    if(!healthy||kind==='정상 알림 끄기')assert.deepEqual(active,[],'중지 근거나 알림 끄기에서 활성 규칙은 만들지 않는다');
    else assert.equal(active.length,3,'정상 시세에서는 활성 회차를 계속 발행한다');
    if(healthy)assert.equal(posted.futures.levels[0].price,kind==='정상 시작가 직접 수정'?1337:1340);
    await runTrade(other,'syncPlannerRecords(false,true)');
    assert.match(other.nodes.syncStatus.textContent,/동기화 완료/);
    assert.equal(readPair(other)[0].futures.note,'합성 메모');
    if(kind==='정상 시작가 직접 수정')assert.equal(readPair(other)[0].futures.levels[0].price,1337);
    if(kind==='정상 알림 끄기')assert.equal(readPair(other)[0].futures.notify.levels,false);
    assert.equal(server.published.length,initialPublications+1,'다른 기기가 같은 기록을 다시 게시하지 않는다');
  });
});

for(const kind of ['분할매도','ETF 재매수']){
  test(`#636 ${kind} 삭제: 실제 Web Lock 대기·쓰기 실패에는 접기 보존, 이전 저장본에서 재시도 성공 뒤 정리`,async()=>{
    const h=kind==='분할매도'?makeStorageSale():makeStorageRebuy();
    const isSale=kind==='분할매도', prefix=isSale?'sale.completed.':'rebuy.';
    const record=h.ctx.state[isSale?'plans':'rebuy'];
    const id=(isSale?record[0]:record.items[0]).id,key=prefix+id+(isSale?'':'.cuts.open');
    const foldKey='etf-planner-ui-folds-v1';
    h.storage.setItem(foldKey,JSON.stringify({[key]:true,'future.archive':true}));
    vm.runInContext(loadFile('ui-folds.js'),h.ctx);
    h.ctx.state.tab=isSale?'plans':'rebuy';h.ctx.render();
    const current=()=>JSON.parse(h.storage.getItem(foldKey));
    const before=diskPair(h);
    const remove=page=>{
      if(isSale)page.ctx.openPlanDialog(page.ctx.state.plans[0]);
      else page.ctx.openRebuyDialog(page.ctx.state.rebuy.items[0]);
      page.nodes[isSale?'deletePlanBtn':'deleteRebuyBtn'].dispatch('click');
    };
    for(const failure of [true,false]){
      const page=failure?h:makePlanHarness({realStorage:true,storage:h.storage});
      if(!failure){
        vm.runInContext(loadFile('ui-folds.js'),page.ctx);
        page.ctx.state.tab=isSale?'plans':'rebuy';page.ctx.render();
      }
      let release,attempts=0;
      const holder=h.storage.locks.request('etf-planner-linked-trade',{},()=>new Promise(resolve=>{release=resolve;}));
      const restore=failTradeWrite(page,k=>{
        if(k!==plannerTradeKey)return false;
        attempts++;
        return failure;
      });
      try{
        remove(page);
        assert.equal(current()[key],true,'쓰기 전 잠금 대기 중 접기 보존');
        assert.deepEqual(diskPair(page),before);
        assert.equal(attempts,0,'아직 쓰기 전');
      }finally{release();await holder;}
      await eventually(()=>attempts>0);
      if(failure){
        await eventually(()=>runTrade(page,'sync.localFailed'));
        assert.equal(current()[key],true,'쓰기에 실패해도 접기 보존');
        assert.deepEqual(diskPair(page),before);
      }else{
        await eventually(()=>!Object.hasOwn(current(),key));
        const stored=readPair(page);
        assert.equal(isSale?stored[0].plans.length:stored[0].rebuy.items.length,0);
        assert.equal(diskPair(page)[1],before[1],'연결 자산 기록은 그대로');
      }
      restore();
      assert.equal(current()['future.archive'],true);
    }
  });
}

for(const form of ['빈 ID','ID 생략']){
  test(`옛 분할매도 ${form}: 백업 복원 뒤 카드별 접기 유지와 저장본 불변`,async()=>{
    const h=makePlanHarness({realStorage:true});
    const backup=readPair(h)[0];
    backup.plans=['111111','222222'].map(ticker=>{
      const p=makeSellPlan('',ticker,{checked:[true,false]});
      if(form==='ID 생략')delete p.id;
      return p;
    });
    const attach=page=>{
      vm.runInContext(loadFile('ui-folds.js'),page.ctx);
      runTrade(page,'$("toggleCompletedSales")').querySelector=()=>makeEl();
      page.ctx.renderPlans();
    };
    attach(h);
    await pnlR1Restore(h,backup);
    const renderedOpen=page=>/id="toggleCompletedSales"[^>]*aria-expanded="true"/.test(page.nodes.planMain.innerHTML);
    const switchTo=(page,index)=>page.planButtons()[index].dispatch('click');
    assert.equal(renderedOpen(h),false);
    const before=diskPair(h);
    h.nodes.toggleCompletedSales.dispatch('click');
    const foldDoc=()=>JSON.parse(h.storage.getItem('etf-planner-ui-folds-v1')||'{}');
    await eventually(()=>Object.values(foldDoc()).includes(true));
    assert.deepEqual(diskPair(h),before,'접기만 바꾸면 투자 기록을 쓰지 않는다');
    switchTo(h,1);
    assert.equal(renderedOpen(h),false,'다른 카드로 열린 상태가 번지지 않는다');
    switchTo(h,0);
    assert.equal(renderedOpen(h),true);
    const newTab=makePlanHarness({realStorage:true,storage:h.storage});
    attach(newTab);
    assert.equal(renderedOpen(newTab),true,'모듈을 다시 읽어도 첫 카드 복원');
    switchTo(newTab,1);
    assert.equal(renderedOpen(newTab),false);
    const plans=readPair(newTab)[0].plans;
    assert.deepEqual(plans.map(p=>p.id),backup.plans.map(p=>p.id),'옛 ID는 쓰거나 보충하지 않는다');
    assert.doesNotMatch(h.storage.getItem('etf-planner-ui-folds-v1'),/111111|222222|undefined/);
    await pnlR1Restore(newTab,{...backup,plans:[...backup.plans].reverse()});
    assert.equal(renderedOpen(newTab),false,'백업에서 순서가 바뀌어도 상태는 카드에 남는다');
    switchTo(newTab,1);
    assert.equal(renderedOpen(newTab),true);
    newTab.ctx.openPlanDialog(newTab.ctx.state.plans[1]);
    newTab.nodes.deletePlanBtn.dispatch('click');
    await eventually(()=>Object.keys(foldDoc()).length===0);
    assert.equal(renderedOpen(newTab),false,'삭제 뒤 남은 카드에 접기가 옮겨 가지 않는다');
  });
}

test('옛 분할매도에서 식별 근거까지 같은 두 카드는 한 탭의 객체별 상태만 사용',async()=>{
  const h=makePlanHarness({realStorage:true});
  vm.runInContext(loadFile('ui-folds.js'),h.ctx);
  runTrade(h,'$("toggleCompletedSales")').querySelector=()=>makeEl();
  const p=makeSellPlan('','111111',{checked:[true,false]});
  const b={...readPair(h)[0],plans:[p,{...p,note:'카드 2'}]};
  await pnlR1Restore(h,b);
  const expanded=()=>/id="toggleCompletedSales"[^>]*aria-expanded="true"/.test(h.nodes.planMain.innerHTML);
  h.nodes.toggleCompletedSales.dispatch('click');
  h.planButtons()[1].dispatch('click');assert.equal(expanded(),false);
  h.planButtons()[0].dispatch('click');assert.equal(expanded(),true);
  assert.equal(h.storage.getItem('etf-planner-ui-folds-v1'),null,'구분할 수 없는 두 카드를 하나의 기기 키로 저장하지 않는다');
});
