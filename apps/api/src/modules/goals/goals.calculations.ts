import { cents, money, normalizeMerchant, isCardRepayment } from '../expenses/expenses.calculations';
import { plusDays } from '../planning/planning.calculations';
import { salaryPaymentDate, type SalarySchedule } from '../planning/salary-detection';
import type { GoalSettings } from './goals.schema';

export type GoalMovement = {
    id: string;
    date: string;
    amount: number;
    merchantName?: string | null;
    description?: string | null;
    merchantKey?: string;
    displayCategory: string;
    kind: string;
    funding?: string;
};
export type GoalTarget = {date: string; amount: number; description: string};
export type GoalEvent = {date: string; amount: number; kind: 'DEBT' | 'RECURRING'};
export type GoalBankMeta = {comment: string | null};
type Amounts = {salary: number; pluxee: number; spending: number; bizum: number; covered: number; otherIncome: number; debts: number; oneOff: number};

const empty = (): Amounts => ({salary:0, pluxee:0, spending:0, bizum:0, covered:0, otherIncome:0, debts:0, oneOff:0});
const median = (values: number[]) => {
    const sorted = [...values].sort((a,b) => a-b);
    const middle = Math.floor(sorted.length/2);
    return sorted.length ? Math.round((sorted[middle] + sorted[Math.floor((sorted.length-1)/2)])/2) : 0;
};
export const shiftMonth = (month: string, offset: number) => {
    const date = new Date(month + '-01T12:00:00Z');
    date.setUTCMonth(date.getUTCMonth() + offset);
    return date.toISOString().slice(0,7);
};
const daysInMonth = (month: string) => Number(plusDays(shiftMonth(month,1) + '-01',-1).slice(8));
const label = (row: GoalMovement) => row.merchantName || row.description || '';
const convert = (amounts: Amounts) => ({
    salary: amounts.salary / 100, pluxee: amounts.pluxee / 100, spending: amounts.spending / 100,
    bizum: amounts.bizum / 100, covered: amounts.covered / 100, otherIncome: amounts.otherIncome / 100,
    debts: amounts.debts / 100, oneOff: amounts.oneOff / 100,
    saved: (amounts.salary + amounts.otherIncome - amounts.spending - amounts.debts - amounts.oneOff) / 100,
});
const reimbursedCategory = (comment: string) => {
    const normalized = normalizeMerchant(comment);
    if (/\b(cena|cenita|comida|desayuno|almuerzo|burger|sushi|shushi|japo|tako|taco|bravas|birolla|pizza|pizzas|cervezas|mojito)\b/.test(normalized)) return 'Restaurantes';
    if (/\b(bolos|bolerilla|bolitos|futbol|cine)\b/.test(normalized)) return 'Ocio';
    if (/\b(gasofa|gasolina|repostaje)\b/.test(normalized)) return 'Gasolineras';
    return null;
};

