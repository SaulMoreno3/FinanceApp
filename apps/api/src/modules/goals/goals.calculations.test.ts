import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateGoal, type GoalMovement } from './goals.calculations';
import { goalSchema } from './goals.schema';

const target = {date:'2027-03-01',amount:1500,description:'Préstamo'};
const purchase = (id:string,date:string,amount:number,details:Partial<GoalMovement> = {}):GoalMovement => ({
    id,date,amount:-amount,kind:'EXPENSE',displayCategory:'Restaurantes',...details,
});
const receipt = (id:string,date:string,amount:number,details:Partial<GoalMovement> = {}):GoalMovement => ({
    id,date,amount,kind:'INCOME',displayCategory:'Sin categoría',...details,
});
const inputs = (today:string,rows:GoalMovement[]) => ({
    today, rows, target, openingCash:1000, salaryIds:new Set<string>(), otherIncomeIds:new Set<string>(),
    debtIds:new Set<string>(), recurringKeys:new Set<string>(), meta:new Map<string,{comment:string|null}>(), events:[],
    inferredSalary:null,
});

test('uses the net paycheck, reserves an installment once and counts a future refund once', () => {
    const settings = goalSchema.parse({title:'Cupra',target:{type:'SAVINGS',amount:1500,date:target.date},salaryBase:2100,pluxeeMonthly:100,
        expectedReceipt:{title:'Devolución',amount:1500,date:'2027-02-27'}});
    const common = inputs('2027-02-25',[purchase('meal','2027-02-22',120,{funding:'FLEXIBLE'})]);
    const result = calculateGoal({...common,settings,events:[{date:target.date,amount:-364.25,kind:'DEBT'}]});
    assert.equal(result.history[0].spending,0);
    assert.equal(result.history[0].pluxee,120);
    assert.equal(result.forecast[0].salary,1980);
    assert.equal(result.forecast[0].otherIncome,1500);
    assert.equal(result.forecast[1].debts,364.25);
    assert.equal(result.deadline,4115.75);
    const alreadyPaid = calculateGoal({...common,settings:{...settings,expectedReceipt:{...settings.expectedReceipt!,received:true}},
        rows:[...common.rows,receipt('salary','2027-02-24',1980)],salaryIds:new Set(['salary'])});
    assert.equal(alreadyPaid.forecast[0].salary,0);
    assert.equal(alreadyPaid.forecast[0].otherIncome,0);
});

test('caps matching Bizums, recognizes confirmed reimbursements and keeps one-offs out of the next budget', () => {
    const coveredId='10000000-0000-4000-8000-000000000001';
    const linkedReceipt='10000000-0000-4000-8000-000000000002';
    const settings=goalSchema.parse({title:'Cupra',target:{type:'SAVINGS',amount:1500,date:target.date},estimateBizum:true,
        stoppedMerchants:['Cuota autónomo','Holded'],coveredExpenses:[coveredId],coveredReceipts:[linkedReceipt]});
    const rows=[
        purchase('meal','2026-11-05',100),
        purchase('fee','2026-11-06',89,{displayCategory:'Impuestos'}),
        purchase('holded','2026-11-07',18.15,{merchantName:'Holded',displayCategory:'Suscripciones'}),
        purchase('invest','2026-11-08',1500,{displayCategory:'Inversión'}),
        purchase(coveredId,'2026-11-09',211,{displayCategory:'Compras'}),
        receipt(linkedReceipt,'2026-11-10',211,{merchantName:'Bizum recibido'}),
        receipt('meal-return','2026-11-10',110,{merchantName:'Bizum recibido'}),
        receipt('unknown','2026-11-11',90,{merchantName:'Bizum recibido'}),
        purchase('other','2026-11-13',30,{displayCategory:'Supermercado'}),
    ];
    const result=calculateGoal({...inputs('2026-12-01',rows),settings,meta:new Map([
        ['fee',{comment:'Cuota autónomo'}],[linkedReceipt,{comment:'Comida'}],['meal-return',{comment:'Cena'}],['unknown',{comment:'Sin concepto'}],
    ])});
    assert.equal(result.history[0].covered,211);
    assert.equal(result.history[0].bizum,100);
    assert.equal(result.history[0].spending,137.15);
    assert.equal(result.history[0].oneOff,1500);
    assert.equal(result.assumptions.spendingMonthly,30);
    assert.equal(result.recommendations.length,0);
});
