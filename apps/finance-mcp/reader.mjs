// Executed inside the FinanceApp API container with PostgreSQL in read-only mode.
import assert from 'node:assert/strict';
import { prisma } from './dist/common/db/prisma.js';
import pool from './dist/common/db/client.js';
import { trueLayerService } from './dist/modules/bank-sync/truelayer.service.js';
import { isFlexibleFundsTransfer } from './dist/modules/bank-sync/bank-transfer.js';
import { expensesService } from './dist/modules/expenses/expenses.service.js';
import { isCardRepayment, localDay, normalizeMerchant } from './dist/modules/expenses/expenses.calculations.js';
import { classify } from './dist/modules/planning/planning.calculations.js';
import { planSchema } from './dist/modules/planning/planning.schema.js';

function transactionKind(row) {
    if (row.entryType === 'PAYMENT' || isCardRepayment(row.description ?? '')) return 'REPAYMENT';
    if (row.entryType === 'REFUND' || (row.kind !== 'TRANSFER' && row.rawData?.meta?.provider_category === 'MERCHANT_REFUND')) return 'REFUND';
    return row.kind;
}

function transactionChannel(row) {
    if (row.source !== 'BANK') return 'CREDIT_CARD';
    const category = row.rawData?.meta?.provider_category;
    return category === 'CARD_PAYMENT' || category === 'MERCHANT_REFUND' ? 'DEBIT_CARD' : 'BANK';
}

const concept = value => value?.slice(0, 500) ?? null;

async function loadRevolut(owner, includeAliases) {
    const [status, state, settings] = await Promise.all([
        trueLayerService.getStatus(owner),
        expensesService.snapshot(owner),
        pool.query('SELECT data FROM finance_plans WHERE "userId"=$1', [owner]),
    ]);
    const bankSources = new Map((status.accounts ?? []).map(account => [account.id, account]));
    const fund = [...bankSources.values()].find(account => account.calculated);
    if (fund) bankSources.delete(fund.id);
    const cards = state.cards.filter(card => card.kind === 'CREDIT' && /^revolut\b/i.test(card.name));
    const cardSources = new Map(cards.map(card => [`card:${card.id}`, card]));
    const storedCards = state.stored.filter(row => cardSources.has(`card:${row.cardId}`) && !row.excluded);
    const repayments = storedCards.filter(row => row.entryType === 'PAYMENT' && !row.matchedEntryId);
    const repaymentLinks = new Map(repayments.filter(row => row.bankTransactionId)
        .map(row => [row.bankTransactionId, row.id]));
    const plan = planSchema.parse(settings.rows[0]?.data ?? {});
    const rows = classify(state.movements, plan).filter(row => bankSources.has(row.accountId) || cardSources.has(row.accountId));
    const records = rows.map(row => ({
        id: row.id,
        sourceId: row.accountId,
        date: row.date,
        description: concept(row.description),
        merchant: concept(row.merchantName),
        amount: row.amount,
        currency: row.currency,
        category: row.displayCategory,
        kind: isFlexibleFundsTransfer(row.description) ? 'TRANSFER' : transactionKind(row),
        channel: transactionChannel(row),
        origin: row.source,
        provisional: row.provisional,
        relatedTransactionId: repaymentLinks.get(row.id) ?? null,
    }));
    for (const payment of repayments) {
        records.push({
            id: payment.id,
            sourceId: `card:${payment.cardId}`,
            date: localDay(payment.date),
            description: concept(payment.merchant),
            merchant: null,
            amount: payment.amount,
            currency: payment.currency,
            category: null,
            kind: 'REPAYMENT',
            channel: 'CREDIT_CARD',
            origin: payment.source,
            provisional: payment.provisional,
            relatedTransactionId: payment.bankTransactionId ?? null,
        });
    }

    const fundRecords = fund ? records.filter(row => bankSources.has(row.sourceId) && isFlexibleFundsTransfer(row.description))
        .map(row => ({
            ...row,
            id: `fund:${row.id}`,
            sourceId: fund.id,
            amount: -row.amount,
            channel: 'FUND',
            relatedTransactionId: row.id,
        })) : [];
    records.push(...fundRecords);

    const bank = account => ({
        id: account.id,
        name: account.name ?? 'Cuenta Revolut',
        currency: account.currency,
        type: account.calculated ? 'MONETARY_FUND' : 'BANK_ACCOUNT',
        balance: account.balance,
        available: account.availableBalance,
        estimated: account.calculated,
        balanceAsOf: account.balanceUpdatedAt ?? status.lastSyncAt ?? null,
    });
    return {
        sources: [
            ...[...bankSources.values()].map(bank),
            ...cards.map(card => ({
                id: `card:${card.id}`, name: card.name, currency: card.currency, type: 'CREDIT_CARD',
                outstanding: card.outstanding, openingDate: card.openingDate, balanceAsOf: card.balanceAt,
            })),
            ...(fund ? [bank(fund)] : []),
        ],
        records,
        aliases: includeAliases ? captureAliases(storedCards) : new Map(),
        bankSyncedAt: status.lastSyncAt ?? null,
    };
}

function captureAliases(entries) {
    const byId = new Map(entries.map(row => [row.id, row]));
    const byTarget = new Map();
    for (const entry of entries.filter(row => row.matchedEntryId)) {
        let target = byId.get(entry.matchedEntryId);
        const visited = new Set([entry.id]);
        while (target?.matchedEntryId && !visited.has(target.id)) {
            visited.add(target.id);
            target = byId.get(target.matchedEntryId);
        }
        if (!target || visited.has(target.id) || target.merchant === entry.merchant) continue;
        const names = byTarget.get(target.id) ?? new Set();
        names.add(entry.merchant);
        byTarget.set(target.id, names);
    }
    return byTarget;
}

