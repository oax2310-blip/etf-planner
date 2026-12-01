// 분할매수 완료 차트의 시세 파일 검증·기기 캐시·계산. 저장·동기화 기록은 읽기만 한다.
const purchaseChartData = (()=>{
  const key="etf-planner-purchase-charts";
  const periods={daily:85,weekly:52,monthly:60}, averages=[25,60,120];
  const maxStoredBars=500, maxInputBars=5000, minBars=2, minVisible=12;
  const columns=["date","open","high","low","close","volume"], storedColumns=columns.slice(0,5);
  const pending="아직 받지 않음", short="봉이 너무 적음(상장 직후)", missing="시세 파일에 종목 없음";
  const noBars=[pending,short,missing];
  const record=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
  const list=v=>Array.isArray(v)?v:[];
  const own=(o,k)=>record(o)&&Object.hasOwn(o,k)?o[k]:undefined;
  const positive=v=>typeof v==="number"&&Number.isFinite(v)&&v>0;
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));

  function tickerOf(value){
    if(typeof value!=="string")return "";
    const ticker=value.trim().toUpperCase();
    if(ticker==="비트코인")return "BTC-USD";
    return /^(?:\d[0-9A-Z]{5}|[A-Z][A-Z0-9./-]{0,11})$/.test(ticker)?ticker:"";
  }

  function plannedTickers(allocation){
    const tickers=new Set();
    for(const group of list(allocation?.groups))for(const item of list(group?.items)){
      if(!record(item?.buyPlan))continue;
      const ticker=tickerOf(item.ticker);
      if(ticker)tickers.add(ticker);
    }
    return [...tickers].sort();
  }

  function dateIsValid(date){
    if(typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date)||date.startsWith("0000"))return false;
    const time=Date.parse(`${date}T00:00:00Z`);
    return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===date;
  }

  // 봉 하나라도 잘못되면 그 단위를 통째로 비운다. 거래량은 칸 수만 확인하고 버린다.
  function validateBars(rows, fields, limit, csv=false){
    if(!Array.isArray(rows)||rows.length>limit)return null;
    const positions=storedColumns.map(name=>fields.indexOf(name));
    const bars=[];
    let previous="";
    for(const row of rows){
      const parts=csv&&typeof row==="string"&&row.length<=256?row.split(","):csv?null:row;
      if(!Array.isArray(parts)||parts.length!==fields.length)return null;
      const [date,...prices]=positions.map(i=>parts[i]);
      if(!dateIsValid(date)||date<=previous)return null;
      const [open,high,low,close]=prices.map(v=>{
        if(typeof v==="string"&&v.length<=32&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(v))return Number(v);
        return typeof v==="number"?v:NaN;
      });
      if(![open,high,low,close].every(positive)||high<Math.max(open,close)||low>Math.min(open,close))return null;
      bars.push([date,open,high,low,close]);
      previous=date;
    }
    return bars;
  }

  function sourceSeries(chart, stock, ticker, unit, fields){
    if(chart===undefined&&stock===undefined)return missing;
    const fromChart=ticker!=="BTC-USD"&&(unit==="daily"||own(chart,unit)!==undefined);
    const source=fromChart?chart:stock;
    const bars=fields&&validateBars(own(source,unit),fields,maxInputBars,fromChart);
    // 잘라낼 앞부분까지 검증한 뒤 최근 봉만 기기 캐시에 둔다.
    if(bars?.length>=minBars)return bars.length>maxStoredBars?bars.slice(-maxStoredBars):bars;
    if(bars&&!(fromChart&&own(chart,"incompleteHistory")===true)){
      const checked=fromChart&&own(chart,"historyCheckedAt");
      if(bars.length||typeof checked==="string"&&dateIsValid(checked.slice(0,10))&&Number.isFinite(Date.parse(checked)))return short;
    }
    return pending;
  }

  function extract(doc,repo,etag,tickers){
    const fields=doc.columns===undefined?columns:
      Array.isArray(doc.columns)&&doc.columns.length===columns.length&&columns.every(c=>doc.columns.includes(c))?doc.columns:null;
    const entries=Object.fromEntries(tickers.map(ticker=>{
      const chart=own(doc.purchaseCharts,ticker),stock=own(doc.stocks,ticker);
      return [ticker,Object.fromEntries(Object.keys(periods).map(unit=>[unit,sourceSeries(chart,stock,ticker,unit,fields)]))];
    }));
    return {repo,etag,entries};
  }

  function parse(serialized){
    try{
      const saved=JSON.parse(serialized||"null");
      if(!record(saved?.entries)||typeof saved.repo!=="string"||typeof saved.etag!=="string")return null;
      let etag=saved.etag;
      const entries=Object.fromEntries(Object.entries(saved.entries).filter(([ticker])=>tickerOf(ticker)===ticker&&ticker).map(([ticker,entry])=>[
        ticker,Object.fromEntries(Object.keys(periods).map(unit=>{
          const value=own(entry,unit);
          if(noBars.includes(value))return [unit,value];
          const bars=validateBars(value,storedColumns,maxStoredBars);
          if(bars?.length>=minBars)return [unit,bars];
          etag=""; // 훼손된 단위만 비우고 다음 시세 확인 때 다시 받는다.
          return [unit,pending];
        }))
      ]));
      return {repo:saved.repo,etag,entries};
    }catch{return null;}
  }

  function covers(cache,repo,etag,tickers){
    if(!cache||cache.repo!==repo)return tickers.length===0;
    return cache.etag===etag&&Object.keys(cache.entries).length===tickers.length&&tickers.every(t=>Object.hasOwn(cache.entries,t));
  }

  function forTicker(cache,repo,ticker){return cache&&cache.repo===repo?own(cache.entries,tickerOf(ticker)):null;}
  function defaultPeriod(history){return Object.keys(periods).find(unit=>Array.isArray(history?.[unit]));}
  function fallbackMessage(history){
    const reason=Object.values(history||{}).find(value=>value===short)||history?.daily||pending;
    return `가격 차트 준비 중 · ${reason}${reason===pending?" · 다음 시세 수집 뒤 표시됩니다":""}`;
  }

  // 각 봉 종가의 N봉 단순이동평균. 단위별 전체 이력으로 계산하고 화면 범위만 잘라 쓴다.
  function movingAverages(bars){
    return averages.map(n=>bars.map((_,i)=>{
      if(i+1<n)return null;
      let mean=0;
      for(let j=0;j<n;j++)mean+=(bars[i+1-n+j][4]-mean)/(j+1);
      return mean;
    }));
  }

  // 계좌 상자와 같은 합산 수익률을 차트 종목 가격으로 역산한다. 합산에서 빠진 보유가 있으면 표시하지 않는다.
  function averagePrice(current,sum){
    if(!positive(current)||!sum||sum.eligible<sum.count||!Number.isFinite(sum.rate))return null;
    const value=current/(1+sum.rate/100);
    return positive(value)?value:null;
  }

  function fitRange(total,start,count){
    const size=clamp(Math.round(count),Math.min(minVisible,total),total);
    return {start:clamp(Math.round(start),0,total-size),count:size};
  }

  function zoomRange(total,range,scale,from,to){
    const {count}=fitRange(total,0,range.count/scale);
    const anchor=range.start+clamp(from,0,1)*range.count;
    return fitRange(total,anchor-clamp(to,0,1)*count,count);
  }

  function periodEnd(date,unit){
    if(unit==="daily")return date;
    const day=new Date(`${date}T00:00:00Z`);
    if(!Number.isFinite(day.getTime()))return null;
    if(unit==="monthly")day.setUTCMonth(day.getUTCMonth()+1,0);
    else day.setUTCDate(day.getUTCDate()+(7-day.getUTCDay())%7);
    return day.toISOString().slice(0,10);
  }

  // 주·월봉의 표기일은 기간 시작일일 수 있다. 같은 기간의 마지막 일봉이 없으면 기간 끝을 경과일의 하한을 계산하는 데만 쓴다.
  function barTiming(history,unit){
    const last=history[unit].at(-1)[0],end=periodEnd(last,unit);
    if(unit==="daily")return {date:last,end};
    const daily=Array.isArray(history.daily)?history.daily.findLast(([date])=>date<=end)?.[0]:null;
    return {date:daily&&periodEnd(daily,unit)===end?daily:null,end};
  }

  return {key,periods,averages,plannedTickers,extract,parse,covers,forTicker,defaultPeriod,fallbackMessage,
    positive,movingAverages,averagePrice,fitRange,zoomRange,periodEnd,barTiming};
})();
