// 분할매수 완료 기록의 보존·무효화. shared mergeAssets에는 손대지 않고 브라우저 저장 경로에서만 쓴다.
const purchaseHistory=(()=>{
  const same=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
  const list=v=>Array.isArray(v)?v:[];
  const items=a=>list(a?.groups).flatMap(g=>list(g?.items));
  const date=v=>typeof v==="string"&&v.trim()?Date.parse(v):NaN;
  // 재완료를 입증하는 원장 시각은 기기 시간대와 무관한 ISO 절대시각만 쓴다.
  const ledgerTime=v=>{
    const day=typeof v==="string"&&v.match(/^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/)?.[1];
    const parsed=day&&date(day);
    return Number.isFinite(parsed)&&new Date(parsed).toISOString().slice(0,10)===day?date(v):NaN;
  };
  function fills(a){
    const out=new Map();
    for(const it of items(a)){
      const p=it.buyPlan;if(!p)continue;
      const put=(suffix,b,line)=>{
        if(!b)return;
        const key=`buy:${it.id}:${suffix}`;
        if(out.has(key)){out.set(key,null);return;}
        out.set(key,{b,it,done:line?!(plus(b.plannedShares)&&Number(Math.max(0,Number(b.plannedShares)-(finite(b.shares)||0)).toFixed(8))):b.done===true});
      };
      for(const [k,b] of Object.entries(purchaseBuys(p)))put(k,b,true);
      for(const [i,b] of list(p.stages).entries())put(b?.id||`#${i}`,b,false);
    }
    return out;
  }
  function capture(accounts,prices,fx,at=new Date().toISOString()){
    const rows=accounts.map(it=>{
      const p=itemProfit(it,prices,fx);
      const qty=p.shares??(plus(it.amount)?null:0);
      return [it.id,assetTradeTicker(it),p.currency,qty,qty>0?p.averagePrice:null];
    });
    const value=[at,rows];
    return externalData.purchaseCompletion(value)?value:null;
  }
  const fillValues=f=>f&&[f.done,f.b.shares,f.b.actual,f.b.price,f.b.execPrice,f.b.tradePrice,f.b.tradeTicker,f.b.tradeCurrency,f.b.tradeTargetId];
  const hasTradeQty=e=>Number(e?.shares)!==0&&e?.shares!=null||Number(e?.amount)!==0&&e?.amount!=null||Number(e?.exact)>0;
  const tradeValues=e=>[e?.shares,e?.amount,e?.execPrice,e?.avgFresh,e?.exact,e?.converted];
  // 지난 원장 수정은 새 거래가 아니다. 같은 회차의 잔량 추가만(원장 시각·이전 가격 유지, 수량 증가)
  // 완료 시각 뒤에 새로 채운 것으로 본다. 앱 밖 매매나 수동 자산 수정은 과거를 다시 쓰지 않는다.
  function changes(before,after,oldFills,newFills,includeNew=false){
    const old=before?.trades||{},now=after?.trades||{},changed=[];
    const oldIds=new Set(items(before).map(x=>x.id)),live=new Set(items(after).map(x=>x.id));
    for(const key of new Set([...Object.keys(old),...oldFills.keys(),...(includeNew?Object.keys(now):[])])){
      const f=oldFills.get(key),g=newFills.get(key),a=old[key],b=now[key];
      if(!a&&(!f||!purchaseStageRecorded(f.b)&&!f.b.actual)){
        if(includeNew&&b)changed.push({at:ledgerTime(b.at),scope:new Set(list(b.items).filter(hasTradeQty).map(x=>x.id))});
        continue;
      }
      const sameFill=same(fillValues(f),fillValues(g));
      if(sameFill&&same(a,b))continue;
      const beforeAt=ledgerTime(a?.at),afterAt=ledgerTime(b?.at);
      const continuation=Number.isFinite(beforeAt)&&beforeAt===afterAt&&f&&g&&!f.done&&plus(f.b.shares)!==null&&Number(g.b.shares)>Number(f.b.shares)&&
        ["price","execPrice","tradePrice","tradeTicker","tradeCurrency"].every(k=>same(f.b[k],g.b[k]));
      if(continuation)continue;
      const oldItems=list(a?.items).filter(hasTradeQty),newItems=list(b?.items).filter(hasTradeQty);
      // 계좌를 지운 동작 자체는 과거 체결 정정이 아니다. 이미 지운 계좌의 옛 체결을
      // 나중에 고친 경우에는 그 계좌가 현재 목록에 없어도 당시 영향을 받았다.
      const both=[...oldItems,...newItems].filter(e=>!oldIds.has(e.id)||live.has(e.id));
      // 원장 자체의 시각이 바뀐 옛 기록은 정정 전후 중 이른 쪽부터 영향을 준다.
      // 두 값 중 증명할 수 없는 것이 있으면 기존의 시각 불명 보호를 적용한다.
      const at=a&&b?Math.min(beforeAt,afterAt):beforeAt;
      const scope=[...new Set(both.filter(e=>{
        const x=oldItems.find(x=>x.id===e.id),y=newItems.find(y=>y.id===e.id);
        return !same(tradeValues(x),tradeValues(y))||!same(a?.price,b?.price)||!same(a?.at,b?.at)||!sameFill;
      }).map(e=>e.id))];
      if(!scope.length&&!oldItems.length&&f&&!sameFill&&g){
        const target=f.b.tradeTargetId;
        if(!oldIds.has(target||f.it.id)||live.has(target||f.it.id))scope.push(target||f.it.id);
      }
      if(scope.length)changed.push({at,scope:new Set(scope)});
    }
    return changed;
  }
  function holdingChanged(from,oldPlan,to,newPlan){
    const amounts=(allocation,it)=>purchaseTargets(allocation,null,it,it.buyPlan).flatMap(({it})=>{
      const qty=finite(it.shares),value=qty===null?plus(it.amount):null;
      return qty>0||value?[[it.id,assetTradeTicker(it),qty,finite(it.averagePrice),it.averageCurrency??null,value]]:[];
    }).sort((x,y)=>String(x[0]).localeCompare(String(y[0])));
    // 최초 완료와 함께 다른 기기의 보유가 합쳐지면, 당시 누락된 금액 계좌나
    // 신규 연결 종목도 정확히 포함했다는 근거가 없다. 이미 확정된 과거 점과는 별개다.
    return !same(amounts(from,oldPlan),amounts(to,newPlan));
  }
  const affected=(value,events)=>events.some(({at,scope})=>(!Number.isFinite(at)||at<=date(value[0]))&&value[1].some(acc=>scope.has(acc[0])));
  // 완료는 유지됐지만 당시 평단을 다시 증명할 수 없다. 기존 검증 형식의 미확인
  // 수량·평단(null)만 남겨 개별 체결 시각이 없는 옛 원장으로의 폴백을 막는다.
  const valid=s=>externalData.purchaseCompletion(s);
  const unavailable=s=>valid(s)&&s[1].every(([, , ,qty,avg])=>qty===null&&avg===null);
  const withoutAverage=s=>[s[0],s[1].map(([id,ticker,currency])=>[id,ticker,currency,null,null])];
  function invalidateFill(fill){
    const s=fill.completionSnapshot;
    if(valid(s)&&!unavailable(s))fill.completionSnapshot=withoutAverage(s);
  }
  // 새 기록은 이미 변경 후 상태다. 기존 기록만 정정으로 무효화한다.
  function invalidate(before,after){
    if(!after)return;
    const B=fills(before),A=fills(after);
    if(![A,B].some(map=>[...map.values()].some(f=>valid(f?.b.completionSnapshot))))return;
    const events=changes(before,after,B,A);
    for(const [key,f] of A){
      if(!f)continue;
      const s=f.b.completionSnapshot,prior=B.get(key)?.b.completionSnapshot;
      if(!f.done){if(valid(s))delete f.b.completionSnapshot;continue;}
      if(!valid(s)){if(valid(prior))f.b.completionSnapshot=withoutAverage(prior);continue;}
      if(same(prior,s)&&affected(s,events))invalidateFill(f.b);
    }
  }
  function merge(local,remote,base,choices){
    const result=mergeAssets(local,remote,base,choices),merged=result.doc;
    if(!local?.allocation||!remote?.allocation||!merged.allocation)return result;
    const M=fills(merged.allocation),L=fills(local.allocation),R=fills(remote.allocation),B=fills(base?.allocation);
    if(![M,L,R,B].some(map=>[...map.values()].some(f=>valid(f?.b.completionSnapshot))))return result;
    const from=[local.allocation,remote.allocation],maps=[L,R];
    const events=from.map((a,i)=>changes(a,merged.allocation,maps[i],M,true));
    const stale=base?.allocation?changes(base.allocation,merged.allocation,B,M):[];
    let copy;
    const write=(key,value)=>{
      // mergeAssets 결과가 원본 참조를 포함할 수 있으므로 수정은 사본에만 한다.
      if(!copy){result.doc=JSON.parse(JSON.stringify(merged));copy=fills(result.doc.allocation);}
      const fill=copy.get(key);
      if(!fill)return;
      if(value)fill.b.completionSnapshot=value;
      else delete fill.b.completionSnapshot;
    };
    for(const [key,f] of M){
      if(!f)continue;
      const s=f.b.completionSnapshot,[l,r,b]=[L,R,B].map(m=>m.get(key)?.b.completionSnapshot);
      if(!f.done){if(valid(s))write(key,null);continue;}
      const rejected=[s,l,r,b].filter(unavailable)
        .reduce((latest,x)=>!latest||x[0]>latest[0]?x:latest,null);
      if(rejected){
        // 일반 병합이 무엇을 골랐든, 이전 무효화를 넘는 실측에는 같은 증거가
        // 필요하다. 원장·회차가 맞아도 보유가 다르면 완료 시각만 남긴다.
        const rejectedAt=date(rejected[0]),selected=merged.allocation.trades?.[key],selectedAt=ledgerTime(selected?.at);
        const claims=maps.flatMap((map,i)=>{
          const source=map.get(key),photo=source?.b.completionSnapshot;
          return source?.done&&valid(photo)&&!unavailable(photo)&&date(photo[0])>rejectedAt&&(!Number.isFinite(selectedAt)||date(photo[0])>=selectedAt)&&
            (!selected||same(from[i].trades?.[key],selected))&&same(fillValues(source),fillValues(f))?
            [{photo,usable:selectedAt>rejectedAt&&!affected(photo,events[i])&&!holdingChanged(from[i],source.it,merged.allocation,f.it)}]:[];
        }).sort((x,y)=>date(y.photo[0])-date(x.photo[0]));
        // 원장이 사라져도 일치하는 회차의 더 늦은 완료 근거를 무효화 표식에
        // 남긴다. 그래야 다음 병합에서 옛 원장만 돌아와도 시각이 뒤로 밀리지 않는다.
        // 원장 없는 표식은 렌더에서 순서의 근거로 삼지 않는다.
        const latest=claims[0]?.photo;
        const peers=latest?claims.filter(c=>c.photo[0]===latest[0]):[];
        const fresh=peers.find(c=>c.usable&&peers.every(other=>same(other.photo,c.photo)));
        const value=fresh?JSON.parse(JSON.stringify(fresh.photo)):withoutAverage(latest??rejected);
        if(!same(s,value))write(key,value);
        continue;
      }
      if(!valid(s)){
        // 구버전 기기가 같은 회차의 완료를 유지하면서 필드 자체를 지운 경우.
        const prior=[b,l,r].find(valid);
        if(prior)write(key,withoutAverage(prior));
        continue;
      }
      const matching=maps.some((map,i)=>{
        const witness=map.get(key);
        return same(witness?.b.completionSnapshot,s)&&same(fillValues(witness),fillValues(f))&&!affected(s,events[i])&&
          (valid(b)&&b[0]===s[0]||!holdingChanged(from[i],witness.it,merged.allocation,f.it));
      });
      // 한쪽이 버린 과거 기록(취소·정정)을 반대쪽의 다른 편집이나 분할 과정으로 되살리지 않는다.
      if(valid(b)&&b[0]===s[0]&&(!l||!r||same(b,s)&&affected(s,stale))||!matching)write(key,withoutAverage(s));
    }
    return result;
  }
  function snapshotChanged(before,after){
    const stamps=a=>[...fills(a)].filter(([,f])=>f?.b.completionSnapshot).map(([k,f])=>[k,f.b.completionSnapshot]);
    return !same(stamps(before),stamps(after));
  }
  const planHasCompletion=p=>!!p&&[...list(p.stages),...Object.values(purchaseBuys(p))].some(b=>b?.completionSnapshot);
  const hasCompletion=a=>items(a).some(({buyPlan})=>planHasCompletion(buyPlan));
  return {capture,invalidate,invalidateFill,merge,snapshotChanged,hasCompletion,planHasCompletion};
})();
