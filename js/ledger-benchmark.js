// 월별 손익 맨 위 누적 그래프와 ‘연도별 요약’의 S&P 500·NASDAQ·금 원화 수익률 비교, 세 화면이 함께 쓰는 대표지수(representativeBenchmark) 계산. 내 연 수익률은 assets-calc.js yearSummary가 기준이다.
// 화면 없이 계산한다(tests/ledger-benchmark.test.cjs). 공개 자료 수집 collect-sp500.cjs·collect-gold.cjs·collect-nasdaq.cjs는 검증에 해당 지수·금 상수만 읽는다.
// 개인 기록은 읽기만 하며 저장·변경하지 않는다. 시세 수집(비공개 저장소)은 이 파일을 읽지 않는다.

// S&P 500 Total Return(배당 재투자) 지수의 달러 기준 연간 수익률(%, 전년 12월 말 종가 → 그해 12월 말 종가).
// 출처: S&P Dow Jones Indices 공표치(U.S. Equities Market Attributes 각 연도 12월호·지수 대시보드). 2026-10-16 조회.
// 배당을 뺀 가격지수 수익률(예: 2025년 16.39%)과 섞지 않는다.
const SP500_TR_RETURNS = Object.freeze({2021:28.71, 2022:-18.11, 2023:26.29, 2024:25.02, 2025:17.88});
// 같은 지수의 월말 연초 대비 누적 수익률(%, 전년 12월 말 종가 → 그달 말 종가). 출처: S&P DJI 월간 ‘Index Dashboard: U.S.’의 S&P 500 YTD
// (Total Return·달러). 2026-10-16 조회. 월말 값은 자동 수집(data/sp500-tr.json)으로 채우므로 매달 넣지 않는다. 여기 값은 공표치로 확인한 달만
// 두며 수집값보다 우선하고, 수집기는 수집 종가가 이 값들과 맞는지 확인한다.
const SP500_TR_YTD = Object.freeze({"2026-08":13.14, "2026-09":12.75});
const SP500_COMPARE_FROM = 2021; // 투자 기록을 시작한 해

// 각 해 마지막 LBMA Gold Price PM(미국 달러/트로이온스). 12/31에 오후 가격이 없으면 그해 마지막 PM 날짜의 값이다.
// 수집기의 느슨한 교차 확인에만 쓰며 금 수익률 계산·화면에는 사용하지 않는다. 마지막 런던 PM 날짜는 뉴욕의 연말 거래일과 다를 수 있다.
// 출처(2차 자료): Wheaton Precious Metals 2022·2025 Annual Information Form의 Gold Prices, Closing.
// 2020~2022: https://s203.q4cdn.com/976005377/files/doc_financials/2022/ar/56f9e1a4-3f7d-4aec-b08f-217f7f63241b.pdf (PDF 122쪽)
// 2023~2025: https://s203.q4cdn.com/976005377/files/doc_financials/2025/ar/AIF-for-the-year-ended-December-31-2025-FINAL.pdf (PDF 120쪽)
// 2026-10-30 조회. 2차 자료로 확인한 값이며, GLDM 수집 수익률과의 차이는 scripts/collect-gold.cjs의 summarize에서 검증한다.
const GOLD_LBMA_YEAR_END = Object.freeze({2020:1887.60, 2021:1805.85, 2022:1813.75, 2023:2078.40, 2024:2609.10, 2025:4367.80});

// GLDM(SPDR Gold MiniShares, USD/주)의 각 해 12월 마지막 거래일 뉴욕 종가. 보수 0.10%가 반영된 ETF 가격이며 S&P 500과 같은 연말 시점이다.
// 출처: Yahoo Finance GLDM https://finance.yahoo.com/quote/GLDM/history/ — 2026-10-30 조회, collect-gold.cjs와 같은 소수 둘째 자리.
// 실제 수집 확인: https://github.com/oax2310-blip/etf-planner/actions/runs/41021554521/job/123949805083 의 yearEnd.
const GOLD_ETF_YEAR_END = Object.freeze({2020:37.88, 2021:36.36, 2022:36.19, 2023:40.91, 2024:51.99, 2025:85.37});

