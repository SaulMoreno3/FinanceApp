import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, RefreshCw, ArrowUpRight, Check, Pencil, ChevronLeft, ChevronRight } from 'lucide-react';
import { fetchAPI } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RecurringForm, TransactionForm } from './PlanningForms';
import { money, dateLabel, cadences, monthlyFactor, type Overview, type Plan, type Recurring, type Movement, type Candidate, type SubscriptionCharge, type RecurringOverview, type BillingNotice } from './planning.types';
const tabs=[['expenses','Gastos'],['subscriptions','Suscripciones'],['forecast','Previsión y reservas'],['properties','Pisos'],['pending','Pendientes'],['closing','Cierre mensual']];
function Metric({label,value,hint}:{label:string;value:string;hint?:string}){return <div className="rounded-xl border bg-card p-5"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight">{value}</p>{hint&&<p className="mt-2 text-xs text-muted-foreground">{hint}</p>}</div>;}
function Empty({children}:{children:ReactNode}){return <p className="rounded-xl border border-dashed px-5 py-10 text-center text-sm text-muted-foreground">{children}</p>;}
function Panel({title,children}:{title:string;children:ReactNode}){return <section className="space-y-4 rounded-xl border p-5"><h3 className="font-medium">{title}</h3>{children}</section>;}
function ChargeEvidence({charge}:{charge:SubscriptionCharge}) {
 return <details className="mt-3 text-xs text-muted-foreground">
  <summary className="cursor-pointer">Ver cobros</summary>
  <ul className="mt-2 space-y-1">{charge.evidence.map(item=><li key={item.id}>
   {dateLabel(item.date)} · {money(item.amount,charge.currency)}{item.provisional&&' · Provisional'}
  </li>)}</ul>
 </details>;
}
function MissingCharge({notice}:{notice:BillingNotice}) {
 const possibleCancellation=notice.status==='POSSIBLE_CANCELLATION';
 return <div className="mt-2 text-xs text-amber-700 dark:text-amber-300">
  <p className="font-medium">{possibleCancellation?'Posible baja':'Historial pendiente de actualizar'}</p>
  <p>El cobro previsto para el {dateLabel(notice.expectedDate)} aún no figura.
   {notice.coveredThrough&&` Hay movimientos hasta el ${dateLabel(notice.coveredThrough)}.`}
  </p>
 </div>;
}
function SubscriptionRecord({record,busy,status,onEdit,onCancel}:{
 record:RecurringOverview;busy:boolean;status?:string;onEdit:()=>void;onCancel?:()=>void;
}) {
 return <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border p-5">
  <div>
   <h4 className="font-medium">{record.name}{status&&<span className="ml-2 text-xs text-muted-foreground">{status}</span>}</h4>
   <p className="mt-1 text-sm text-muted-foreground">
    {money(record.amount,record.currency)} · {cadences[record.cadence]}
    {record.lastCharge&&` · Último cobro ${dateLabel(record.lastCharge.date)}${record.lastCharge.provisional?' (provisional)':''}`}
   </p>
   {record.nextDueDate&&<p className="mt-1 text-xs text-muted-foreground">Próximo previsto {dateLabel(record.nextDueDate)}</p>}
   {record.billingNotice&&<MissingCharge notice={record.billingNotice}/>}
   {record.priceChange!==0&&<p className="mt-2 text-xs text-muted-foreground">
    Última variación {record.priceChange>0?'+':''}{money(record.priceChange,record.currency)}
   </p>}
  </div>
  <div className="flex flex-wrap gap-2">
   <Button variant="outline" size="sm" disabled={busy} onClick={onEdit}>Editar</Button>
   {onCancel&&<Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>Confirmar baja</Button>}
  </div>
 </div>;
}
function Bars({items}:{items:{name:string;amount:number}[]}){const max=Math.max(1,...items.map(i=>i.amount));return <div className="space-y-4">{items.map(i=><div key={i.name}><div className="mb-1 flex justify-between gap-4 text-sm"><span className="min-w-0 truncate" title={i.name}>{i.name}</span><span className="shrink-0 tabular-nums">{money(i.amount)}</span></div><div className="h-1.5 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-primary/70" style={{width:`${i.amount/max*100}%`}}/></div></div>)}{!items.length&&<p className="text-sm text-muted-foreground">Sin gastos registrados.</p>}</div>;}
const freshRecurring=(today:string):Recurring=>({id:crypto.randomUUID(),name:'',amount:0,currency:'EUR',kind:'SUBSCRIPTION',cadence:'MONTHLY',nextDate:today,endDate:null,active:true,merchantKey:null,notes:''});
const validMonth=(value:string)=>/^\d{4}-(0[1-9]|1[0-2])$/.test(value)&&value>='2000-01';
const shiftMonth=(month:string,offset:number)=>{const [year,number]=month.split('-').map(Number);return new Date(Date.UTC(year,number-1+offset,1)).toISOString().slice(0,7);};
const monthLabel=(month:string)=>{const label=new Intl.DateTimeFormat('es-ES',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(`${month}-01T00:00:00Z`));return label.charAt(0).toLocaleUpperCase('es-ES')+label.slice(1);};
export default function PlanningPage(){
 const [params,setParams]=useSearchParams(),tab=params.get('tab')??'expenses';
 const today=new Date(),currentMonth=`${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}`;
 const requestedMonth=params.get('month');
 const month=requestedMonth&&validMonth(requestedMonth)&&requestedMonth<=currentMonth?requestedMonth:currentMonth;
 const setMonth=(value:string)=>{if(!validMonth(value)||value>currentMonth)return;setParams(previous=>{const next=new URLSearchParams(previous);if(value===currentMonth)next.delete('month');else next.set('month',value);return next;});};
 const [data,setData]=useState<Overview|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const [modal,setModal]=useState<{kind:'recurring';value:Recurring}|{kind:'transaction';value:Movement}|null>(null);
 const [reserve,setReserve]=useState('0'),[variable,setVariable]=useState('0'),[showReviewed,setShowReviewed]=useState(false),[search,setSearch]=useState(''),[page,setPage]=useState(1);
 const sequence=useRef(0);
 const load=useCallback(async(signal?:AbortSignal)=>{const request=++sequence.current;setLoading(true);setError(null);try{const result=await fetchAPI<Overview>(`/planning?month=${month}`,{signal});if(request===sequence.current&&!signal?.aborted){setData(result);setReserve(String(result.plan.reserve));setVariable(String(result.plan.variableMonthly));setPage(1);}}catch(e){if(request===sequence.current&&!signal?.aborted)setError(e instanceof Error?e.message:'No se pudieron cargar los datos.');}finally{if(request===sequence.current&&!signal?.aborted)setLoading(false);}},[month]);
 useEffect(()=>{const controller=new AbortController();
 // eslint-disable-next-line react-hooks/set-state-in-effect -- synchronize reporting month
 void load(controller.signal);return()=>controller.abort();},[load]);
 const save=async(plan:Plan)=>{if(!data)return;setBusy(true);setError(null);setNotice(null);try{await fetchAPI('/planning',{method:'PUT',body:JSON.stringify({version:data.version,plan})});setModal(null);await load();setNotice('Cambios guardados.');}catch(e){setError(e instanceof Error?e.message:'No se pudo guardar.');}finally{setBusy(false);}};
 const saveRecurring=(value:Recurring)=>{const {id,name,amount,currency,kind,cadence,nextDate,endDate,active,merchantKey,notes,salarySchedule,cancelled}=value;const saved={id,name,amount,currency,kind,cadence,nextDate,endDate,active,merchantKey,notes,...(salarySchedule?{salarySchedule}:{}),...(cancelled&&kind==='SUBSCRIPTION'&&!active?{cancelled:true}:{})};if(data)void save({...data.plan,recurring:[...data.plan.recurring.filter(r=>r.id!==value.id),saved]});};
 const confirm=(c:Candidate)=>setModal({kind:'recurring',value:{...freshRecurring(c.nextDate),name:c.name.slice(0,120),amount:c.amount,currency:c.currency,cadence:c.cadence,merchantKey:c.merchantKey}});
 const closeMonth=async()=>{if(!data)return;setBusy(true);setError(null);try{await fetchAPI('/planning/close',{method:'POST',body:JSON.stringify({month,fingerprint:data.fingerprint})});await load();setNotice('Mes revisado. Se avisará si cambian sus movimientos.');}catch(e){setError(e instanceof Error?e.message:'No se pudo cerrar.');}finally{setBusy(false);}};
 const a=data?.analysis,active=data?.recurring.filter(r=>r.active&&r.kind==='SUBSCRIPTION'&&(!r.endDate||r.endDate>=data.today))??[];
 const inactive=data?.recurring.filter(r=>r.kind==='SUBSCRIPTION'&&(!r.active||r.endDate&&r.endDate<data.today))??[];
 const monthly=active.filter(r=>r.currency==='EUR').reduce((n,r)=>n+r.amount*monthlyFactor[r.cadence],0);
 const filtered=a?.transactions.filter(t=>[t.description,t.merchantName,t.displayCategory].join(' ').toLowerCase().includes(search.toLowerCase()))??[];
 const historyStart=data?.coverage.firstDate?.slice(0,7);
 const earliestMonth=[historyStart&&validMonth(historyStart)?historyStart:shiftMonth(currentMonth,-11),month].sort()[0];
 const monthGroups=new Map<string,string[]>();
 for(let option=currentMonth;option>=earliestMonth;option=shiftMonth(option,-1)){const year=option.slice(0,4);monthGroups.set(year,[...(monthGroups.get(year)??[]),option]);}
 return <div className="mx-auto max-w-7xl space-y-6 p-4 text-foreground md:p-8">
  <header className="flex flex-wrap items-center justify-between gap-4">
   <div><h2 className="text-2xl font-semibold tracking-tight">Mi planificación</h2><p className="mt-1 text-sm text-muted-foreground">Entiende tus gastos y anticipa lo que viene.</p></div>
   <div role="group" aria-label="Mes del análisis" className="flex w-full min-w-0 items-center gap-1.5 sm:w-auto sm:gap-2">
    <Button aria-label="Mes anterior" title="Mes anterior" variant="outline" size="icon" className="h-11 w-11 shrink-0" disabled={busy||month<=earliestMonth} onClick={()=>setMonth(shiftMonth(month,-1))}><ChevronLeft className="h-4 w-4"/></Button>
    <Select value={month} onValueChange={setMonth} disabled={busy}>
     <SelectTrigger id="planning-month" aria-label="Seleccionar mes del análisis" className="h-11 min-w-0 flex-1 sm:w-[200px] sm:flex-none"><SelectValue/></SelectTrigger>
     <SelectContent>{[...monthGroups].map(([year,months])=><SelectGroup key={year}><SelectLabel>{year}</SelectLabel>{months.map(option=><SelectItem key={option} value={option}>{monthLabel(option)}</SelectItem>)}</SelectGroup>)}</SelectContent>
    </Select>
    <Button aria-label="Mes siguiente" title="Mes siguiente" variant="outline" size="icon" className="h-11 w-11 shrink-0" disabled={busy||month>=currentMonth} onClick={()=>setMonth(shiftMonth(month,1))}><ChevronRight className="h-4 w-4"/></Button>
    <Button aria-label="Actualizar planificación" title="Actualizar planificación" variant="outline" size="icon" className="h-11 w-11 shrink-0" disabled={busy||loading} onClick={()=>void load()}><RefreshCw className={`h-4 w-4 ${loading?'animate-spin':''}`}/></Button>
   </div>
  </header>
  <nav aria-label="Planificación financiera" className="flex flex-wrap gap-1 border-b pb-3">{tabs.map(([key,label])=><Button key={key} size="sm" variant={tab===key?'secondary':'ghost'} aria-pressed={tab===key} onClick={()=>setParams(previous=>{const next=new URLSearchParams(previous);next.set('tab',key);return next;})}>{label}{key==='pending'&&data&&data.issues.some(i=>!i.acknowledged)&&<span className="ml-1 rounded-full bg-muted px-1.5 text-xs">{data.issues.filter(i=>!i.acknowledged).length}</span>}</Button>)}</nav>
  {error&&<div role="alert" className="rounded-lg border border-destructive/40 p-4 text-sm">{error}<Button className="ml-3" variant="outline" size="sm" disabled={busy||loading} onClick={()=>void load()}>Recargar datos</Button></div>}
  {notice&&<p role="status" className="flex items-center gap-2 text-sm"><Check className="h-4 w-4"/>{notice}</p>}
  {loading&&data?.analysis.month!==month?<p role="status" className="py-20 text-center text-sm text-muted-foreground">Analizando movimientos…</p>:data&&a?<>
   {tab==='expenses'&&<>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Metric label="Gastos del mes · EUR" value={money(a.spent)} hint={a.change===null?'Sin comparación disponible':`${a.change>0?'+':''}${a.change}% frente al mismo tramo del mes anterior`}/><Metric label="Entradas bancarias · EUR" value={money(a.income)} hint="Sin traspasos detectados; puede incluir devoluciones"/><Metric label="Saldo de entradas y gastos" value={money(a.saved)} hint={a.savingRate===null?'Sin entradas para calcular el porcentaje':`${a.savingRate}% de las entradas`}/><Metric label="Suscripciones confirmadas" value={money(monthly)} hint="Equivalente mensual · EUR"/></div>
    <div className="grid gap-5 lg:grid-cols-2"><Panel title="En qué se va el dinero"><Bars items={a.categories}/></Panel><Panel title="Comercios con más gasto"><Bars items={a.merchants}/></Panel></div>
    <Panel title="Evolución de los últimos seis meses"><Bars items={a.history.map(h=>({name:h.month,amount:h.amount}))}/><p className="text-xs text-muted-foreground">El mes actual está incompleto. Un mes sin movimientos no demuestra que no hubiera gastos.</p></Panel>
    <Panel title="Movimientos del mes"><Input aria-label="Buscar movimientos" placeholder="Buscar comercio o categoría…" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/><div className="relative overflow-x-auto"><table className="w-full min-w-[580px] text-left text-sm"><thead><tr className="border-b text-muted-foreground"><th className="py-2">Fecha</th><th>Comercio</th><th>Clasificación</th><th className="text-right">Importe</th><th><span className="sr-only">Acciones</span></th></tr></thead><tbody>{filtered.slice((page-1)*30,page*30).map(t=><tr key={t.id} className="border-b"><td className="py-3 whitespace-nowrap">{dateLabel(t.date)}</td><td className="max-w-64 truncate" title={t.merchantName||t.description||''}>{t.merchantName||t.description||'Sin comercio'}</td><td><span className="text-xs text-muted-foreground">{t.kind==='TRANSFER'?'Traspaso':t.displayCategory}</span></td><td className="text-right tabular-nums">{money(t.amount,t.currency)}</td><td className="text-right"><Button size="icon" variant="ghost" aria-label={`Clasificar ${t.merchantName||t.description||t.date}`} disabled={busy} onClick={()=>setModal({kind:'transaction',value:t})}><Pencil className="h-3.5 w-3.5"/></Button></td></tr>)}</tbody></table></div>{!filtered.length&&<Empty>No hay movimientos en este mes.</Empty>}<div className="flex items-center justify-end gap-2 text-xs text-muted-foreground"><span>{filtered.length} movimientos</span><Button size="sm" variant="outline" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Anterior</Button><Button size="sm" variant="outline" disabled={page*30>=filtered.length} onClick={()=>setPage(p=>p+1)}>Siguiente</Button></div></Panel>
    <p className="text-xs text-muted-foreground">Historial disponible: {dateLabel(data.coverage.firstDate)} — {dateLabel(data.coverage.lastDate)}. {a.transfers} traspasos excluidos en este mes. {data.coverage.pending} movimientos pendientes sin contabilizar.{a.otherCurrencies.length>0&&` Sin sumar a EUR: ${a.otherCurrencies.join(', ')}.`}</p>
   </>}
   {tab==='subscriptions'&&<>
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-medium">Tus suscripciones</h3><p className="mt-1 text-sm text-muted-foreground">La previsión sigue contando las suscripciones activas hasta que confirmes la baja.</p></div><Button disabled={busy} onClick={()=>setModal({kind:'recurring',value:freshRecurring(data.today)})}><Plus className="mr-2 h-4 w-4"/>Añadir manualmente</Button></div>
    <div className="grid gap-3 sm:grid-cols-3"><Metric label="Confirmadas y activas" value={String(active.length)}/><Metric label="Coste mensual equivalente" value={money(monthly)}/><Metric label="Coste anual equivalente" value={money(monthly*12)} hint="EUR; supone mantener los precios actuales"/></div>
    {!active.length?<Empty>Aún no tienes suscripciones activas. Revisa las propuestas o añade una manualmente.</Empty>:
     <div className="space-y-3">{active.map(r=><SubscriptionRecord key={r.id} record={r} busy={busy}
      onEdit={()=>setModal({kind:'recurring',value:r})} onCancel={()=>saveRecurring({...r,active:false,cancelled:true})}/>)}</div>}
    {!!inactive.length&&<Panel title="Bajas e inactivas">
     {inactive.map(r=><SubscriptionRecord key={r.id} record={r} busy={busy}
      status={r.cancelled?'Baja confirmada':r.active?'Finalizada':'Inactiva'} onEdit={()=>setModal({kind:'recurring',value:r})}/>)}
    </Panel>}
    {!!data.possibleCancellations?.length&&<Panel title="Posibles bajas">
     {data.possibleCancellations.map(candidate=><div key={candidate.merchantKey} className="border-b pb-4 last:border-0">
      <div className="flex flex-wrap justify-between gap-3">
       <div>
        <h4 className="font-medium">{candidate.name}</h4>
        <p className="mt-1 text-sm text-muted-foreground">{money(candidate.amount,candidate.currency)} · {cadences[candidate.cadence]}</p>
        {candidate.billingNotice&&<MissingCharge notice={candidate.billingNotice}/>}
       </div>
       <div className="flex flex-wrap items-start gap-2">
        <Button variant="outline" size="sm" disabled={busy} onClick={()=>confirm(candidate)}>Revisar</Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={()=>saveRecurring({
         ...freshRecurring(candidate.nextDate),name:candidate.name.slice(0,120),amount:candidate.amount,currency:candidate.currency,
         cadence:candidate.cadence,merchantKey:candidate.merchantKey,active:false,cancelled:true,
        })}>Confirmar baja</Button>
       </div>
      </div>
      <ChargeEvidence charge={candidate}/>
     </div>)}
    </Panel>}
    <Panel title={`Posibles suscripciones · ${data.candidates.length}`}>
     {!data.candidates.length?<Empty>No hay nuevas propuestas con suficiente regularidad. Puedes añadir una aunque todavía no haya historial.</Empty>:data.candidates.map(c=><div key={c.merchantKey} className="border-b pb-5 last:border-0"><div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="font-medium">{c.name}</h4><p className="mt-1 text-sm text-muted-foreground">{money(c.amount,c.currency)} · {cadences[c.cadence]} · {c.count} cobros · Confianza {c.confidence.toLowerCase()}</p>{c.priceChange!==0&&<p className="mt-1 text-xs">Última variación: {money(c.priceChange,c.currency)}</p>}</div><div className="flex gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={()=>void save({...data.plan,dismissedMerchants:[...data.plan.dismissedMerchants,c.merchantKey]})}>Descartar</Button><Button size="sm" disabled={busy} onClick={()=>confirm(c)}>Revisar y confirmar</Button></div></div><ChargeEvidence charge={c}/></div>)}
     {data.plan.dismissedMerchants.length>0&&<Button variant="ghost" size="sm" disabled={busy} onClick={()=>void save({...data.plan,dismissedMerchants:[]})}>Volver a analizar propuestas descartadas ({data.plan.dismissedMerchants.length})</Button>}
    </Panel>
    {!!data.subscriptionCharges?.length&&<Panel title="Cargos sin una frecuencia clara">
     <p className="text-sm text-muted-foreground">Son cargos recientes clasificados como suscripciones. Revisa los cobros para decidir cuáles quieres seguir.</p>
     {data.subscriptionCharges.map(charge=><div key={charge.merchantKey} className="border-b pb-4 last:border-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
       <div><h4 className="font-medium">{charge.name}</h4><p className="mt-1 text-sm text-muted-foreground">
        Último cargo {money(charge.amount,charge.currency)} · {dateLabel(charge.lastDate)}
       </p></div>
       <Button size="sm" variant="outline" disabled={busy} onClick={()=>setModal({kind:'recurring',value:{
        ...freshRecurring(data.today),name:charge.name.slice(0,120),amount:charge.amount,currency:charge.currency,merchantKey:charge.merchantKey,
       }})}>Revisar</Button>
      </div>
      <ChargeEvidence charge={charge}/>
     </div>)}
    </Panel>}
   </>}
   {tab==='forecast'&&<>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Metric label="Liquidez tras apartar el crédito" value={money(data.liquidity.balance)} hint={`${money(data.liquidity.creditPending)} de tarjeta pendientes${data.liquidity.unknownCreditBalances?' · Faltan saldos por confirmar':''}`}/><Metric label="Reserva asignada" value={money(data.liquidity.reserve)}/><Metric label="Disponible tras próximos pagos" value={money(data.liquidity.available)}/><Metric label="Patrimonio neto registrado" value={money(data.liquidity.netWorth)} hint="Incluye bienes e inversiones; no es efectivo"/></div>
    <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Ver saldos y fechas de las cuentas</summary><ul className="mt-2 space-y-1">{data.liquidity.accounts.map((b,i)=><li key={i}>{b.name||"Cuenta"} · {b.balance===null?"Saldo no disponible":money(b.balance,b.currency)} · {dateLabel(b.updatedAt)}</li>)}</ul></details>
    <p className="text-xs text-muted-foreground">{data.liquidity.scope} Cartera: {money(data.liquidity.invested)} · Bienes: {money(data.liquidity.goods)} · Deudas: {money(data.liquidity.debt)}.</p>
    <Panel title="Tus supuestos"><form className="grid items-end gap-4 sm:grid-cols-3" onSubmit={e=>{e.preventDefault();void save({...data.plan,reserve:Number(reserve),variableMonthly:Number(variable)});}}><div className="space-y-2"><Label htmlFor="reserve">Dinero que quieres reservar · EUR</Label><Input id="reserve" type="number" required min="0" max="100000000" step="0.01" value={reserve} onChange={e=>setReserve(e.target.value)}/></div><div className="space-y-2"><Label htmlFor="variable">Otros gastos variables al mes · EUR</Label><Input id="variable" type="number" required min="0" max="100000000" step="0.01" value={variable} onChange={e=>setVariable(e.target.value)}/></div><Button disabled={busy} type="submit">Guardar supuestos</Button></form><p className="text-xs text-muted-foreground">Los gastos variables se reparten por día y deben excluir suscripciones, cuotas y gastos que ya hayas incluido como recurrentes.</p><div className="flex flex-wrap gap-5 text-sm"><label className="flex items-center gap-2"><input type="checkbox" disabled={busy} checked={data.plan.includeDebts} onChange={e=>void save({...data.plan,includeDebts:e.target.checked})}/>Incluir calendario de préstamos</label><label className="flex items-center gap-2"><input type="checkbox" disabled={busy} checked={data.plan.includeProperties} onChange={e=>void save({...data.plan,includeProperties:e.target.checked})}/>Incluir alquileres, gastos e hipotecas de pisos</label></div><p className="text-xs text-muted-foreground">Si has registrado una misma hipoteca en Deudas y Real Estate, incluye solo una fuente. Las cuotas vencidas están en Pendientes; la previsión empieza mañana.</p></Panel>
    <div className="grid gap-3 sm:grid-cols-3"><Metric label="Saldo previsto dentro de 90 días" value={money(data.forecast.endBalance)}/><Metric label="Saldo mínimo previsto" value={money(data.forecast.minimum)}/><Metric label="Primer día por debajo de tu reserva" value={data.forecast.firstBelowReserve?dateLabel(data.forecast.firstBelowReserve):'No previsto'}/></div>
    <p className="rounded-lg bg-muted/50 p-4 text-sm">{(!data.liquidity.accounts.length||data.liquidity.accounts.some(b=>b.currency==='EUR'&&b.balance===null))?'Faltan saldos bancarios: el punto de partida es incompleto. ':''}La previsión parte de bancos y fondo flexible, incluye las cuotas del préstamo y {data.forecast.assumptions.salarySource==='INFERRED_BANK_PAYMENTS'?'la nómina detectada en el banco':'los ingresos recurrentes confirmados'}. {data.forecast.assumptions.variableSource==='HISTORICAL_MEDIAN'?`Como no fijaste un presupuesto variable, usa la mediana reciente: ${money(data.forecast.assumptions.variableMonthly)} al mes. `:`Usa tu presupuesto variable de ${money(data.forecast.assumptions.variableMonthly)} al mes. `}No representa un saldo garantizado.</p>
    {data.salarySuggestion&&<Panel title="Fecha habitual de cobro detectada"><p className="text-sm font-medium">{data.salarySuggestion.name}</p>{data.salarySuggestion.nextDate?<><p className="text-sm">Alrededor del {data.salarySuggestion.day===31?'último día del mes':`día ${data.salarySuggestion.day}`} · Próximo cobro estimado: <strong>{dateLabel(data.salarySuggestion.nextDate)}</strong></p><p className="text-sm text-muted-foreground">{money(data.salarySuggestion.amount)} · Confianza {data.salarySuggestion.confidence.toLowerCase()}{data.salarySuggestion.range&&` · Margen observado: ${dateLabel(data.salarySuggestion.range.from)} — ${dateLabel(data.salarySuggestion.range.to)}`}</p></>:<p className="text-sm text-muted-foreground">Todavía no hay una fecha fiable.</p>}<p className="text-xs text-muted-foreground">{data.salarySuggestion.reason}</p><details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Ver cobros analizados</summary><ul className="mt-2 space-y-1">{data.salarySuggestion.evidence.map(e=><li key={e.id}>{dateLabel(e.date)} · {money(e.amount)}</li>)}</ul></details>{data.salarySuggestion.nextDate&&<Button variant="outline" disabled={busy||data.plan.recurring.some(r=>r.active&&r.kind==='INCOME')} onClick={()=>setModal({kind:'recurring',value:{...freshRecurring(data.salarySuggestion!.nextDate!),kind:'INCOME',name:`Nómina · ${data.salarySuggestion!.name}`.slice(0,120),amount:data.salarySuggestion!.amount,merchantKey:data.salarySuggestion!.merchantKey,salarySchedule:data.salarySuggestion!.schedule,notes:'Fecha estimada a partir de cobros bancarios; sin ajuste de festivos.'}})}>Usar nómina con fecha estimada</Button>}{data.plan.recurring.some(r=>r.active&&r.kind==='INCOME')&&<p className="text-xs text-muted-foreground">Ya tienes un ingreso activo. Revisa el existente para evitar duplicar la nómina.</p>}</Panel>}
    <Panel title="Ingresos y gastos recurrentes"><div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={()=>setModal({kind:'recurring',value:{...freshRecurring(data.today),kind:'INCOME'}})}>Añadir ingreso</Button><Button variant="outline" disabled={busy} onClick={()=>setModal({kind:'recurring',value:{...freshRecurring(data.today),kind:'EXPENSE'}})}>Añadir gasto</Button></div>{data.recurring.filter(r=>r.kind!=='SUBSCRIPTION').map(r=><div key={r.id} className="flex items-center justify-between gap-3 border-t pt-3 text-sm"><span>{r.name} · {money(r.amount,r.currency)} · {cadences[r.cadence]}{!r.active?' · Inactivo':''}</span><Button size="sm" variant="ghost" disabled={busy} onClick={()=>setModal({kind:'recurring',value:r})}>Editar</Button></div>)}</Panel>
    <Panel title="Calendario de caja · próximos 90 días"><div className="max-h-96 overflow-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b"><th className="py-2">Fecha</th><th className="text-right">Saldo previsto</th><th className="text-right">Tras reservar</th></tr></thead><tbody>{data.forecast.days.filter((_,i)=>i%7===0||i===89).map(d=><tr key={d.date} className="border-b"><td className="py-3">{dateLabel(d.date)}</td><td className="text-right tabular-nums">{money(d.balance)}</td><td className={`text-right tabular-nums ${d.available<0?'font-semibold text-destructive':''}`}>{money(d.available)}</td></tr>)}</tbody></table></div><details><summary className="cursor-pointer text-sm">Ver todos los cobros y pagos previstos ({data.forecast.events.length})</summary><div className="mt-3 max-h-80 space-y-2 overflow-auto">{data.forecast.events.map((e,i)=><div key={`${e.date}-${i}`} className="flex justify-between gap-3 text-xs"><span>{dateLabel(e.date)} · {e.name}</span><span className="shrink-0 tabular-nums">{money(e.amount)}</span></div>)}</div></details></Panel>
   </>}
   {tab==='properties'&&<><div className="flex items-center justify-between gap-3"><div><h3 className="font-medium">Lo que te deja cada piso · {month.slice(0,4)}</h3><p className="mt-1 text-sm text-muted-foreground">Proyección anual según tus contratos y gastos registrados.</p></div><Button asChild variant="outline"><Link to="/real-estate">Gestionar pisos<ArrowUpRight className="ml-2 h-4 w-4"/></Link></Button></div>{!data.properties.length?<Empty>Añade tu primer piso en Real Estate para comparar alquiler, gastos, hipoteca y rentabilidad.</Empty>:data.properties.map(p=><Panel key={p.id} title={p.name}><div className="grid gap-4 sm:grid-cols-3"><div><p className="text-xs text-muted-foreground">Alquiler previsto</p><p className="mt-1 font-semibold">{money(p.expectedRent)}</p></div><div><p className="text-xs text-muted-foreground">Beneficio antes de hipoteca</p><p className="mt-1 font-semibold">{money(p.operatingProfit)}</p></div><div><p className="text-xs text-muted-foreground">Caja después de hipoteca</p><p className="mt-1 font-semibold">{money(p.netCashFlow)}</p></div></div><p className="text-sm text-muted-foreground">Gastos: {money(p.operatingExpenses)} · Cuotas: {money(p.debtService)} · {p.monthsWithoutRent} meses sin renta prevista.</p><p className="text-sm">Bruta: {p.grossYield===null?'No calculable':`${p.grossYield}%`} · Neta: {p.netYield===null?'No calculable':`${p.netYield}%`} · Sobre capital aportado: {p.cashOnCash===null?'No calculable':`${p.cashOnCash}%`}</p><p className="text-xs text-muted-foreground">Con inversión inicial de 0 €, la rentabilidad porcentual no se divide entre cero. Estos resultados no descuentan IRPF.</p></Panel>)}</>}
   {tab==='pending'&&<><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-medium">Datos por revisar</h3><p className="mt-1 text-sm text-muted-foreground">Marcar como revisado conserva los datos originales.</p></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showReviewed} onChange={e=>setShowReviewed(e.target.checked)}/>Mostrar revisados</label></div>{!data.issues.filter(i=>showReviewed||!i.acknowledged).length?<Empty>No hay avisos pendientes en las comprobaciones disponibles.</Empty>:data.issues.filter(i=>showReviewed||!i.acknowledged).map(i=><div key={i.id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border p-5"><div className="max-w-2xl"><h4 className="text-sm font-medium">{i.title}</h4><p className="mt-1 text-xs text-muted-foreground">{i.detail}</p></div><div className="flex gap-2"><Button variant="ghost" size="sm" asChild><Link to={i.href}>Ver datos</Link></Button><Button variant="outline" size="sm" disabled={busy} onClick={()=>void save({...data.plan,acknowledgedIssues:i.acknowledged?data.plan.acknowledgedIssues.filter(id=>id!==i.id):[...data.plan.acknowledgedIssues,i.id]})}>{i.acknowledged?'Volver a revisar':'Marcar revisado'}</Button></div></div>)}</>}
   {tab==='closing'&&<><Panel title={`Revisión de ${month}`}><div className="grid gap-4 sm:grid-cols-3"><Metric label="Entradas bancarias" value={money(a.income)}/><Metric label="Gastos" value={money(a.spent)}/><Metric label="Saldo del mes" value={money(a.saved)}/></div><p className="text-sm text-muted-foreground">Revisa movimientos y clasificaciones antes de cerrar. Se guardará una copia del resumen y se avisará si cambia después. El patrimonio y la deuda se guardan a fecha de revisión, no como saldo histórico de fin de mes.</p><Button disabled={busy||month>=data.today.slice(0,7)} onClick={()=>void closeMonth()}>{data.closings.some(c=>c.month===month)?'Actualizar revisión del mes':'Marcar mes como revisado'}</Button>{month>=data.today.slice(0,7)&&<p className="text-xs text-muted-foreground">Podrás cerrarlo cuando termine el mes.</p>}</Panel>{data.closings.map(c=><Panel key={c.month} title={`${c.month} · ${c.changed?'Ha cambiado desde la revisión':'Revisado'}`}><p className="text-sm">Entradas {money(c.snapshot.analysis.income)} · Gastos {money(c.snapshot.analysis.spent)} · Saldo {money(c.snapshot.analysis.saved)}</p><p className="text-xs text-muted-foreground">Revisado el {dateLabel(c.reviewedAt)}. Patrimonio registrado entonces: {money(c.snapshot.netWorthAtReview)} · Deuda: {money(c.snapshot.debtAtReview)}.</p><Button variant="outline" size="sm" onClick={()=>setMonth(c.month)}>Ver este mes</Button></Panel>)}</>}
  </>:!error&&<Empty>No hay datos disponibles.</Empty>}
  <Dialog open={Boolean(modal)} onOpenChange={open=>{if(!open&&!busy)setModal(null);}}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>{modal?.kind==='transaction'?'Revisar movimiento':'Recurrencia prevista'}</DialogTitle><DialogDescription>{modal?.kind==='transaction'?'Ajusta cómo se cuenta en tu análisis.':'Comprueba el importe, las fechas y la frecuencia.'}</DialogDescription></DialogHeader>{error&&modal&&<p role="alert" className="text-sm text-destructive">{error}</p>}{modal?.kind==='recurring'&&<RecurringForm initial={modal.value} onSave={saveRecurring} busy={busy}/>} {modal?.kind==='transaction'&&data&&<TransactionForm row={modal.value} override={data.plan.transactionOverrides[modal.value.id]} busy={busy} onSave={value=>void save({...data.plan,transactionOverrides:{...data.plan.transactionOverrides,[modal.value.id]:value}})}/>}</DialogContent></Dialog>
 </div>;
}
