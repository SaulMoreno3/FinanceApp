import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';

const owner = z.uuid().parse(process.env.FINANCE_MCP_OWNER);
const sshHost = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/).parse(process.env.FINANCE_MCP_SSH_HOST);
const container = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/)
    .parse(process.env.FINANCE_MCP_API_CONTAINER ?? 'financeapp-api-1');
const reader = await readFile(new URL('reader.mjs', import.meta.url), 'utf8');

const fundsId = 'calculated-flexible-monetary-funds';
const sourceId = z.union([z.uuid(), z.templateLiteral(['card:', z.uuid()]), z.literal(fundsId)]);
const transactionId = z.union([z.uuid(), z.templateLiteral(['fund:', z.uuid()])]);
const kind = z.enum(['EXPENSE', 'INCOME', 'TRANSFER', 'REFUND', 'REPAYMENT']);
const channel = z.enum(['BANK', 'DEBIT_CARD', 'CREDIT_CARD', 'FUND']);
const currency = z.string().regex(/^[A-Z]{3}$/);
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

function readFinance(operation, filters = {}) {
    const request = JSON.stringify({ owner, operation, filters });
    const remoteCommand = [
        'docker', 'exec', '-i', '-w', '/app/apps/api',
        '-e', 'PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=15000"',
        container, 'node', '--import', 'tsx', '--input-type=module', '-',
    ].join(' ');

    return new Promise((resolve, reject) => {
        const child = execFile('ssh', [
            '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', sshHost, remoteCommand,
        ], { timeout: 30_000, maxBuffer: 1_048_576, windowsHide: true }, (error, stdout) => {
            if (error) {
                reject(new Error('No se pudo leer FinanceApp por SSH. Comprueba el acceso al servidor y el estado de la API.'));
                return;
            }
            try {
                resolve(JSON.parse(stdout));
            } catch {
                reject(new Error('FinanceApp devolvió una respuesta de lectura inválida.'));
            }
        });
        child.stdin.on('error', () => {}); // execFile reports a failed launch or connection.
        child.stdin.end(`${reader}\nawait main(${request});\n`, 'utf8');
    });
}

function result(data) {
    return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
}

serveStdio(() => {
    const server = new McpServer({ name: 'financeapp-revolut', version: '1.0.0' });

    server.registerTool('find_transaction', {
        description: 'Primera opción para localizar una transacción de Revolut sin conocer su identificador. Busca en las cuentas y tarjetas por pistas de comercio, importe o fecha y ordena los candidatos. Incluye nombres anteriores de capturas conciliadas y agrupa los dos lados de una misma liquidación. Usa list_transactions para obtener listados completos.',
        inputSchema: z.strictObject({
            search: z.string().trim().min(1).max(200).regex(/[\p{L}\p{N}]/u).optional()
                .describe('Comercio, contraparte o palabras del concepto'),
            amount: z.number().nonnegative().optional().describe('Importe absoluto'),
            amountTolerance: z.number().nonnegative().optional().describe('Margen del importe en la misma divisa. Cero por defecto'),
            date: z.iso.date().optional().describe('Fecha aproximada del movimiento'),
            daysAround: z.number().int().min(0).max(31).default(3).describe('Días de margen a cada lado de la fecha'),
            sourceId: sourceId.optional().describe('Identificador devuelto por list_sources'),
            channel: channel.optional(),
            kind: kind.optional(),
            currency: currency.optional(),
            direction: z.enum(['OUT', 'IN']).optional().describe('Salida o entrada de dinero'),
            limit: z.number().int().min(1).max(25).default(8),
        }),
        annotations,
    }, async (filters) => {
        if (!filters.search && filters.amount === undefined && !filters.date) {
            return { isError: true, content: [{ type: 'text', text: 'Indica al menos un comercio o concepto, un importe o una fecha.' }] };
        }
        return result(await readFinance('find', filters));
    });

    server.registerTool('list_sources', {
        description: 'Lista las cuentas de Revolut, sus tarjetas y el monetario en FinanceApp. Devuelve los identificadores, las primeras y últimas fechas guardadas y los saldos con su fecha cuando consta. Las fechas indican cobertura registrada.',
        inputSchema: z.strictObject({}),
        annotations,
    }, async () => result(await readFinance('sources')));

    server.registerTool('list_transactions', {
        description: 'Busca movimientos conciliados de Revolut guardados en FinanceApp. Filtra por fuente, fechas de Madrid, comercio, categoría, tipo, canal, divisa o importe. Las compras son negativas. Las liquidaciones enlazadas pueden aparecer en ambos lados y llevan el identificador de su contrapartida. Para consultar traspasos desde el monetario, selecciona su fuente.',
        inputSchema: z.strictObject({
            sourceId: sourceId.optional().describe('Identificador devuelto por list_sources'),
            from: z.iso.date().optional().describe('Fecha inicial incluida'),
            to: z.iso.date().optional().describe('Fecha final incluida'),
            search: z.string().trim().min(1).max(200).optional().describe('Parte del comercio o concepto'),
            category: z.string().trim().min(1).max(100).optional(),
            kind: kind.optional(),
            channel: channel.optional(),
            currency: currency.optional(),
            amount: z.number().nonnegative().optional().describe('Importe absoluto en su divisa'),
            page: z.number().int().min(1).max(100_000).default(1),
            limit: z.number().int().min(1).max(100).default(30),
        }),
        annotations,
    }, async (filters) => {
        if (filters.from && filters.to && filters.from > filters.to) {
            return { isError: true, content: [{ type: 'text', text: 'La fecha inicial debe ser anterior o igual a la final.' }] };
        }
        return result(await readFinance('list', filters));
    });

    server.registerTool('get_transaction', {
        description: 'Lee un movimiento de Revolut por su identificador de FinanceApp. Usa el identificador devuelto por find_transaction o list_transactions.',
        inputSchema: z.strictObject({ id: transactionId }),
        annotations,
    }, async (filters) => result(await readFinance('get', filters)));

    return server;
});
