// 분할매수 완료 기록의 보존·무효화. shared mergeAssets에는 손대지 않고 브라우저 저장 경로에서만 쓴다.
const purchaseHistory=(()=>{
  const same=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
  const list=v=>Array.isArray(v)?v:[];
  const items=a=>list(a?.groups).flatMap(g=>list(g?.items));
  const date=v=>typeof v==="string"&&v.trim()?Date.parse(v):NaN;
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
  // 지난 원장 수정은 새 거래가 아니다. 같은 회차의 잔량 추가만(이전 가격 유지, 수량 증가)
  // 완료 시각 뒤에 새로 채운 것으로 본다. 앱 밖 매매나 수동 자산 수정은 과거를 다시 쓰지 않는다.
  function changes(before,after,oldFills,newFills,includeNew=false){
    const old=before?.trades||{},now=after?.trades||{},changed=[];
    const oldIds=new Set(items(before).map(x=>x.id)),live=new Set(items(after).map(x=>x.id));
    for(const key of new Set([...Object.keys(old),...oldFills.keys(),...(includeNew?Object.keys(now):[])])){
      const f=oldFills.get(key),g=newFills.get(key),a=old[key],b=now[key];
      if(!a&&(!f||!purchaseStageRecorded(f.b)&&!f.b.actual)){
        if(includeNew&&b)changed.push({at:date(b.at),scope:new Set(list(b.items).filter(hasTradeQty).map(x=>x.id))});
        continue;
      }
      const sameFill=same(fillValues(f),fillValues(g));
      if(sameFill&&same(a,b))continue;
      const continuation=f&&g&&!f.done&&plus(f.b.shares)!==null&&Number(g.b.shares)>Number(f.b.shares)&&
        ["price","execPrice","tradePrice","tradeTicker","tradeCurrency"].every(k=>same(f.b[k],g.b[k]));
      if(continuation)continue;
      const oldItems=list(a?.items).filter(hasTradeQty),newItems=list(b?.items).filter(hasTradeQty);
      // 계좌를 지운 동작 자체는 과거 체결 정정이 아니다. 이미 지운 계좌의 옛 체결을
      // 나중에 고친 경우에는 그 계좌가 현재 목록에 없어도 당시 영향을 받았다.
      const both=[...oldItems,...newItems].filter(e=>!oldIds.has(e.id)||live.has(e.id)),at=date(a?.at);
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
  // 새 기록은 이미 변경 후 상태다. 기존 기록만 정정으로 무효화한다.
  function invalidate(before,after){
    if(!after)return;
    const B=fills(before),A=fills(after);
    if(![...A.values()].some(f=>externalData.purchaseCompletion(f?.b.completionSnapshot)))return;
    const events=changes(before,after,B,A);
    for(const [key,f] of A){
      const s=f?.b.completionSnapshot;
      if(externalData.purchaseCompletion(s)&&(!f.done||same(B.get(key)?.b.completionSnapshot,s)&&affected(s,events)))delete f.b.completionSnapshot;
    }
  }
  function merge(local,remote,base,choices){
    const result=mergeAssets(local,remote,base,choices),merged=result.doc;
    if(!local?.allocation||!remote?.allocation||!merged.allocation)return result;
    const M=fills(merged.allocation);
    if(![...M.values()].some(f=>externalData.purchaseCompletion(f?.b.completionSnapshot)))return result;
    const L=fills(local.allocation),R=fills(remote.allocation),B=fills(base?.allocation);
    const from=[local.allocation,remote.allocation],maps=[L,R];
    const events=from.map((a,i)=>changes(a,merged.allocation,maps[i],M,true));
    const stale=base?.allocation?changes(base.allocation,merged.allocation,B,M):[];
    let copy;
    for(const [key,f] of M){
      const s=f?.b.completionSnapshot;if(!externalData.purchaseCompletion(s))continue;
      const [l,r,b]=[L,R,B].map(m=>m.get(key)?.b.completionSnapshot);
      const matching=maps.some((map,i)=>{
        const witness=map.get(key);
        return same(witness?.b.completionSnapshot,s)&&same(fillValues(witness),fillValues(f))&&!affected(s,events[i])&&
          (b||!holdingChanged(from[i],witness.it,merged.allocation,f.it));
      });
      // 한쪽이 버린 과거 기록(취소·정정)을 반대쪽의 다른 편집이나 분할 과정으로 되살리지 않는다.
      if(!f.done||b&&(!l||!r||same(b,s)&&affected(s,stale))||!matching){
        // mergeAssets가 내준 객체에 원본 참조가 있을 수 있다. 삭제는 사본에만 한다.
        if(!copy){result.doc=JSON.parse(JSON.stringify(merged));copy=fills(result.doc.allocation);}
        const fill=copy.get(key);
        if(fill)delete fill.b.completionSnapshot;
      }
    }
    return result;
  }
  function snapshotChanged(before,after){
    const stamps=a=>[...fills(a)].filter(([,f])=>f?.b.completionSnapshot).map(([k,f])=>[k,f.b.completionSnapshot]);
    return !same(stamps(before),stamps(after));
  }
  const planHasCompletion=p=>!!p&&[...list(p.stages),...Object.values(purchaseBuys(p))].some(b=>b?.completionSnapshot);
  const hasCompletion=a=>items(a).some(({buyPlan})=>planHasCompletion(buyPlan));
  return {capture,invalidate,merge,snapshotChanged,hasCompletion,planHasCompletion};
})();