// Nasdaq Global Indexes, XNDX Fact Sheet (TR Version, annual returns), 2026-12-17 조회.
// https://indexes.nasdaqomx.com/docs/fs_xndx.pdf#page=2
const NASDAQ_TR_RETURNS = Object.freeze({2021:27.51, 2022:-32.38, 2023:55.13, 2024:25.88, 2025:21.02});

// 미국 거래소의 마지막 정규 거래일. 공표 수익률만 있는 해에도 시작·끝 종가의 실제 날짜를 사용한다.
const BENCHMARK_YEAR_END_DATES = Object.freeze({2020:"2020-12-31",2021:"2021-12-31",2022:"2022-12-30",2023:"2023-12-29",2024:"2024-12-31",2025:"2025-12-31"});
const BENCHMARK_MONTH_END_DATES = Object.freeze({"2026-08":"2026-08-31","2026-09":"2026-09-30"});
function benchmarkIsoDay(day){
  if(typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;
  const date=new Date(day+"T00:00:00Z");
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===day;
}
const benchmarkPoint=p=>p&&typeof p==="object"&&benchmarkIsoDay(p.date)&&Number.isFinite(p.close)&&p.close>0;

// 공개 비교 자료의 schemaVersion·지수·통화와 날짜·양수 종가를 확인한다. 형식이 틀리면 null, 연말은 200개·월말은 240개까지 사본에 남긴다.
// 연말은 해당 연도 12월, 월말은 해당 YYYY-MM의 날짜만 받으며 입력 자료는 바꾸지 않는다.
function cleanBenchmarkData(raw, symbol){
  if(!raw||typeof raw!=="object"||raw.schemaVersion!==1||raw.symbol!==symbol||raw.currency!=="USD")return null;
  const yearEnd={}, monthEnd={};
  for(const p of Array.isArray(raw.yearEnd)?raw.yearEnd.slice(0,200):[])
    if(benchmarkPoint(p)&&Number.isInteger(p.year)&&p.date.startsWith(`${p.year}-12-`))yearEnd[p.year]={date:p.date,close:p.close};
  for(const p of Array.isArray(raw.monthEnd)?raw.monthEnd.slice(0,240):[])
    if(benchmarkPoint(p)&&typeof p.ym==="string"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(p.ym)&&p.date.startsWith(`${p.ym}-`))monthEnd[p.ym]={date:p.date,close:p.close};
  const last=raw.latest, latest=benchmarkPoint(last)?{date:last.date,close:last.close}:null;
  return {yearEnd,monthEnd,latest};
}
// data/sp500-tr.json의 기존 검증 진입점. 수집 자료가 없거나 틀리면 공표치만으로 비교한다.
function cleanSp500Data(raw){ return cleanBenchmarkData(raw,"^SP500TR"); }
// GLDM 달러 종가 수집 자료의 검증 진입점. S&P 500과 같은 연말·월말 검증을 적용한다.
function cleanGoldData(raw){ return cleanBenchmarkData(raw,"GLDM"); }
function cleanNasdaqData(raw){ return cleanBenchmarkData(raw,"^XNDX"); }
function cleanUsdKrwData(raw){
  if(!raw||raw.schemaVersion!==1||raw.symbol!=="KRW=X"||raw.currency!=="KRW"||
    !raw.daily||typeof raw.daily!=="object"||Array.isArray(raw.daily)||!benchmarkPoint(raw.latest))return null;
  const entries=Object.entries(raw.daily);
  if(!entries.length||entries.length>12000||entries.some(([date,close])=>!benchmarkPoint({date,close})))return null;
  const days=entries.sort(([a],[b])=>a<b?-1:a>b?1:0), [date,close]=days[days.length-1];
  if(raw.latest.date!==date||raw.latest.close!==close)return null;
  return {days,latest:{date,close}};
}
// 각 지수의 시작·끝 종가와 같은 날의 원·달러 종가를 쓴다. 그 날짜가 없으면 그보다 앞선 가장 가까운 거래일만 사용한다.
// 자료가 7일 넘게 끊겼으면 연휴와 오래된 자료를 구분할 수 없으므로 반영 전(null)으로 둔다.
// exactEnd(최근 종가 비교)면 환율 자료가 끝 날짜까지 와 있을 때만 쓴다. 환율 수집이 아직 그날에 닿지 않았을 때 전날 환율로 계산하지 않는다.
// 한쪽 환율이라도 없으면 미래 환율이나 달러 수익률로 대체하지 않는다.
function benchmarkKrwReturn(value, start, end, fx, exactEnd=false){
  if(!Number.isFinite(value)||!benchmarkIsoDay(start)||!benchmarkIsoDay(end)||start>end||!fx?.days?.length)return null;
  const rateAt=date=>{
    let lo=0,hi=fx.days.length;
    while(lo<hi){const mid=(lo+hi)>>>1;if(fx.days[mid][0]<=date)lo=mid+1;else hi=mid;}
    const point=fx.days[lo-1];
    return point&&Date.parse(date)-Date.parse(point[0])<=7*86400000?point[1]:undefined;
  };
  const a=rateAt(start),b=exactEnd&&fx.days[fx.days.length-1][0]<end?undefined:rateAt(end);
  if(!(a>0&&b>0))return null;
  const result=value+(100+value)*(b/a-1);
  return Number.isFinite(result)?result:null;
}

const sp500Ratio = (end, start) => end&&start ? (end.close/start.close-1)*100 : null;
// 월말 누적: 공표치, 없으면 수집한 전년 말 종가 → 그달 말 종가. 둘 다 없으면 null.
function sp500YtdAt(year, month, data=null){
  const key=`${year}-${String(month).padStart(2,"0")}`;
  return finite(SP500_TR_YTD[key]) ?? sp500Ratio(data?.monthEnd?.[key], data?.yearEnd?.[year-1]);
}
// 연간: 연간 공표치, 12월 말 누적 공표치, 수집한 연말 종가 비율 순. 모두 없으면 null.
const sp500YearReturn = (year, data=null) => finite(SP500_TR_RETURNS[year]) ?? finite(SP500_TR_YTD[`${year}-12`]) ?? sp500Ratio(data?.yearEnd?.[year], data?.yearEnd?.[year-1]);

// 금 연간 수익률(%): (그해 GLDM 연말 ÷ 전년 GLDM 연말 − 1) × 100. 양쪽 연말 각각 GOLD_ETF_YEAR_END 우선, 없으면 수집한 GLDM 종가를 쓴다.
// 상수·수집값 모두 같은 GLDM 달러/주라 함께 쓸 수 있다. 한쪽이라도 없으면 null. LBMA 상수는 이 계산에 쓰지 않는다.
function goldYearReturn(year, data=null){
  const end=finite(GOLD_ETF_YEAR_END[year])??data?.yearEnd?.[year]?.close, start=finite(GOLD_ETF_YEAR_END[year-1])??data?.yearEnd?.[year-1]?.close;
  return end&&start?(end/start-1)*100:null;
}
// 금 월말 누적(%): (해당 GLDM 월말 뉴욕 종가 ÷ 전년 GLDM 연말 − 1) × 100. 전년 말은 GOLD_ETF_YEAR_END 우선, 없으면 수집값.
// 해당 월말이나 전년 말이 없으면 null이며 앞달로 대체하지 않는다. 보수 0.10%가 반영된 같은 ETF 가격만 쓰며 LBMA 상수는 쓰지 않는다.
function goldYtdAt(year, month, data=null){
  const key=`${year}-${String(month).padStart(2,"0")}`, end=data?.monthEnd?.[key]?.close, start=finite(GOLD_ETF_YEAR_END[year-1])??data?.yearEnd?.[year-1]?.close;
  return end&&start?(end/start-1)*100:null;
}

const nasdaqYearReturn=(year,data)=>finite(NASDAQ_TR_RETURNS[year])??sp500Ratio(data?.yearEnd?.[year],data?.yearEnd?.[year-1]);
const nasdaqYtdAt=(year,month,data)=>sp500Ratio(data?.monthEnd?.[benchmarkMonthKey(year,month)],data?.yearEnd?.[year-1]);
const BENCHMARKS=[
  {key:"sp",id:"sp500",yearReturn:sp500YearReturn,ytdAt:sp500YtdAt},
  {key:"nasdaq",id:"nasdaq",yearReturn:nasdaqYearReturn,ytdAt:nasdaqYtdAt},
  {key:"gold",id:"gold",yearReturn:goldYearReturn,ytdAt:goldYtdAt}
];
const benchmarkMonthKey=(year,month)=>`${year}-${String(month).padStart(2,"0")}`;
const benchmarkYearDay=(year,data)=>data?.yearEnd?.[year]?.date??BENCHMARK_YEAR_END_DATES[year];
function benchmarkKrwPeriod(def,year,month,data,fx){
  const key=benchmarkMonthKey(year,month);
  const end=month?(data?.monthEnd?.[key]?.date??(def.key==="sp"?BENCHMARK_MONTH_END_DATES[key]:null)):benchmarkYearDay(year,data);
  const usd=month?def.ytdAt(year,month,data):def.yearReturn(year,data);
  return benchmarkKrwReturn(usd,benchmarkYearDay(year-1,data),end,fx);
}

function ledgerLastRecordedMonth(year){
  let last=0;
  for(const [month,m] of ledgerMonths(year)){
    if(monthPnl(m)!==null||finite(m.futures)!==null)last=Math.max(last,month);
  }
  return last||null;
}

// 연도별 요약의 연복리: yearSummary.rate가 있는 해만 곱셈·기간에 넣고, 기록은 읽기만 한다.
// 지난해까지는 시작한 달과 관계없이 해마다 1년, 올해(today 연도 이상)는 실현손익·월별 선물옵션을 기록한 마지막 달 m/12년으로 센다.
// 올해에 기록한 달이 없으면 제외한다(잔액·달을 모르는 연 합계만 있는 올해도 제외). 0원 손익은 기록한 달이다.
// rate = ((∏(1+r/100))^(1/period) − 1) × 100. 인수가 하나라도 0 이하이거나 계산할 해가 없으면 null.
// 완료 연도 없이 올해 한 해만 있으면 partial=true, 연환산하지 않고 그해 rate를 그대로 둔다.
// years는 포함한 해 수, period는 합산한 기간, from·to는 첫·마지막 해, month는 마지막 해가 올해 이상일 때 기록한 마지막 달(그 외 null).
function compoundYearReturn(years, today=new Date()){
  const thisYear=today.getFullYear(), rows=[];
  for(const y of Array.isArray(years)?years:[]){
    const rate=yearSummary(y).rate;if(rate===null)continue;
    const year=Number(y.year), current=year>=thisYear;
    const month=current?ledgerLastRecordedMonth(y):null;
    if(current&&!month)continue;
    rows.push({year,rate,month,period:current?month/12:1});
  }
  rows.sort((a,b)=>a.year-b.year);
  const period=rows.reduce((sum,r)=>sum+r.period,0), first=rows[0], last=rows[rows.length-1], partial=rows.length===1&&first.year>=thisYear;
  const valid=rows.every(r=>1+r.rate/100>0), growth=rows.reduce((g,r)=>g*(1+r.rate/100),1);
  const rate=rows.length&&valid?(partial?first.rate:(growth**(1/period)-1)*100):null;
  return {rate,years:rows.length,period,from:first?.year??null,to:last?.year??null,month:last?.month??null,partial};
}

// 비교 기간은 2021년부터 오늘 기준 지난해(완료 연도)까지이며 해가 바뀌면 자동으로 늘어난다.
// 지수 정의 benchmark = {key,yearReturn,ytdAt}를 받아 내 연 수익률(yearSummary.rate, 선물·옵션 포함)과 지수 연간 수익률이 모두 있는 해만 같은 rows에 넣는다.
// mine·지수 값은 각각 ((∏(1+r/100))^(1/n) − 1) × 100인 연복리(n = rows 수). 인수가 하나라도 0 이하이거나 rows가 없으면 그 값은 null.
// diff = 내 연복리 − 지수 연복리(%p, 반올림 전 값). 어느 한쪽이 null이면 diff도 null이다. 지수 값의 반환 키는 benchmark.key(sp, nasdaq, gold)다.
// missing: 내 연 수익률이 없는 완료 연도(기록 없음·분모 부족), pending: 지수 값이 아직 없는 완료 연도. 둘 다 연복리에서 뺀다.
// 진행 중인 올해는 연복리에 넣지 않고 current에 월 단위로 따로 비교한다. month = 올해 실현손익·선물옵션을 기록한 마지막 달,
// rate = 내 누적 연 수익률(연도별 요약 값), 지수 값 = 그달 말 누적 수익률(값이 아직 없으면 null), diff = rate − 지수 값.
function ledgerBenchmarkComparison(years, today, data, benchmark, fx){
  const list=Array.isArray(years)?years:[], thisYear=today.getFullYear(), end=thisYear-1;
  const recordOf=year=>list.find(x=>Number(x?.year)===year), summaryOf=year=>{const y=recordOf(year);return y?yearSummary(y):null;};
  const rows=[], missing=[], pending=[];
  for(let year=SP500_COMPARE_FROM;year<=end;year++){
    const value=benchmarkKrwPeriod(benchmark,year,null,data,fx), mine=summaryOf(year)?.rate??null;
    if(value===null)pending.push(year);
    else if(mine===null)missing.push(year);
    else rows.push({year,mine,[benchmark.key]:value});
  }
  const compound=key=>rows.length&&rows.every(r=>1+r[key]/100>0)?(rows.reduce((g,r)=>g*(1+r[key]/100),1)**(1/rows.length)-1)*100:null;
  const mine=compound("mine"), value=compound(benchmark.key), record=recordOf(thisYear), now=record?yearSummary(record):null;
  let current=null;
  if(now){
    const month=ledgerLastRecordedMonth(record);
    const valueNow=month?benchmarkKrwPeriod(benchmark,thisYear,month,data,fx):null;
    current={year:thisYear, rate:now.rate, months:now.months, month, [benchmark.key]:valueNow, diff:now.rate!==null&&valueNow!==null?now.rate-valueNow:null};
  }
  return {from:rows.length?rows[0].year:null, to:rows.length?rows[rows.length-1].year:null, end, years:rows.length, rows,
    mine, [benchmark.key]:value, diff:mine!==null&&value!==null?mine-value:null, missing, pending, current};
}
// 기존 인수와 반환 키를 유지하고 마지막 인수로 공용 원·달러 자료를 받는다.
function sp500Comparison(years,today=new Date(),data=null,fx=null){
  return ledgerBenchmarkComparison(years,today,data,BENCHMARKS[0],fx);
}
function nasdaqComparison(years,today=new Date(),data=null,fx=null){
  return ledgerBenchmarkComparison(years,today,data,BENCHMARKS[1],fx);
}
function goldComparison(years,today=new Date(),data=null,fx=null){
  return ledgerBenchmarkComparison(years,today,data,BENCHMARKS[2],fx);
}
// 그해 1월부터 m월 말까지 내 누적 수익률(%): 실현손익·월별 선물옵션을 기록한 m월 이하 달의 (1+손익÷그달 총자산)을 곱한다(yearSummary와 같은 인수).
// 기록한 달이 없으면 0, 총자산이 0 이하인 기록 달이나 0 이하 인수가 있으면 null. 달을 모르는 연 합계(year.futures)는 넣지 않는다.
function ledgerRateThrough(year,month){
  let g=1;
  for(const [m,record] of ledgerMonths(year)){
    if(m>month)continue;
    const p=monthPnl(record), f=finite(record.futures);
    if(p===null&&f===null)continue;
    const total=monthTotals(year,record).total, factor=total>0?1+((p||0)+(f||0))/total:null;
    if(!(factor>0))return null;
    g*=factor;
  }
  return (g-1)*100;
}

// 대표지수 비교: 기록을 시작한 해부터 지금까지 같은 기간의 내 연복리와 세 지수(S&P 500·NASDAQ·금 GLDM, 원화 환산) 연복리를 구하고,
// 그 기간 연복리가 가장 높은 지수 하나를 대표로 고른다. 세 화면(연도별 요약·맨 위 카드·자산 배분 칩)이 이 대표를 함께 쓴다. 기록은 읽기만 한다.
// rows: compoundYearReturn과 같이 yearSummary.rate가 있는 해. 지난해까지는 그해 지수 연간 값(전년 말 → 그해 말), 해마다 1년.
//   올해(today 연도 이상)는 실현손익·월별 선물옵션을 기록한 마지막 달까지 중 지수 월말 값이 가장 많이 있는 가장 늦은 달 month로 맞추고 month/12년으로 센다.
//   그달이 마지막 기록 달보다 앞이면 내 값도 그달 말까지(ledgerRateThrough)로 줄인다. 단, 달을 모르는 연 합계가 있는 해는 줄이지 않고 마지막 기록 달로 둔다.
//   세 지수 값이 모두 없는 해는 비교에서 빼고 skipped에 넣는다(예: 지수 자료가 없는 2020년 이전, 올해 월말 값이 하나도 없을 때).
// 연복리 = ((∏(1+r/100))^(1/period) − 1) × 100. 올해 한 해만 있으면 partial=true, 연환산하지 않는다. 0 이하 인수가 있으면 그 값은 null.
// 지수 값이 빠진 해가 하나라도 있으면 그 지수의 기간 연복리는 null이고 pending[key]에 그 해를 적는다(다른 지수로 대체하지 않는다).
// key는 기간 연복리가 가장 높은 지수 id(동점은 S&P 500 → NASDAQ → 금), 모두 null이면 null. diff[key] = 내 연복리 − 지수 연복리(%p, 반올림 전).
// sources는 BENCHMARKS 순서 [S&P 500, NASDAQ, 금] 수집 자료, fx는 원·달러 일별 자료다.
function representativeBenchmark(years, today=new Date(), sources=[], fx=null){
  const thisYear=today.getFullYear(), rows=[], skipped=[];
  const list=(Array.isArray(years)?years:[]).filter(y=>y&&typeof y==="object").slice().sort((a,b)=>Number(a.year)-Number(b.year));
  const valuesAt=(year,month)=>BENCHMARKS.map((b,i)=>benchmarkKrwPeriod(b,year,month,sources[i],fx));
  for(const y of list){
    const s=yearSummary(y), year=Number(y.year);
    if(s.rate===null||!Number.isInteger(year))continue;
    if(year<thisYear){
      const values=valuesAt(year,null);
      if(values.every(v=>v===null))skipped.push(year);
      else rows.push({year,mine:s.rate,month:null,last:null,period:1,values});
      continue;
    }
    const last=ledgerLastRecordedMonth(y);
    if(!last)continue;
    let pick=null;
    for(let m=last;m>=1;m--){
      const values=valuesAt(year,m), count=values.filter(v=>v!==null).length;
      if(count&&(!pick||count>pick.count))pick={month:m,values,count};
    }
    if(pick&&pick.month<last&&s.futuresYear!==null)pick={month:last,values:valuesAt(year,last)};
    const mine=pick&&pick.month<last?ledgerRateThrough(y,pick.month):s.rate;
    if(!pick||!pick.values.some(v=>v!==null)||mine===null){skipped.push(year);continue;}
    rows.push({year,mine,month:pick.month,last,period:pick.month/12,values:pick.values});
  }
  const period=rows.reduce((sum,r)=>sum+r.period,0), partial=rows.length===1&&rows[0].month!==null;
  const compound=rates=>rows.length&&rates.every(r=>Number.isFinite(r)&&1+r/100>0)
    ?(partial?rates[0]:(rates.reduce((g,r)=>g*(1+r/100),1)**(1/period)-1)*100):null;
  const mine=compound(rows.map(r=>r.mine)), out={rows:rows.map(r=>({...r,values:[...r.values]})),years:rows.length,period,partial,
    from:rows[0]?.year??null,to:rows[rows.length-1]?.year??null,month:rows[rows.length-1]?.month??null,last:rows[rows.length-1]?.last??null,
    mine,skipped,pending:{},diff:{},key:null};
  BENCHMARKS.forEach((b,i)=>{
    out.pending[b.key]=rows.filter(r=>r.values[i]===null).map(r=>r.year);
    const value=out.pending[b.key].length?null:compound(rows.map(r=>r.values[i]));
    out[b.key]=value;out.diff[b.key]=mine!==null&&value!==null?mine-value:null;
  });
  const [sp,nasdaq,gold]=BENCHMARKS.map(b=>out[b.key]);
  out.key=[sp,nasdaq,gold].some(Number.isFinite)?periodBenchmark(sp,gold,"sp500",nasdaq):null;
  return out;
}
// 같은 기간의 유한 수익률 중 높은 쪽. 동점은 S&P 500 → NASDAQ → 금; 모두 없을 때만 fallback.
function periodBenchmark(spValue,goldValue,fallback="sp500",nasdaqValue=null){
  let key=fallback,best=-Infinity;
  const values=[spValue,nasdaqValue,goldValue];
  BENCHMARKS.forEach((b,i)=>{const v=values[i];if(Number.isFinite(v)&&v>best){best=v;key=b.id;}});
  return key;
}
// 최신 종가를 전월 말·전년 말과 각각 비교한다. 정확한 지수 기준일이 없으면 다른 달로 보충하지 않는다.
function benchmarkDailyReturns(data,key,fx=null){
  const latest=data?.latest;
  if(!latest)return {monthly:null,ytd:null,date:null};
  const [year,month]=latest.date.split("-").map(Number);
  const yearPoint=data.yearEnd?.[year-1];
  const yearStart={date:benchmarkYearDay(year-1,data),close:(key==="gold"?GOLD_ETF_YEAR_END[year-1]:undefined)??yearPoint?.close};
  const monthStart=month===1?yearStart:data.monthEnd?.[benchmarkMonthKey(year,month-1)];
  const rate=start=>benchmarkKrwReturn(start?.close>0?sp500Ratio(latest,start):null,start?.date,latest.date,fx,true);
  return {monthly:rate(monthStart),ytd:rate(yearStart),date:latest.date};
}
// 현재 월의 원화 수익률만 비교한다. fixed(대표지수 id, representativeBenchmark의 key)가 있으면 그 지수만 쓰고,
// 그 지수의 이번 달 값이 없으면 다른 지수로 바꾸지 않고 null이다. fixed가 없을 때(월별 손익 기록으로 대표지수를 정할 수 없을 때)만
// 연초 누적 높은 쪽을 우선하고, 월간 값이 없으면 비교 가능한 다른 지수를 쓴다.
function allocBenchmarkComparison(spData,goldData,mine,month,nasdaqData=null,fx=null,fixed=null){
  const sources=[spData,nasdaqData,goldData];
  const values=BENCHMARKS.map((b,i)=>({...b,...benchmarkDailyReturns(sources[i]?.latest?.date.slice(0,7)===month?sources[i]:null,b.id,fx)}));
  const [sp,nasdaq,gold]=values, leader=periodBenchmark(sp.ytd,gold.ytd,"sp500",nasdaq.ytd);
  const fixedDef=BENCHMARKS.find(b=>b.id===fixed);
  const possible=values.filter(b=>b.monthly!==null&&(!fixedDef||b.id===fixedDef.id));
  if(!possible.length)return null;
  const score=id=>possible.find(b=>b.id===id)?.ytd;
  const key=periodBenchmark(score("sp500"),score("gold"),possible[0].id,score("nasdaq"));
  const {monthly,date,ytd}=possible.find(b=>b.id===key);
  const diff=Number.isFinite(mine)?mine-monthly:null;
  const higherYtd=key===leader&&Number.isFinite(ytd)&&values.some(b=>b.id!==key&&Number.isFinite(b.ytd)&&b.ytd<ytd);
  return {key,monthly,date,higherYtd,diff:Number.isFinite(diff)?diff:null};
}
// 막대: 0을 포함한 범위에 양·음 수익률을 놓고 겹치는 구간은 진하게, 차이는 빗금으로 그린다.
// 부호가 다르면 내 값과 지수 값이 0의 반대편에 놓인다. 양쪽 0 또는 내 값 없음이면 트랙만 남긴다.
function allocBenchmarkSegments(mine,index){
  if(!Number.isFinite(mine)||!Number.isFinite(index)||(!mine&&!index))return {zero:null,segments:[]};
  const scale=Math.max(Math.abs(mine),Math.abs(index)), a=mine/scale,b=index/scale;
  const lo=Math.min(0,a,b),hi=Math.max(0,a,b),pos=v=>(lo<0?4:0)+(v-lo)/(hi-lo)*(lo<0?88:92);
  const segments=[];
  const add=(from,to,kind)=>{
    if(from===to)return;
    segments.push({kind,left:pos(Math.min(from,to)),width:pos(Math.max(from,to))-pos(Math.min(from,to))});
  };
  const gap=mine>index?"ahead":"behind";
  if((mine<0&&index>0)||(mine>0&&index<0)){add(0,a,mine<0?"loss":"gain");add(0,b,gap);}
  else{
    const [near,far]=Math.abs(a)<=Math.abs(b)?[a,b]:[b,a];
    add(0,near,mine<0?"loss":"gain");add(near,far,gap);
  }
  return {zero:lo<0?pos(0):null,segments};
}
// 월별 손익 맨 위 카드의 누적 그래프 자료(연도 하나). 기록은 읽기만 한다.
// 실현손익·월별 선물옵션(m.futures)을 기록한 달마다 r_m = ((실현손익||0) + (선물옵션||0)) ÷ 그달 총자산, g(초기 1) *= 1+r_m으로 월 복리 누적한다.
// rate = [{m, v:(g−1)×100}], won = 그 손익을 더한 누적(원). 총자산이 0 이하·빈 달(unrated), 0 이하인 인수 등 yearSummary.rate가 null인 기록은 rate도 null이다.
// from = 첫 기록 달 − 1(0점), month = 마지막 기록 달. 빈 해의 점 목록은 비운다.
// 달을 모르는 선물옵션 연 합계(year.futures)는 마지막 기록 달의 won에 더하고, rate에는 g × (1+연 합계 ÷ 마지막 총자산)을 반영한다.
// 그래서 그래프 끝은 선물옵션을 포함한 누적, 곧 yearSummary의 pnl·rate와 같다.
// 지수는 올해 기록한 마지막 달 말까지, 완료 연도는 12월까지의 원화 수익률을 표시한다.
function ledgerChartData(year,today=new Date(),data=null,goldData=null,nasdaqData=null,fx=null){
  const s=yearSummary(year), rate=[], won=[], unrated=[];
  let g=1, w=0;
  for(const [month,m] of [...ledgerMonths(year)].sort(([a],[b])=>a-b)){
    const p=monthPnl(m), f=finite(m.futures), t=monthTotals(year,m).total;
    if(p===null&&f===null)continue;
    w+=(p||0)+(f||0);won.push({m:month,v:w});
    if(t>0){g*=1+((p||0)+(f||0))/t;rate.push({m:month,v:(g-1)*100});}else unrated.push(month);
  }
  const month=won.length?won[won.length-1].m:null, y=Number(year?.year), thisYear=today.getFullYear();
  const rest=s.futuresYear, rated=!unrated.length&&(s.rate!==null||!won.length);
  if(rest!==null&&won.length)won[won.length-1].v+=rest;
  if(rest!==null&&rated&&rate.length)rate[rate.length-1].v=(g*(1+rest/s.last.total)-1)*100;
  const out={rate:rated?rate:null,unrated,won,from:won.length?won[0].m-1:0,month,pnl:s.pnl,total:s.rate};
  BENCHMARKS.forEach((def,i)=>{
    const source=[data,nasdaqData,goldData][i], points=[], complete=y<thisYear, limit=month&&y<=thisYear?(complete?12:month):0;
    for(let m=1;m<=limit;m++){
      const v=benchmarkKrwPeriod(def,y,complete&&m===12?null:m,source,fx);
      if(v!==null)points.push({m,v});
    }
    const last=points[points.length-1], at=last?.m===limit?last.v:null;
    out[def.key]=points;out[def.key+"At"]=at;
    out[def.key==="sp"?"diff":def.key+"Diff"]=s.rate!==null&&at!==null?s.rate-at:null;
  });
  return out;
}
if(typeof module!=="undefined"&&module.exports)module.exports={SP500_TR_RETURNS,SP500_TR_YTD,SP500_COMPARE_FROM,cleanSp500Data,GOLD_LBMA_YEAR_END,GOLD_ETF_YEAR_END,cleanGoldData,NASDAQ_TR_RETURNS,cleanNasdaqData,cleanUsdKrwData,benchmarkKrwReturn,periodBenchmark,representativeBenchmark,benchmarkDailyReturns,allocBenchmarkComparison,allocBenchmarkSegments};
