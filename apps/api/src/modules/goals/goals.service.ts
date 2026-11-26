import pool from '../../common/db/client';
import { prisma } from '../../common/db/prisma';
import { matchesDebtPayment } from '../debts/debt-reconciliation';
import { expensesService } from '../expenses/expenses.service';
import { cents, localDay, money } from '../expenses/expenses.calculations';
import { classify, matchesRecurringCharge, plusDays, recurringDate } from '../planning/planning.calculations';
import { detectSalary } from '../planning/salary-detection';
import { planningService } from '../planning/planning.service';
import { calculateGoal, shiftMonth, type GoalBankMeta, type GoalEvent, type GoalTarget } from './goals.calculations';
import { goalSchema, type GoalSettings } from './goals.schema';

export class GoalError extends Error {
    constructor(readonly status: number, message: string) { super(message); }
}
type StoredGoal = {
    id: string; data: unknown; version: number; completedAt: Date | null;
    completion: {amount: number; target: GoalTarget} | null;
};
const columns = 'id,data,version,"completedAt",completion';
const debtList = (userId: string) => prisma.debt.findMany({
    where:{userId,currency:'EUR'}, select:{
        id:true,name:true,lender:true,assetName:true,status:true,currency:true,paidPayments:true,
        schedule:{orderBy:{installment:'asc'},select:{installment:true,dueDate:true,balanceAfter:true,paymentAmount:true,principalAmount:true,interestAmount:true}},
    },
});
type Debts = Awaited<ReturnType<typeof debtList>>;

function resolveTarget(settings: GoalSettings, debts: Debts): GoalTarget | null {
    const target = settings.target;
    if (target.type === 'SAVINGS') return {date:target.date,amount:target.amount,description:'Objetivo de ahorro'};
    const debt = debts.find(item => item.id === target.debtId);
    const payment = debt?.schedule.find(item => item.installment === target.installment);
    return debt && payment ? {
        date:payment.dueDate.toISOString().slice(0,10), amount:Number(payment.balanceAfter),
        description:debt.name + ' · después de la cuota ' + target.installment,
    } : null;
}

async function validateSettings(userId: string, settings: GoalSettings) {
    const target = resolveTarget(settings, settings.target.type === 'DEBT' ? await debtList(userId) : []);
    if (!target) throw new GoalError(400,'La cuota seleccionada no figura en tus préstamos.');
    if (target.date > plusDays(localDay(new Date()),735)) throw new GoalError(400,'Elige una fecha dentro de los próximos dos años.');
    const ids = [...new Set([...settings.coveredExpenses,...settings.coveredReceipts,...settings.oneOffExpenses])];
    if (!ids.length) return;
    const {rows} = await pool.query<{id:string}>([
        'SELECT id FROM bank_transactions WHERE "userId"=$1 AND id=ANY($2::uuid[])',
        'UNION SELECT id FROM expense_entries WHERE "userId"=$1 AND id=ANY($2::uuid[])',
        'UNION SELECT id FROM expense_wallet_captures WHERE "userId"=$1 AND id=ANY($2::uuid[])',
    ].join(' '),[userId,ids]);
    if (rows.length !== ids.length) throw new GoalError(400,'Hay movimientos que no pertenecen a tu cuenta.');
}

