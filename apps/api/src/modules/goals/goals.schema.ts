import { z } from 'zod';

const amount = z.number().finite().min(0).max(100_000_000)
    .refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 0.00001, 'Usa dos decimales como máximo.');
const day = z.iso.date().refine(value => value >= '2000-01-01' && value <= '2099-12-31');
const ids = z.array(z.string().uuid()).max(300).default([]);

export const goalSchema = z.object({
    title: z.string().trim().min(1).max(100),
    target: z.discriminatedUnion('type', [
        z.object({type: z.literal('SAVINGS'), amount: amount.refine(value => value > 0), date: day}).strict(),
        z.object({type: z.literal('DEBT'), debtId: z.string().uuid(), installment: z.number().int().min(1).max(1200)}).strict(),
    ]),
    salaryBase: amount.nullable().default(null),
    salaryDay: z.number().int().min(1).max(31).default(28),
    pluxeeMonthly: amount.nullable().default(null),
    includeMonetaryFund: z.boolean().default(false),
    estimateBizum: z.boolean().default(false),
    stoppedMerchants: z.array(z.string().trim().min(2).max(80)).max(30).default([]),
    coveredExpenses: ids,
    coveredReceipts: ids,
    oneOffExpenses: ids,
    expectedReceipt: z.object({title: z.string().trim().min(1).max(80), amount: amount.refine(value => value > 0), date: day, received: z.boolean().default(false)}).strict().nullable().default(null),
    reserve: amount.default(0),
}).strict();

export const goalUpdateSchema = z.object({version: z.number().int().positive(), goal: goalSchema}).strict();
export const goalCompleteSchema = z.object({version: z.number().int().positive(), amount}).strict();
export type GoalSettings = z.infer<typeof goalSchema>;
