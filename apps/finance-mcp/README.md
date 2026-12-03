# MCP de Revolut para FinanceApp

El servidor usa STDIO y el acceso SSH existente al servidor de FinanceApp. PostgreSQL abre las sesiones de consulta en modo de solo lectura. Las herramientas se limitan al propietario configurado y consultan los datos que ya están guardados en FinanceApp.

| Herramienta | Consulta |
| --- | --- |
| `find_transaction` | Localiza un movimiento a partir de un nombre, importe o fecha, con margen opcional. Busca también por los nombres de capturas ya conciliadas y agrupa las contrapartidas de una misma liquidación. |
| `list_sources` | Cuentas, tarjeta de crédito, monetario, fechas del historial y saldos registrados. |
| `list_transactions` | Movimientos paginados. Admite filtros por cuenta, fechas, texto, tipo, canal, categoría, divisa e importe. |
| `get_transaction` | Detalle de un movimiento por el identificador devuelto por la búsqueda. |

Instala las dependencias con `pnpm install` desde la raíz. El proceso requiere Node.js 20 o posterior, OpenSSH y acceso por clave al servidor con el contenedor de la API. Configura el MCP en el cliente con esta entrada de ejemplo y usa la ruta absoluta de tu copia. Guarda tus valores en la configuración local de Codex.

```toml
[mcp_servers.financeapp_revolut]
command = 'node'
args = ['C:/ruta/FinanceApp/apps/finance-mcp/server.mjs']

[mcp_servers.financeapp_revolut.env]
FINANCE_MCP_SSH_HOST = 'mi-servidor-financeapp'
FINANCE_MCP_OWNER = '<UUID del propietario en FinanceApp>'
FINANCE_MCP_API_CONTAINER = 'financeapp-api-1'
```

Para consultar un mes natural, usa fechas inclusivas en la zona horaria de Madrid. Los pagos con tarjeta de débito aparecen dentro de la cuenta bancaria y el filtro `DEBIT_CARD` usa las marcas del proveedor. Los dos lados de una liquidación conciliada llevan el identificador de su contrapartida. Consulta el monetario por separado para ver sus traspasos desde la perspectiva del fondo y su saldo estimado.
