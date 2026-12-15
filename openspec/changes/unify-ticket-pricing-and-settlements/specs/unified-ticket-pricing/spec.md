## ADDED Requirements

### Requirement: Neto mínimo y precio público común

El sistema SHALL calcular un precio final común por tipo de entrada y mostrarlo antes de elegir el medio de pago. Para ventas pagadas y vigentes, el neto mínimo SHALL medirse después de comisión, procesamiento e IVA aplicable, incluida la reserva del IVA de la entrada, y antes de promotores y gastos del evento.

#### Scenario: Neto protegido e impuestos de la entrada

- **WHEN** el mínimo pactado es $10,00 y el IVA de la entrada a reservar es $1,50
- **THEN** el neto protegido muestra $10,00 sobre $11,50 de efectivo disponible después de deducir comisiones y procesamiento
- **AND** Mis ventas distingue la reserva de $1,50 y muestra la obligación de promotores por separado

#### Scenario: Cambio de cotización antes del pago

- **WHEN** la cotización del servidor difiere del precio anterior para la misma selección
- **THEN** el checkout presenta ambos importes y solicita confirmación del nuevo total antes de preparar el cobro

#### Scenario: La misma selección por ambos medios

- **WHEN** el comprador cotiza las mismas entradas y cantidades con PayPhone y SmartPay
- **THEN** ambos métodos muestran y cobran el mismo total final
- **AND** el neto previsto por PayPhone cubre el mínimo agregado
- **AND** el organizador conserva el ahorro de procesamiento de SmartPay

#### Scenario: Preservación de condiciones históricas

- **WHEN** cambian las tasas o el organizador modifica su configuración luego de una venta
- **THEN** la venta y su liquidación conservan los importes, tasas y neto pactados al confirmar la compra

#### Scenario: Entrada gratuita

- **WHEN** la compra contiene exclusivamente entradas gratuitas
- **THEN** se mantiene el total en cero sin generar procesamiento ni comisión

### Requirement: Desglose de liquidación para el organizador

Mis ventas → Liquidación SHALL mostrar por evento y moneda el total pagado, el costo de procesamiento, la comisión con base e IVA, el neto y el detalle por compra.

#### Scenario: Consulta de ventas por medio de pago

- **WHEN** el organizador consulta un evento con ventas PayPhone y SmartPay
- **THEN** ve el costo PayPhone previsto o conciliado, el desembolso de TheNextTicket y su estado
- **AND** ve en SmartPay lo recibido directamente, la comisión pendiente o abonada y el neto después de la comisión

### Requirement: Comisión neta de TheNextTicket por evento y organizador

Administración SHALL mostrar por evento, organizador y moneda el importe pendiente de desembolsar y el desembolso registrado, la comisión generada, cobrada y por cobrar, el IVA y las diferencias de procesamiento asumidas.

#### Scenario: Consulta de la comisión neta

- **WHEN** Administración consulta un evento y organizador con $0,49 de comisión base vigente, $0,07 de IVA y una diferencia PayPhone absorbida de $0,01
- **THEN** ve una comisión neta de $0,48 antes de otros gastos de la plataforma
- **AND** puede distinguir ese importe del estado de cobro y consultar las ventas que lo componen
