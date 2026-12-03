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
  function splitExplainsQuantity(pair,original,record,qty,applied){
    const execution=original.kind==="sell"?original.value[1]?.execution:null;
    const at=Date.parse(record.at);
    const tickerOf=row=>linkTicker(row.ticker||assetTradeTicker(allocItemById(pair.assets?.allocation,row.targetId)));
    const splits=(pair.planner.splitLog||[]).filter(split=>!split.dismissed&&!(Date.parse(split.appliedAt)<at));
    const round=(n,digits)=>Number(n.toFixed(digits));
    // 플래너·자산에서 일부만 환산한 이력은 해당 종목과 환산값이 맞을 때 인정한다.
    if(!execution?.group){
      const ticker=execution?tickerOf(execution):linkTicker(original.ticker);
      const matches=splits.filter(split=>linkTicker(split.ticker)===ticker);
      // 일반 매도는 출처와 반영의 체결가도 같은 단위다. 수량 비율만 우연히 같은 정정은 제외한다.
      const sourcePrice=original.kind==="sell"&&!execution?plus(original.value[1]?.price):null;
      const appliedPrice=plus(record.price);
      function explains(side,other,before,after,price,afterPrice){
        const fits=steps=>{
          let q=before,p=price;
          for(const {from,to} of steps){
            q=round(q*(to/from),6);
            if(p!==null)p=round(p*(from/to),4);
          }
          return q===after&&(p===null||afterPrice===null||p===afterPrice);
        };
        if(matches.some(split=>split[side]&&fits([split])))return true;
        const oneSided=matches.filter(split=>split[side]&&!split[other]);
        return oneSided.length>1&&fits(oneSided);
      }
      return explains("planner","assets",applied,qty,appliedPrice,sourcePrice)||
        explains("assets","planner",qty,applied,sourcePrice,appliedPrice);
    }
    return splits.some(({ticker,from,to,planner,assets})=>{
      const code=linkTicker(ticker);
      const changed=(execution.rows||[]).filter(row=>tickerOf(row)===code).map(row=>plus(row.qty)).filter(Boolean);
      if(!changed.length)return false;
      const affected=changed.reduce((sum,n)=>sum+n,0), rest=qty-affected;
      const scaled=changed.reduce((sum,n)=>sum+round(n*to/from,6),0);
      // 플래너 쪽이 환산됐다면 이미 반올림한 행을 역산하지 않는다. 6자리 반올림 오차는 행당 최대 0.0000005주다.
      return planner&&Math.abs(affected-(applied-rest)*to/from)<=changed.length*0.0000005+1e-8||
        assets&&Math.abs(rest+scaled-applied)<1e-8;
    });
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
        qty!==null&&applied!==null&&qty!==applied&&!splitExplainsQuantity(pair,original,record,qty,applied)){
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
