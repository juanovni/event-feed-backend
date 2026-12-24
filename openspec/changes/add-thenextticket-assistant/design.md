## Context

La auditoría de frontend y backend de TheNextTicket identifica búsqueda WhatsApp determinista, contexto TTL, checkout, recuperación de pagos y tickets propios. El precio de `findCatalogEvents` en `src/services/whatsapp/whatsapp-catalog.service.ts` selecciona el tipo por `price` y calcula IVA, mientras los flujos actuales soportan precio público unificado. La base de esta propuesta es main `f088010`, coordinada con frontend main `9d1bbe5`.

## Goals / Non-Goals

**Objetivos:** una fuente de reglas de catálogo y precio, consulta pública sin login, consulta privada de solo lectura, seguridad y aislamiento de fallos. Reutilización de servicios y dependencias existentes.

**Fuera del alcance inicial:** iniciar/confirmar/cancelar pagos, emitir/canjear/revertir pases, aprobar transferencias, alterar stock, procesar devoluciones, IA generativa, RAG, microservicios y nuevas colas o almacenamiento.

## Decisions

### Reutilización

| Capacidad | Servicio actual | Adaptación propuesta |
|---|---|---|
| Catálogo público | `src/services/event/event.service.ts`, GET /events /events/nearby /events/slug/:slug | Búsqueda validada con filtros y paginación, precio y disponibilidad canónicos |
| Lenguaje natural | `src/services/whatsapp/whatsapp-catalog-filters.ts`, `whatsapp-catalog.service.ts` | Extraer la interpretación determinista y búsqueda al módulo existente de eventos; mantener adaptador de canal |
| Precio y mesa | `src/services/ticket/ticket-line-amounts.ts`, `EventTicketType`, `src/services/payment/payment.service.ts` | Reutilizar selección de precio canónico y capacidad de tableDetails; comparar con POST /payments/quote en QA |
| Pago propio | `src/services/payment/payment-recovery.service.ts`, GET /payments/attempts/:id /payments/pending | DTO privado mínimo, estado oficial, enlace de recuperación; comprobar propiedad |
| Entradas y acceso | GET /tickets/user /tickets/user/ticket/:id /admission/redemption-status; servicios tickets/admisión | Proyección privada de vigencia, ventana de acceso y canje sin token |
| WhatsApp | `whatsapp-inbox.service.ts`, `whatsapp-checkout-link.service.ts`, `whatsapp-chat-consent.service.ts` | Fase posterior: mantener contexto, enlaces atribuibles y consentimiento, fortalecer lease/reintentos y dedupe |
| Reembolsos | Rutas admin de liquidaciones y reversos | FAQ y orientación al soporte; futura lectura propia si existe contrato |
| Auth | Middleware de autenticación y validación de propiedad actual | Derivar identidad del request, sin aceptar userId arbitrario desde chat |

Definir router conversacional pequeño, reutilizando módulos existentes; la separación de adaptadores y política se justifica por la interfaz y los límites de acceso, sin duplicar lógica de dominio ni crear servicios paralelos. API propuesta `POST /api/assistant/messages` para consultas públicas y un contrato separado autenticado de lectura (ruta final por acordar con frontend). Respuestas tipadas `text`, `suggestions`, `eventCards`, `actionLink` y `handoff`; DTO privado con estados y enlaces protegidos. Sin sesión, una consulta privada recibe invitación a autenticarse sin confirmar existencia de recursos. En sesión, el actor se deriva del middleware.

### Política de consultas y seguridad

- En catálogo, validar publicación, fecha, archivo histórico, disponibilidad, vigencia, moneda, presupuesto sobre precio final y tipos disponibles. Usar orden y límites paginados; si falta ciudad/fecha/presupuesto relevante, pedir aclaración. No inferir edad, condiciones o asignación de mesa.
- Para estado de pagos usar lectura oficial, con propiedad en cada acceso. Excluir herramientas con efectos como `/payments/prepare`, `/payments/confirm`, `/payments/attempts/:id/check`, referencias SmartPay y reversos. Las acciones del comprador siguen en checkout/recuperación existentes.
- Para entradas, proyectar estado y accesos propios; nunca incluir tokens QR, referencias de seguridad, datos bancarios, comprobantes o información personal innecesaria.
- Contexto público efímero TTL propuesto 30 minutos y validación estricta Zod, longitud, límites por identidad/IP, paginación y timeout. No mezclar sesiones ni caché privada compartida.
- Rutas de notificaciones y Socket.IO requieren revisión separada antes de reutilizarse en conversación privada. No forman parte del MVP.
- FAQ aprobadas y versionadas; soporte humano mediante destino aprobado y datos mínimos consentidos. WhatsApp no autoriza datos privados por número telefónico; derivar a sesión web verificada.

### Disponibilidad y evolución

El asistente no interviene en el camino crítico del checkout/canje. Ante fallo del motor o límite, retornar respuesta de degradación y enlace al sitio. No crear tablas en MVP: contexto efímero, WhatsApp existente y métricas agregadas. IA queda para una fase posterior tras evaluar calidad, costo, privacidad, protección contra prompt injection y tool calling restringido al catálogo público.

