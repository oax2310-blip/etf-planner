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
        out.set(key,{b,it,line,done:line?!(plus(b.plannedShares)&&Number(Math.max(0,Number(b.plannedShares)-(finite(b.shares)||0)).toFixed(8))):b.done===true});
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
  // 분할은 원장을 새로 만든 사건이 아니다. 사진 배열의 단위를 신뢰하기 전에
  // 그 순서대로 실제 분할 쓰기를 작은 사본에서 재생해 원장과 회차도 같이 검증한다.
  const splitFillValues=f=>f&&[...fillValues(f),f.b.plannedShares,f.b.sourceShares,f.b.qty,f.b.plannedQty,f.b.plannedActual];
  const leg=(allocation,f,key)=>f&&{allocation,f,photo:f.b.completionSnapshot,trade:allocation?.trades?.[key]};
  const sameLeg=(a,b)=>!!a?.f.done&&!!b?.f.done&&same(a.photo,b.photo)&&
    same(splitFillValues(a.f),splitFillValues(b.f))&&sameLedger(a.trade,b.trade);
  function splitProof(key,before,after){
    if(!before?.f.done||!after?.f.done||!actual(before.photo)||!actual(after.photo)||
      before.photo[0]!==after.photo[0]||same(before.photo,after.photo))return false;
    if(!!before.trade!==!!after.trade||before.trade&&(!Number.isFinite(ledgerTime(before.trade.at))||
      !sameLedgerTime(before.trade.at,after.trade.at)))return false;
    const units=list(before.photo[2]),next=list(after.photo[2]),owner=before.f.it,
      suffix=key.slice(`buy:${owner.id}:`.length),fill={...before.f.b};
    const ids=new Set([owner.id,fill.tradeTargetId,...list(before.trade?.items).map(x=>x.id)]);
    const related=items(before.allocation).filter(it=>ids.has(it.id));
    if(new Set(related.map(it=>it.id)).size!==related.length)return false;
    const buyPlan=before.f.line?{buys:{[suffix]:fill}}:{stages:[{...fill,id:fill.id||suffix}]};
    const initial={allocation:{groups:[{items:related.map(it=>({id:it.id,ticker:it.ticker,tradeTicker:it.tradeTicker,
      ...(it.id===owner.id?{buyPlan}:{})}))}],...(before.trade?{trades:{[key]:before.trade}}:{})}};
    const planner={plans:[]};
    for(let n=Math.min(units.length,next.length-1);n>=0;n--){
      const added=next.slice(n);
      if(!same([...units,...added].slice(-200),next)||!same(units.slice(units.length-n),next.slice(0,n)))continue;
      if(!n&&units.length)continue; // 겹치는 이력이 전혀 없는 옛 자료는 연결 근거가 없다.
      let doc=initial;
      try{
        for(const stamp of added){
          const [ticker,exDate,from,to]=stamp.split(":");
          const preview=splitPreview(planner,doc,{ticker,exDate,from:Number(from),to:Number(to)});
          const result=applySplit(planner,doc,preview);
          if(!result.assetsTrades.includes(key)){doc=null;break;}
          doc=result.assetsDoc;
        }
      }catch{continue;}
      if(doc&&sameLeg(leg(doc.allocation,fills(doc.allocation).get(key),key),after))return true;
    }
    return false;
  }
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
  // 이름이 키인 옛 소분류 배열은 공용 mergeAssets에서 한 칸이다. 삭제와 다른 소분류
  // 편집을 함께 보존하고, 경합으로 종목이 남은 소분류의 설정은 지우지 않는다.
  function keepSectionEdits(result,local,remote,base){
    const groups=[local,remote,base].map(doc=>list(doc?.allocation?.groups));
    const newer=String(local?.allocation?.savedAt||"")>=String(remote?.allocation?.savedAt||"");
    let guarded=false;
    const alloc=result.doc.allocation;
    if(!alloc)return;
    const updated=alloc.groups.map(g=>{
      const peers=groups.map(gs=>gs.filter(x=>x.id===g.id));
      if(peers.some(gs=>gs.length!==1))return g;
      const [L,R,B]=peers.map(gs=>list(gs[0].sections));
      const valid=ss=>ss.every(s=>typeof s?.name==="string"&&s.name)&&new Set(ss.map(s=>s.name)).size===ss.length;
      if(!B.length||![L,R,B].every(valid)||!B.some(s=>!L.some(x=>x.name===s.name)||!R.some(x=>x.name===s.name)))return g;
      const left=new Map(L.map(s=>[s.name,s])),right=new Map(R.map(s=>[s.name,s]));
      const occupied=new Set(list(g.items).map(it=>it.section));
      for(const before of B){
        const n=before.name;
        if(!occupied.has(n)||left.has(n)&&right.has(n))continue;
        const stillUsed=left.get(n)||right.get(n)||before;
        // 양쪽 배열 원본을 만지지 않고 기존 순서에 복원할 때는 기준 배열의 순서를 쓴다.
        if(!left.has(n))insertSection(left,B,n,stillUsed);
        if(!right.has(n))insertSection(right,B,n,stillUsed);
        guarded=true;
      }
      const keyed=ss=>[...ss].map(s=>({id:s.name,section:s}));
      const value=mergeThreeWay(keyed(left.values()),keyed(right.values()),keyed(B),newer).value.map(x=>x.section);
      if(same(value,list(g.sections)))return g;
      const out={...g};
      if(value.length)out.sections=value;else delete out.sections;
      return out;
    });
    if(updated.some((g,i)=>g!==alloc.groups[i]))result.doc.allocation={...alloc,groups:updated};
    if(guarded&&!result.lost.some(entry=>entry.section==="allocation")){
      result.conflicts++;
      result.lost.push({section:"allocation",data:newer?remote.allocation:local.allocation});
    }
  }
  function insertSection(map,base,name,value){
    const rest=[...map],pos=base.findIndex(s=>s.name===name);
    const successor=base.slice(pos+1).find(s=>map.has(s.name));
    const predecessor=base.slice(0,pos).reverse().find(s=>map.has(s.name));
    const at=successor?rest.findIndex(([n])=>n===successor.name):predecessor?rest.findIndex(([n])=>n===predecessor.name)+1:rest.length;
    rest.splice(at,0,[name,value]);map.clear();
    for(const [n,section] of rest)map.set(n,section);
  }
  function merge(local,remote,base,choices,detachedProof){
    const result=mergeAssets(local,remote,base,choices,detachedProof),merged=result.doc;
    keepSectionEdits(result,local,remote,base);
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
      const origin=leg(base?.allocation,prior,key),sources=maps.map((m,i)=>leg(from[i],m.get(key),key)),
        accepted=leg(merged.allocation,f,key),proof=sources.map(x=>splitProof(key,origin,x));
      const precedes=(i,j)=>proof[j]&&
        (sameLeg(origin,sources[i])||proof[i]&&splitProof(key,sources[i],sources[j]));
      const observations=sources.flatMap((source,i)=>actual(source?.photo)&&same(fillValues(source.f),fillValues(f))?
        [{i,at:date(source.photo[0]),chosen:sameLedger(source.trade,adopted)}]:[]);
      const latestObserved=Math.max(-Infinity,...observations.map(o=>o.at));
      const peers=observations.filter(o=>o.chosen&&o.at===latestObserved);
      // 같은 시각·원장의 다른 사진은 현재 보유가 어느 쪽과 일치하든 충돌이다.
      // 분할은 실제 쓰기를 통해 같은 완료를 다르게 환산했다는 근거가 있을 때만 예외다.
      const conflicting=peers.some(({i})=>peers.some(({i:j})=>!same(snapshots[i],snapshots[j])&&
        !precedes(i,j)&&!precedes(j,i)));
      // 원장에 연결된 적 없는 동일 완료는 취소/재유입과 다르다. 이미 공통으로
      // 보유한 실측(또는 정확한 분할 환산)만 그대로 보존하고 신규 실측은 허용하지 않는다.
      const unlinked=!oldTrade&&!adopted&&from.every(a=>!a.trades?.[key]);
      const claims=f.done&&!conflicting?maps.flatMap((m,i)=>{
        const witness=m.get(key),photo=snapshots[i],at=date(photo?.[0]);
        if(!witness?.done||!actual(photo)||at!==latestObserved||!sameLedger(from[i].trades?.[key],adopted)||
          !same(fillValues(witness),fillValues(f))||affected(photo,events[i]))return [];
        const split=proof[i];
        const old=actual(oldPhoto)&&same(oldPhoto,photo);
        if(!(at>=start)&&!(unlinked&&(old||split)))return [];
        if(split){
          if(!same(splitFillValues(witness),splitFillValues(accepted.f))||
            sources.some((x,j)=>!sameLeg(x,sources[i])&&!precedes(j,i)))return [];
        }else if(old){
          if(snapshots.some(x=>!actual(x))||affected(photo,stale)||!sameLedger(oldTrade,adopted))return [];
        }else{
          if(actual(oldPhoto)&&oldPhoto[0]===photo[0])return [];
          // 사라진 원장이 되돌아온 것 자체는 새 완료가 아니다. 공통 기준이 완료였다면
          // 남아 있던 원장/스냅샷보다 뒤인 새 원장의 증거가 있어야 한다.
          if(prior?.done&&(!Number.isFinite(ledgerTime(oldTrade?.at))||
            !(start>(valid(oldPhoto)?date(oldPhoto[0]):ledgerTime(oldTrade.at)))))return [];
          const peer=maps[1-i].get(key);
          if(!prior&&peer?.done&&(!same(snapshots[1-i],photo)||!sameLedger(from[1-i].trades?.[key],adopted)))return [];
          if(holdingChanged(from[i],witness.it,merged.allocation,f.it))return [];
        }
        return [{photo,split}];
      }).sort((a,b)=>date(b.photo[0])-date(a.photo[0])):[];
      const value=(claims.find(p=>p.split)??claims[0])?.photo??null;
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
