// 수신 알림의 당시 내용을 로컬 수신함에 저장한다. 토큰·매매 기록을 캐시하거나 네트워크로 보내지 않는다.
// scripts/bump-asset-version.cjs가 이 파일을 실행하지 않고 읽어 아래 참조의 버전을 확인하고 올린다. 참조가 글자 그대로 보여야 하므로 이 파일에서는 다음을 쓰지 않는다(이유와 한계는 그 스크립트의 머리 주석):
// eval, Function, constructor, Object, Reflect, Proxy, prototype, __proto__, __lookupGetter__, __lookupSetter__, __defineGetter__, __defineSetter__, WebAssembly, setTimeout, setInterval, 계산한 이름의 속성 접근(x[k], {[k]: v}). 숫자 위치는 x[0]처럼 대괄호 안에 숫자만 붙여 적는다(x[ 0 ], x[/* 첫째 */0]은 쓸 수 없다).
importScripts("js/alert-target.js?v=907","js/alert-history-store.js?v=907","js/stock-names.js?v=907","js/push-notification-icon.js?v=907");
self.addEventListener("install",event=>event.waitUntil(self.skipWaiting()));
self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
// 수집기가 조건이 풀린 회차의 발송 eventId를 kind "alertClear"로 보내면 같은 tag의 알림만 닫고, 알림내역 저장·새 알림 표시는 하지 않는다.
async function clearAlertNotifications(data){
  if(!Array.isArray(data?.clearIds))return;
  const ids=data.clearIds.filter(id=>typeof id==="string"&&id.length>=1&&id.length<=100).slice(0,50);
  if(!ids.length)return;
  const set=new Set(ids);
  try{
    const list=await self.registration.getNotifications();
    for(const n of list||[]){
      if(set.has(n?.tag)){
        try{n.close?.();}catch{}
      }
    }
  }catch{}
}
self.addEventListener("push",event=>{
  let data={};try{data=event.data?.json()||{};}catch{}
  const text=(value,max)=>typeof value==="string"?value.slice(0,max):"";
  if(data.kind==="alertClear"){event.waitUntil(clearAlertNotifications(data));return;}
  const historyTask=alertHistoryStore.enqueue(data).catch(()=>alertHistoryStore.record(data)).then(async item=>{
    if(!item)return;
    for(const client of await self.clients.matchAll({type:"window",includeUncontrolled:true}))client.postMessage?.({type:"alert-history-updated",item});
  }).catch(()=>{});
  // 제목·본문만 종목 이름과 알림 종류로 바꾼다(stock-names.js notice). 수신함에는 받은 내용 그대로 저장한다.
  // Android의 출처 글자 대체 아이콘 대신 투명 PNG를 전달한다. 별도 이미지 요청은 하지 않고, 표시가 거부되면 아이콘 없이 다시 시도한다.
  const shown=stockNames.recall().catch(()=>null).then(names=>{
    let view;try{view=stockNames.notice(data,names);}catch{view={title:text(data.title,100)||"매매 플래너 알림",body:text(data.body,400)||"설정한 기준선 알림을 확인해 주세요."};}
    const options={
      body:view.body,
      tag:text(data.eventId,100)||"ma-alert",data:{url:pushAlertUrl(data,self.registration.scope)}
    };
    return self.registration.showNotification(view.title,{
      ...options,
      icon:PUSH_NOTIFICATION_ICON_DATA_URL
    }).catch(()=>self.registration.showNotification(view.title,options));
  });
  event.waitUntil(Promise.all([historyTask,shown]));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const scope=new URL(self.registration.scope);
    const url=pushSavedAlertUrl(event.notification.data?.url,scope.href);
    for(const client of await self.clients.matchAll({type:"window",includeUncontrolled:true})){
      const current=new URL(client.url);
      if(current.origin!==scope.origin||![scope.pathname,scope.pathname+"index.html"].includes(current.pathname)||!("navigate" in client))continue;
      try{const opened=await client.navigate(url);if(opened)return await opened.focus();}catch{}
    }
    return self.clients.openWindow(url);
  })());
});
