## Context

PayPhone acredita al comercio el importe de cada cobro menos su costo por procesamiento. SmartPay deposita el total directamente al organizador. TheNextTicket necesita registrar por separado esos fondos, su comisión y cualquier desembolso pendiente.

## Goals / Non-Goals

**Goals**

- Dar al comprador un total final común desde la oferta pública.
- Garantizar el neto mínimo pactado para las ventas elegibles y mostrar el ahorro de SmartPay.
- Vincular cada costo conciliado y cada cobro de comisión a las ventas que les dieron origen.

**Non-Goals**

- Cobro bancario automático de la comisión SmartPay.

## Secuencia y alcance del neto mínimo

La auditoría del repositorio frontend, `PAYMENT-MODEL-AUDIT.md`, distingue verificaciones del código, QA con API simulada y supuestos de rentabilidad. El checkout de la rama auditada valida el total contra el backend, pero el precio inicial de la interfaz tiene una fuente de tasa independiente. SmartPay confirma y acredita al organizador directamente, con comisión de plataforma cero en el código auditado. La falta de un ciclo integral de reversos del principal tiene prioridad sobre cambiar el precio o habilitar la nueva monetización.

El neto mínimo es el importe pactado que debe conservar el organizador por las unidades pagadas y vigentes tras deducir la comisión de TheNextTicket con su IVA, el procesamiento con su IVA y reservar el IVA propio de la entrada si corresponde. Una diferencia real de procesamiento que reduzca ese importe se registra a cargo de TheNextTicket por la parte que exceda el margen previsto sobre el mínimo. La vista separa efectivo a desembolsar, impuesto reservado y neto protegido. Promotores, producción y otros gastos propios del evento se muestran o se gestionan por separado. Los descuentos pactados se reflejan en la cotización con su financiador y su efecto sobre el mínimo. Los reembolsos y contracargos del principal se rigen por la política de reversos, con la base protegida ajustada solo para las unidades o importes afectados.

## Decisions

1. **Precio y redondeo.** Usar centavos enteros y las reglas de redondeo acordadas con el proveedor. Calcular el menor precio representable que cubra el neto mínimo, los impuestos de la entrada que correspondan, la comisión de TheNextTicket con su IVA y el procesamiento previsto de PayPhone sobre el total que se cobrará. La comisión usa la base y modalidad pactadas por evento y es igual para la misma compra en ambos medios. El cálculo del carrito verifica el mínimo agregado de los tipos y cantidades seleccionados. El catálogo indica el precio final unitario desde la misma configuración financiera que usa el backend. El servidor emite una cotización con identificador, versión, vigencia y desglose. Si el precio cambia, el checkout muestra el importe anterior y el nuevo y pide reconfirmación antes de preparar el pago.
2. **Configuración e historial.** La vista previa muestra el neto mínimo, el precio público y una estimación para cada medio. Activar el modelo por evento de forma explícita. Versionar la configuración y guardar con cada venta el precio, el neto pactado, la base, los impuestos, las tasas y los importes aplicados. Una cotización vencida o modificada requiere confirmación del comprador.
3. **Liquidación PayPhone.** Comparar por evento y moneda los costos previstos y los del reporte de PayPhone, usando el ID de transacción. Conciliar las coincidencias en un lote y dejar las diferencias o filas sin correspondencia para revisión. Volver a procesar un reporte conserva una sola conciliación por venta. Registrar diferencias con motivo, referencia, actor y fecha. Bloquear el desembolso hasta completar la conciliación de las ventas del corte. Si el costo real reduce el neto por debajo del mínimo pactado, registrar la diferencia a cargo de TheNextTicket. Mantener visible el costo real aun cuando la plataforma absorba la diferencia.
4. **Cierre SmartPay.** Generar la obligación de comisión al confirmar el abono de la compra. Al cierre, agrupar por evento, organizador y moneda. Registrar el cobro sobre el saldo con referencia, fecha, importe y actor. Un abono parcial mantiene el saldo pendiente. Las anulaciones y devoluciones se reflejan mediante ajustes trazables según el estado del corte. El cierre y el registro de pagos deben soportar reintentos sin duplicar obligaciones ni cobros.
5. **Mis ventas → Liquidación.** Por evento y moneda, mostrar bruto, procesamiento previsto o conciliado, comisión de TheNextTicket con base e IVA, neto y detalle por compra. En PayPhone, mostrar el importe que desembolsa TheNextTicket, el estado de conciliación y el estado del desembolso. En SmartPay, mostrar el bruto recibido directamente, el neto después de comisión, la comisión por pagar, los abonos y su vencimiento. Los gastos propios del evento quedan fuera de este desglose.
6. **Administración → Liquidaciones.** Por evento, organizador y moneda, mostrar el desembolso PayPhone pendiente o registrado, la comisión SmartPay por cobrar y la comisión TheNextTicket generada y cobrada. Separar base, IVA y diferencias de procesamiento absorbidas. La comisión neta de TheNextTicket se calcula como la base de comisión vigente tras ajustes y devoluciones menos las diferencias de PayPhone absorbidas. Es un subtotal antes de otros gastos operativos de la plataforma. Mantener el estado de cobro separado del cálculo del neto.

