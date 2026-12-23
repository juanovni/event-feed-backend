# Fase 3 — motor conversacional compartido web y WhatsApp

**Estado:** implementación validada en QA aislado. El ajuste de opacidad de fase 1 quedó publicado por separado en frontend, commit `bc25881`.

## Arquitectura y alcance

- `resolvePublicAssistant` concentra intención, FAQ, aclaración, búsqueda por nombre/ciudad/ubicación/fecha/presupuesto, mesas y métodos de pago públicos. Reutiliza `findCatalogEvents`, filtros existentes y `quotePayment` de solo lectura. La web adapta la respuesta a sus tarjetas; WhatsApp adapta el mismo resultado a texto, plantilla individual o carrusel.
- WhatsApp conserva el contexto de 30 minutos asociado al hash existente del remitente. La lectura admite los filtros planos históricos y el nuevo contexto con filtros, evento identificado y aclaración. No se usa el almacenamiento de contexto del navegador para WhatsApp. Se serializa la lectura/escritura del contexto por remitente; las consultas de catálogo y cotización usan el cliente de la misma transacción.
- La respuesta pública sobre compras propias dirige a `/tickets`, donde se exige sesión web y propiedad. Un número telefónico de WhatsApp, aunque coincida con una cuenta, no permite consultar compras, pagos, QR o entradas privadas. El endpoint privado web continúa autenticado.
- Se preserva el webhook firmado con HMAC, el ID de mensaje único, el canal de compra WHATSAPP mediante token y hash existentes, las plantillas y quick replies existentes, la verificación de una compra, el consentimiento y la ventana de atención. El texto se usa cuando una plantilla no puede representar la capacidad de una mesa, el número/tipo de tarjetas no es compatible o Meta rechaza expresamente la plantilla. Los enlaces de resultados y acciones contextuales con evento identificado por el motor conservan atribución.
- La búsqueda pública reutiliza límite de diez páginas y timeout de cuatro segundos. El inbox tiene lotes de diez y cuota de treinta claims recientes por remitente en un minuto para consultas de catálogo; se envía una advertencia al alcanzar el límite y se descartan consultas adicionales. Los comandos de consentimiento y verificación se procesan antes de esa cuota. Se preserva el orden por fecha de recepción/ID mediante lock y comprobación de mensajes anteriores pendientes o en proceso.
- La migración aditiva `20261223160000_whatsapp_inbox_claim_recovery` añade `claimedAt`, `handlingStartedAt` e índice de estado/fecha de claim. Tras dos minutos, se recuperan únicamente claims que aún no comenzaron a manejar el mensaje. Un mensaje con manejo iniciado o claim antiguo sin metadatos queda fallido por posible aceptación previa de Meta; un error ambiguo de transporte no genera reenvío automático. La finalización valida el claim original. La cola existente de confirmaciones de compra conserva su política propia.
- Al finalizar se elimina texto, ubicación y payload del botón del registro entrante, conservando ID, remitente, fecha y tipo necesarios para atribución y consentimiento. Se omiten detalles del proveedor en logs. Los registros históricos de mensajes anteriores al cambio requieren una política de retención separada.

## Configuración

Se emplean las variables WhatsApp actuales `ENABLE_WHATSAPP_CATALOG_REPLIES`, `ENABLE_WHATSAPP_AUTO_CONFIRMATION`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TOKEN`, `NEXT_PUBLIC_APP_URL` y las variables de plantilla/prefijo existentes. Las flags del asistente web siguen siendo opt-in. No se requieren credenciales IA ni nuevos paquetes.

**Migración:** aplicada exclusivamente a dos bases PostgreSQL temporales de QA. Antes de desplegar el backend de fase 3 en producción se debe aplicar la migración versionada y regenerar Prisma mediante el proceso de despliegue existente.

## Evidencias QA

Se ejecutaron las rutas HTTP reales del backend, los servicios reales de catálogo, contexto, webhook, inbox y atribución contra PostgreSQL 15.3 aislado. El transporte Meta e imágenes se interceptaron en memoria; todas las demás conexiones externas quedaron bloqueadas. No se usaron credenciales del proveedor ni se enviaron mensajes reales.

| Caso | Resultado |
|---|---|
| F301 Firma inválida, teléfono incorrecto y replay webhook; challenge | PASS, 401 firma inválida, 0 entradas fuera del teléfono, 1 registro y 0 reenvíos por replay |
| F302 Precio histórico web/WhatsApp y plantilla individual | PASS, $11,51 ambos, enlace resuelve canal WHATSAPP |
| F303 FAQ común y consulta privada por teléfono vinculado a comprador ficticio | PASS, FAQ equivalente, link /tickets, no datos privados |
| F304 Mesa VIP y contexto de ciudad, otro remitente aislado | PASS, $128,12, dos mesas, cuatro personas por mesa |
| F305 Ubicación compartida y lectura de contexto histórico plano | PASS, ubicación eliminada tras procesamiento, filtros anteriores conservados |
| F306 Carrusel y rechazo explícito de plantilla | PASS, tres tarjetas, subida de imágenes simulada, una respuesta alternativa en texto |
| F307 Consentimiento afirmativo, verificación de compra y revocación | PASS, consentimiento registrado, verificación vinculada y envío posterior bloqueado |
| F308 Ventana 24 h, timestamp futuro y quick replies | PASS, expirados/futuros omitidos, ayuda y nueva búsqueda conservadas |
| F309 Dos workers simultáneos | PASS, dos mensajes consecutivos procesados en orden, sin duplicados |
| F310 Claims abandonados y fallo ambiguo de transporte | PASS, 1 claim sin manejo recuperado, 2 ambiguos fallidos, ningún reenvío automático |
| F311 Cuota por remitente y reducción del payload | PASS, una advertencia, siguiente consulta omitida, texto eliminado y remitente de atribución preservado |
| F312 Nombre, elegibilidad de pago y evento gratuito | PASS, nombre encontrado en ambos canales, método SmartPay/PayPhone equivalente y $0 |
| F313 Impacto financiero y acceso | PASS, 1 ticket ficticio inicial, 0 intentos de pago y 0 canjes, conteos iguales antes/después |

La primera ejecución tuvo un fallo F307 porque la revocación ficticia estaba adelantada respecto al reloj; la política existente ignora timestamps futuros. Se corrigió el tiempo de la fixture, se añadió rechazo de timestamp futuro en inbox y se ejecutó nuevamente toda la batería en otra base temporal independiente. Resultado final: **13/13 PASS**. Los avisos de plantilla/carrusel y transporte fallido en consola correspondieron a las pruebas del fallback.

## Regresión web

El contrato público de web conserva `faqVersion`, `contextId`, tarjetas y acciones. La regresión del endpoint privado confirma que el comprador de la fixture puede consultar su total de $99,99; el organizador no obtiene ese registro, el endpoint público no devuelve tarjetas privadas y el catálogo autenticado conserva $11,51. Resultado: PASS.

Prisma generate, migraciones QA y TypeScript backend: PASS. OpenSpec validado. No se certificó el envío real de Meta ni se ejecutó carga productiva. Los JSON y fixtures generados para la auditoría se mantienen locales y fuera del alcance de publicación.

## Validación manual local

El usuario confirmó haber probado la fase 3 localmente. No se reportaron incidencias ni se aportaron pasos individuales o capturas adicionales. Esta confirmación complementa los 13 casos automatizados y la regresión web anteriores.
