import { useEffect, useState, type FormEvent } from 'react';
import { ArrowDownRight, ArrowUpRight, CalendarDays, CheckCircle2, CircleDollarSign, Pencil, Plus, Target, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { fetchAPI, postAPI } from '@/lib/api';
import { GoalForm } from './GoalForm';
import { euro, prettyDay, prettyMonth, type Goal, type GoalsData, type GoalSettings } from './goals.types';

function Headline({label,value,caption,emphasis=false}:{label:string;value:string;caption?:string;emphasis?:boolean}) {
    return <div className={'min-w-0 rounded-xl border p-4 sm:p-5 '+(emphasis?'border-sky-500/30 bg-sky-500/10':'bg-background/60')}>
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <p className="mt-2 break-words text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">{value}</p>
        {caption&&<p className="mt-1 text-xs leading-5 text-muted-foreground">{caption}</p>}
    </div>;
}

function GoalDetail({goal,today,onEdit,onComplete}:{goal:Goal;today:string;onEdit:()=>void;onComplete:()=>void}) {
    const {target,projection,settings}=goal;
    if (!target||!projection) return <Card><CardContent className="flex flex-wrap items-center justify-between gap-3 p-5">
        <p>La cuota de este objetivo no figura en el cuadro actual del préstamo.</p><Button variant="outline" onClick={onEdit}>Editar objetivo</Button>
    </CardContent></Card>;
    const progress=target.amount===0?100:Math.max(0,Math.min(100,projection.current/(target.amount+settings.reserve)*100));
    const {assumptions,scope}=projection;
    const last=projection.forecast.at(-1);
    const past=target.date<today;
    return <div className="space-y-6">
        <section className="overflow-hidden rounded-2xl border bg-linear-to-br from-sky-500/10 via-card to-card p-5 shadow-sm sm:p-7" aria-labelledby="goal-heading">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <div className="mb-3 grid size-11 place-items-center rounded-xl bg-sky-500/15 text-sky-700 dark:text-sky-300"><Target aria-hidden="true" className="size-5"/></div>
                    <h2 id="goal-heading" className="text-2xl font-semibold tracking-tight sm:text-3xl">{settings.title}</h2>
                    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground"><CalendarDays aria-hidden="true" className="size-4"/>{prettyDay(target.date)} · {target.description}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" onClick={onEdit}><Pencil aria-hidden="true" className="size-4"/> Editar</Button>
                    <Button variant="outline" onClick={onComplete}><CheckCircle2 aria-hidden="true" className="size-4"/> Marcar cumplido</Button>
                </div>
            </div>
            <div className="my-6 space-y-2">
                <div className="flex justify-between gap-3 text-sm"><span>Progreso con la liquidez actual</span><span className="font-semibold tabular-nums">{Math.round(progress)} %</span></div>
                <div role="progressbar" aria-label="Progreso con la liquidez actual" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} className="h-2.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-sky-600 dark:bg-sky-400" style={{width:progress+'%'}}/>
                </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Headline label={settings.target.type==='DEBT'?'Capital por liquidar':'Importe objetivo'} value={euro(target.amount)} caption={settings.target.type==='DEBT'?'Después de la cuota. Comisión de cancelación pendiente de confirmar.':undefined}/>
                <Headline label="Liquidez actual" value={euro(projection.current)} caption={settings.includeMonetaryFund?'Incluye el fondo monetario de Revolut.':'Bancos y provisiones de tarjeta.'}/>
                <Headline label={past?'Liquidez de referencia':'Saldo previsto al objetivo'} value={euro(projection.deadline)} caption={last?'Después de los pagos previstos hasta esa fecha.':'Previsión desde el saldo disponible.'}/>
                <Headline label={past?'Falta con el saldo actual':'Falta prevista'} value={euro(projection.gapAtDeadline)} caption={settings.reserve>0?'Incluye '+euro(settings.reserve)+' de colchón.':undefined} emphasis/>
            </div>
            {(scope.cashEstimated||scope.needsSync)&&<div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm leading-6">
                Estimación con los datos registrados{scope.bankAsOf?' · banco actualizado el '+prettyDay(scope.bankAsOf):''}{scope.latestMovement?' · últimos movimientos analizados hasta '+prettyDay(scope.latestMovement):''}.
                {scope.needsSync&&<> <Link to="/banking" className="font-medium underline underline-offset-4">Revisar sincronización bancaria</Link>.</>}
            </div>}
        </section>

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
            <div className="min-w-0 space-y-6">
                <Card>
                    <CardHeader><CardTitle className="text-lg">Previsión mes a mes</CardTitle></CardHeader>
                    <CardContent>
                        {projection.forecast.length===0?<p className="text-sm text-muted-foreground">La fecha objetivo ya ha llegado. Puedes actualizarla desde Editar.</p>:<>
                            <p className="mb-4 text-sm text-muted-foreground">El primer mes recoge el periodo que falta desde hoy. La última fila termina en la fecha objetivo.</p>
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[570px] text-sm">
                                    <thead><tr className="border-b text-left text-xs text-muted-foreground">
                                        {['Hasta','Nómina neta','Ahorro del tramo','Saldo','Falta'].map(label=><th key={label} className={'py-3 pr-3 font-medium '+(label==='Hasta'?'':'text-right')}>{label}</th>)}
                                    </tr></thead>
                                    <tbody>
                                        {projection.forecast.map((row,index)=><tr key={row.month} className={'border-b last:border-0 '+(index===projection.forecast.length-1?'bg-sky-500/8 font-semibold':'')}>
                                            <td className="whitespace-nowrap py-3 pl-1 pr-3">{prettyDay(row.date)}</td>
                                            <td className="py-3 pr-3 text-right tabular-nums">{euro(row.salary)}{row.pluxee>0&&<span className="block whitespace-nowrap text-xs font-normal text-muted-foreground">Pluxee −{euro(row.pluxee)}</span>}</td>
                                            <td className="whitespace-nowrap py-3 pr-3 text-right tabular-nums">{euro(row.saved)}{row.otherIncome>0&&<span className="block text-xs font-normal text-muted-foreground">Incluye {euro(row.otherIncome)} extra</span>}</td>
                                            <td className="whitespace-nowrap py-3 pr-3 text-right tabular-nums">{euro(row.available)}</td>
                                            <td className="whitespace-nowrap py-3 pr-3 text-right font-semibold tabular-nums">{euro(row.gap)}</td>
                                        </tr>)}
                                    </tbody>
                                </table>
                            </div>
                        </>}
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader><CardTitle className="text-lg">Ahorro registrado</CardTitle></CardHeader>
                    <CardContent>
                        <p className="mb-3 text-sm text-muted-foreground">Nómina y otros ingresos identificados menos gasto propio, cuotas y salidas puntuales. El gasto propio descuenta los reembolsos aplicados.</p>
                        {projection.history.length===0?<p className="text-sm text-muted-foreground">Todavía no hay movimientos para calcular el histórico.</p>:
                            <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-sm">
                                <thead><tr className="border-b text-xs text-muted-foreground">{['Mes','Nómina neta','Gasto propio','Cuotas','Puntuales','Ahorro'].map(label=><th key={label} className={'py-3 pr-3 font-medium '+(label==='Mes'?'text-left':'text-right')}>{label}</th>)}</tr></thead>
                                <tbody>{[...projection.history].reverse().map(row=><tr key={row.month} className="border-b last:border-0">
                                    <td className="whitespace-nowrap py-3 pr-3 capitalize">{prettyMonth(row.month)}{row.month===today.slice(0,7)&&<span className="block text-xs normal-case text-muted-foreground">Mes en curso</span>}</td>
                                    <td className="py-3 pr-3 text-right tabular-nums">{euro(row.salary)}</td>
                                    <td className="py-3 pr-3 text-right tabular-nums">{euro(row.spending)}{row.bizum+row.covered>0&&<span className="block whitespace-nowrap text-xs text-muted-foreground">−{euro(row.bizum+row.covered)} reemb.</span>}</td>
                                    <td className="py-3 pr-3 text-right tabular-nums">{euro(row.debts)}</td>
                                    <td className="py-3 pr-3 text-right tabular-nums">{euro(row.oneOff)}</td>
                                    <td className="py-3 pr-3 text-right font-semibold tabular-nums">{euro(row.saved)}</td>
                                </tr>)}</tbody>
                            </table></div>}
                    </CardContent>
                </Card>
            </div>

            <aside className="space-y-6">
                <Card>
                    <CardHeader><CardTitle className="flex items-center gap-2 text-lg"><Wallet aria-hidden="true" className="size-4"/> Base del cálculo</CardTitle></CardHeader>
                    <CardContent className="space-y-4 text-sm">
                        <dl className="space-y-2">
                            <div><dt className="text-muted-foreground">{settings.salaryBase===null?'Nómina neta detectada':'Nómina antes de Pluxee'}</dt><dd className="font-semibold">{euro(assumptions.salaryBase)}</dd></div>
                            {settings.salaryBase!==null&&<div><dt className="text-muted-foreground">Pluxee mensual estimado</dt><dd className="font-semibold">{euro(assumptions.pluxeeMonthly)}</dd></div>}
                            <div><dt className="text-muted-foreground">Gasto habitual estimado</dt><dd className="font-semibold">{euro(assumptions.spendingMonthly)} al mes</dd></div>
                        </dl>
                        {assumptions.pluxeeObservedMonths<2&&settings.salaryBase!==null&&settings.pluxeeMonthly===null&&<p className="text-xs leading-5 text-muted-foreground">Historial de Pluxee limitado. Puedes ajustar la deducción cuando tengas la próxima nómina.</p>}
                        {assumptions.expectedReceipt&&<p className="rounded-lg bg-muted/60 p-3 leading-5">
                            {assumptions.expectedReceipt.title} · {euro(assumptions.expectedReceipt.amount)}.
                            {' '}{assumptions.expectedReceipt.received?'Marcado como incluido en el saldo.':assumptions.expectedReceipt.included?'Incluido como cobro previsto para '+prettyDay(assumptions.expectedReceipt.date)+'.':'Fecha fuera del tramo previsto. Revisa si se cobró o hay que actualizar la fecha.'}
                        </p>}
                        <details className="text-xs leading-5 text-muted-foreground">
                            <summary className="cursor-pointer font-medium text-foreground">Datos y ajustes aplicados</summary>
                            {assumptions.baselineMonths.map(row=><p key={row.month} className="mt-2 first-letter:uppercase">{prettyMonth(row.month)} · {euro(row.amount)}</p>)}
                            {settings.stoppedMerchants.length>0&&<p className="mt-2">Gastos que dejan de repetirse: {settings.stoppedMerchants.join(', ')}.</p>}
                            {scope.pendingDebtToday>0&&<p className="mt-2">Cuotas vencidas o del día aún pendientes: {euro(scope.pendingDebtToday)} reservados en el saldo inicial.</p>}
                            {settings.estimateBizum&&<p className="mt-2">Los Bizum con un concepto compatible se compensan solo hasta el gasto de esa categoría en el mes. Los demás ingresos quedan fuera de esta estimación.</p>}
                            {projection.adjustments.map(row=><p key={row.id} className="mt-2">{prettyDay(row.date)} · {row.name}: {euro(row.amount)} ({row.reason.toLowerCase()})</p>)}
                        </details>
                    </CardContent>
                </Card>
                {projection.recommendations.length>0&&<Card>
                    <CardHeader><CardTitle className="flex items-center gap-2 text-lg"><ArrowDownRight aria-hidden="true" className="size-4"/> Dónde puedes ajustar</CardTitle></CardHeader>
                    <CardContent className="space-y-4">
                        {projection.recommendations.map(item=><div className="border-b pb-3 last:border-0 last:pb-0" key={item.category}>
                            <p className="text-sm font-medium">{item.category} · {euro(item.typical)} al mes</p>
                            <p className="mt-1 text-sm text-muted-foreground">Un recorte del 15 % aportaría unos <strong className="font-semibold text-foreground">{euro(item.reduction)} al mes</strong>.</p>
                        </div>)}
                    </CardContent>
                </Card>}
            </aside>
        </div>
    </div>;
}

