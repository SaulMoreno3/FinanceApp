import { isNonSpendingTransfer } from '../bank-sync/bank-transfer';
import { salaryPaymentDate } from './salary-detection';
import { createHash } from 'node:crypto';
import { isCardRepayment } from '../expenses/expenses.calculations';
import type { Plan, Recurring } from './planning.schema';
export interface Movement {id:string;accountId:string;date:string;amount:number;currency:string;description:string|null;merchantName:string|null;category:string|null;status:string;expenseKind?:'EXPENSE'|'TRANSFER';provisional?:boolean}
export const round = (n:number) => Math.round((n+Number.EPSILON)*100)/100;
export const iso = (d:Date) => d.toISOString().slice(0,10);
export const plusDays = (day:string,n:number) => iso(new Date(Date.parse(day+'T00:00:00Z')+n*86400000));
export const merchantKey = (t:Movement) => `${t.currency}:${(t.merchantName || t.description || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\b\d{4}[-/]\d{2}[-/]\d{2}\b/g,'').replace(/\b\d{5,}\b/g,'').replace(/[^a-z0-9]+/g,' ').trim().slice(0,280)}`;
const median = (a:number[]) => {const s=[...a].sort((a,b)=>a-b);return s.length%2?s[(s.length-1)/2]:(s[s.length/2-1]+s[s.length/2])/2;};
export const cadenceDays = {WEEKLY:7,MONTHLY:30.4375,QUARTERLY:91.3125,YEARLY:365.25};
const cadenceTolerance = {WEEKLY:1,MONTHLY:5,QUARTERLY:10,YEARLY:20};
const cadences = Object.keys(cadenceDays) as Recurring['cadence'][];
const dayMs = 86_400_000;
export function occurrence(anchor:string,cadence:Recurring['cadence'],index:number) {
 if(cadence==='WEEKLY')return plusDays(anchor,index*7);
 const d=new Date(anchor+'T00:00:00Z');const months={MONTHLY:1,QUARTERLY:3,YEARLY:12}[cadence]*index;
 const target=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+months,1));
 target.setUTCDate(Math.min(d.getUTCDate(),new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate()));return iso(target);
}
export const recurringDate=(r:Recurring,n:number)=>r.salarySchedule?salaryPaymentDate(r.salarySchedule,n):occurrence(r.nextDate,r.cadence,n);
export function nextDueDate(r:Recurring,today:string) {
 if(!r.active)return null;
 for(let n=0;n<6000;n++){const date=recurringDate(r,n);if(r.endDate&&date>r.endDate)return null;if(date>today)return date;}
 return null;
}
export function classify<T extends Movement>(rows:T[],plan:Plan) {
 const booked=rows.filter(t=>t.status.toLowerCase()==='booked');
 const inferred=new Set<string>();
 // Pair only explicit transfer-like records across owned accounts. Ambiguous pairs stay visible.
 const transferText=(t:Movement)=>/transfer|traspaso|fondos monetarios|top.?up|cash withdrawal|withdrawal|retirada|cash deposit/i.test([t.category,t.description].join(' '));
 const deposits=new Map<string,T[]>();
 for(const row of booked){
  if(row.amount<=0)continue;
  const key=`${row.currency}:${Math.round(row.amount*100)}`;
  const matches=deposits.get(key);
  if(matches)matches.push(row);
  else deposits.set(key,[row]);
 }
 for(const row of booked.filter(t=>t.amount<0&&transferText(t))){
  const cent=Math.round(-row.amount*100),date=Date.parse(row.date);
  const matches=[cent-1,cent,cent+1].flatMap(amount=>deposits.get(`${row.currency}:${amount}`)??[])
   .filter(t=>t.accountId!==row.accountId&&Math.abs(t.amount+row.amount)<.005&&Math.abs(Date.parse(t.date)-date)<=2*dayMs&&!inferred.has(t.id));
  if(matches.length===1){inferred.add(row.id);inferred.add(matches[0].id);}
 }
 return booked.map(t=>{
  const override=plan.transactionOverrides[t.id];
  const autoTransfer=inferred.has(t.id)||isNonSpendingTransfer(t.description)||/internal.transfer|own.account/i.test([t.category,t.description].join(' '));
  const kind=t.expenseKind??(override?.kind&&override.kind!=='AUTO'?override.kind:autoTransfer?'TRANSFER':t.amount<0?'EXPENSE':'INCOME');
  return {...t,kind,merchantKey:merchantKey(t),displayCategory:override?.category||t.category||'Sin categoría'};
 });
}

export function subscriptionMerchantKey(key:string) {
 return key.replace(/\|price=\d+$/, '')
  .replace(/:netflix(?: com| international b v)?$/, ':netflix international b v')
  .replace(/:openai chatgpt subscr$/, ':chatgpt');
}

