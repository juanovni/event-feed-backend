# Fase 0 — paridad de precios y disponibilidad

**Resultado:** 15 comprobaciones satisfactorias (9 integración inicial, 3 regresiones complementarias de backend y 3 escenarios Playwright). Entorno aislado, datos ficticios.

## Cambios

- El catálogo recibe `salePriceCents` del backend para tipos históricos y unificados. El frontend conserva compatibilidad con respuestas anteriores y presenta únicamente los tipos cuya venta está vigente y tiene cupo.
- Explorar muestra el mínimo disponible; el detalle y checkout identifican tipos agotados/vencidos y deshabilitan su selección. La etiqueta de moneda histórica USA se presenta como USD.
- El backend mueve la búsqueda de WhatsApp al módulo existente de eventos, reutiliza el cálculo del precio publicado y la validación del checkout. Incluye eventos gratuitos, excluye archivados/no publicados/finalizados y pagina candidatos. El filtro de presupuesto opera sobre el importe final.
- Se mantiene el precio histórico del esquema unificado ante cambios posteriores en la tasa.

## Resultados financieros en centavos

| Tipo ficticio | Catálogo web / HTTP | Cotización 1 unidad | Cotización 2 unidades | WhatsApp mínimo del evento |
|---|---:|---:|---:|---:|
| General histórica, base 10,01 | 1.151 | 1.151 | 2.302 | 1.151 |
| Mesa histórica, base 100 | 11.500 | 11.500 | 23.000 | 1.151 |
| General unificada, neto 10 | 1.282 | 1.282 | 2.564 | 1.282 |
| Mesa unificada | 12.812 | 12.812 | 25.624 | 1.282 |
| Entrada gratuita en evento mixto | 0 | 0 | 0 | 0 |
| Entrada pagada en evento mixto | 2.300 | 2.300 | 4.600 | 0 |

El importe unificado corresponde a las tasas ficticias vigentes de la configuración de QA; no es una nueva tarifa de producción.

## Verificación de integración

- Paridad mediante rutas HTTP reales `GET /api/events`, `GET /api/events/slug/:slug` y `POST /api/payments/quote` con JWT local. La respuesta real del formateador WhatsApp se generó con un mensaje entrante ficticio; no se invocó el proveedor ni se enviaron notificaciones.
- Tipos agotados, vencidos y eventos archivados, finalizados y no publicados rechazados en cotización y excluidos de recomendaciones de WhatsApp. El catálogo público general excluye archivados, finalizados y no publicados y puede mostrar evento futuro sin cupos con estado no disponible.
- Presupuesto exclusivo de $12,82 excluye la general unificada y presupuesto inclusivo la incluye; «menos de $20» produce límite de 1.999 centavos.
- 101 candidatos por encima de presupuesto precedían al candidato elegible; la búsqueda paginada lo encontró por 230 centavos.
- Evento sin entradas de costo cero se ofrece como gratuito mediante el flujo de asistencia existente.
- Evento mixto con entrada gratuita y pagada: WhatsApp muestra «Desde $0,00 (IVA incluido)» en la repetición final, manteniendo la diferencia entre un evento gratuito y uno mixto.
- IVA simulado de 15% a 12%: histórico 1.121 centavos, unificado conserva 1.282; los tres canales coinciden.
- Filtros del mapa: precio unificado cero aparece en gratuito; evento mixto en ambos; agotados y vencidos no cuentan como oferta pagada. Cotización y búsqueda del unificado cero devolvieron 0.
- Al final de las pruebas hubo 0 intentos de pago, 0 órdenes/tickets y 0 canjes en la base QA.

## Playwright (evidencias en el repositorio frontend)

| Caso | Resultado | Evidencia |
|---|---|---|
| Detalle y checkout histórico; agotada y vencida deshabilitadas | PASS, $11,51 | `output/playwright/assistant-phase0/qa-legacy-detalle.png`, `qa-legacy-checkout.png`, `qa-legacy-checkout-movil.png` |
| Detalle y checkout unificado | PASS, $12,82 | `output/playwright/assistant-phase0/qa-unified-detalle.png`, `qa-unified-checkout.png`, `qa-unified-checkout-movil.png` |
| Explorar, excluye localidades agotadas y vencidas del mínimo | PASS, $11,51 | `output/playwright/assistant-phase0/catalogo-legacy.png` |

Se usaron escritorios 1440×900 y móviles 390×844, la copia temporal de Next.js con fuente local de respaldo, la API real restringida a GET y POST de cotización, y PostgreSQL 15.3 dedicado al QA en loopback. Todos los intentos de conexiones externas del navegador fueron bloqueados. Una primera ejecución visual falló porque la imagen ficticia no estaba en la allowlist de Next.js; se sustituyó solo en los registros QA por una imagen local y los tres casos pasaron. Un arranque inicial de Next se detuvo antes de abrir el navegador al detectar que estaba en el directorio habitual; las verificaciones se ejecutaron exclusivamente en la copia temporal con variables ficticias.

TypeScript frontend y backend: PASS. La implementación del asistente conversacional público, las FAQ aprobadas, los contratos finales de su interfaz y las consultas privadas siguen pendientes de la fase correspondiente. No se ejecutaron pagos, confirmaciones, desembolsos, ingresos ni mensajes reales.
