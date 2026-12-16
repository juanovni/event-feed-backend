## ADDED Requirements

### Requirement: Comisión SmartPay por cobrar al organizador

Para eventos activados, el sistema SHALL generar una comisión por cobrar de TheNextTicket por cada compra SmartPay cuyo abono se confirmó, según la configuración guardada con la compra. SHALL agruparla al cierre del evento por organizador y moneda.

#### Scenario: Venta confirmada por transferencia directa

- **WHEN** se confirma una compra SmartPay elegible de $11,21 con una comisión de $0,56
- **THEN** el organizador ve $11,21 recibidos directamente, $0,56 de comisión por pagar y un neto de $10,65
- **AND** Administración muestra $0,56 por cobrar y SmartPay genera $0,00 de desembolso

#### Scenario: Cierre, abono y reintento

- **WHEN** el administrador cierra el período y registra un abono de la comisión con su referencia
- **THEN** se registra el importe aplicado y el saldo pendiente
- **AND** repetir la operación con la misma identificación conserva una única obligación y un único registro del abono

#### Scenario: Compra pendiente o anulada

- **WHEN** una transferencia sigue pendiente
- **THEN** todavía queda fuera del saldo por cobrar
- **AND** si una compra confirmada se anula o devuelve, la obligación se ajusta con trazabilidad según el estado del corte

### Requirement: Vencimiento y comprobantes de la comisión SmartPay

TheNextTicket SHALL cobrar por transferencia a su cuenta bancaria, con una referencia por corte. El sistema SHALL fijar el vencimiento al final del séptimo día calendario siguiente al envío del estado de cuenta en la zona horaria del evento. SHALL vincular al cobro el comprobante bancario, la confirmación administrativa y la factura electrónica de comisión cuando corresponda a ese corte.

#### Scenario: El organizador reporta una transferencia

- **WHEN** el organizador adjunta el comprobante bancario
- **THEN** el pago queda en verificación
- **AND** el saldo disminuye cuando Administración verifica el abono en la cuenta de TheNextTicket

#### Scenario: Hay saldo al vencimiento

- **WHEN** termina el séptimo día calendario siguiente al envío y queda saldo pendiente
- **THEN** el corte se muestra como vencido
- **AND** reenviar el estado de cuenta conserva el vencimiento original

### Requirement: Cortes complementarios de SmartPay

El sistema SHALL incluir en el corte principal las compras confirmadas hasta la fecha y hora de finalización del evento, inclusive. SHALL agrupar las comisiones de compras elegibles confirmadas después en un corte complementario del mismo evento al finalizar cada domingo en su zona horaria. Cada corte emitido con saldo SHALL tener referencia y vencimiento propios.

#### Scenario: Transferencia anterior al cierre confirmada después

- **WHEN** el comprador transfirió antes de la finalización del evento y su compra se confirma después
- **THEN** su comisión se incorpora una sola vez al siguiente corte complementario y el corte principal conserva su importe

#### Scenario: Abono tardío para una compra vencida

- **WHEN** una transferencia tardía corresponde a una compra vencida o rechazada
- **THEN** la comisión se genera únicamente si la revisión confirma la compra