## Importación del Reporte global de PayPhone

Administración elige evento y moneda y selecciona el `.xlsx` exportado por PayPhone. El navegador lee el archivo de hasta 2 MB, identifica los encabezados del Reporte global y toma el ID de transacción y la Tarifa Total. Usa el valor absoluto de la tarifa con IVA y lo convierte a centavos. Solo incluye ingresos e-commerce aprobados en la moneda seleccionada. La vista previa indica cuántas filas quedaron fuera de esos filtros. El archivo completo se queda en el navegador.

El backend coteja hasta 500 filas por lote y distingue coincidencias, diferencias, ventas de otro evento o moneda, ventas ya conciliadas e IDs sin compra asociada. La vista previa es de solo lectura. Al confirmar, el backend vuelve a cotejar bajo el bloqueo de liquidación y rechaza una vista previa obsoleta. El administrador resuelve las diferencias con un motivo y registra el desembolso con fecha y referencia tras conciliar y revisar el corte. El pegado manual usa la misma vista previa.

## Reembolsos y contracargos

Registrar importes en centavos mediante movimientos vinculados a venta, intento, evento, organizador y moneda. Separar principal, comisión, impuestos, costo del proveedor y responsable. Usar la operación externa como identificador de deduplicación en el ámbito del proveedor y comercio, conservar el historial de estados y conciliar el resultado con el reporte. Reservar importes de reembolso en curso para evitar duplicarlos junto con otras operaciones sobre la misma captura.

| Operación | Tratamiento |
|---|---|
| Reembolso total o parcial | Registrar solicitud, aprobación, ejecución, confirmación o fallo. Distribuir el principal entre líneas o unidades. Aplicar el ajuste definitivo cuando se confirma el reembolso. Si se anulan entradas, actualizar únicamente los accesos afectados y derivar los ya utilizados a revisión. |
| Contracargo | Registrar apertura, evidencia, monto en disputa, débito real y resolución. Una pérdida confirmada ajusta el principal y los cargos aplicables. Una resolución a favor libera la reserva o acredita la recuperación, según el movimiento real del proveedor. |
| Antes de desembolsar | Retener del disponible el monto en disputa o pendiente de reverso conforme a la responsabilidad acordada. Conciliar y ajustar el corte antes de desembolsar el saldo elegible. |
| Después de desembolsar | Conservar el corte histórico, crear un ajuste vinculado y registrar una cuenta por cobrar al responsable o una pérdida de plataforma. Una compensación en otro corte requiere que esa forma de recuperación esté pactada. |
| SmartPay directo | El organizador ejecuta la devolución en su banco y aporta evidencia. Administración verifica el resultado antes de ajustar su deuda por comisión conforme al acuerdo. |

Propuesta de asignación para revisión contractual. El organizador responde por el principal en cancelaciones de su evento. TheNextTicket responde por pérdidas a su cargo debidas a errores propios. La responsabilidad por fraude, controversias sin causa clara, tarifas de reverso y comisiones reintegrables se define por motivo y acuerdo con el proveedor y el organizador. Toda asignación excepcional queda registrada con evidencia, fecha y responsable. Los ajustes tributarios se vinculan al documento fiscal que corresponda según validación contable.

## Ejemplo

Una entrada sin IVA propio en este escenario tiene un neto mínimo de $10,00 y un precio público ilustrativo de $11,21. La comisión de TheNextTicket es $0,49 más $0,07 de IVA. PayPhone estima $0,56 de procesamiento más $0,08 de IVA. Con esos mismos cargos, $11,20 es el mínimo calculado. El ejemplo con $11,21 muestra el centavo de margen sobre el mínimo pactado.

| Concepto | PayPhone | SmartPay |
|---|---:|---:|
| Precio público y total pagado | $11,21 | $11,21 |
| Costo de procesamiento | $0,64 | $0,00 |
| Comisión de TheNextTicket con IVA | $0,56 | $0,56 |
| Neto del organizador tras la comisión | $10,01 | $10,65 |
| Desembolso al organizador desde TheNextTicket | $10,01 | $0,00 |