export function calculateGoal(input: {
    settings: GoalSettings; target: GoalTarget; today: string; openingCash: number; rows: GoalMovement[];
    meta: ReadonlyMap<string, GoalBankMeta>; salaryIds: ReadonlySet<string>; otherIncomeIds: ReadonlySet<string>;
    debtIds: ReadonlySet<string>; recurringKeys: ReadonlySet<string>; events: GoalEvent[];
    inferredSalary: {amount: number; schedule: SalarySchedule} | null;
}) {
    const {settings, target, today} = input;
    const currentMonth = today.slice(0,7);
    const months = new Map(Array.from({length:6}, (_,i) => [shiftMonth(currentMonth,i-5), {
        actual: empty(), baseline: new Map<string,number>(), spend: new Map<string,number>(),
        credits: new Map<string,number>(), activity:false, pluxeeRecorded:false,
    }]));
    const covered = new Set(settings.coveredExpenses);
    const coveredReceipts = new Set(settings.coveredReceipts);
    const excluded = new Set(settings.oneOffExpenses);
    const stopped = new Set(settings.stoppedMerchants.map(normalizeMerchant));
    const stoppedPrefixes = [...stopped];

    for (const row of input.rows) {
        const month = months.get(row.date.slice(0,7));
        if (!month || row.date > today || isCardRepayment(row.description || '')) continue;
        const signed = cents(row.amount);
        if (row.kind === 'INCOME') {
            if (input.salaryIds.has(row.id)) month.actual.salary += signed;
            else if (input.otherIncomeIds.has(row.id) && !coveredReceipts.has(row.id)) month.actual.otherIncome += signed;
            else if (settings.estimateBizum && !coveredReceipts.has(row.id) && /\bbizum\b/i.test(label(row))) {
                const category = reimbursedCategory(input.meta.get(row.id)?.comment ?? '');
                if (category) month.credits.set(category,(month.credits.get(category) ?? 0)+signed);
            }
            continue;
        }
        if (row.kind !== 'EXPENSE') continue;
        if (row.funding === 'FLEXIBLE') {
            month.actual.pluxee -= signed;
            month.pluxeeRecorded = true;
            continue;
        }

        month.activity = true;
        if (covered.has(row.id)) {
            month.actual.covered -= signed;
            continue;
        }
        if (excluded.has(row.id) || row.displayCategory === 'Inversión') {
            month.actual.oneOff -= signed;
            continue;
        }
        if (input.debtIds.has(row.id)) {
            month.actual.debts -= signed;
            continue;
        }
        const category = row.displayCategory;
        month.spend.set(category,(month.spend.get(category) ?? 0)-signed);
        const comment = normalizeMerchant(input.meta.get(row.id)?.comment ?? '');
        const cancelled = stopped.has(normalizeMerchant(label(row))) ||
            stoppedPrefixes.some(term => comment === term || comment.startsWith(term+' '));
        if (!cancelled && !input.recurringKeys.has(row.merchantKey ?? '')) month.baseline.set(category,(month.baseline.get(category) ?? 0)-signed);
    }

    for (const month of months.values()) {
        for (const [category, credit] of month.credits) {
            const matched = Math.max(0,Math.min(month.spend.get(category) ?? 0,credit));
            if (!matched) continue;
            month.actual.bizum += matched;
            month.spend.set(category,(month.spend.get(category) ?? 0)-matched);
            const baseline = month.baseline.get(category) ?? 0;
            month.baseline.set(category,baseline - Math.max(0,Math.min(baseline,matched)));
        }
        month.actual.spending = [...month.spend.values()].reduce((a,b) => a+b,0);
    }

    const closed = [...months].filter(([month,item]) => month < currentMonth && item.activity).slice(-3);
    const baselineMonths = closed.map(([month,item]) => ({
        month, amount: Math.max(0,[...item.baseline.values()].reduce((a,b) => a+b,0))/100,
    }));
    const spendingMonthly = median(baselineMonths.map(item => cents(item.amount)));
    const flexible = [...months].filter(([,item]) => item.pluxeeRecorded).slice(-3);
    const pluxeeMonthly = settings.pluxeeMonthly === null
        ? median(flexible.map(([month,item]) => Math.max(0,month === currentMonth
            ? Math.round(item.actual.pluxee * daysInMonth(month) / Number(today.slice(8)))
            : item.actual.pluxee)))
        : cents(settings.pluxeeMonthly);

    const salary = settings.salaryBase === null ? input.inferredSalary?.amount ?? 0 : settings.salaryBase;
    const salarySchedule = settings.salaryBase === null && input.inferredSalary
        ? input.inferredSalary.schedule : {day:settings.salaryDay, weekendAdjustment:'NONE' as const, anchorMonth:currentMonth};
    const pending = settings.expectedReceipt;
    const applyReceipt = pending && !pending.received && pending.date > today && pending.date <= target.date;
    const horizon = target.date < today ? today : target.date;
    const eventsByDate = new Map<string,GoalEvent[]>();
    for (const event of input.events) {
        const events = eventsByDate.get(event.date);
        if (events) events.push(event);
        else eventsByDate.set(event.date,[event]);
    }
    const salaryMonthsByDate = new Map<string,string>();
    for (let month=shiftMonth(currentMonth,-1); month<=shiftMonth(horizon.slice(0,7),1); month=shiftMonth(month,1)) {
        salaryMonthsByDate.set(salaryPaymentDate({...salarySchedule,anchorMonth:month}),month);
    }
    // An inferred schedule starts at the next unpaid period found in bank records.
    const firstSalaryDate = settings.salaryBase===null && input.inferredSalary
        ? salaryPaymentDate(input.inferredSalary.schedule) : today;
    const forecastMonths = new Map<string,{date:string; amount:Amounts; available:number}>();
    let available = cents(input.openingCash);
    for (let date = plusDays(today,1); date <= horizon; date = plusDays(date,1)) {
        const month = date.slice(0,7);
        const forecast = forecastMonths.get(month) ?? {date,amount:empty(),available:0};
        const day = Number(date.slice(8));
        const size = daysInMonth(month);
        const spent = Math.round(spendingMonthly*day/size)-Math.round(spendingMonthly*(day-1)/size);
        forecast.amount.spending += spent;
        available -= spent;
        const salaryMonth = salaryMonthsByDate.get(date);
        const salaryAlreadyReceived = salaryMonth && (months.get(salaryMonth)?.actual.salary ?? 0) > 0;
        if (salary > 0 && salaryMonth && !salaryAlreadyReceived && date >= firstSalaryDate) {
            const deduction = settings.salaryBase === null ? 0 : Math.max(pluxeeMonthly,months.get(salaryMonth)?.actual.pluxee ?? 0);
            forecast.amount.pluxee += Math.min(cents(salary),deduction);
            const net = Math.max(0,cents(salary)-deduction);
            forecast.amount.salary += net;
            available += net;
        }
        for (const event of eventsByDate.get(date) ?? []) {
            if (event.kind === 'DEBT') forecast.amount.debts -= cents(event.amount);
            else forecast.amount.spending -= cents(event.amount);
            available += cents(event.amount);
        }
        if (applyReceipt && date === pending.date) {
            forecast.amount.otherIncome += cents(pending.amount);
            available += cents(pending.amount);
        }
        forecast.date = date;
        forecast.available = available;
        forecastMonths.set(month,forecast);
    }

    const needed = (balance: number) => Math.max(0,cents(target.amount)+cents(settings.reserve)-balance)/100;
    const smallerDiscretionary = ['Restaurantes','Ocio','Compras','Suscripciones','Apuestas y lotería'];
    const recommendations = closed.length < 2 || needed(available) === 0 ? [] : smallerDiscretionary.map(category => {
        const typical = median(closed.map(([,item]) => Math.max(0,item.baseline.get(category) ?? 0)))/100;
        const reduction = Math.floor(typical*0.15/5)*5;
        return {category,typical,reduction};
    }).filter(item => item.reduction >= 5).sort((a,b) => b.reduction-a.reduction).slice(0,3);

    return {
        current: money(input.openingCash),
        deadline: available/100,
        gapNow: needed(cents(input.openingCash)),
        gapAtDeadline: needed(available),
        history: [...months].filter(([,item]) => item.activity || item.actual.salary > 0 || item.pluxeeRecorded)
            .map(([month,item]) => ({month, ...convert(item.actual)})),
        forecast: [...forecastMonths].map(([month,item]) => ({
            month, date:item.date, ...convert(item.amount), available:item.available/100, gap:needed(item.available),
        })),
        assumptions: {
            salaryBase: salary, spendingMonthly: spendingMonthly/100, pluxeeMonthly: pluxeeMonthly/100,
            pluxeeObservedMonths: flexible.length, baselineMonths,
            expectedReceipt: pending ? {...pending, included:Boolean(applyReceipt)} : null,
        },
        recommendations,
    };
}
