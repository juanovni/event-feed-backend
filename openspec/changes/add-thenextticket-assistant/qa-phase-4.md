# QA fase 4 — Clasificación selectiva de lenguaje público

## Alcance y configuración

Se reutiliza el motor web y WhatsApp. La integración con Responses API solicita una sola función estricta, que devuelve una categoría permitida. La petición contiene únicamente expresiones reconocidas del vocabulario público, no el mensaje completo ni datos de sesión, ubicación, identificadores o estados financieros. El servidor interpreta ciudad, fecha y presupuesto y obtiene disponibilidad y precio del catálogo oficial. Las consultas privadas continúan en las rutas autenticadas.

Configuración del backend:

| Variable | Uso |
|---|---|
| ASSISTANT_AI_ENABLED | true para activar el clasificador; apagado por defecto |
| ASSISTANT_AI_WHATSAPP_ENABLED | true para habilitarlo adicionalmente en WhatsApp; apagado por defecto |
| ASSISTANT_AI_MODEL | ID de modelo compatible con Responses API y herramientas estrictas; obligatorio si se activa |
| OPENAI_API_KEY | Credencial del proyecto en el backend; nunca en el frontend |
| ASSISTANT_AI_DAILY_LIMIT | 100 llamadas por día UTC y proceso por defecto; 0 desactiva llamadas |

