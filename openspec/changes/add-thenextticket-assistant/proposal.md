## Why

TheNextTicket tiene servicios de catálogo, compra, recuperación de pagos, entradas y WhatsApp que ya cubren gran parte de la asistencia. La propuesta busca reutilizarlos en un motor conversacional determinista compartido y corregir la posible discrepancia identificada entre `EventTicketType.price` utilizado por WhatsApp y `publicPriceCents` empleado en precio unificado.

## What Changes

- Extraer y adaptar las reglas de búsqueda dentro de eventos y reutilizar los filtros conversacionales de WhatsApp para obtener resultados publicados, vigentes, disponibles y con precio público canónico.
- Exponer contratos limitados de asistencia pública y, como incremento posterior del MVP, proyecciones privadas de solo lectura para órdenes, estados de pago, entradas y acceso propios.
- Reutilizar validación de sesión, propiedad, cotización, recuperación de compras, admisión y consentimiento de canal.
- Coordinar frontend `add-thenextticket-assistant`; conservar reglas, FAQ versionadas y contexto efímero como primera entrega.
- Adaptar WhatsApp al mismo motor preservando atribución, consentimiento y fiabilidad en fase posterior.

## Capabilities

### New Capabilities

- `assistant-service`: consultas conversacionales públicas y privadas con política de herramientas y reutilización de servicios actuales.

## Impact

Afecta módulos actuales de eventos, precios, pagos, tickets, admisión, autenticación y WhatsApp, mediante adaptaciones y una interfaz conversacional mínima. Se propone comenzar sin migraciones ni dependencias nuevas. Fuera del MVP quedan IA generativa, RAG, Redis, BullMQ, acciones financieras conversacionales y operación de Experience. Las tareas de implementación requieren aprobación.