## Risks / Trade-offs

- Antes de desplegar búsqueda compartida, probar paridad de precio final histórico y unificado entre web y WhatsApp, stock y eventos vigentes.
- Una interfaz nueva de lectura privada debe aprobar pruebas BOLA, token caducado y respuesta uniforme ante IDs ajenos.
- La carga de catálogo requiere límites, índices existentes y planes de consulta revisados en QA. Evitar cache compartida con datos privados y no bloquear pagos/admisión.

## Implementación de fase 1

El contrato de consulta pública es `POST /api/assistant/messages`, con `message`, `contextId` efímero y `eventSlug` opcional, respuesta estructurada y FAQ v1. Se reutiliza `interpretCatalogMessage`, `findCatalogEvents`, `publishedTicketAmounts` y cotización de solo lectura de `quotePayment` para métodos elegibles, sin devolver el token de cotización ni datos privados. Las flags de piloto, límites, casos QA y la revisión de proxy antes de producción constan en `qa-phase-1.md`.

## Implementación de fase 2

`POST /api/assistant/private/messages` aplica autenticación, existencia del usuario y propiedad en cada consulta de compras y accesos. El resumen de órdenes reutiliza la presentación de recuperación y la lectura de admisión reutiliza vigencia y ventanas efectivas, sin generar pases. El DTO omite datos sensibles y usa `Cache-Control: no-store`; el contexto privado no se persiste. Los UUID ajenos e inexistentes reciben la misma respuesta sin datos. Las pruebas de dos compradores, organizador, administrador, sesión caducada y ausencia de efectos se documentan en `qa-phase-2.md`.

## Implementación de fase 3

`resolvePublicAssistant` centraliza intenciones públicas, FAQ y catálogo; la web guarda contexto efímero en memoria y WhatsApp usa el contexto TTL de PostgreSQL por hash de remitente, compatible con filtros planos previos. El adaptador conserva enlaces atribuidos, plantillas y consentimiento. Las operaciones privadas continúan en el contrato web autenticado. La recuperación de inbox distingue claim sin manejo iniciado de manejo con entrega potencialmente ambigua mediante dos campos aditivos; solo el primero se reencola. El orden por remitente, la cuota y los payloads reducidos preservan contexto y limitan repetición. Ver `qa-phase-3.md` para migración y evidencias.


## Implementación de fase 4

El clasificador opcional de lenguaje público aporta una categoría de un conjunto cerrado a partir de expresiones de descubrimiento reconocidas localmente. La API Responses recibe solo vocabulario permitido, sin texto libre, contexto, identificadores, ciudad, ubicación ni precios. Se fuerza una función estricta y se valida su argumento con Zod. El backend genera las respuestas usando el catálogo y las FAQ existentes, sin una segunda llamada al modelo. El presupuesto explícito se interpreta con las reglas locales y uno ambiguo se solicita antes de buscar. WhatsApp realiza la llamada antes de abrir la transacción de contexto por remitente y dispone de activación separada. La interfaz web y el contrato HTTP permanecen compatibles.

La integración está desactivada por defecto, con límite diario por proceso, máximo dos llamadas simultáneas, 4 s de timeout del proveedor y 200 tokens de salida. La operación web y WhatsApp dispone de 5,5 s; el cliente web conserva 6,5 s. Se precisan las correspondencias del vocabulario de Ecuador (por ejemplo, bailar y rumba → fiesta) y se valida la función estructurada. GPT-6 Luna es el modelo evaluado en QA real, con razonamiento desactivado para esta clasificación cerrada y configuración mediante `ASSISTANT_AI_MODEL`. La solicitud configura `store:false`; antes de piloto se debe revisar la retención aplicable al proyecto y la política del canal. [Contrato de herramientas](https://developers.openai.com/api/docs/guides/function-calling) · [Controles de datos](https://developers.openai.com/api/docs/guides/your-data). Evidencias y configuración en `qa-phase-4.md`.


## Orientación de compra por nombre del evento

El motor interpreta expresiones explícitas de compra y reserva, como «¿Cómo compro entradas para Rock en vivo?», antes de responder la FAQ genérica. El nombre indicado reemplaza filtros y evento previo; también se acepta la consulta de compra en el contexto de un detalle o resultado seleccionado. Se conserva la búsqueda determinista de eventos publicados y vigentes, localidades a la venta y precio oficial. Si la coincidencia es única, se entrega la tarjeta reutilizada del catálogo con los pasos del checkout. Si existen varias coincidencias se solicita elegir el evento correcto. La asistencia gratuita recibe orientación a su registro; si falta una coincidencia disponible se ofrece Explorar.

La web renderiza los pasos y la tarjeta con sus componentes existentes. WhatsApp compone los pasos con el resultado y enlace atribuido, utilizando el formato de texto para conservar ambos contenidos. El mecanismo no reserva inventario, crea órdenes ni llama a OpenAI. Ver `qa-phase-1.md`, sección Compra por nombre del evento.