const comparablePrice = (a:number,b:number) => Math.abs(a-b)<=Math.max(.5,Math.min(a,b)*.25);
const transferCharge = (t:Movement) => /^(?:to|from|bizum)\s|transfer|traspaso|withdrawal|retirada|fondos monetarios/i.test([t.description,t.category].join(' '));
const subscriptionPriceKey = (merchant:string,amount:number) => `${merchant}|price=${Math.round(amount*100)}`;

export function matchesRecurringCharge(t:Movement & {merchantKey:string}, recurring:Recurring) {
 if(!recurring.merchantKey)return false;
 if(recurring.kind!=='SUBSCRIPTION')return t.merchantKey===recurring.merchantKey;
 if(t.amount>=0||subscriptionMerchantKey(t.merchantKey)!==subscriptionMerchantKey(recurring.merchantKey))return false;
 return transferCharge(t) ? round(-t.amount)===recurring.amount : comparablePrice(-t.amount,recurring.amount);
}

type Charge = ReturnType<typeof classify>[number];
const chargeEvidence = (t:Charge) => ({id:t.id,date:t.date,amount:round(-t.amount),provisional:t.provisional??false});
const chargeName = (t:Charge) => t.merchantName||t.description||'Cobro recurrente';
const explicitlyRecurring = (t:Charge) => t.displayCategory==='Suscripciones'||/\b(plan fee|membership|subscription|suscripci[oó]n)\b/i.test(chargeName(t));
const graceDays = {WEEKLY:3, MONTHLY:7, QUARTERLY:14, YEARLY:30};

export function expectedChargeAfterPayment(recurring:Recurring,lastChargeDate:string) {
 // An early payment can cover the immediately following cycle.
 return nextDueDate(recurring,plusDays(lastChargeDate,cadenceTolerance[recurring.cadence]));
}

export function missedSubscriptionCharge(cadence:Recurring['cadence'],expectedDate:string|null,today:string,coveredThrough:string|null) {
 if(!expectedDate)return null;
 const reviewDate=plusDays(expectedDate,graceDays[cadence]);
 if(today<reviewDate)return null;
 return {
  status:coveredThrough&&coveredThrough>=reviewDate?'POSSIBLE_CANCELLATION' as const:'INCOMPLETE_HISTORY' as const,
  expectedDate,
  coveredThrough,
 };
}

function subscriptionGroups(rows:Charge[],plan:Plan,today:string) {
 const blocked=new Set(plan.dismissedMerchants.filter(key=>!key.includes('|price=')).map(subscriptionMerchantKey));
 const alreadyTracked=plan.recurring.filter(r=>r.merchantKey&&(r.kind==='SUBSCRIPTION'||r.active&&(!r.endDate||r.endDate>=today)));
 const dismissedPrices=new Map<string,number[]>();
 for(const key of plan.dismissedMerchants){
  const price=key.match(/\|price=(\d+)$/);
  if(!price)continue;
  const merchant=subscriptionMerchantKey(key);
  dismissedPrices.set(merchant,[...(dismissedPrices.get(merchant)??[]),Number(price[1])/100]);
 }
 const groups=new Map<string,Charge[]>();
 for(const row of rows){
  if(row.kind!=='EXPENSE'||row.amount>=0||row.date>today||row.merchantKey.length<6)continue;
  const key=subscriptionMerchantKey(row.merchantKey);
  if(blocked.has(key)||/^(préstamos|impuestos|tasas y trámites|gasolineras|combustible)$/i.test(row.displayCategory)||isCardRepayment(row.description??''))continue;
  if(transferCharge(row)&&row.displayCategory!=='Suscripciones')continue;
  if(alreadyTracked.some(r=>matchesRecurringCharge(row,r))||dismissedPrices.get(key)?.some(price=>comparablePrice(-row.amount,price)))continue;
  const group=groups.get(key);
  if(group)group.push(row);
  else groups.set(key,[row]);
 }
 return groups;
}

