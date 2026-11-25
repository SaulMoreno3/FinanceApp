import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { DebtOption, Goal, GoalSettings } from './goals.types';
import { euro, prettyDay } from './goals.types';

const selectClasses = 'h-10 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring';

function defaultSettings(today:string):GoalSettings {
    return {
        title:'', target:{type:'SAVINGS',amount:0,date:today}, salaryBase:null,salaryDay:28,pluxeeMonthly:null,
        includeMonetaryFund:false,estimateBizum:false,stoppedMerchants:[],coveredExpenses:[],coveredReceipts:[],
        oneOffExpenses:[],expectedReceipt:null,reserve:0,
    };
}

export function GoalForm({goal,debts,today,onClose,onSave}:{
    goal:Goal|null;debts:DebtOption[];today:string;onClose:()=>void;onSave:(settings:GoalSettings)=>Promise<void>;
}) {
    const [settings,setSettings]=useState<GoalSettings>(goal?.settings??defaultSettings(today));
    const [stopped,setStopped]=useState(settings.stoppedMerchants.join(', '));
    const [error,setError]=useState('');
    const [busy,setBusy]=useState(false);
    const change=<K extends keyof GoalSettings>(key:K,value:GoalSettings[K]) => setSettings(previous => ({...previous,[key]:value}));
    const target=settings.target;
    const debt=target.type==='DEBT'?debts.find(item=>item.id===target.debtId):undefined;
    const scheduled=target.type==='DEBT'?debt?.schedule.find(item=>item.installment===target.installment):undefined;
    const chooseDebt=(id:string)=>{
        const selected=debts.find(item=>item.id===id);
        if (!selected) return;
        const installment=selected.schedule.find(row=>row.installment>selected.paidPayments)?.installment??selected.schedule[0].installment;
        change('target',{type:'DEBT',debtId:id,installment});
    };
    const submit=async(event:FormEvent)=>{
        event.preventDefault();
        setBusy(true);
        setError('');
        try { await onSave({...settings,stoppedMerchants:stopped.split(',').map(item=>item.trim()).filter(Boolean)}); }
        catch (issue) { setError(issue instanceof Error?issue.message:'No se pudo guardar.'); }
        finally { setBusy(false); }
    };
    return <Dialog open onOpenChange={open=>{if (!open&&!busy) onClose();}}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
                <DialogTitle>{goal?'Editar objetivo':'Nuevo objetivo'}</DialogTitle>
                <DialogDescription>Define la meta y los supuestos de tu previsión mensual.</DialogDescription>
            </DialogHeader>
            <form onSubmit={submit} className="space-y-5">
                <div className="space-y-2">
                    <Label htmlFor="goal-title">Nombre</Label>
                    <Input id="goal-title" value={settings.title} maxLength={100} required onChange={event=>change('title',event.target.value)}/>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                        <Label htmlFor="goal-type">Tipo de objetivo</Label>
                        <select id="goal-type" className={selectClasses} value={target.type} onChange={event=>{if(event.target.value==='DEBT')chooseDebt(debts[0].id);else change('target',{type:'SAVINGS',amount:0,date:today});}}>
                            <option value="SAVINGS">Reunir un importe</option>
                            <option value="DEBT" disabled={!debts.length}>Liquidar un préstamo tras una cuota</option>
                        </select>
                    </div>
                    {target.type==='SAVINGS'?<>
                        <div className="space-y-2"><Label htmlFor="goal-amount">Importe objetivo (€)</Label><Input id="goal-amount" type="number" min=".01" step=".01" required value={target.amount||''} onChange={event=>change('target',{...target,amount:Number(event.target.value)})}/></div>
                        <div className="space-y-2"><Label htmlFor="goal-date">Fecha objetivo</Label><Input id="goal-date" type="date" required value={target.date} onChange={event=>change('target',{...target,date:event.target.value})}/></div>
                    </>:<>
                        <div className="space-y-2"><Label htmlFor="goal-debt">Préstamo</Label><select id="goal-debt" className={selectClasses} value={target.debtId} onChange={event=>chooseDebt(event.target.value)}>{!debt&&<option value={target.debtId}>Préstamo no disponible</option>}{debts.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
                        <div className="space-y-2"><Label htmlFor="goal-installment">Después de la cuota</Label><select id="goal-installment" className={selectClasses} value={target.installment} onChange={event=>change('target',{...target,installment:Number(event.target.value)})}>{debt?.schedule.map(row=><option value={row.installment} key={row.installment}>Cuota {row.installment} · {prettyDay(row.date)}</option>)}</select></div>
                        {scheduled&&<p className="self-end pb-2 text-sm text-muted-foreground">Capital pendiente previsto: {euro(scheduled.balance)}.</p>}
                    </>}
                </div>
                <div className="grid gap-4 border-t pt-4 sm:grid-cols-2">
                    <div className="space-y-2"><Label htmlFor="goal-salary">Nómina base antes de Pluxee (€)</Label><Input id="goal-salary" type="number" min="0" step=".01" placeholder="Detectar nómina neta" value={settings.salaryBase??''} onChange={event=>change('salaryBase',event.target.value===''?null:Number(event.target.value))}/></div>
                    <div className="space-y-2"><Label htmlFor="goal-payday">Día de cobro estimado</Label><Input id="goal-payday" type="number" min="1" max="31" step="1" required value={settings.salaryDay} onChange={event=>change('salaryDay',Number(event.target.value))}/></div>
                    <div className="space-y-2"><Label htmlFor="goal-pluxee">Deducción mensual de Pluxee (€)</Label><Input id="goal-pluxee" type="number" min="0" step=".01" placeholder="Estimar con los movimientos" value={settings.pluxeeMonthly??''} onChange={event=>change('pluxeeMonthly',event.target.value===''?null:Number(event.target.value))}/></div>
                    <div className="space-y-2"><Label htmlFor="goal-reserve">Colchón adicional para conservar (€)</Label><Input id="goal-reserve" type="number" min="0" step=".01" required value={settings.reserve} onChange={event=>change('reserve',Number(event.target.value))}/></div>
                </div>
                <div className="space-y-2">
                    <Label htmlFor="goal-stopped">Gastos que ya no se repiten</Label>
                    <Input id="goal-stopped" value={stopped} onChange={event=>setStopped(event.target.value)} placeholder="Comercios o conceptos, separados por comas"/>
                </div>
                <div className="grid gap-3 text-sm">
                    <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={settings.includeMonetaryFund} onChange={event=>change('includeMonetaryFund',event.target.checked)}/> Contar el fondo monetario de Revolut como disponible</label>
                    <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={settings.estimateBizum} onChange={event=>change('estimateBizum',event.target.checked)}/> Estimar reembolsos de Bizum a partir del concepto</label>
                    <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={!!settings.expectedReceipt} onChange={event=>change('expectedReceipt',event.target.checked?{title:'',date:today,amount:0,received:false}:null)}/> Añadir un cobro puntual previsto</label>
                </div>
                {settings.expectedReceipt&&<div className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
                    <div className="space-y-2 sm:col-span-2"><Label htmlFor="goal-extra-title">Concepto</Label><Input id="goal-extra-title" required maxLength={80} value={settings.expectedReceipt.title} onChange={event=>change('expectedReceipt',{...settings.expectedReceipt!,title:event.target.value})}/></div>
                    <div className="space-y-2"><Label htmlFor="goal-extra-amount">Importe previsto (€)</Label><Input id="goal-extra-amount" type="number" min=".01" step=".01" required value={settings.expectedReceipt.amount||''} onChange={event=>change('expectedReceipt',{...settings.expectedReceipt!,amount:Number(event.target.value)})}/></div>
                    <div className="space-y-2"><Label htmlFor="goal-extra-date">Fecha estimada</Label><Input id="goal-extra-date" type="date" required value={settings.expectedReceipt.date} onChange={event=>change('expectedReceipt',{...settings.expectedReceipt!,date:event.target.value})}/></div>
                    <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" className="mt-1" checked={settings.expectedReceipt.received} onChange={event=>change('expectedReceipt',{...settings.expectedReceipt!,received:event.target.checked})}/> El cobro ya está incluido en el saldo bancario</label>
                </div>}
                {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
                    <Button type="submit" disabled={busy}>{busy?'Guardando…':'Guardar objetivo'}</Button>
                </DialogFooter>
            </form>
        </DialogContent>
    </Dialog>;
}
