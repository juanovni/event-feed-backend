## Why

El checkout cobra el precio publicado más el IVA de la entrada cuando corresponde. En PayPhone, la liquidación descuenta el procesamiento y la comisión de TheNextTicket del importe cobrado. En SmartPay, el organizador recibe la transferencia directamente y el flujo actual no cobra la comisión de la plataforma. La auditoría identificó un vacío en el tratamiento financiero del principal después del cobro, especialmente en reembolsos parciales, contracargos y recuperaciones tras un desembolso. También identificó que una diferencia de configuración entre catálogo y backend puede cambiar el precio mostrado en el checkout. La primera fase prioriza la conciliación de PayPhone y los reversos.

## What Changes

- **P0.** Conciliar PayPhone por lote antes de desembolsar. Registrar reembolsos totales o parciales, contracargos, devoluciones de fondos recuperados y ajustes antes y después del desembolso.
- **P1.** Configurar un neto mínimo por tipo de entrada para ventas válidas que se mantienen vigentes. El mínimo se mide después de comisión, procesamiento e IVA aplicable, incluida la reserva del IVA propio de la entrada, y antes de promotores y gastos propios del evento. Publicar un precio final común respaldado por una cotización de servidor.
- Usar el costo previsto de PayPhone para fijar ese precio. El organizador conserva el ahorro de procesamiento de SmartPay.
- Conciliar por lote los costos reales de PayPhone antes del desembolso. Admitir la carga del Excel del Reporte global y mostrar una vista previa antes de aplicar el lote. TheNextTicket cubre cualquier diferencia de procesamiento que reduzca el neto por debajo del mínimo acordado.
- Generar la comisión de las ventas SmartPay confirmadas como saldo a favor de TheNextTicket y enviar un corte por evento, organizador y moneda al cierre, con pago por transferencia bancaria a TheNextTicket en siete días calendario. Agrupar las confirmaciones tardías en cortes complementarios semanales del mismo evento.
- Mostrar al organizador el detalle de ventas, cargos y neto por medio de pago. En Administración, mostrar por evento, organizador y moneda los desembolsos y la comisión neta de TheNextTicket con su desglose de cobros y ajustes.

## Capabilities

### New Capabilities

- `unified-ticket-pricing` — Neto mínimo, precio público común y cotización de compra.
- `payment-reversals` — Reembolsos, contracargos, recuperaciones y trazabilidad en la liquidación.
- `smartpay-platform-fee` — Devengo, corte, cobro y trazabilidad de la comisión de TheNextTicket en SmartPay.

### Modified Capabilities

- `payphone-processing-cost` — Estimación al crear la entrada y conciliación del costo real antes del desembolso.

## Impact

Backend Express, persistencia de ventas y liquidaciones en Prisma/PostgreSQL y frontend de creación de eventos, catálogo, checkout, Mis ventas y Administración. El piloto se activa explícitamente por evento. Las ventas registradas conservan sus importes y tarifas. El piloto requiere una cuenta bancaria de TheNextTicket y definir con contabilidad la oportunidad de emisión de la factura electrónica de comisión.
