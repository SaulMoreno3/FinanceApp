export type GoalSettings = {
    title: string;
    target: {type:'SAVINGS';amount:number;date:string} | {type:'DEBT';debtId:string;installment:number};
    salaryBase: number | null;
    salaryDay: number;
    pluxeeMonthly: number | null;
    includeMonetaryFund: boolean;
    estimateBizum: boolean;
    stoppedMerchants: string[];
    coveredExpenses: string[];
    coveredReceipts: string[];
    oneOffExpenses: string[];
    expectedReceipt: {title:string;amount:number;date:string;received:boolean} | null;
    reserve: number;
};
export type GoalTarget = {date:string;amount:number;description:string};
type GoalMonth = {
    month:string;salary:number;pluxee:number;spending:number;bizum:number;covered:number;
    otherIncome:number;debts:number;oneOff:number;saved:number;
};
export type ForecastMonth = GoalMonth & {date:string;available:number;gap:number};
export type GoalProjection = {
    current:number;deadline:number;gapNow:number;gapAtDeadline:number;
    history:GoalMonth[];forecast:ForecastMonth[];
    assumptions:{
        salaryBase:number;spendingMonthly:number;pluxeeMonthly:number;pluxeeObservedMonths:number;
        baselineMonths:{month:string;amount:number}[];
        expectedReceipt:(NonNullable<GoalSettings['expectedReceipt']> & {included:boolean}) | null;
    };
    scope:{bankAsOf:string|null;needsSync:boolean;latestMovement:string|null;cashEstimated:boolean;monetaryFund:number;pendingDebtToday:number};
    recommendations:{category:string;typical:number;reduction:number}[];
    adjustments:{id:string;date:string;amount:number;name:string;reason:string}[];
};
export type Goal = {
    id:string;version:number;completedAt:string|null;completion:{amount:number;target:GoalTarget}|null;
    settings:GoalSettings;target:GoalTarget|null;projection:GoalProjection|null;
};
export type DebtOption = {id:string;name:string;paidPayments:number;schedule:{installment:number;date:string;balance:number}[]};
export type GoalsData = {today:string;goals:Goal[];debts:DebtOption[]};
export const euro = (value:number) => new Intl.NumberFormat('es-ES',{style:'currency',currency:'EUR'}).format(value);
export const prettyDay = (date:string) => new Intl.DateTimeFormat('es-ES',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(date.slice(0,10)+'T00:00:00Z'));
export const prettyMonth = (month:string) => new Intl.DateTimeFormat('es-ES',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T00:00:00Z'));