function matchesScope(row, filters) {
    return (filters.sourceId ? row.sourceId === filters.sourceId : row.channel !== 'FUND' || filters.channel === 'FUND') &&
        (!filters.kind || row.kind === filters.kind) &&
        (!filters.channel || row.channel === filters.channel) &&
        (!filters.currency || row.currency === filters.currency);
}

const normalizeLookup = value => value.normalize('NFKD').toLowerCase()
    .replace(/\p{M}+/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function textScore(needle, label) {
    const text = normalizeLookup(label);
    if (text === needle) return 3;
    if (text.replaceAll(' ', '').includes(needle.replaceAll(' ', ''))) return 2;
    return needle.split(' ').every(word => text.includes(word)) ? 1 : 0;
}

function findTransactions(data, filters) {
    const needle = normalizeLookup(filters.search ?? '');
    const requestedAmount = filters.amount === undefined ? null : Math.round(filters.amount * 100);
    const maxDifference = Math.round((filters.amountTolerance ?? 0) * 100);
    const requestedDate = filters.date ? Date.parse(filters.date) : null;
    const sourceNames = new Map(data.sources.map(source => [source.id, source.name]));
    const candidates = [];
    for (const row of data.records) {
        if (!matchesScope(row, filters) ||
            (filters.direction === 'OUT' && row.amount >= 0) ||
            (filters.direction === 'IN' && row.amount <= 0)) continue;
        const amountDifference = requestedAmount === null ? 0 : Math.abs(Math.round(Math.abs(row.amount) * 100) - requestedAmount);
        const dayDifference = requestedDate === null ? 0 : Math.abs(Date.parse(row.date) - requestedDate) / 86_400_000;
        if (amountDifference > maxDifference || dayDifference > filters.daysAround) continue;
        let score = 0;
        let matchedText = null;
        if (needle) {
            const labels = new Set([row.merchant, row.description, ...(data.aliases.get(row.id) ?? [])]);
            for (const label of labels) {
                if (!label) continue;
                const nextScore = textScore(needle, label);
                if (nextScore <= score) continue;
                score = nextScore;
                matchedText = label;
            }
            if (!score) continue;
        }
        candidates.push({ row, score, matchedText, amountDifference, dayDifference });
    }
    candidates.sort((a, b) => b.score - a.score || a.amountDifference - b.amountDifference ||
        a.dayDifference - b.dayDifference || b.row.date.localeCompare(a.row.date) || a.row.id.localeCompare(b.row.id));

    const seen = new Set();
    const matches = [];
    for (const candidate of candidates) {
        const { row } = candidate;
        if (row.relatedTransactionId && seen.has(row.relatedTransactionId)) continue;
        seen.add(row.id);
        matches.push(candidate);
    }
    return {
        matches: matches.slice(0, filters.limit).map(({ row, matchedText, amountDifference, dayDifference }) => ({
            ...row,
            sourceName: sourceNames.get(row.sourceId),
            matchedText,
            amountDifference: requestedAmount === null ? null : amountDifference / 100,
            dayDifference: requestedDate === null ? null : dayDifference,
        })),
        total: matches.length,
        bankSyncedAt: data.bankSyncedAt,
    };
}

function queryTransactions(data, filters) {
    const needle = normalizeMerchant(filters.search ?? '');
    const category = normalizeMerchant(filters.category ?? '');
    const matching = data.records.filter(row =>
        matchesScope(row, filters) &&
        (!filters.from || row.date >= filters.from) &&
        (!filters.to || row.date <= filters.to) &&
        (!needle || normalizeMerchant(`${row.merchant ?? ''} ${row.description ?? ''}`).includes(needle)) &&
        (!category || normalizeMerchant(row.category ?? '') === category) &&
        (filters.amount === undefined || Math.round(Math.abs(row.amount) * 100) === Math.round(filters.amount * 100))
    ).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
    const { page, limit } = filters;
    return {
        transactions: matching.slice((page - 1) * limit, page * limit),
        total: matching.length,
        page,
        nextPage: page * limit < matching.length ? page + 1 : null,
        bankSyncedAt: data.bankSyncedAt,
    };
}

async function main({ owner, operation, filters }) {
    try {
        const [fromPool, fromPrisma] = await Promise.all([
            pool.query('SHOW transaction_read_only'),
            prisma.$queryRaw`SHOW transaction_read_only`,
        ]);
        assert.equal(fromPool.rows[0]?.transaction_read_only, 'on');
        assert.equal(fromPrisma[0]?.transaction_read_only, 'on');

        const data = await loadRevolut(owner, operation === 'find' && Boolean(filters.search));
        let output;
        switch (operation) {
            case 'sources': {
                output = {
                    bankSyncedAt: data.bankSyncedAt,
                    sources: data.sources.map(source => {
                        const days = data.records.filter(row => row.sourceId === source.id).map(row => row.date).sort();
                        return { ...source, recordCount: days.length, firstMovement: days[0] ?? null, lastMovement: days.at(-1) ?? null };
                    }),
                };
                break;
            }
            case 'get':
                output = { transaction: data.records.find(row => row.id === filters.id) ?? null };
                break;
            case 'list':
                output = queryTransactions(data, filters);
                break;
            case 'find':
                output = findTransactions(data, filters);
                break;
            default:
                throw new Error('Unsupported read operation');
        }
        process.stdout.write(JSON.stringify(output));
    } finally {
        await Promise.all([prisma.$disconnect(), pool.end()]);
    }
}
