## MODIFIED Requirements

### Requirement: El organizador asume el costo de PayPhone

Para eventos activados en el modelo de precio público común, el sistema SHALL incluir el costo previsto de PayPhone en el cálculo inicial del precio público y aplicar el costo real en la liquidación. TheNextTicket SHALL cubrir la diferencia necesaria para preservar el neto mínimo pactado. Para los demás eventos SHALL aplicar la política de costos vigente de la venta.

#### Scenario: Una entrada pagada

- **WHEN** el comprador adquiere una entrada mediante PayPhone en un evento que conserva la política histórica
- **THEN** paga el precio final de la entrada con su IVA y el costo de procesamiento se aplica a la liquidación del organizador

#### Scenario: Coincidencia con el costo previsto

- **WHEN** el reporte de PayPhone coincide con el costo previsto de una venta bajo el modelo nuevo
- **THEN** el administrador puede conciliarla por lote y aplicar ese costo al corte

#### Scenario: Costo real por encima del previsto

- **WHEN** el costo reportado supera el previsto y afecta al neto mínimo de una venta elegible
- **THEN** el administrador registra la diferencia con motivo y referencia antes del desembolso
- **AND** TheNextTicket cubre el faltante y se conserva el mínimo del organizador

### Requirement: Estimación visible antes de la revisión

El formulario de creación del evento SHALL mostrar la estimación por tipo de entrada pagada antes de enviar el evento a revisión.

#### Scenario: El organizador configura el neto mínimo

- **WHEN** el organizador configura una entrada pagada en el modelo nuevo
- **THEN** la vista previa separa precio público, comisión con IVA, procesamiento previsto, neto mínimo y neto estimado por medio
- **AND** identifica la estimación por una entrada

#### Scenario: El organizador configura una entrada pagada

- **WHEN** el organizador configura un precio válido bajo la política histórica y el backend devuelve la estimación correspondiente
- **THEN** ve el total que paga el comprador, el costo de PayPhone y la comisión provisional de TheNextTicket por separado, ambos con su IVA
- **AND** ve el importe estimado que recibiría tras esos descuentos

#### Scenario: Estimación y liquidación

- **WHEN** el formulario muestra el costo de PayPhone antes de que existan ventas
- **THEN** lo identifica como estimación para una entrada e informa que el costo real y la comisión acordada determinan la liquidación conforme a la política de esa venta

## ADDED Requirements

### Requirement: Conciliación antes del desembolso PayPhone

El sistema SHALL conciliar por lote las coincidencias con el reporte de PayPhone por evento, moneda e ID de transacción. SHALL requerir que todas las ventas PayPhone del corte estén conciliadas antes de registrar el desembolso.

#### Scenario: Lote con coincidencias y diferencias

- **WHEN** Administración procesa un reporte con coincidencias, diferencias o transacciones sin correspondencia
- **THEN** el sistema valida las coincidencias en conjunto y señala las otras filas para revisión
- **AND** los ajustes de costos llevan motivo, referencia, actor y fecha
- **AND** repetir el lote conserva una única conciliación por transacción

#### Scenario: Venta de $11,21 con costo conciliado de $0,64

- **WHEN** una venta de $11,21 con comisión de $0,56 y neto mínimo de $10,00 se concilia con un costo de $0,64
- **THEN** su aporte al desembolso es $10,01
- **AND** si el costo real es $0,65 su aporte es $10,00
- **AND** si el costo real es $0,66 TheNextTicket cubre $0,01 y el aporte sigue siendo $10,00

#### Scenario: Hay una venta pendiente

- **WHEN** falta el costo conciliado de una venta o existe una diferencia por resolver en el corte
- **THEN** el desembolso queda pendiente y la vista administrativa identifica la causa

### Requirement: Importar y revisar el Excel del Reporte global

El sistema SHALL permitir a Administración seleccionar el Excel del Reporte global de PayPhone y generar una vista previa de solo lectura por evento y moneda. SHALL mostrar coincidencias, diferencias, ventas fuera del alcance, compras sin coincidencia y ventas ya conciliadas. SHALL comprobar que la vista previa sigue vigente antes de aplicar el lote.

#### Scenario: Reporte global con movimientos de varios tipos

- **WHEN** Administración carga un Reporte global con ingresos e-commerce aprobados y otros movimientos
- **THEN** la vista previa usa el ID y la Tarifa Total con IVA de cada ingreso elegible y muestra las filas omitidas
- **AND** identifica las ventas de otro evento o moneda sin modificar sus liquidaciones

#### Scenario: Los costos cambian después de la vista previa

- **WHEN** el estado o el costo de una venta cambia antes de aplicar la vista previa
- **THEN** el sistema rechaza la aplicación y solicita generar una nueva vista previa

#### Scenario: Aplicar un lote revisado

- **WHEN** Administración aplica un lote cuya vista previa sigue vigente
- **THEN** el sistema concilia las coincidencias y deja las diferencias pendientes de revisión con motivo
- **AND** el desembolso queda sujeto a la conciliación y revisión del corte


### Requirement: Identificación en el reporte administrativo de ventas pagadas recientes

El sistema SHALL presentar a Administración el nombre del comprador y la identificación de facturación registrada en cada venta, con búsqueda por nombre y número de documento. SHALL conservar la autorización administrativa y devolver únicamente los campos requeridos para el reporte.

#### Scenario: Compra con identificación registrada

- **WHEN** Administración consulta una venta con cédula, RUC o pasaporte registrado
- **THEN** la tabla muestra el nombre del comprador y el tipo y número de identificación debajo, preservando los ceros iniciales
- **AND** la búsqueda por comprador o documento filtra las ventas con diez registros por página

#### Scenario: Compra histórica sin identificación

- **WHEN** la venta carece de nombre de checkout o de un documento válido
- **THEN** el reporte usa el nombre de cuenta como alternativa y señala la identificación sin registrar cuando corresponda

#### Scenario: Consulta de un usuario sin autorización administrativa

- **WHEN** un comprador u organizador intenta consultar el reporte administrativo
- **THEN** el backend deniega el acceso a las ventas y sus identificaciones
