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
  // Date.parse는 밀리초까지만 읽으므로 옛 자료의 더 세밀한 시각 차이는 버리지 않는다.
  const fractionTail=at=>(at.match(/\.(\d+)(?:Z|[+-])/)?.[1]??"").slice(3).replace(/0+$/,"");
  const sameLedgerTime=(a,b)=>same(a,b)||(Number.isFinite(ledgerTime(a))&&ledgerTime(a)===ledgerTime(b)&&
    fractionTail(a)===fractionTail(b));
  // JSON 객체의 키 순서는 원장 내용이 아니다. 배열 순서와 각 값은 그대로 대조한다.
  function sameLedgerData(a,b){
    if(a===b)return true;
    if(!a||!b||typeof a!=="object"||typeof b!=="object"||Array.isArray(a)!==Array.isArray(b))return false;
    const keys=Object.keys(a);
    return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&sameLedgerData(a[k],b[k]));
  }
  function sameLedger(a,b){
    if(same(a,b))return true;
    if(!a||!b)return false;
    const {at:left,...record}=a,{at:right,...other}=b;
    return sameLedgerTime(left,right)&&sameLedgerData(record,other);
  }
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
  const tradeValues=e=>[e?.shares,e?.amount,e?.qty,e?.execPrice,e?.avgFresh,e?.exact,e?.converted];
  const tradeBasis=r=>[r?.price,r?.execPrice,r?.tradePrice,r?.currency,r?.tradeCurrency,r?.ticker,r?.splitBasis];
  const execOf=(r,e)=>plus(e?.execPrice??r.execPrice??r.tradePrice??r.price);
  // 현재 누적 행에 이전 실제 증감이 같은 단위·원가로 남아 있어야 잔량 추가다.
  // 계좌 변경, 줄 삭제, 정정·반올림 흔적, 원가 근거 불명은 일반 변경으로 처리한다.
  function addedAtSameBasis(a,b){
    const older=list(a.items),newer=list(b.items);
    if(!older.length||new Set(older.map(e=>e?.id)).size!==older.length||
      new Set(newer.map(e=>e?.id)).size!==newer.length||!same(tradeBasis(a),tradeBasis(b)))return false;
    return older.every(x=>{
      const y=newer.find(e=>e.id===x.id),qty=finite(x.shares),next=finite(y?.shares);
      if(!y||!same(x.converted,y.converted)||!same(x.avgFresh,y.avgFresh)||
        !same(x.exact,y.exact)||x.converted)return false;
      if(qty!==null&&qty>0)return next!==null&&next>=qty&&x.amount==null&&y.amount==null&&
        execOf(a,x)!==null&&execOf(a,x)===execOf(b,y);
      const amount=finite(x.amount),nextAmount=finite(y.amount);
      return qty===null&&next===null&&amount>0&&nextAmount>=amount&&
        execOf(a,x)!==null&&execOf(a,x)===execOf(b,y);
    });
  }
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
      if(sameFill&&sameLedger(a,b))continue;
      const beforeAt=ledgerTime(a?.at),afterAt=ledgerTime(b?.at);
      const continuation=Number.isFinite(beforeAt)&&sameLedgerTime(a?.at,b?.at)&&f&&g&&!f.done&&plus(f.b.shares)!==null&&Number(g.b.shares)>Number(f.b.shares)&&
        ["price","execPrice","tradePrice","tradeTicker","tradeCurrency"].every(k=>same(f.b[k],g.b[k]))&&addedAtSameBasis(a,b);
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
        return !same(tradeValues(x),tradeValues(y))||!same(tradeBasis(a),tradeBasis(b))||!sameLedgerTime(a?.at,b?.at)||!sameFill;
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
  const valid=s=>externalData.purchaseCompletion(s);
  const actual=s=>valid(s)&&!s[1].every(([, , ,qty,avg])=>qty===null&&avg===null);
  // 분할 적용은 완료 사건을 바꾸지 않고 이미 검증된 단위만 바꾼다.
  // 기존 분할 단위 꼬리와 실제 환산값을 모두 검증한다(분할 주수 6자리, 가격 4자리).
  function splitOf(before,after){
    if(!actual(before)||!actual(after)||before[0]!==after[0])return false;
    const units=list(before[2]),next=list(after[2]);
    const round=(v,n)=>Number(v.toFixed(n));
    // 분할을 연달아 저장하고 뒤늦게 동기화할 수 있다. 기존 이력과 겹치는
    // 앞부분을 확인하고, 추가분을 한 번씩 원래 순서와 반올림으로 적용한다.
    for(let n=Math.min(units.length,next.length-1);n>=0;n--){
      const suffix=next.slice(n);
      if(!same([...units,...suffix].slice(-200),next)||!same(units.slice(units.length-n),next.slice(0,n)))continue;
      if(!n&&units.length)continue; // 이전 이력이 모두 사라지면 연결을 입증하지 못한다.
      let rows=before[1],applied=true;
      for(const unit of suffix){
        const [code,,from,to]=unit.split(":");
        let changed=false;
        rows=rows.map(row=>{
          if(linkTicker(row[1])!==code)return row;
          const qty=row[3]===null?null:round(row[3]*(to/from),6);
          const avg=qty===0||row[4]===null?null:round(row[4]*(from/to),4)||null;
          changed||=qty!==row[3]||avg!==row[4];
          return [...row.slice(0,3),qty,avg];
        });
        if(!changed){applied=false;break;}
      }
      if(applied&&same(rows,after[1]))return true;
    }
    return false;
  }
  // 둘 다 공통 완료에서 출발하고, 중간에서 최종까지도 같은 순서·환산으로
  // 이어져야 한다. 같은 완료 시각이나 비율만으로는 중간 이력을 인정하지 않는다.
  const splitPrecedes=(base,middle,final)=>
    (same(base,middle)||splitOf(base,middle))&&splitOf(middle,final);
  // 저장에는 BASE와 같이 실측만 남긴다. 없어졌거나 철회한 실측은 화면에서만 추정한다.
  function invalidate(before,after){
    if(!after)return;
    const B=fills(before),A=fills(after);
    if(![...A.values()].some(f=>valid(f?.b.completionSnapshot)))return;
    const events=changes(before,after,B,A);
    for(const [key,f] of A){
      const s=f?.b.completionSnapshot;
      if(valid(s)&&(!actual(s)||!f.done||same(B.get(key)?.b.completionSnapshot,s)&&affected(s,events)))
        delete f.b.completionSnapshot;
    }
  }
  function merge(local,remote,base,choices){
    const result=mergeAssets(local,remote,base,choices),merged=result.doc;
    if(!local?.allocation||!remote?.allocation||!merged.allocation)return result;
    const M=fills(merged.allocation),L=fills(local.allocation),R=fills(remote.allocation),B=fills(base?.allocation);
    if(![M,L,R].some(map=>[...map.values()].some(f=>valid(f?.b.completionSnapshot))))return result;
    const from=[local.allocation,remote.allocation],maps=[L,R];
    const events=from.map((a,i)=>changes(a,merged.allocation,maps[i],M,true));
    const stale=base?.allocation?changes(base.allocation,merged.allocation,B,M):[];
    let copy;
    for(const [key,f] of M){
      if(!f)continue;
      const current=f.b.completionSnapshot,prior=B.get(key),oldPhoto=prior?.b.completionSnapshot;
      const oldTrade=base?.allocation?.trades?.[key],adopted=merged.allocation.trades?.[key],start=ledgerTime(adopted?.at);
      const snapshots=maps.map(m=>m.get(key)?.b.completionSnapshot);
      const observations=snapshots.flatMap((photo,i)=>actual(photo)&&same(fillValues(maps[i].get(key)),fillValues(f))?
        [{photo,at:date(photo[0]),chosen:sameLedger(from[i].trades?.[key],adopted)}]:[]);
      const latestObserved=Math.max(-Infinity,...observations.map(o=>o.at));
      const peers=observations.filter(o=>o.chosen&&o.at===latestObserved);
      // 당시 두 장의 실측이 충돌하면 현재 보유가 어느 하나와 맞아도 과거를 입증하지 못한다.
      // 같은 원장 단위의 비교에서만 적용하며, 입증된 분할 변환은 원본과 같은 사건이다.
      const conflicting=peers.some(({photo})=>peers.some(({photo:other})=>!same(photo,other)&&
        !(splitPrecedes(oldPhoto,other,photo)||splitPrecedes(oldPhoto,photo,other))));
      // 원장에 연결된 적 없는 동일 완료는 취소/재유입과 다르다. 이미 공통으로
      // 보유한 실측(또는 정확한 분할 환산)만 그대로 보존하고 신규 실측은 허용하지 않는다.
      const unlinked=!oldTrade&&!adopted&&from.every(a=>!a.trades?.[key]);
      const claims=f.done&&!conflicting?maps.flatMap((m,i)=>{
        const witness=m.get(key),photo=snapshots[i],at=date(photo?.[0]);
        if(!witness?.done||!actual(photo)||at!==latestObserved||!sameLedger(from[i].trades?.[key],adopted)||
          !same(fillValues(witness),fillValues(f))||affected(photo,events[i]))return [];
        const split=splitOf(oldPhoto,photo);
        const old=actual(oldPhoto)&&same(oldPhoto,photo);
        if(!(at>=start)&&!(unlinked&&(old||split)))return [];
        if(split){
          if(snapshots.some((x,j)=>{
            if(same(x,oldPhoto)||same(x,photo))return false;
            const peer=from[j].trades?.[key];
            const sameOrigin=unlinked||adopted&&peer&&oldTrade&&
              Number.isFinite(start)&&sameLedgerTime(peer.at,adopted.at)&&sameLedgerTime(oldTrade.at,adopted.at);
            return !maps[j].get(key)?.done||!sameOrigin||!splitPrecedes(oldPhoto,x,photo);
          }))return [];
        }else if(old){
          if(snapshots.some(x=>!actual(x))||affected(photo,stale)||!sameLedger(oldTrade,adopted))return [];
        }else{
          // 사라진 원장이 되돌아온 것 자체는 새 완료가 아니다. 공통 기준이 완료였다면
          // 남아 있던 원장/스냅샷보다 뒤인 새 원장의 증거가 있어야 한다.
          if(prior?.done&&(!Number.isFinite(ledgerTime(oldTrade?.at))||
            !(start>(valid(oldPhoto)?date(oldPhoto[0]):ledgerTime(oldTrade.at)))))return [];
          const peer=maps[1-i].get(key);
          if(!prior&&peer?.done&&(!same(snapshots[1-i],photo)||!sameLedger(from[1-i].trades?.[key],adopted)))return [];
          if(holdingChanged(from[i],witness.it,merged.allocation,f.it))return [];
        }
        return [photo];
      }).sort((a,b)=>date(b[0])-date(a[0])):[];
      const value=claims.find(p=>splitOf(oldPhoto,p))??claims[0]??null;
      if(same(current,value))continue;
      // 일반 병합이 내준 객체에 원본 참조가 있을 수 있다.
      if(!copy){result.doc=JSON.parse(JSON.stringify(merged));copy=fills(result.doc.allocation);}
      const fill=copy.get(key);
      if(value)fill.b.completionSnapshot=JSON.parse(JSON.stringify(value));
      else delete fill.b.completionSnapshot;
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