export function detectSubscriptions(rows:Charge[],plan:Plan,today:string,overdueCoverage?:ReadonlyMap<string,string>) {
 const todayTime=Date.parse(today);
 return [...subscriptionGroups(rows,plan,today)].flatMap(([merchantKey,items])=>{
  const sorted=items.sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
  const matches=sorted.flatMap(latest=>{
   const amount=round(-latest.amount),age=(todayTime-Date.parse(latest.date))/dayMs;
   if(age>cadenceDays.YEARLY*1.7)return [];
   const comparable=sorted.filter(t=>comparablePrice(-t.amount,amount));
   // Another amount can be a separate charge. Two similar charges on the same day are ambiguous.
   if(comparable[0]!==latest||comparable[1]?.date===latest.date)return [];
   return cadences.flatMap(cadence=>{
    const maxAge=overdueCoverage?Math.max(180,cadenceDays[cadence]*1.7):cadenceDays[cadence]*1.7;
    if(age>maxAge)return [];
    const recent=[latest];
    for(let i=1;i<comparable.length;i++){
     const prior=comparable[i];
     const gap=(Date.parse(recent.at(-1)!.date)-Date.parse(prior.date))/dayMs;
     if(Math.abs(gap-cadenceDays[cadence])>cadenceTolerance[cadence]||comparable[i+1]?.date===prior.date)break;
     recent.push(prior);
    }
    const amounts=recent.map(t=>round(-t.amount)),typical=median(amounts);
    const stable=amounts.filter(n=>Math.abs(n-typical)<=Math.max(.5,typical*.15)).length/recent.length>=.75;
    const tentative=recent.length===2&&cadence==='MONTHLY'&&
      recent.every(t=>explicitlyRecurring(t)&&!t.provisional&&round(-t.amount)===amount);
    const annualSubscription=cadence==='YEARLY'&&recent.every(explicitlyRecurring);
    if(!stable||recent.length<(annualSubscription||tentative?2:3))return [];
    const expectedDate=occurrence(latest.date,cadence,1);
    const billingNotice=overdueCoverage?missedSubscriptionCharge(cadence,expectedDate,today,overdueCoverage.get(latest.accountId)??null):null;
    if(overdueCoverage&&(billingNotice?.status!=='POSSIBLE_CANCELLATION'||tentative||recent.filter(t=>!t.provisional&&explicitlyRecurring(t)).length<(annualSubscription?2:3)))return [];
    let offset=1;
    let nextDate=expectedDate;
    while(nextDate<=today)nextDate=occurrence(latest.date,cadence,++offset);
    return [{merchantKey:subscriptionPriceKey(merchantKey,amount),name:chargeName(latest),currency:latest.currency,amount,cadence,nextDate,
     count:recent.length,confidence:tentative?'Baja':recent.length>=4&&!recent[0].provisional?'Alta':'Media',
     lastDate:latest.date,previousAmount:amounts[1],priceChange:round(amount-amounts[1]),
     evidence:recent.slice(0,6).reverse().map(chargeEvidence),billingNotice}];
   });
  });
  const distinct:typeof matches=[];
  for(const match of matches.sort((a,b)=>b.count-a.count||b.lastDate.localeCompare(a.lastDate)||cadenceDays[a.cadence]-cadenceDays[b.cadence])){
   if(!distinct.some(known=>comparablePrice(known.amount,match.amount)||known.evidence.some(a=>match.evidence.some(b=>b.id===a.id))))distinct.push(match);
  }
  return distinct;
 }).sort((a,b)=>b.amount/cadenceDays[b.cadence]-a.amount/cadenceDays[a.cadence]);
}

