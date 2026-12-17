// NASDAQ 미국 주식 정규장의 월말 세션. 공급자 종가가 빠져도 예정 세션은 바꾸지 않는다.
// 공식 일정: https://www.nasdaq.com/market-activity/stock-market-holiday-schedule
// 월말 평일이 실제 휴장이었던 예외:
// 2021-05-31 https://www.nasdaqtrader.com/TraderNews.aspx?id=ETA2021-34
// 2024-03-29 https://www.nasdaqtrader.com/TraderNews.aspx?id=ETA2024-18
// 2027-05-31 https://www.nasdaq.com/market-activity/stock-market-holiday-schedule
// 조회 2026-12-17. 확인 범위 밖의 해나 새 임시 휴장은 공식 일정을 확인해 갱신한다. 추측하지 않는다.
const {lastWeekday}=require('./month-close.cjs');
const CLOSED_MONTH_END=Object.freeze({'2021-05':'2021-05-28','2024-03':'2024-03-28','2027-05':'2027-05-28'});
function nasdaqMonthEnd(year,month){
  if(!Number.isInteger(year)||year<2020||year>2027||!Number.isInteger(month)||month<1||month>12)
    throw Error('nasdaq-calendar-unverified');
  return CLOSED_MONTH_END[`${year}-${String(month).padStart(2,'0')}`]??lastWeekday(year,month);
}
module.exports={nasdaqMonthEnd};
