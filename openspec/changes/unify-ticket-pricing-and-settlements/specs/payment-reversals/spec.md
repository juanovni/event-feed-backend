## ADDED Requirements

### Requirement: Reembolso trazable y limitado al principal cobrado

El sistema SHALL vincular todo reembolso total o parcial al pago original y registrar los estados de solicitud, ejecución y resultado. SHALL persistir por separado el principal, las comisiones, los impuestos, el costo del proveedor y el responsable. SHALL impedir que reembolsos y débitos de principal confirmados o comprometidos superen el importe capturado disponible. SHALL deduplicar operaciones externas y conservar su historial.

#### Scenario: Reembolso parcial y reintento de la confirmación

- **WHEN** se confirma un reembolso parcial y el proveedor reenvía la confirmación
- **THEN** se registra un solo ajuste, con desglose por líneas o unidades afectadas
- **AND** se mantiene la vigencia de los accesos ajenos al reembolso y se revisan los accesos afectados ya utilizados

#### Scenario: Reembolso SmartPay directo

- **WHEN** el organizador reporta una devolución desde su banco
- **THEN** se conserva la evidencia y se aplica el ajuste de comisión que corresponda una vez confirmado el resultado

### Requirement: Gestión de contracargos y recuperación

El sistema SHALL registrar el importe disputado, la evidencia, las fechas, la asignación de responsabilidad y los débitos o créditos efectivos. SHALL aplicar la regla contractual por motivo y documentar las excepciones autorizadas.

#### Scenario: Disputa previa al desembolso

- **WHEN** se abre un contracargo de una venta de un corte aún pendiente
- **THEN** el importe expuesto queda identificado y excluido del saldo disponible según responsabilidad pactada
- **AND** la resolución definitiva liquida únicamente el débito confirmado o libera la reserva según el resultado

#### Scenario: Débito confirmado tras un desembolso

- **WHEN** se confirma un contracargo de una venta ya desembolsada
- **THEN** se crea un movimiento vinculado al corte original y se registra el saldo recuperable o la pérdida según el responsable
- **AND** se conserva el importe histórico desembolsado

#### Scenario: Recuperación tras ganar la disputa

- **WHEN** el proveedor acredita un importe recuperado
- **THEN** se registra un crédito separado por el importe efectivamente recuperado, sin duplicar movimientos al reintentar