export function subscriptionChargesToReview(rows:Charge[],plan:Plan,today:string,detected:{merchantKey:string;amount:number}[]) {
 const since=plusDays(today,-120);
 return [...subscriptionGroups(rows,plan,today)].flatMap(([merchantKey,items])=>{
  const detectedPrices=detected.filter(candidate=>subscriptionMerchantKey(candidate.merchantKey)===merchantKey);
  const charges=items.filter(t=>t.displayCategory==='Suscripciones'&&t.date>=since&&!detectedPrices.some(candidate=>comparablePrice(-t.amount,candidate.amount)))
   .sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
  const latest=charges[0];
  if(!latest)return [];
  return [{merchantKey:subscriptionPriceKey(merchantKey,-latest.amount),name:chargeName(latest),currency:latest.currency,amount:round(-latest.amount),
   count:charges.length,lastDate:latest.date,evidence:charges.slice(0,6).reverse().map(chargeEvidence)}];
 }).sort((a,b)=>b.lastDate.localeCompare(a.lastDate)||a.name.localeCompare(b.name));
}
export function expenseAnalysis(rows:ReturnType<typeof classify>,month:string,today:string) {
 const selected=rows.filter(t=>t.date.startsWith(month)&&t.date<=today);
 const euros=selected.filter(t=>t.currency==='EUR');
 const expenses=euros.filter(t=>t.kind==='EXPENSE');
 const income=round(euros.filter(t=>t.kind==='INCOME').reduce((n,t)=>n+t.amount,0));
 const spent=round(expenses.reduce((n,t)=>n-t.amount,0));
 const group=(key:(t:typeof expenses[number])=>string)=>{
  const out:Record<string,number>=Object.create(null);for(const t of expenses)out[key(t)]=(out[key(t)]??0)-t.amount;
  return Object.entries(out).map(([name,amount])=>({name,amount:round(amount)})).sort((a,b)=>b.amount-a.amount);
 };
 const history=Array.from({length:6},(_,i)=>{
  const d=new Date(month+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()-5+i);const m=iso(d).slice(0,7);
  return {month:m,amount:round(rows.filter(t=>t.currency==='EUR'&&t.kind==='EXPENSE'&&t.date.startsWith(m)&&t.date<=today).reduce((n,t)=>n-t.amount,0))};
 });
 const prior=new Date(month+'-01T00:00:00Z');prior.setUTCMonth(prior.getUTCMonth()-1);const previousMonth=iso(prior).slice(0,7);
 const day=month===today.slice(0,7)?Number(today.slice(8)):31;
 const previous=round(rows.filter(t=>t.currency==='EUR'&&t.kind==='EXPENSE'&&t.date.startsWith(previousMonth)&&Number(t.date.slice(8))<=day).reduce((n,t)=>n-t.amount,0));
 const seen=new Set<string>();
 const duplicates=selected.filter(t=>{
  const key=JSON.stringify([t.accountId,t.date,t.amount,t.currency,t.merchantKey]);
  if(seen.has(key))return true;
  seen.add(key);
  return false;
 });
 return {month,income,spent,saved:round(income-spent),savingRate:income>0?round((income-spent)/income*100):null,previous,change:previous>0?round((spent/previous-1)*100):null,categories:group(t=>t.displayCategory),merchants:group(t=>t.merchantName||t.description||'Sin comercio').slice(0,12),history,
  otherCurrencies:[...new Set(selected.filter(t=>t.currency!=='EUR').map(t=>t.currency))],transfers:euros.filter(t=>t.kind==='TRANSFER').length,duplicates:duplicates.map(t=>t.id),
  transactions:[...selected].sort((a,b)=>b.date.localeCompare(a.date))};
}
export function inferVariableMonthlySpend(rows:ReturnType<typeof classify>,plan:Plan,today:string,excludedIds=new Set<string>()) {
 const anchor=new Date(today+'T00:00:00Z'),months:string[]=[];
 for(let offset=3;offset>=1;offset--){const d=new Date(Date.UTC(anchor.getUTCFullYear(),anchor.getUTCMonth()-offset,1));months.push(iso(d).slice(0,7));}
 const recurring=plan.recurring.filter(r=>r.currency==='EUR'&&r.merchantKey&&(r.kind==='SUBSCRIPTION'||r.active&&r.kind==='EXPENSE'));
 const totals=months.map(month=>round(rows.filter(t=>t.kind==='EXPENSE'&&t.currency==='EUR'&&t.date.startsWith(month)&&!excludedIds.has(t.id)&&!recurring.some(r=>matchesRecurringCharge(t,r))).reduce((sum,t)=>sum-t.amount,0)));
 return {amount:round(median(totals)),months:months.map((month,index)=>({month,amount:totals[index]}))};
}
export interface ForecastEvent {date:string;name:string;amount:number;source:string}
export function forecast(balance:number,plan:Plan,today:string,extra:ForecastEvent[]) {
 const end=plusDays(today,90),events=extra.filter(e=>e.date>today&&e.date<=end);
 for(const r of plan.recurring.filter(r=>r.active&&r.currency==='EUR')){
  for(let n=0;n<6000;n++) {const date=recurringDate(r,n);if(date>end||(r.endDate&&date>r.endDate))break;if(date>today)events.push({date,name:r.name,amount:r.kind==='INCOME'?r.amount:-r.amount,source:r.kind});}
 }
 let running=balance;const days=[];
 for(let i=1;i<=90;i++){
  const date=plusDays(today,i),d=new Date(date+'T00:00:00Z'),daysInMonth=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
  const dailyVariable=(Math.round(plan.variableMonthly*100*d.getUTCDate()/daysInMonth)-Math.round(plan.variableMonthly*100*(d.getUTCDate()-1)/daysInMonth))/100;
  running=round(running+events.filter(e=>e.date===date).reduce((n,e)=>n+e.amount,0)-dailyVariable);
  days.push({date,balance:running,available:round(running-plan.reserve)});
 }
 return {days,events:events.sort((a,b)=>a.date.localeCompare(b.date)),minimum:Math.min(balance,...days.map(d=>d.balance)),endBalance:running,firstBelowReserve:days.find(d=>d.available<0)?.date??null};
}
export function ledgerFingerprint(rows:Movement[],plan:Plan,month:string) {
 const selected=rows.filter(t=>t.date.startsWith(month)).sort((a,b)=>a.id.localeCompare(b.id));
 return createHash('sha256').update(JSON.stringify(selected.map(t=>({...t,override:plan.transactionOverrides[t.id]??null})))).digest('hex');
}
