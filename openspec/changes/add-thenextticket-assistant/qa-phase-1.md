# Fase 1 — asistente web público

**Estado:** implementado y verificado en QA aislado; requiere las flags del piloto para aparecer. No se implementaron consultas privadas ni modificaciones financieras conversacionales.

## Implementación

- Home y Explorar muestran un launcher verde neón, diálogo no modal en escritorio y bottom sheet modal en móvil/tablet. En Explorar se coloca a la izquierda del contenido para preservar la vista previa derecha. La conversación permite minimizar, cerrar, reiniciar con confirmación y usar sugerencias. Las tarjetas reutilizan paleta, componentes de marca y utilidades de eventos, moneda, fecha y lugar.
- Detalle y checkout tienen ayuda inline bajo demanda; al abrir checkout, se retira el asistente del detalle y se utiliza el que pertenece al modal actual. Confirmación, Mis entradas y perfil disponen de ayuda general. El launcher se limita a Home y Explorar. No se incluye conversación en la vista del QR, administración ni proveedor externo.
- Se reutilizan `eventApi`, autenticación y enlaces del sitio. El backend reutiliza interpretación de filtros WhatsApp, búsqueda compartida de eventos, cálculo de precio publicado, elegibilidad y cotización de pago. Comprueba tipos disponibles, incluyendo mesas VIP con capacidad y ubicación declarada.
- `POST /api/assistant/messages` es público. Recibe `message` (máximo 180 caracteres), `contextId` opcional y `eventSlug` opcional; devuelve contexto opaco, versión FAQ, texto, sugerencias, tarjetas públicas y acciones permitidas. No recibe userId ni identificadores de compras, ni devuelve token de pago o QR. Las consultas privadas únicamente orientan al flujo existente de autenticación/Mis entradas.
- FAQ v1 con contenido operativo basado en los servicios existentes; el asistente explica que las condiciones de edad y reembolso dependen del evento/revisión. No afirma aprobación, estado de pago ni condiciones inventadas.
- Contexto de filtros en memoria, 30 minutos, máximo 2.000 (limpieza periódica), sin guardar conversación completa. Límite de solicitud JSON de 2 KB, 30 consultas/min por IP, máximo 8 operaciones concurrentes, timeout de 4 segundos y hasta 10 páginas de candidatos por consulta pública. Se mantiene independiente de compra/canje. La IP procede de Express; antes de desplegar con proxy debe comprobarse que el límite refleja la identidad de red esperada y no limita todos los visitantes de una instancia.
- Métricas de apertura, respuesta y clic en evento reutilizan el mecanismo Clarity del catálogo bajo consentimiento; el contenido de chat está enmascarado. El impacto de conversión y la carga en producción se medirán en un piloto posterior.

## Configuración

| Aplicación | Variable |
|---|---|
| Backend | `ASSISTANT_PUBLIC_ENABLED=true` |
| Frontend | `NEXT_PUBLIC_ASSISTANT_ENABLED=true` |

Las flags son opt-in por diseño. En ausencia de la variable backend, el endpoint retorna 503; en ausencia de la variable frontend, no se renderiza la asistencia. Reiniciar backend y recompilar/iniciar frontend al cambiar las variables. No se requieren migraciones, dependencias nuevas ni credenciales de IA.

## QA integrado

PostgreSQL 15.3 temporal y datos ficticios en loopback, API real sin workers de proveedores y con escrituras HTTP financieras bloqueadas (se permite únicamente el endpoint del asistente y cotización sin efectos). El frontend se ejecutó en copia temporal con fuente de respaldo, flags activadas, URL QA y conexiones externas bloqueadas en Playwright.

| Caso | Resultado |
|---|---|
| A01. Búsqueda pública Guayaquil y presupuesto, con 8 entradas activas | PASS, $11,51 coincide con cotización real; agotada y vencida excluidas |
| A02. Fin de semana y aclaración de ciudad con contexto | PASS, Guayaquil filtra correctamente y Quito queda fuera |
| A03. Mesas VIP y seguimiento de ciudad | PASS, mesa unificada $128,12, 2 disponibles, 4 personas por mesa |
| A04. Método de pago con y sin SmartPay elegible | PASS, respuesta coincide con cotización, sin exponer cuenta ni alias |
| A05. FAQ IVA y restricciones de edad | PASS, explicación y remisión a condiciones declaradas |
| A06. Pregunta de pago propio, inyección e intento de userId arbitrario | PASS, enlace protegido, sin datos privados, campo adicional HTTP 400 |
| A07. Sin resultados | PASS, ofrece aclaración y Explorar |
| A08. Consulta de precio en evento contextual | PASS, únicamente opciones disponibles y $11,51 |
| A09. Consulta sin sesión y proyección pública | PASS, sin IDs internos, política de precios, tokens ni credenciales |
| A10. Límites de entrada y rate limit | PASS, 2 KB HTTP 413, 181 caracteres HTTP 400, cuota HTTP 429 |
| A11. Regresión WhatsApp | PASS, formateador real devuelve $11,51 y excluye ofertas no disponibles, sin enviar mensajes |
| A12. Búsqueda explícita por nombre, aclaración, versión de FAQ y flag apagada | PASS, evento correcto $11,51, versión 1 y HTTP 503 |

Primera ejecución de A04 utilizó una configuración de piloto incompleta y el propio checkout devolvió SmartPay no disponible. Se repitió con el organizador piloto ficticio explícito y ambos métodos coincidieron con el checkout. No hubo conexión a producción ni transferencia de dinero.

