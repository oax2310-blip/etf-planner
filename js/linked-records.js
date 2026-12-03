// 저장소에서 체결 원본과 계좌 반영 키를 같은 선택으로 처리한다.
const linkedRecords=(()=>{
  const trades=pair=>pair?.assets?.allocation?.trades||{};
  const keys=(...pairs)=>[...new Set(pairs.flatMap(pair=>Object.keys(trades(pair))))].filter(plannerTradeKey);
  function sale(plan,index){return [!!plan.checked?.[index],plan.fills?.[index]??null];}
  function cut(item,index){return item.cuts?.[index]??null;}
  function buy(stage,index){
    return stage.done&&index===0?[stage.shares,stage.execPrice,stage.partial,stage.plannedShares]:stage.buys?.[index]??null;
  }
  function owners(planner,kind){
    if(kind==="sell")return planner?.plans||[];
    const rebuy=planner?.rebuy;
    return Array.isArray(rebuy?.items)?rebuy.items:rebuy?[rebuy]:[];
  }
  function target(planner,key){
    const [kind,...parts]=key.split(":"),slot=parts.pop(),index=Number(slot),ref=parts.join(":");
    if(!ref||!/^\d+$/.test(slot)||!Number.isSafeInteger(index))return null;
    const found=owners(planner,kind).filter(item=>typeof item.id==="string"&&item.id&&
      (kind==="rebuy"?ref.startsWith(item.id+":"):ref===item.id));
    // 끝의 회차 앞에는 가져온 ID나 단계 이름에 있는 콜론도 들어갈 수 있다.
    if(new Set(found.map(item=>item.id)).size!==found.length)throw Error("같은 ID의 체결 기록이 있어 계좌 반영을 동기화하지 않았습니다.");
    if(kind!=="rebuy"){
      const item=found[0];
      return item?{item,index,kind,ticker:item.ticker,value:kind==="sell"?sale(item,index):cut(item,index)}:null;
    }
    const matches=found.flatMap(item=>(item.stages||[]).filter(stage=>item.id+":"+stage.name===ref)
      .map(stage=>({item:stage,index,kind,ticker:item.ticker,value:buy(stage,index)})));
    if(matches.length>1)throw Error("재매수 체결 단계를 하나로 확인할 수 없어 계좌 반영을 동기화하지 않았습니다.");
    return matches[0]??null;
  }
  function slot(array,index,value){
    const next=[...(array||[])];next[index]=value;
    while(next.length&&next.at(-1)==null)next.pop();
    return next;
  }
  function apply(target,source){
    if(!target)return;
    const {item,index,kind}=target,value=source?.value;
    if(kind==="sell"){
      (item.checked??=[])[index]=value?.[0]||false;
      if(value?.[1])(item.fills??={})[index]=value[1];
      else if(item.fills){delete item.fills[index];if(!Object.keys(item.fills).length)delete item.fills;}
    }else if(kind==="cut")item.cuts=slot(item.cuts,index,value??null);
    else if(source?.item.done||item.done&&index===0){
      for(const field of ["done","shares","execPrice","partial","plannedShares"]){
        if(source?.item[field]!==undefined)item[field]=source.item[field];else delete item[field];
      }
      const buys=slot(item.buys,index,source?.item.buys?.[index]??null);
      if(buys.length)item.buys=buys;else delete item.buys;
    }else{
      const buys=slot(item.buys,index,value??null);
      if(buys.length)item.buys=buys;else delete item.buys;
    }
  }
  function executionAmounts(original){
    const {kind,value}=original;
    if(kind==="sell"){
      const fill=value[1];
      // 통합·추종 ETF 매도에서 바깥 qty·value는 기준 ETF로 환산한 표시값이다.
      return fill?.execution?{qty:fill.execution.qty}:fill;
    }
    return {qty:Array.isArray(value)?value[0]:value?.shares};
  }
  function netSplits(splits){
    const planner=[], assets=[];
    for(const split of splits){
      const list=split.planner?planner:assets, opposite=split.planner?assets:planner;
      const code=linkTicker(split.ticker);
      const match=opposite.findIndex(other=>linkTicker(other.ticker)===code&&other.from===split.from&&other.to===split.to);
      if(match>=0)opposite.splice(match,1);
      else list.push(split);
    }
    return {planner,assets};
  }
  function splitExplainsQuantity(pair,key,original,record,qty,applied){
    const execution=original.kind==="sell"?original.value[1]?.execution:null;
    const at=Date.parse(record.at);
    const tickerOf=row=>linkTicker(row.ticker||assetTradeTicker(allocItemById(pair.assets?.allocation,row.targetId)));
    // 체결별 적용 목록(plannerTrades·assetsTrades)이 있으면 해당 체결을 실제로 바꾼 단측 분할만 추리고,
    // 없는 옛 이력은 문서 단위 단측 분할만 사용한다. 양쪽이 함께 바뀐 분할은 단측 불일치 근거로 쓰지 않는다.
    const splits=(pair.planner.splitLog||[]).flatMap(split=>{
      if(!split||split.dismissed||Date.parse(split.appliedAt)<at)return [];
      const pSide=Array.isArray(split.plannerTrades)?!!split.planner&&split.plannerTrades.includes(key):!!split.planner;
      const aSide=Array.isArray(split.assetsTrades)?!!split.assets&&split.assetsTrades.includes(key):!!split.assets;
      return pSide!==aSide?[{...split,planner:pSide,assets:aSide}]:[];
    });
    if(!splits.length)return false;
    const net=netSplits(splits);
    const round=(n,digits)=>Number(n.toFixed(digits));
    const scaleInterval=(value,backSteps,forwardSteps,eps)=>{
      let lo=value,hi=value;
      for(const {from,to} of [...backSteps].reverse()){
        lo=Math.max(0,(lo-eps)*from/to);
        hi=(hi+eps)*from/to;
      }
      for(const {from,to} of forwardSteps){
        lo=Math.max(0,lo*to/from-eps);
        hi=hi*to/from+eps;
      }
      return [lo,hi];
    };
    // 플래너·자산에서 해당 체결에 적용된 순 단측 분할 전체와 환산값(체결가 포함)이 맞을 때만 인정한다.
    if(!execution?.group){
      const ticker=execution?tickerOf(execution):linkTicker(original.ticker);
      const pSteps=net.planner.filter(split=>linkTicker(split.ticker)===ticker);
      const aSteps=net.assets.filter(split=>linkTicker(split.ticker)===ticker);
      if(!pSteps.length&&!aSteps.length)return false;
      // 매도(단일 추종 ETF 포함)·손절·재매수(옛 stage.done 포함) 모두 출처와 반영의 체결가가 같은 단위다.
      const sourcePrice=original.kind==="sell"
        ?plus(execution?execution.price:original.value[1]?.price)
        :plus(Array.isArray(original.value)?original.value[1]:original.value?.price);
      const appliedPrice=plus(record.price);
      const fitsExact=(before,after,price,afterPrice,steps)=>{
        let q=before,p=price;
        for(const {from,to} of steps){
          q=round(q*(to/from),6);
          if(p!==null)p=round(p*(from/to),4);
        }
        return q===after&&(p===null||afterPrice===null||p===afterPrice);
      };
      if(!aSteps.length)return fitsExact(applied,qty,appliedPrice,sourcePrice,pSteps);
      if(!pSteps.length)return fitsExact(qty,applied,sourcePrice,appliedPrice,aSteps);
      const [qLo,qHi]=scaleInterval(qty,pSteps,aSteps,0.0000005);
      if(applied<qLo-1e-8||applied>qHi+1e-8)return false;
      if(sourcePrice===null||appliedPrice===null)return true;
      const [pLo,pHi]=scaleInterval(sourcePrice,pSteps.map(s=>({from:s.to,to:s.from})),aSteps.map(s=>({from:s.to,to:s.from})),0.00005);
      return appliedPrice>=pLo-1e-6&&appliedPrice<=pHi+1e-6;
    }
    const rows=(execution.rows||[]).map(row=>({code:tickerOf(row),qty:plus(row.qty)})).filter(row=>row.qty!==null);
    if(!rows.length)return false;
    const fitsGroup=(pList,aList)=>{
      if(!rows.some(({code})=>pList.some(s=>linkTicker(s.ticker)===code)||aList.some(s=>linkTicker(s.ticker)===code)))return false;
      let lo=qty-rows.reduce((sum,row)=>sum+row.qty,0),hi=lo;
      for(const {code,qty:rowQty} of rows){
        const pSteps=pList.filter(s=>linkTicker(s.ticker)===code);
        const aSteps=aList.filter(s=>linkTicker(s.ticker)===code);
        const [rLo,rHi]=scaleInterval(rowQty,pSteps,aSteps,0.0000005);
        lo+=rLo;hi+=rHi;
      }
      return applied>=lo-1e-8&&applied<=hi+1e-8;
    };
    return fitsGroup(net.planner,net.assets);
  }
  // 취소 후 잔존 반영과 구형 탭 경쟁의 서로 다른 체결을 게시 전에 감지한다.
  function assertPaired(pair){
    for(const key of keys(pair)){
      const record=trades(pair)[key], original=record&&target(pair.planner,key);
      if(!original)continue;
      if(original.kind==="sell"?!original.value.some(Boolean):original.value===null){
        throw Error("취소된 체결의 계좌 반영이 남아 동기화를 보류했습니다. 이전 화면을 닫고 체결과 자산 기록을 확인해 주세요.");
      }
      // 반영의 체결 입력값만 비교한다. 계좌의 items 증감은 환산·반올림·보유량 한도로 달라질 수 있다.
      const amounts=executionAmounts(original), qty=plus(amounts?.qty), applied=plus(record.qty);
      const value=plus(amounts?.value), appliedValue=plus(record.value);
      if(value!==null&&appliedValue!==null&&value!==appliedValue||
        qty!==null&&applied!==null&&qty!==applied&&!splitExplainsQuantity(pair,key,original,record,qty,applied)){
        throw Error("체결과 계좌 반영에 기록한 수량 또는 금액이 달라 동기화를 보류했습니다. 이전 화면을 닫고 체결과 자산 기록을 확인해 주세요.");
      }
    }
  }
  function overlap(local,remote,base){
    const units=keys(local,remote,base).map(key=>{
      const [l,r,b]=[local,remote,base].map(pair=>{
        const original=target(pair?.planner,key),record=trades(pair)[key];
        return {original,record,value:[original?.ticker??null,original?.value??null,record??null]};
      });
      const same=recordsSync.same, conflict=!same(l.value,r.value)&&!same(l.value,b.value)&&!same(r.value,b.value);
      return {key,l,r,b,conflict};
    });
    return {changed:units.some(({l,r})=>!recordsSync.same(l.value,r.value)),
      conflicts:units.filter(unit=>unit.conflict).map(({key})=>[key.startsWith("sell:")?"plans":"rebuy",key]),
      select(planner,side){
        const choices=new Map();
        for(const {key,l,r,b,conflict} of units){
          if(recordsSync.same(l.value,r.value)&&recordsSync.same(l.value,b.value))continue;
          const selected=conflict?(side==="local"?l:r):recordsSync.same(l.value,b.value)?r:l;
          const dest=target(planner,key);
          if(selected.record&&(!selected.original||!dest||selected.original.ticker!==dest.ticker))throw Error("체결 원본과 계좌 반영을 함께 선택할 수 없어 동기화를 보류했습니다.");
          apply(dest,selected.original);choices.set(key,selected.record);
        }
        return choices;
      }};
  }
  return {overlap,assertPaired};
})();