export const goalsService = {
    async list(userId: string, today = localDay(new Date())) {
        const [goals, debts] = await Promise.all([
            pool.query<StoredGoal>('SELECT '+columns+' FROM finance_goals WHERE "userId"=$1 ORDER BY "completedAt" NULLS FIRST,"createdAt" DESC',[userId]),
            debtList(userId),
        ]);
        const options = debts.filter(debt => debt.schedule.length > 0).map(debt => ({
            id:debt.id,name:debt.name,paidPayments:debt.paidPayments,
            schedule:debt.schedule.map(row => ({installment:row.installment,date:row.dueDate.toISOString().slice(0,10),balance:Number(row.balanceAfter)})),
        }));
        const items = goals.rows.map(row => {
            const settings = goalSchema.parse(row.data);
            return {id:row.id,version:row.version,completedAt:row.completedAt,completion:row.completion,settings,
                target:row.completion?.target ?? resolveTarget(settings,debts)};
        });
        if (!items.some(item => !item.completedAt)) return {today,debts:options,goals:items.map(item => ({...item,projection:null}))};

        const historyStart = shiftMonth(today.slice(0,7),-5)+'-01';
        const [state, {plan}, metaResult, payroll, recordedDebtPayments, syncResult, walletLinks] = await Promise.all([
            expensesService.snapshot(userId),planningService.settings(userId),
            pool.query<GoalBankMeta & {id:string}>('SELECT id,"rawData"->\'meta\'->>\'user_comments\' AS comment FROM bank_transactions WHERE "userId"=$1 AND date>=$2',[userId,historyStart+'T00:00:00Z']),
            prisma.salaryRecord.findMany({where:{userId,date:{gte:new Date(historyStart+'T00:00:00Z')}},select:{id:true,date:true,company:true,netSalary:true,notes:true}}),
            pool.query<{id:string}>('SELECT p."bankTransactionId" AS id FROM debt_payments p JOIN debts d ON d.id=p."debtId" WHERE d."userId"=$1',[userId]),
            pool.query<{last:Date|null,status:string|null}>('SELECT "lastSyncAt" AS last,status FROM bank_connections WHERE "userId"=$1 ORDER BY "lastSyncAt" DESC NULLS LAST LIMIT 1',[userId]),
            pool.query<{id:string; target:string}>('SELECT id,"expenseEntryId" AS target FROM expense_wallet_captures WHERE "userId"=$1 AND "expenseEntryId" IS NOT NULL',[userId]),
        ]);
        const cash = await expensesService.availability(userId,state,plan,today);
        const rows = classify(state.movements,plan).filter(row => row.currency === 'EUR' && row.date>=historyStart);
        const salary = detectSalary(rows,payroll.map(row => ({...row,netSalary:row.netSalary===null?null:Number(row.netSalary)})),today);
        const meta = new Map(metaResult.rows.map(row => [row.id,row]));
        const salaryIds = new Set(salary?.evidence.map(row => row.id));
        const debtIds = new Set(recordedDebtPayments.rows.map(row => row.id));
        const redirects = new Map(walletLinks.rows.map(row => [row.id,row.target]));
        for (const entry of state.stored) {
            const target = entry.bankTransactionId ?? entry.matchedEntryId;
            if (target) redirects.set(entry.id,target);
        }
        const canonicalId = (initial: string) => {
            const visited = new Set<string>();
            let id = initial;
            while (redirects.has(id) && !visited.has(id)) {
                visited.add(id);
                id = redirects.get(id)!;
            }
            return id;
        };
        for (const row of rows) {
            if (row.kind === 'EXPENSE' && debts.some(debt => debt.schedule.some(payment => matchesDebtPayment(debt,payment,row)))) debtIds.add(row.id);
        }
        const recurring = plan.recurring.filter(record => record.active && record.currency==='EUR');
        const recurringExpenses = plan.recurring.filter(record => record.currency==='EUR' && record.merchantKey &&
            (record.kind==='SUBSCRIPTION' || record.active && record.kind==='EXPENSE'));
        const recurringIds = new Set(rows.filter(row => row.kind==='EXPENSE' && recurringExpenses.some(record => matchesRecurringCharge(row,record))).map(row => row.id));
        const salaryRecurring = (record: typeof recurring[number]) => record.kind==='INCOME' &&
            (Boolean(record.merchantKey && record.merchantKey===salary?.merchantKey) || Boolean(record.salarySchedule) || /\b(n[oó]mina|salary|payroll)\b/i.test(record.name));
        const otherIncomeKeys = new Set(recurring.filter(record => record.kind==='INCOME' && !salaryRecurring(record) && record.merchantKey).map(record => record.merchantKey));
        const otherIncomeIds = new Set(rows.filter(row => row.kind==='INCOME' && otherIncomeKeys.has(row.merchantKey)).map(row => row.id));
        const inferredSalary = salary?.schedule && salary.confidence!=='Baja' && !recurring.some(salaryRecurring)
            ? {amount:salary.amount,schedule:salary.schedule}:null;

        return {
            today, debts:options,
            goals:items.map(item => {
                if (!item.target || item.completedAt) return {...item,projection:null};
                const {settings,target} = item;
                // The card and bank reserves are already in opening cash. Scheduled instalments are applied below.
                const events: GoalEvent[] = [];
                let pendingDebtToday = 0;
                for (const debt of debts.filter(row => row.status==='ACTIVE')) {
                    for (const row of debt.schedule.filter(payment => payment.installment>debt.paidPayments)) {
                        const date=row.dueDate.toISOString().slice(0,10);
                        if (date<=today && !rows.some(movement => matchesDebtPayment(debt,row,movement))) pendingDebtToday += Number(row.paymentAmount);
                        if (date>today && date<=target.date) events.push({date,amount:-Number(row.paymentAmount),kind:'DEBT'});
                    }
                }
                const openingCash = money(cash.beforeCommitments-pendingDebtToday-(settings.includeMonetaryFund ? 0 : cash.monetaryFunds));
                for (const record of recurring) {
                    if (settings.salaryBase!==null && salaryRecurring(record)) continue;
                    for (let n=0;n<6000;n++) {
                        const date=recurringDate(record,n);
                        if (date>target.date || (record.endDate && date>record.endDate)) break;
                        if (date>today) events.push({date,amount:record.kind==='INCOME'?record.amount:-record.amount,kind:'RECURRING'});
                    }
                }
                const calculationSettings = {...settings,coveredExpenses:settings.coveredExpenses.map(canonicalId),oneOffExpenses:settings.oneOffExpenses.map(canonicalId)};
                const projection = calculateGoal({
                    settings:calculationSettings,target,today,openingCash,rows,meta,salaryIds,otherIncomeIds,debtIds,recurringIds,events,inferredSalary,
                });
                const latestBank = syncResult.rows[0];
                return {
                    ...item, projection:{
                        ...projection,
                        scope:{
                            bankAsOf:latestBank?.last ? localDay(latestBank.last) : null,
                            needsSync:latestBank?.status==='REAUTH_REQUIRED'||cash.staleAccounts>0,
                            latestMovement:rows.map(row=>row.date).filter(date=>date<=today).sort().at(-1) ?? null,
                            cashEstimated:cash.estimated,
                            monetaryFund:cash.monetaryFunds,
                            pendingDebtToday:money(pendingDebtToday),
                        },
                        adjustments:rows.filter(row => calculationSettings.coveredExpenses.includes(row.id) || calculationSettings.oneOffExpenses.includes(row.id))
                            .map(row => ({id:row.id,date:row.date,amount:Math.abs(row.amount),name:row.merchantName||row.description||'Movimiento',
                                reason:calculationSettings.coveredExpenses.includes(row.id) ? 'Reembolsado' : 'Puntual'})),
                    },
                };
            }),
        };
    },

    async create(userId: string, settings: GoalSettings) {
        await validateSettings(userId,settings);
        const result=await pool.query<StoredGoal>('INSERT INTO finance_goals ("userId",data) VALUES ($1,$2) RETURNING '+columns,[userId,JSON.stringify(settings)]);
        return result.rows[0];
    },

    async update(userId: string, id: string, version: number, settings: GoalSettings) {
        await validateSettings(userId,settings);
        const result=await pool.query<StoredGoal>(
            'UPDATE finance_goals SET data=$4,version=version+1,"updatedAt"=now() WHERE "userId"=$1 AND id=$2 AND version=$3 AND "completedAt" IS NULL RETURNING '+columns,
            [userId,id,version,JSON.stringify(settings)],
        );
        if (!result.rowCount) throw new GoalError(409,'El objetivo cambió o se completó. Recarga antes de editar.');
        return result.rows[0];
    },

    async complete(userId: string, id: string, version: number, amount: number) {
        const result=await pool.query<StoredGoal>('SELECT '+columns+' FROM finance_goals WHERE "userId"=$1 AND id=$2',[userId,id]);
        const current=result.rows[0];
        if (!current) throw new GoalError(404,'Objetivo no encontrado.');
        if (current.completedAt || current.version!==version) throw new GoalError(409,'El objetivo cambió. Recarga antes de completarlo.');
        const settings=goalSchema.parse(current.data);
        const target=resolveTarget(settings,settings.target.type==='DEBT' ? await debtList(userId) : []);
        if (!target || cents(amount)<cents(target.amount)) throw new GoalError(400,'El importe registrado debe cubrir el objetivo.');
        const saved=await pool.query<StoredGoal>(
            'UPDATE finance_goals SET "completedAt"=now(),completion=$4,version=version+1,"updatedAt"=now() WHERE "userId"=$1 AND id=$2 AND version=$3 AND "completedAt" IS NULL RETURNING '+columns,
            [userId,id,version,JSON.stringify({amount,target})],
        );
        if (!saved.rowCount) throw new GoalError(409,'El objetivo cambió. Recarga antes de completarlo.');
        return saved.rows[0];
    },
};