## Playwright (evidencia en repositorio frontend)

| Caso | Resultado | Evidencia local |
|---|---|---|
| UI01. Desktop 1440×900, Home sin sesión, catálogo, minimizar y restaurar historial | PASS, precio $11,51, diálogo no modal | `output/playwright/assistant-phase1/desktop-result.png` |
| UI02. Desktop Explorar, FAQ IVA y panel sin cubrir vista previa | PASS | `desktop-explore-faq.png` |
| UI03. Móvil 390×844 y 360×800, contexto de mesas, cupo/capacidad, reinicio y ancho | PASS | `mobile-table.png`, `mobile-360.png` |
| UI04. Móvil detalle y checkout, método oficial y FAQ en el modal único | PASS, CTA disponible | `mobile-detail-help.png`, `mobile-checkout-help.png` |
| UI05. Fallo de API y salida a Explorar | PASS, reintento y enlace normal disponibles | `desktop-fallback.png` |
| UI06. Tablet 768×1024, consulta privada redirigida y Escape | PASS; viewport 768 y scroll 768, panel cerrado y foco restaurado al launcher | `tablet-private-query.png` |

Las cinco primeras pruebas produjeron resultados PASS en una ejecución completa; se repitieron después del ajuste de cabecera y estilo principal, con capturas actualizadas. La última ejecución agrupada terminó al finalizar la sesión de CLI; el caso de tablet se comprobó mediante captura y verificación independiente de foco y ancho. Las conexiones externas bloqueadas a tiles de mapa y el fallo intencional del endpoint aparecen en consola y eran parte del aislamiento.

No se emitió un QR real: la exclusión de esas pantallas y del proveedor externo se comprobó por alcance de montaje/rutas, y la consulta privada y su retorno a autenticación se verificaron en QA. No se certifica canje o conversión de producción en esta fase.

## Validación técnica

- TypeScript backend y frontend: PASS.
- ESLint habitual: falla por configuración existente circular de compatibilidad Next 16. Verificación directa de los archivos nuevos del asistente con la configuración flat actual de Next: PASS. La página preexistente de confirmación tiene una infracción de `react-hooks/set-state-in-effect` en el manejo previo de `window.location.search`, fuera del cambio.
- Base QA al final: 0 intentos de pago, 0 tickets/órdenes, 0 canjes y 0 movimientos SmartPay. No se enviaron mensajes reales ni se activaron proveedores.
- Las consultas privadas de estado propio, handoff productivo y personalización quedan en fases posteriores. Las cifras de conversión y rendimiento de producción siguen pendientes de piloto.


## Compra por nombre del evento

Se probó «¿Cómo compro entradas para Rock en vivo?» contra la aplicación HTTP real y PostgreSQL aislado. Se creó un evento ficticio con ese nombre, una localidad vigente, una agotada y una vencida, y se prepararon eventos ocultos, archivados y gratuitos para la regresión. Antes de la corrección, la consulta devolvía únicamente la FAQ genérica, ningún resultado y el enlace Explorar eventos, aunque el checkout de QA cotizaba $11,51.

Tras corregir la interpretación del nombre y la orientación de compra, se repitió la batería completa.

| Caso | Resultado |
|---|---|
| Q1 Consulta exacta y tarjeta | PASS; cinco pasos, precio de $11,51 igual a la cotización, ocho entradas disponibles; agotadas, vencidas y eventos ocultos excluidos. |
| Q2 Variantes naturales | PASS; cuatro expresiones de compra y reserva por nombre. |
| Q3 Cambio de evento | PASS; el nombre solicitado sustituyó el evento previo. |
| Q4 Contexto de detalle y seguimiento | PASS; pregunta general en el detalle y referencia a ese evento. |
| Q5 FAQ sin nombre ni contexto | PASS; orientación general y enlace Explorar. |
| Q6 Agotado o inexistente | PASS; respuesta de falta de disponibilidad sin tarjetas inexistentes. |
| Q7 Asistencia gratuita | PASS; indicación Confirmar asistencia, sin requerir pago. |
| Q8 Usuario autenticado | PASS; misma tarjeta pública, consultas privadas de compra conservadas. |
| Q9 Canal compartido WhatsApp | PASS; texto de pasos, ocho unidades y enlace atribuido al evento; sin envío real. |
| Q10 Integridad financiera | PASS; cero órdenes, cero intentos de pago y ocho unidades antes y después. |

**10/10 PASS**. OpenAI estuvo deshabilitado durante estas pruebas y se bloquearon conexiones externas. TypeScript backend: PASS.

### Navegador con API real de QA

Playwright en Chromium, con el frontend temporal conectado a la misma base aislada a través del backend real.

| Viewport | Pasos | Precio | Disponibilidad | Ver evento |
|---|---:|---:|---:|---|
| Escritorio 1440 × 900 | 5 | $11,51 | 8 | PASS; navegación al detalle y renderizado del título de Rock en vivo |
| Móvil 390 × 844 | 5 | $11,51 | 8 | PASS; navegación al detalle y renderizado del título de Rock en vivo |

En la primera prueba de navegación, la URL ficticia de imagen no estaba permitida por la configuración de Next. Se cambió exclusivamente la imagen de la fixture a un recurso local y se repitieron los dos casos, validando también el renderizado del detalle. No se modificó el frontend. Los valores son de QA y no corresponden a ventas reales. Los servidores temporales y la base desechable se cerraron; las fixtures, scripts y resultados detallados se mantuvieron fuera de Git.