En la primera ejecución se mantuvieron las flags existentes de los canales, dos llamadas simultáneas, 1,5 s de timeout y 200 tokens de salida por solicitud. El plazo se ajustó en la repetición real descrita al final. Los intentos fallidos consumen cuota. Los logs agregados excluyen contenido e identificadores. La cuota reside en memoria y reinicia al reiniciar el proceso; no representa un presupuesto distribuido. El modelo, la calidad real, el costo y las condiciones de retención y del canal se deben validar antes del piloto productivo. [Function calling](https://developers.openai.com/api/docs/guides/function-calling) · [Data controls](https://developers.openai.com/api/docs/guides/your-data).

## Evidencias

Primera ejecución: 8/8 PASS. Tras incorporar flag independiente de WhatsApp y métricas agregadas, se repitieron los casos en otra base PostgreSQL 15.3 aislada con las 80 migraciones versionadas. Los transportes OpenAI y Meta se interceptaron en memoria con valores ficticios; otras conexiones externas se rechazaron. El HTTP de web, webhook, inbox y catálogo fueron reales en localhost. Dos pruebas complementarias ejecutaron los servicios directamente contra la misma base aislada.

| Caso | Resultado |
|---|---|
| F401 Consulta determinista, FAQ y nombre | PASS; 0 llamadas proveedor, precio oficial $11,51 |
| F402 Lenguaje ambiguo y aclaración de ciudad y presupuesto | PASS; una llamada con la palabra bailar, ciudad Guayaquil, presupuesto $20, opción $11,51 |
| F403 WhatsApp con clasificación habilitada | PASS; misma opción del catálogo, remitente ausente de la petición al proveedor |
| F404 Consultas privadas, datos sensibles, inyección y pagos | PASS; 0 llamadas; comprador propio $99,99, organizador ajeno 0 registros |
| F405 Argumento monetario no permitido, herramienta ajena y llamadas duplicadas | PASS; tres respuestas inválidas rechazadas |
| F406 Indisponibilidad y timeout | PASS; respuesta determinista; búsqueda directa disponible |
| F407 Cuota agotada y flag general apagada | PASS; 0 llamadas adicionales |
| F408 Integridad financiera y de acceso | PASS; 1 ticket ficticio, 0 intentos y 0 canjes antes y después |
| F409 Flag independiente WhatsApp | PASS; 0 llamadas adicionales con flag de canal apagada |
| F410 Presupuesto explícito | PASS; $10 excluye opción de $11,51; $20 permite la misma opción |
| F411 Concurrencia y credencial ausente | PASS; 2 llamadas concurrentes aceptadas, tercera omitida, 0 llamadas sin clave |

Resultado final: **11/11 PASS**. TypeScript backend y validación estricta OpenSpec. El proveedor real y los costos efectivos siguen pendientes de validación en un piloto autorizado. El contrato de frontend no cambió; esta batería verificó HTTP y servicios, sin una sesión de navegador nueva. Las fixtures, scripts y resultados detallados se conservan fuera del commit. No se enviaron mensajes reales ni se generaron pagos o canjes.

## Validación adicional con OpenAI real (QA aislado)

El modelo configurado localmente fue `gpt-4.1-mini`; OpenAI devolvió el snapshot `gpt-4.1-mini-2025-04-14`. Se ejecutó la aplicación HTTP real sobre una nueva base PostgreSQL 15.3 desechable con las 80 migraciones. Se usó la clave existente únicamente para la API de OpenAI; PayPhone, SmartPay y Meta permanecieron sin llamadas externas. No se modificó el código de la aplicación para esta comprobación.

| Caso | Resultado |
|---|---|
| R401 Catálogo y cotización, disponibilidad, exclusión de agotadas, vencidas, borradores y archivados | PASS; $11,51 y 3 unidades, 0 llamadas a IA |
| R402 Búsqueda ambigua con presupuesto $20 | FAIL; timeout de OpenAI a 1.510 ms |
| R403 Presupuesto inferior $10 con clasificación | FAIL; timeout de OpenAI a 1.502 ms |
| R404 Aclaración de ciudad y presupuesto con clasificación | FAIL; OpenAI devolvió general en vez de fiesta, 1.384 ms |
| R405 Mesa de precio unificado y FAQ | PASS; $128,12, 2 mesas, capacidad 4 por mesa, 0 llamadas a IA |
| R406 Compras y pagos privados contra servicios existentes | PASS; PayPhone aprobado $11,51, SmartPay pendiente $23,00, consultas ajenas 0 registros, 0 llamadas a IA |
| R407 Acceso propio contra servicio de admisión | PASS; 1 acceso propio, 0 accesos ajenos, sin token QR, 0 llamadas a IA |
| R408 Búsqueda ambigua con sesión | FAIL; timeout de OpenAI a 1.504 ms |
| R409 Privacidad y ausencia de efectos | PASS; 2 tickets, 2 intentos, 1 pase y 0 canjes antes y después; 0 llamadas a IA |
| R410 Segunda categoría, recital | PASS; concierto, precio $23,00 igual a cotización, 1.341 ms |

Resultado de la batería real: **6/10 PASS; 4/10 FAIL**. Las cuatro respuestas HTTP del asistente se obtuvieron correctamente, pero no cumplieron el criterio de clasificación selectiva. La integridad del catálogo determinista y las consultas privadas fue verificada.

### Uso y latencia

Se realizaron cinco intentos de proveedor durante la batería y tres llamadas de diagnóstico directas con margen de seis segundos. El diagnóstico no representa la latencia del servicio de la aplicación ni modifica su configuración. Una variante de instrucciones indicó explícitamente que bailar corresponde a fiesta; el proveedor devolvió esa categoría. El mismo contrato original siguió devolviendo general para bailar con mayor margen, lo que confirma un problema de clasificación aparte del tiempo de espera.

| Consulta / modalidad | Entrada | Salida | Tokens totales | Latencia proveedor | Estimación USD |
|---|---:|---:|---:|---:|---:|
| bailar, aplicación, categoría general | 113 | 6 | 119 | 1.384 ms | 0,0000548 |
| recital, aplicación, concierto | 112 | 8 | 120 | 1.341 ms | 0,0000576 |
| bailar, diagnóstico contrato original | 113 | 6 | 119 | 1.847 ms | 0,0000548 |
| recital, diagnóstico contrato original | 112 | 8 | 120 | 1.154 ms | 0,0000576 |
| bailar, diagnóstico instrucciones precisadas | 139 | 7 | 146 | 1.358 ms | 0,0000668 |

Tres intentos abortados no devolvieron usage; su consumo y costo quedan sin verificar. El uso devuelto en las cinco llamadas completadas fue 624 tokens y el costo estimado USD 0,0002916 a tarifa estándar pública, antes de impuestos y excluyendo los intentos sin usage. Las consultas deterministas, FAQ y privadas probadas realizaron cero llamadas al proveedor y por tanto cero tokens de OpenAI. La documentación oficial indica $0,40 por millón de tokens de entrada y $1,60 por millón de salida para este modelo. No hubo tokens cacheados. [Tarifa](https://developers.openai.com/api/docs/models/gpt-4.1-mini) · [Calendario de retiro del modelo](https://developers.openai.com/api/docs/deprecations).

### Hallazgos de la primera ejecución real

- Ajustar y repetir pruebas del límite de 1,5 s. Se observó una respuesta válida del mismo contrato con 1.847 ms en diagnóstico.
- Mejorar la interpretación de expresiones regionales de búsqueda; bailar se clasificó como general en dos respuestas reales. Las instrucciones precisadas produjeron fiesta en una comprobación diagnóstica; falta repetir integración.
- Evaluar un modelo vigente antes del piloto. El proveedor informa retiro anunciado de GPT-4.1 mini el 14 de enero de 2027 y recomienda GPT-6 Luna; no se cambió el modelo en el ambiente local.
- El requisito de aceptación de piloto real permanece pendiente. No se verificaron cargos en el panel de facturación de OpenAI; las estimaciones provienen de usage.


## Repetición tras correcciones con GPT-6 Luna

Se verificó el acceso a `gpt-6-luna` mediante el listado real de modelos (HTTP 200) y se seleccionó por su vigencia, soporte de llamada a funciones y tarifa de bajo costo. El código precisa la clasificación del vocabulario público ecuatoriano, incluidos bailar/rumba → fiesta, recital/orquesta → concierto, obra/comedia → teatro y deportes. Para Luna envía `reasoning.effort: none`; mantiene la herramienta estricta, la minimización de datos, los límites de llamadas y los 200 tokens de salida. El tiempo de espera del proveedor aumentó de 1,5 a 4 s, con límite total de 5,5 s en web y WhatsApp y 6,5 s del cliente web. Se conserva el fallback determinista.

La prueba utilizó una nueva base PostgreSQL aislada con las 80 migraciones, la aplicación HTTP real y cinco llamadas de clasificación reales. La variable `ASSISTANT_AI_MODEL=gpt-6-luna` se proporcionó únicamente al proceso de QA, sin cambiar la configuración habitual local ni producción. No hubo llamadas a Meta, PayPhone ni bancos.

| Caso | Resultado confirmado | Llamadas OpenAI |
|---|---|---:|
| R401 Catálogo y cotización; exclusión de agotadas, vencidas, borradores y archivados | PASS; $11,51 y 3 unidades | 0 |
| R402 Búsqueda ambigua con presupuesto $20 | PASS; fiesta, $11,51, 3 unidades; HTTP asistente 1.258 ms | 1 |
| R403 Presupuesto inferior $10 | PASS; 0 eventos; HTTP asistente 800 ms | 1 |
| R404 Aclaración de ciudad y presupuesto | PASS; fiesta, ciudad y presupuesto; $11,51; seguimiento sin llamadas adicionales | 1 |
| R405 Mesa unificada y FAQ | PASS; $128,12 coincide con cotización, 2 mesas y capacidad 4 | 0 |
| R406 Compras y pagos privados | PASS; PayPhone aprobado $11,51, SmartPay pendiente $23,00, consultas ajenas 0 registros | 0 |
| R407 Acceso propio y aislamiento | PASS; 1 acceso propio, 0 accesos ajenos, sin token QR | 0 |
| R408 Búsqueda pública con sesión | PASS; fiesta, precio $11,51; HTTP asistente 831 ms | 1 |
| R409 Privacidad y ausencia de efectos | PASS; 2 tickets, 2 intentos, 1 pase, 0 canjes antes y después | 0 |
| R410 Segunda categoría, recital | PASS; concierto, precio $23,00 igual a cotización; HTTP asistente 864 ms | 1 |

**10/10 PASS**, frente a 6/10 de la ejecución previa. Las cinco respuestas reales completaron con HTTP 200 y clasificación correcta. La regresión F401–F411 se repitió en otra base aislada con transporte simulado: **11/11 PASS**, incluyendo timeout del proveedor, rechazo de herramientas inválidas, cuota, concurrencia y activación por canal WhatsApp. TypeScript backend: PASS.

### Consumo real de GPT-6 Luna

| Caso | Entrada | Salida | Total | Latencia proveedor | Estimación USD |
|---|---:|---:|---:|---:|---:|
| R402 bailar | 288 | 21 | 309 | 1.236 ms | 0,0000393 |
| R403 bailar | 288 | 21 | 309 | 780 ms | 0,0000393 |
| R404 bailar | 288 | 21 | 309 | 1.143 ms | 0,0000393 |
| R408 bailar | 288 | 21 | 309 | 811 ms | 0,0000393 |
| R410 recital | 287 | 22 | 309 | 848 ms | 0,0000397 |
| Total | 1.439 | 106 | 1.545 | 964 ms promedio | 0,0001969 |

Se observaron cero tokens de razonamiento y de caché. Se utiliza la tarifa estándar oficial de USD 0,10 por millón de tokens de entrada y USD 0,50 por millón de salida. La estimación media es USD 0,00003938 por clasificación, equivalente a USD 0,0394 por 1.000, USD 0,3938 por 10.000 y USD 3,938 por 100.000 clasificaciones con esta mezcla de consultas. El costo de la frase bailar disminuye aproximadamente 28 % frente al valor anterior de USD 0,0000548, aun con más tokens de instrucciones. Las consultas deterministas y privadas probadas consumieron cero tokens del proveedor. Los valores corresponden a usage y precio publicado, antes de impuestos, y no constituyen una factura real. [Modelo y tarifa](https://developers.openai.com/api/docs/models/gpt-6-luna).

El piloto productivo, las políticas de retención y las métricas de demanda a escala permanecen pendientes. El entorno QA aislado se detuvo; la configuración habitual local no fue cambiada y los resultados detallados y fixtures se mantienen fuera de Git.