Con SmartPay el organizador recibe $11,21 directamente y paga $0,56 al cierre. La comisión neta de TheNextTicket es $0,49 antes de otros gastos si no hay diferencias asumidas. Si PayPhone reporta $0,65, el neto del organizador queda en $10,00. Si reporta $0,66, TheNextTicket absorbe $0,01, desembolsa $10,00 y su comisión neta queda en $0,48.

## Cobro de SmartPay al cierre

- **Corte principal.** La fecha y hora de finalización del evento fijan el límite de inclusión. Entran las ventas con abono verificado hasta ese instante, inclusive. Se emite un estado de cuenta por evento, organizador y moneda, con referencia única, ventas incluidas, comisión base, IVA, ajustes, total y saldo pendiente. Un total de $0,00 queda cerrado sin requerir pago.
- **Forma y plazo.** El organizador transfiere a la cuenta bancaria de TheNextTicket e indica la referencia del corte. El plazo propuesto es de siete días calendario desde la publicación del estado de cuenta en Mis ventas. Vence al final del séptimo día en la zona horaria registrada para el evento. Volver a consultar o publicar el corte conserva la fecha de vencimiento original.
- **Verificación.** El organizador adjunta el comprobante bancario con la referencia de la transferencia. Administración confirma el abono en la cuenta de TheNextTicket y registra importe, fecha, referencia del banco y responsable. Un abono parcial verificado reduce el saldo. Se muestra «Vencido» al superar el plazo con saldo pendiente y «Pagado» cuando queda en cero. La misma transferencia puede registrarse una sola vez.
- **Documentos.** El estado de cuenta detalla el cobro. El comprobante bancario respalda la transferencia. TheNextTicket emite al organizador la factura electrónica por el servicio de ticketing, con el IVA que corresponda. La factura se vincula al corte o a las ventas que documenta. Contabilidad define la oportunidad de emisión conforme a la prestación del servicio y al contrato. El vencimiento comercial de siete días es independiente de la emisión tributaria. [Facturador SRI](https://www.sri.gob.ec/facturador-sri) · [Reglamento de comprobantes del SRI, art. 17](https://www.sri.gob.ec/o/sri-portlet-biblioteca-alfresco-internet/descargar/806c67f4-eddf-4d43-9b4c-11b5c8b53d21/Reglamento%20comprobantes%20de%20venta%20retenci%C3%B3n%20y%20complementarios_%C3%9Altima%20reforma%2010%20de%20noviembre%202022.pdf#page=10)
- **Confirmaciones tardías.** Usar la fecha y hora de confirmación verificada, aunque la transferencia bancaria sea anterior al fin del evento. Agrupar las nuevas comisiones del mismo evento en un corte complementario al finalizar cada domingo en la zona horaria del evento. Cada corte complementario con saldo tiene referencia propia y siete días desde su publicación. Conservar el histórico de los cortes emitidos y vincular cada venta a un único corte. Si el abono del comprador corresponde a una compra vencida o rechazada, resolver primero su revisión. La comisión nace cuando la compra queda confirmada.

Por ejemplo, si el corte principal se publica el 15 de diciembre, vence al final del 22 de diciembre. Una compra cuyo abono se verificó después de la hora de cierre entra en el corte complementario. Si ese corte se publica el 21 de diciembre, su plazo vence al final del 28 de diciembre.

Los cortes se publican en Mis ventas y Administración. La revisión bancaria de cada abono es manual con comprobante privado. Administración puede vincular la clave de una factura electrónica emitida por su sistema de facturación. Los ajustes posteriores se publican como partidas nuevas. Un corte con total negativo muestra el saldo a favor sin aplicarlo automáticamente a otra obligación.


## Identificación del comprador en Ventas pagadas recientes

La tabla administrativa muestra Comprador después de Evento, con el nombre de contacto registrado en el checkout y el tipo y número de identificación de facturación de esa compra debajo. La identificación puede ser cédula, RUC o pasaporte. Si la venta histórica carece de nombre de checkout se usa el nombre de la cuenta; si el documento falta o es inválido, se muestra «Identificación sin registrar».

El endpoint administrativo devuelve exclusivamente la proyección `buyer.name`, `buyer.documentType` y `buyer.documentNumber` dentro de cada venta, con autorización de administrador y `Cache-Control: private, no-store`. El buscador local incluye comprador y documento entre los campos existentes, conserva la paginación de diez registros y reinicia la página al cambiar la búsqueda. La celda y el buscador se enmascaran para la analítica de sesión. La caché de la consulta se vincula al usuario administrador y se descarta cuando queda sin observadores. No se introduce una migración.
