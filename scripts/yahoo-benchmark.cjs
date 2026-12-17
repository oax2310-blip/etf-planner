// Yahoo Finance 일별 시세 읽기(collect-usdkrw.cjs 환율, collect-nasdaq.cjs 최근 종가). 이 모듈은 파일을 쓰지 않으며 허용한 종목만 받는다.
const symbols=Object.freeze({'KRW=X':'KRW','^XNDX':'USD'});
const dayIn=(epoch,zone)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(epoch));
async function readYahoo(symbol,now,fetcher=fetch){
  if(!Object.hasOwn(symbols,symbol))throw Error('unknown-yahoo-series');
  const period1=Date.UTC(2020,11,1)/1000, period2=Math.floor(now.getTime()/1000);
  let lastError;
  for(const host of ['query1.finance.yahoo.com','query2.finance.yahoo.com']){
    try{
      const url=`https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${period1}&period2=${period2}&interval=1d`;
      const res=await fetcher(url,{signal:AbortSignal.timeout(30000),credentials:'omit'});
      if(!res.ok)throw Error(`yahoo-http-${res.status}`);
      const payload=await res.json(), r=payload?.chart?.result?.[0], meta=r?.meta, dates=r?.timestamp, values=r?.indicators?.quote?.[0]?.close;
      if(payload?.chart?.error||meta?.symbol!==symbol||meta.currency!==symbols[symbol]||
         typeof meta.exchangeTimezoneName!=='string'||!Array.isArray(dates)||!Array.isArray(values)||dates.length!==values.length)
        throw Error('unexpected-yahoo-series');
      const zone=meta.exchangeTimezoneName, points=new Map();
      dates.forEach((t,i)=>{
        const close=values[i];
        if(!Number.isFinite(t)||!Number.isFinite(close)||close<=0)return;
        const date=dayIn(t*1000,zone);
        if(points.has(date))throw Error('duplicate-yahoo-day');
        points.set(date,{date,close});
      });
      if(!points.size)throw Error('missing-yahoo-observations');
      return {symbol,currency:meta.currency,zone,points:[...points.values()].sort((a,b)=>a.date.localeCompare(b.date))};
    }catch(e){lastError=e;}
  }
  throw lastError;
}
module.exports={readYahoo,dayIn};
