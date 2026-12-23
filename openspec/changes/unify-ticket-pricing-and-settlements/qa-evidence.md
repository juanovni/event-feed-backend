# Evidencias de QA de PayPhone y SmartPay

Las pruebas se ejecutaron en PostgreSQL y servicios locales aislados. Los compradores, organizadores, comercios, comprobantes y confirmaciones fueron ficticios.

| Alcance | Resultado | Evidencia |
|---|---|---|
| P0 · Conciliación PayPhone | Un costo sin conciliar o una diferencia nueva bloquea revisión y desembolso con HTTP 409. Reenviar el reporte previo conserva el bloqueo. Tras resolver la diferencia, una revisión nueva permite un solo registro de pago. | [Prueba de API y PostgreSQL](https://github.com/juanovni/event-feed-frontend/blob/611e9616d4f9ffa5c224283ea412e9417926ea09/output/playwright/payment-audit/payphone-p0-qa.md) |
| P0 · Reembolsos y contracargos | Se verificaron reembolsos parciales y totales, una recuperación parcial y ajustes antes y después del desembolso. Los reversos posteriores conservan el importe del corte pagado. | [Pruebas con movimientos ficticios](https://github.com/juanovni/event-feed-frontend/blob/611e9616d4f9ffa5c224283ea412e9417926ea09/output/playwright/payment-audit/payment-reversals-p0-qa.md) |
| P1 · Precio único y neto mínimo | PayPhone y SmartPay recibieron $12,82 para la misma entrada. Chromium comprobó el precio público y el desglose en Mis ventas, incluida la cobertura de $0,01 de TheNextTicket en PayPhone. | [Paridad y liquidación](https://github.com/juanovni/event-feed-frontend/blob/611e9616d4f9ffa5c224283ea412e9417926ea09/output/playwright/payment-audit/precio-unico-p1-qa.md) |
| P1 · Cortes y cobranza SmartPay | Se verificaron el cierre, el vencimiento de siete días, los abonos parciales, los reintentos y la clasificación por fecha de confirmación. | [Pruebas de API y calendario](https://github.com/juanovni/event-feed-frontend/blob/611e9616d4f9ffa5c224283ea412e9417926ea09/output/playwright/payment-audit/smartpay-cobranza-p1-qa.md) |
| P1 · Cobranza SmartPay en navegador | El organizador reportó abonos y Administración verificó sus comprobantes. Los $0,20 y $0,38 dejaron el principal de $0,58 en Pagado y saldo cero. Una venta tardía apareció en un complementario de $0,58 Por pagar, con referencia propia. El principal conservó su venta original. | [Recorrido Chromium y capturas](https://github.com/juanovni/event-feed-frontend/blob/611e9616d4f9ffa5c224283ea412e9417926ea09/output/playwright/payment-audit/smartpay-cobranza-navegador-qa.md) |

Las migraciones se comprobaron en QA y Prisma confirmó la correspondencia con el esquema esperado. TypeScript pasó en ambos repositorios. La copia de frontend usó tipografía de respaldo y algunas rutas auxiliares devolvieron 404. El flujo de cobranza y liquidación respondió correctamente. Las pruebas no movieron dinero real.

La puesta en marcha requiere aplicar las migraciones en el entorno de destino y configurar `SMARTPAY_FEE_BANK`, `SMARTPAY_FEE_BANK_ACCOUNT` y `SMARTPAY_FEE_BANK_HOLDER` con la cuenta de cobranza de TheNextTicket. La factura electrónica se vincula con su clave después de emitirla mediante el sistema de facturación. Quedan pendientes la medición del piloto, la compensación de créditos entre cortes y la operación automatizada con proveedores para devoluciones.

## Carga XLSX y vista previa de PayPhone

Chromium leyó el Excel original en el navegador e interceptó su solicitud antes de transmitirla. En un lote ficticio, la vista previa mostró una coincidencia, una diferencia, una venta ajena, un ID sin compra y tres filas omitidas. PostgreSQL conservó el estado mientras se consultaba la vista previa. Al aplicar, confirmó solo la coincidencia y registró la diferencia como pendiente. La venta ajena quedó intacta y una vista previa desactualizada devolvió HTTP 409. Se verificó también el pegado manual y el cambio del costo estimado a confirmado en Mis ventas. [Evidencia reproducida y capturas de QA](https://github.com/juanovni/event-feed-frontend/blob/29b790b12623c5bbf86f4b927f86d54319f77a97/output/playwright/payment-audit/payphone-xlsx-qa.md)

## Administración · Plazos por evento y publicación de cortes SmartPay

Chromium ejecutó el recorrido contra la API y PostgreSQL aislados, con eventos, ventas y datos bancarios ficticios.

| Prueba | Resultado | Evidencia |
|---|---|---|
| Tabla de plazos y filtros | Se verificaron las cinco columnas, el formato local de fecha y hora en Guayaquil y los filtros Todos, Pendiente de revisión y Sin configurar. En 1440 px se mostraron todas las columnas y en 390 px la tabla mantuvo su desplazamiento horizontal dentro del panel. | [Escritorio](https://github.com/juanovni/event-feed-frontend/blob/aafa90335384653e9feaaceca887b8326b46988d/output/playwright/payment-audit/plazos-escritorio-qa.png) · [Móvil](https://github.com/juanovni/event-feed-frontend/blob/aafa90335384653e9feaaceca887b8326b46988d/output/playwright/payment-audit/plazos-movil-qa.png) |
| Guardar días calendario | Se guardaron 5 días en escritorio y se volvió a 0 en móvil. El PUT respondió correctamente y el estado cambió de Pendiente hasta a Por revisar. Guardar quedó deshabilitado tras persistir el valor. | [Tabla en escritorio](https://github.com/juanovni/event-feed-frontend/blob/aafa90335384653e9feaaceca887b8326b46988d/output/playwright/payment-audit/plazos-escritorio-qa.png) · [Tabla en móvil](https://github.com/juanovni/event-feed-frontend/blob/aafa90335384653e9feaaceca887b8326b46988d/output/playwright/payment-audit/plazos-movil-qa.png) |
| Diálogo Revisar y pagar | Se comprobó la sección de revisión y registro, la consulta de cortes y la opción de publicar. El diálogo usó el tema oscuro, contenía su desplazamiento vertical y devolvió el foco al botón al cerrarse con Esc en ambos tamaños. | [Diálogo en escritorio](https://github.com/juanovni/event-feed-frontend/blob/aafa90335384653e9feaaceca887b8326b46988d/output/playwright/payment-audit/plazos-modal-escritorio-qa.png) · [Diálogo en móvil](https://github.com/juanovni/event-feed-frontend/blob/aafa90335384653e9feaaceca887b8326b46988d/output/playwright/payment-audit/plazos-modal-movil-qa.png) |
| Publicar cortes disponibles | Desde el diálogo se publicó un corte principal para una venta SmartPay ficticia confirmada antes del cierre. El corte mostró $0,30 de comisión, $0,05 de IVA, $0,00 en abonos y $0,35 de saldo pendiente. La API confirmó un único corte abierto, con un movimiento, al consultar desde otra sesión. Repetir la publicación devolvió cero cortes nuevos. | [Corte publicado](https://github.com/juanovni/event-feed-frontend/blob/aafa90335384653e9feaaceca887b8326b46988d/output/playwright/payment-audit/smartpay-publicar-corte-modal-qa.png) |

Se cerró el entorno aislado al terminar. La publicación creó únicamente un registro de cobranza en la base ficticia. No se movió dinero real.

## Administración · Conciliación PayPhone y resumen por organizador

Se verificó el panel en Chromium a 1440 px y 390 px, con la API real sobre PostgreSQL aislado. Los dos recorridos se detuvieron en la vista previa.

| Prueba | Resultado en escritorio y móvil |
|---|---|
| Arrastrar el Reporte global XLSX | El archivo rellenó la referencia y el formulario mantuvo USD bloqueado. La vista previa mostró una diferencia, una venta fuera del evento y una fila omitida por su estado. |
| Pegar filas CSV | El pegado desde el portapapeles usó el ID de transacción de PayPhone y el costo total con IVA. La vista previa conservó la misma diferencia y la misma venta fuera del evento. |
| Resumen por organizador | El navegador mostró $0,12 de costo de PayPhone y $1,82 de liquidación calculada. Ambos valores coincidieron con la API antes y después de las dos vistas previas. |
| Distribución del panel | La conciliación y el resumen se mostraron en dos columnas en escritorio y se apilaron en móvil, sin desplazamiento horizontal de la página. |

La base efímera se eliminó al terminar. La prueba no aplicó el lote ni movió dinero real. Esta evidencia conserva los resultados agregados y excluye los archivos, registros y capturas con datos del seed.

## Administración · Ventas pagadas recientes y estilos del resumen

Chromium verificó la tabla y el resumen a 1440 px y 390 px contra la API de QA y PostgreSQL aislado. Se usaron 12 ventas ficticias.

| Prueba | Resultado en escritorio y móvil |
|---|---|
| Paginación | La primera página mostró 10 ventas y la segunda, 2. Se comprobó el avance, el retroceso y la desactivación de los controles en los extremos. |
| Búsqueda | Buscar el nombre del evento sin tilde devolvió 10 coincidencias y regresó a la primera página. Buscar el UUID completo devolvió una sola venta. La búsqueda sin coincidencias mostró el estado vacío y al limpiar se recuperó el listado. |
| Conciliación | La tabla mostró las etiquetas Pendiente, Conciliado y Diferencia pendiente, según el estado de cada venta. |
| Distribución | Se comprobaron los seis encabezados. En móvil la tabla tuvo desplazamiento horizontal propio y el ancho de la página permaneció en 390 px. |
| Resumen por organizador | Las etiquetas del detalle usaron el color atenuado y los valores conservaron su contraste. Liquidación calculada se mostró en blanco a 18 px en escritorio y 16 px en móvil. El importe conservó el color neón. |

La base efímera se eliminó al terminar. Se registraron únicamente los resultados agregados. Las capturas quedaron en local y los registros del seed se eliminaron con la base. No se movió dinero real.

## Administración · Copiar ID de PayPhone y encontrar la venta

En Chromium, contra la API y PostgreSQL de QA aislado, se buscó una venta pendiente por el ID de transacción de PayPhone. La tabla de Ventas pagadas recientes mostró ese ID junto al UUID del intento de pago. El portapapeles recibió únicamente el identificador del proveedor al pulsar **Copiar ID**.

El ID copiado se pegó en **Pegar transacciones**, junto con el costo total con IVA del reporte. La vista previa devolvió una **Coincidencia** por $0,06 dentro del evento seleccionado. Una consulta posterior a la API confirmó que el costo seguía pendiente de conciliación. La prueba terminó antes de aplicar el lote y no movió dinero real.

Se eliminó la base efímera de QA. Este registro conserva el resultado agregado de la prueba. Los identificadores, archivos de siembra y capturas con datos ficticios quedaron fuera del commit.

## Administración · Aplicar el lote PayPhone desde la vista previa

En Chromium, con la API y PostgreSQL de QA aislados, se aplicó un lote ficticio desde la vista previa que mostraba una **Coincidencia** por $0,06. La API devolvió una venta conciliada y **Ventas pagadas recientes** cambió su estado de **Pendiente** a **Conciliado**. Tras recargar, se verificó en el navegador y en la API que el costo confirmado de $0,06 y la referencia del reporte seguían registrados.

| Indicador del resumen por organizador | Antes | Después |
|---|---:|---:|
| Ventas pendientes de conciliar | 2 | 1 |
| Costo total de PayPhone | $0,18 | $0,18 |
| Liquidación calculada | $2,73 | $2,73 |

El resumen se actualizó al aplicar el lote. Los importes se mantuvieron porque el costo confirmado coincidió con el estimado y una segunda venta ficticia siguió pendiente. No se registró un desembolso ni se movió dinero real. Se eliminó la base efímera y se conservaron solo los resultados agregados en esta evidencia.

## Administración · Bloqueo de liquidación y registro de desembolso

En Chromium, con frontend, API y PostgreSQL aislados, se probó un evento ficticio con dos ventas PayPhone y el plazo de revisión cumplido.

| Estado de conciliación | Resultado |
|---|---|
| Dos costos pendientes | El diálogo deshabilitó **Revisar liquidación** y la API rechazó el intento de revisión con HTTP 409. |
| Un costo pendiente | Tras conciliar la primera venta, la revisión siguió deshabilitada y la API volvió a responder HTTP 409. |
| Cero costos pendientes | Tras conciliar la segunda venta, el diálogo habilitó la revisión por **$1,82**. Se guardó la revisión y se habilitó el registro del pago. |
| Desembolso registrado | Se guardó un registro de **$1,82** con referencia ficticia. Se verificaron el importe y la referencia mediante la API y tras recargar el diálogo. |

El flujo registró un desembolso administrativo en la base efímera. No inició una transferencia ni movió dinero real. Se eliminó el entorno aislado al terminar y se conservaron solo los resultados agregados.

### Exclusión de eventos de prueba del panel administrativo

La variable opcional `SETTLEMENT_DASHBOARD_EXCLUDED_EVENT_IDS` recibe IDs de eventos separados por comas. El panel excluye esos eventos de sus listados, selectores, ventas recientes e importes acumulados. Se verificó en lectura que el evento de prueba configurado localmente quedó fuera de las respuestas de Administración y que sus registros de liquidación seguían en la base. Los valores particulares se configuran en cada entorno.

Chromium confirmó en el dashboard local que el evento de prueba configurado no aparecía en **Plazos por evento**, en el selector de **Conciliación por lote de PayPhone** ni al buscarlo en **Ventas pagadas recientes**. Al comparar los indicadores visibles con una consulta de solo lectura a PostgreSQL, el panel mostró **$1,00 recaudado**, **1 entrada vendida** y **$0,06 de costo PayPhone**. La venta de prueba de **$1,00** quedó fuera del agregado y su historial se conservó en la base. La evidencia registra únicamente los resultados agregados.

### Archivo histórico tras volver a ejecutar el seeder

Se ejecutó el seeder dos veces en PostgreSQL aislado. Los cuatro eventos históricos recibieron IDs nuevos en la segunda ejecución y volvieron a quedar marcados como archivo. En Chromium se verificó una tarjeta por evento en **Eventos pasados** y se abrieron las cuatro fichas enlazadas.

Ninguno de esos eventos apareció en **Explorar**, en **Plazos por evento** ni en el selector de **Conciliación por lote**. Un evento de control sin la marca de archivo sí apareció en el feed y en Liquidaciones. **Ventas pagadas recientes** y los indicadores quedaron vacíos en esta base, que no contenía ventas. La base efímera se eliminó al terminar. Se conservaron como evidencia únicamente los resultados agregados.

La migración de archivo histórico deja los eventos existentes sin marcar por defecto. El seeder asigna la marca a cada evento histórico que crea. En la base local habitual se marcaron únicamente los cuatro registros que coincidían con la definición del seed, sin recrearlos.

## SmartPay · Conexión ficticia con alias fijo para la tienda demo

En PostgreSQL aislado se ejecutó el seeder en modos de desarrollo y prueba. En cada ejecución se recrearon la tienda demo y una única conexión de Banco Guayaquil de tipo Ahorros, con el mismo alias fijo y estado **Pendiente de verificación**. Cambiaron los IDs internos de la tienda y la conexión, mientras el alias se mantuvo. Se comprobó que el seeder se omite con `NODE_ENV=production`.

En Chromium, la tienda demo mostró **Pendiente de verificación** en SmartPay. **Continuar configuración** abrió el alias de reenvío esperado y la cuenta ficticia enmascarada. En el paso de verificación, el panel indicó **Sin aviso bancario** y mantuvo deshabilitada la activación. La prueba del navegador no realizó escrituras ni transferencias. Las rutas auxiliares de control de acceso y promotores no estaban montadas en la API aislada y devolvieron 404. SmartPay respondió correctamente.

El seeder solo guarda la vinculación en la base del entorno donde se ejecuta. Las reglas externas de Cloudflare y Gmail quedan bajo su configuración existente y el Worker conserva su propio destino de backend. El reenvío real de Cloudflare y Gmail quedó sin verificar. La base efímera se eliminó al terminar y los datos bancarios personales quedaron fuera del código y la evidencia.

### Verificación del seeder en la demo local

Se ejecutó el seeder únicamente contra PostgreSQL local. En Chromium, la tienda demo mostró una sola conexión ficticia de Banco Guayaquil en SmartPay, con el alias fijo esperado, estado **Pendiente de verificación** y el indicador **Sin aviso bancario**. El botón de activación permaneció deshabilitado y el navegador no hizo solicitudes de escritura durante la comprobación.

No se modificaron producción, Cloudflare ni Gmail. El reenvío real de correo quedó sin verificar y no se movió dinero real. Esta evidencia contiene únicamente el resultado de la prueba y omite los datos bancarios.

### Alta puntual y conservación de la conexión SmartPay

Se probó `scripts/provision-smartpay-demo.cjs` contra PostgreSQL efímero de QA. Se crearon los usuarios ficticios en esa base para la prueba. El seeder no intervino.

| Caso | Resultado |
|---|---|
| Simulación sin conexión previa | Indicó que se crearía una conexión pendiente y la base permaneció sin conexiones. |
| Alta explícita | Creó una única conexión **Pendiente de verificación** para la tienda demo con el alias fijo. |
| Reintento con datos coincidentes | Conservó el mismo registro y su estado. Se verificó tanto una conexión pendiente como una activa preparada para el caso de prueba. |
| Conflictos | Rechazó el alias asociado a otra cuenta o titular, la cuenta asociada a otro alias y el alta cuando la tienda ya tenía otra conexión activa. |
| Datos bancarios y movimientos | Se usaron datos sintéticos. La salida comprobada omitió el número de cuenta y el titular. La base quedó sin movimientos bancarios. |

La base efímera se eliminó al terminar. La prueba no consultó ni escribió en producción y no cambió Cloudflare o Gmail. El destino del Worker y la disponibilidad del alias en producción siguen sin verificar.

## Administración · Filtros globales de Liquidaciones

Se verificaron los filtros de organizador, evento y fechas contra la API y PostgreSQL aislado. Se usaron dos organizadores, ventas de distintos días, un corte SmartPay y un evento archivado. La API rechazó rangos inválidos y comprobó el alcance de organizador y evento, incluidos los límites del día de Ecuador continental (UTC-5). Las ventas se filtran por fecha de confirmación, los movimientos de comisión SmartPay por su fecha de confirmación y los plazos por la fecha prevista de revisión.

| Comprobación en Chromium | Resultado |
|---|---|
| Resumen sin filtros | Recaudación agregada de $105,00 en la primera prueba. |
| Organizador y evento | $75,00 al seleccionar un organizador y $55,00 al elegir uno de sus eventos. El selector de conciliación quedó limitado al ámbito, con selección automática del evento. |
| Fecha dentro del mismo evento | $45,00 de recaudación, con la comisión SmartPay aplicable. Al revisar la liquidación permanecieron visibles los dos costos pendientes del evento; la vista previa de conciliación encontró una venta anterior al rango. |
| Limpiar filtros | Restauró los indicadores, el resumen por organizador, los plazos y las ventas globales. Al cambiar el organizador se descartó la vista previa del lote del evento anterior. |
| Hoy por defecto | En escritorio y móvil, una segunda prueba abrió con Hoy seleccionado, ambas fechas correspondientes al día local, todos los organizadores y eventos y $24,00 de recaudación. Al limpiar, volvió a $129,00, seis entradas, cinco ventas recientes y cuatro eventos operativos. Al pulsar Hoy de nuevo se recuperaron los resultados diarios. |

La conciliación y la revisión operativa mantienen el alcance completo del evento. Chromium comprobó la tabla y el panel a 1440 y 390 px sin desbordamiento horizontal de la página. Las pruebas llegaron hasta la vista previa del lote; no se aplicaron pagos ni se movió dinero real. Se conservaron únicamente los resultados agregados y se eliminó la base efímera.

## Administración · IVA de comisión y deducciones en el resumen por organizador

Se recrearon diez entradas ficticias en PostgreSQL aislado, con cobros PayPhone y SmartPay, y se comparó el resumen de la API con Chromium a 1440 y 390 px.

| Concepto | Importe comprobado |
|---|---:|
| Total recaudado bruto | $10,48 |
| Recibido directamente por SmartPay | -$2,00 |
| Comisión de TheNextTicket sin IVA | -$0,36 |
| IVA de comisión de TheNextTicket | -$0,07 |
| Costo de PayPhone | -$0,51 |
| Liquidación calculada | $7,54 |

Los cuatro importes que se descuentan mostraron el signo negativo al inicio y el color rojo. El importe de liquidación conservó el color neón. El badge del organizador se ubicó a la derecha del título en el caso de un único resumen, fuera del detalle. Se verificaron seis filas en el resumen, incluida la nueva fila de IVA, y los cuatro indicadores principales. El rótulo del bruto se actualizó y se quitó del detalle la fila de entradas vendidas.

La API calculó el IVA en centavos a partir de las ventas a liquidar. En esta prueba, la diferencia entre bruto, transferencias directas, comisión, IVA y PayPhone coincidió exactamente con $7,54. No se movió dinero real y se eliminó la base efímera. Las capturas con datos ficticios quedaron fuera de Git.


## Administración · Comprador e identificación en ventas pagadas recientes

Se verificó el endpoint real `GET /api/settlements/admin/sales` utilizando PostgreSQL 15.3 desechable con cinco ventas ficticias y la sesión de un administrador de QA. Se comprobaron los datos de contacto de la compra, identificación de facturación y valores existentes del reporte. Las pruebas de interfaz se ejecutaron por separado en Chromium sobre una copia temporal del frontend con respuestas simuladas de doce ventas.

| Comprobación API | Resultado |
|---|---|
| Admin autenticado | HTTP 200; cinco ventas con proyección de comprador. |
| Cédula con ceros iniciales, RUC y pasaporte | PASS; se conservaron el tipo y los valores de identificación como texto. |
| Datos de facturación ausentes | PASS; nombre de cuenta como alternativa e identificación nula. |
| Documento inválido | PASS; se omitió el documento inválido y se mantuvo el nombre del comprador. |
| Minimización de datos | PASS; la proyección omitió el correo, teléfono y nombre de facturación distinto del contacto. |
| Autorización | PASS; organizador y comprador obtuvieron 403; visitante sin sesión obtuvo 401. |
| Caché y consistencia financiera | PASS; respuesta private, no-store y todos los importes originales de las ventas permanecieron iguales. |

Una primera aserción de QA comparó el teléfono por subcadena y produjo una coincidencia con los ceros iniciales de un RUC ficticio. Se corrigió la aserción para comprobar el valor completo y se repitieron todos los controles del endpoint con las mismas ventas, con resultado satisfactorio.

| Comprobación UI | Escritorio 1440 px | Móvil 390 px |
|---|---|---|
| Columna Comprador y documento debajo | PASS | PASS |
| Estado Identificación sin registrar | PASS | PASS |
| Búsqueda por nombre sin distinguir acentos | PASS | PASS |
| Búsqueda por número de cédula | PASS | PASS |
| Paginación de diez registros y segunda página | PASS | PASS |
| Desplazamiento horizontal de la tabla | PASS | PASS |
| Enmascarado de la celda del comprador | PASS | PASS |

Resultado final: API y UI aprobadas. TypeScript de frontend y backend sin errores. Las fixtures y scripts de prueba se mantuvieron fuera de Git y se detuvieron los entornos temporales. No se realizaron cobros ni movimientos reales. No se necesita migración de base de datos.
