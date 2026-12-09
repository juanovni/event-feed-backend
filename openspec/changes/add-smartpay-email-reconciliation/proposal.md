# Proposal

## Why

Conciliar transferencias de entradas manualmente obliga al organizador a cruzar referencias de compra con sus movimientos bancarios. SmartPay asociará las notificaciones reenviadas con las compras pendientes y registrará la decisión de quien verifica el abono.

## What Changes

- Habilitar un piloto supervisado para Banco Guayaquil en USD, con una conexión activable por cuenta bancaria, un alias de reenvío y una transferencia de prueba.
- Permitir que el comprador elija transferencia en eventos habilitados, vea la cuenta de destino y el monto exacto y reporte la referencia de la operación. Cada compra SmartPay debe corresponder a un solo organizador y una sola cuenta.
- Procesar notificaciones con deduplicación y sugerir coincidencias por referencia, importe en centavos, moneda, cuenta y ventana de la compra. Mostrar inconsistencias y mensajes ambiguos para revisión.
- Habilitar las entradas tras la aprobación explícita de un revisor autorizado que verificó el abono en la cuenta. Registrar las decisiones y evitar que una transferencia pague dos compras.
- Dejar la aprobación automática, otros bancos, comisiones SmartPay, saldo prepagado y conciliación por estado de cuenta automatizada para cambios posteriores.

## Capabilities

### New Capabilities

- `smartpay-transfer-reconciliation` — Configuración, recepción de notificaciones, reporte de transferencias y aprobación supervisada de compras.

### Modified Capabilities

## Impact

Afecta al backend Express, las compras e intentos de pago en Prisma/PostgreSQL, el inventario y la habilitación de entradas. El checkout web y el panel de organizador requieren integrar las nuevas interfaces. El piloto requiere un dominio receptor de correo y acceso del organizador a sus movimientos bancarios.