function CompleteGoal({goal,onClose,onDone}:{goal:Goal;onClose:()=>void;onDone:(amount:number)=>Promise<void>}) {
    const [amount,setAmount]=useState(goal.target?.amount??0);
    const [error,setError]=useState('');
    const [busy,setBusy]=useState(false);
    const submit=async(event:FormEvent)=>{
        event.preventDefault();
        setBusy(true);
        setError('');
        try { await onDone(amount); }
        catch (issue) { setError(issue instanceof Error?issue.message:'No se pudo completar.'); }
        finally { setBusy(false); }
    };
    return <Dialog open onOpenChange={open=>{if(!open&&!busy)onClose();}}>
        <DialogContent>
            <DialogHeader><DialogTitle>Marcar objetivo cumplido</DialogTitle><DialogDescription>Registra el importe alcanzado o liquidado para guardar el objetivo en el historial.</DialogDescription></DialogHeader>
            <form className="space-y-4" onSubmit={submit}>
                <div className="space-y-2"><Label htmlFor="goal-completed-amount">Importe final (€)</Label><Input id="goal-completed-amount" type="number" min={goal.target?.amount??0} step=".01" required value={amount} onChange={event=>setAmount(Number(event.target.value))}/></div>
                {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
                <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button><Button disabled={busy} type="submit">{busy?'Guardando…':'Guardar como cumplido'}</Button></DialogFooter>
            </form>
        </DialogContent>
    </Dialog>;
}

export default function GoalsPage() {
    const [data,setData]=useState<GoalsData|null>(null);
    const [error,setError]=useState('');
    const [selected,setSelected]=useState<string|null>(null);
    const [editor,setEditor]=useState<Goal|null|undefined>(undefined);
    const [completed,setCompleted]=useState<Goal|null>(null);
    const refresh=async()=>setData(await fetchAPI<GoalsData>('/goals'));
    useEffect(()=>{
        let cancelled=false;
        void fetchAPI<GoalsData>('/goals').then(result=>{if(!cancelled)setData(result);}).catch(issue=>{if(!cancelled)setError(issue.message);});
        return ()=>{cancelled=true;};
    },[]);
    const active=data?.goals.filter(goal=>!goal.completedAt)??[];
    const history=data?.goals.filter(goal=>goal.completedAt)??[];
    const goal=active.find(item=>item.id===selected)??active[0];
    const save=async(settings:GoalSettings)=>{
        const result=editor ? await fetchAPI<{id:string}>('/goals/'+editor.id,{method:'PUT',body:JSON.stringify({version:editor.version,goal:settings})}) : await postAPI<{id:string}>('/goals',settings);
        setSelected(result.id);
        setEditor(undefined);
        await refresh().catch(issue=>setError(issue.message));
    };
    return <div className="space-y-6 p-4 sm:p-7 lg:p-8">
        <header className="flex flex-wrap items-center justify-between gap-4">
            <div><h1 className="text-3xl font-semibold tracking-tight">Goals</h1><p className="mt-1 text-sm text-muted-foreground">Objetivos de ahorro y amortización.</p></div>
            <Button disabled={!data} onClick={()=>setEditor(null)}><Plus aria-hidden="true" className="size-4"/> Nuevo objetivo</Button>
        </header>
        {error&&<div role="alert" className="rounded-lg border border-destructive/30 p-4 text-sm text-destructive">{error} <Button variant="link" onClick={()=>{setError('');void refresh().catch(issue=>setError(issue.message));}}>Reintentar</Button></div>}
        {!data&&!error&&<p role="status" className="text-sm text-muted-foreground">Cargando objetivos…</p>}
        {active.length>1&&<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {active.map(item=><button key={item.id} type="button" aria-pressed={goal?.id===item.id} onClick={()=>setSelected(item.id)} className="rounded-xl border bg-card p-4 text-left shadow-sm aria-pressed:border-sky-500/70 aria-pressed:bg-sky-500/8">
                <span className="flex items-center gap-2 font-medium"><Target aria-hidden="true" className="size-4 shrink-0"/>{item.settings.title}</span>
                {item.target&&<span className="mt-2 block text-xs text-muted-foreground">{prettyDay(item.target.date)} · {euro(item.target.amount)}</span>}
                {item.projection&&<span className="mt-2 block text-sm font-medium">Faltan {euro(item.projection.gapAtDeadline)}</span>}
            </button>)}
        </div>}
        {active.length>1&&<p className="text-xs text-muted-foreground">Cada objetivo proyecta la misma liquidez personal de forma independiente.</p>}
        {goal&&data&&<GoalDetail goal={goal} today={data.today} onEdit={()=>setEditor(goal)} onComplete={()=>setCompleted(goal)}/>}
        {data&&!active.length&&<Card><CardContent className="flex flex-col items-start gap-3 p-6"><CircleDollarSign aria-hidden="true" className="size-7 text-muted-foreground"/><p className="text-lg font-semibold">Sin objetivos activos</p><Button variant="outline" onClick={()=>setEditor(null)}>Crear objetivo</Button></CardContent></Card>}
        {history.length>0&&<section className="space-y-3">
            <h2 className="text-lg font-semibold">Objetivos cumplidos</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{history.map(item=><Card key={item.id}><CardContent className="space-y-2 p-4">
                <p className="flex items-center gap-2 font-medium"><CheckCircle2 aria-hidden="true" className="size-4 text-emerald-600"/>{item.settings.title}</p>
                <p className="text-sm text-muted-foreground">{prettyDay(item.completedAt!)}{item.completion&&' · '+euro(item.completion.amount)}</p>
            </CardContent></Card>)}</div>
        </section>}
        {editor!==undefined&&data&&<GoalForm key={editor?.id??'new'} goal={editor} debts={data.debts} today={data.today} onClose={()=>setEditor(undefined)} onSave={save}/>}
        {completed&&<CompleteGoal goal={completed} onClose={()=>setCompleted(null)} onDone={async amount=>{
            await postAPI('/goals/'+completed.id+'/complete',{version:completed.version,amount});
            setCompleted(null);
            await refresh().catch(issue=>setError(issue.message));
        }}/>}
        {goal?.settings.target.type==='DEBT'&&<Link className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground" to={'/debts/'+goal.settings.target.debtId}>Ver el cuadro del préstamo <ArrowUpRight aria-hidden="true" className="size-4"/></Link>}
    </div>;
}
