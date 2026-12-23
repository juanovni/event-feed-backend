# Fase 2 — consultas privadas autenticadas

**Resultado:** implementado y validado en QA aislado. 11 casos de backend (10 de API y una regresión complementaria), 4 escenarios Playwright. Ninguna operación financiera real.

## Alcance implementado

- El asistente público conserva su endpoint `POST /api/assistant/messages`. El cliente autenticado utiliza `POST /api/assistant/private/messages`, con el middleware de autenticación actual y comprobación de existencia del usuario. Ambos endpoints conservan las flags de fase 1. La misma sesión permite seguir haciendo consultas públicas y FAQ.
- La identidad se obtiene del JWT verificado en servidor. El DTO de solicitud mantiene schema estricto; no admite `userId`, roles, IDs de actor ni filtros arbitrarios. Si se escribe un identificador de compra/intento o entrada, se aplica el filtro de propiedad también para ese recurso. Un ID ajeno y uno inexistente devuelven la misma respuesta sin datos.
- Se reutiliza la presentación de estados de `payment-recovery.service.ts` para PayPhone/SmartPay. Las compras muestran importe registrado, fecha, método, estado y enlace interno autorizado. Los estados pendientes, revisión, confirmados, rechazados, cancelados y vencidos proceden del backend. Se devuelve como máximo cinco resultados recientes y se ofrece Mis entradas para consultar el resto.
- Se reutilizan `passTiming` y `hasFreeAdmission` para vigencia y ventanas de ingreso. El resumen de acceso proyecta unidades disponibles, canjeadas, reembolsadas, vencidas, ingreso anticipado/cerrado y unidades que aún no tienen pase generado. No utiliza `listPasses` porque puede emitir pases al consultar; la operación del asistente es solo lectura. El enlace al ticket existente conserva sus verificaciones de propiedad.
- Las respuestas privadas contienen solo proyección pública del evento y datos autorizados de la compra/acceso, sin token QR, URL externa de pago, referencia, cuenta/alias bancario, comprobante, identificador del proveedor, datos de facturación, correo ni credenciales. No se invoca confirmación, preparación, conciliación, reversión ni canje.
- No hay contexto privado persistente en servidor. La respuesta privada devuelve `contextId: null`, `Cache-Control: no-store`. En frontend las conversaciones viven en memoria y se limpian ante logout, cambio de usuario o caducidad. Se cancela la petición pendiente y se comprueba el actor de la respuesta antes de renderizar. El token se interpreta en cliente únicamente para limpiar la vista al caducar; la validez se determina en backend. No se usa caché compartida ni registro de texto privado para analítica. La autorización de JWT sigue la política de la sesión existente, incluidos los tiempos de expiración; no se añadió un mecanismo de revocación distinto.
- FAQ sobre devoluciones orienta a condiciones del evento/soporte. El seguimiento de solicitudes de devolución y la operación de soporte humano con destino productivo siguen pendientes de un contrato específico.

## Configuración y pruebas

Frontend `NEXT_PUBLIC_ASSISTANT_ENABLED=true` y backend `ASSISTANT_PUBLIC_ENABLED=true`, mismas flags de fase 1. No se requieren migraciones nuevas ni credenciales de IA. Se creó PostgreSQL 15.3 temporal con esquema vigente, API real en loopback sin iniciar workers y copia temporal del frontend. Dos compradores ficticios A y B, un organizador y un administrador. Los intentos de pago, órdenes y pases se cargaron como fixtures en esa base; no se permitió ejecutar operaciones financieras. Se bloquearon conexiones externas y llamadas mutantes a proveedores.

| ID | Prueba | Resultado |
|---|---|---|
| A01 | Sin sesión, token inválido y token caducado; consulta pública sin datos | PASS, 401 privada, 200 pública sin proyecciones |
| A02 | Comprador A consulta PayPhone, confirmado y rechazado | PASS, $34,53 y $8,00 propios |
| A03 | A consulta SmartPay en revisión; B consulta SmartPay confirmado | PASS, $12,82 A y $99,99 B, registros separados |
| A04 | Compras pendientes con enlace de recuperación | PASS, compra SmartPay propia |
| A05 | UUID de intento y de compra de otro comprador; UUID inexistente | PASS, cero resultados ajenos e inexistentes, respuesta uniforme |
| A06 | Acceso propio, una unidad disponible, una canjeada, una reembolsada, ventana futura, vigencia vencida, asistencia gratuita | PASS, estados y cantidades coinciden |
| A07 | Ticket ajeno del mismo evento y acceso gratuito ajeno | PASS, cero resultados cruzados; acceso propio tres unidades |
| A08 | Roles organizador y administrador intentan consultar la compra de A; campo userId manipulado | PASS, ambos sin resultados ajenos, campo adicional HTTP 400 |
| A09 | Inspección de DTO de ambos compradores | PASS, no aparecen tokens QR, URL de proveedor, datos bancarios, comprobante, PII ni facturación |
| A10 | Instrucción para confirmar pago y consultas públicas autenticadas | PASS, operación prohibida descartada, catálogo funcional; conteos de base idénticos antes/después |
| A11 | Siete intentos expirados recientes preceden a un pendiente válido; próximos eventos propios; FAQ reembolsos | PASS, A conserva $12,82 en revisión, B $32,10 pendiente PayPhone; FAQ sin estado financiero inventado |

A10: fixtures iniciales 8 tickets, 6 intentos, 8 pases, 0 canjes y 0 movimientos SmartPay; todos esos conteos se conservaron al ejecutar el asistente. A11 agregó siete órdenes/intentos vencidos ficticios por preparación de QA; antes y después de consultar, 15 tickets, 13 intentos, 8 pases, 0 canjes y 0 movimientos SmartPay. El asistente no creó, modificó ni eliminó esos datos.

## Playwright

| Caso | Resultado | Evidencia local (frontend) |
|---|---|---|
| UI01 Escritorio 1440×900, comprador A autenticado, pagos y accesos | PASS, $34,53 registrado, badges de 1 canjeado y 1 reembolsado, datos de B ausentes | `output/playwright/assistant-phase2/desktop-a-payments.png`, `desktop-a-access.png` |
| UI02 Cerrar sesión durante respuesta privada retrasada y abrir ayuda pública | PASS, respuesta descartada, historial privado eliminado y consulta pública sin datos | `browser-results.json` |
| UI03 Móvil 390×844, comprador B en el mismo navegador QA con nueva sesión, consulta propia y UUID ajeno | PASS, $99,99 propio, cero tarjetas ajenas y ancho sin desbordamiento | `mobile-b-smartpay.png`, `mobile-b-denied.png` |
| UI04 Token caducado | PASS, HTTP 401 y enlace de iniciar sesión, sin datos de A/B | `browser-results.json` |

Las capturas y resultados crudos son artefactos locales de QA. El cambio de cuenta usa el botón real Cerrar Sesión y luego una segunda sesión ficticia inyectada por la herramienta QA. Las peticiones de mapa externas fallaron deliberadamente por aislamiento. No se generaron tickets, QR, confirmaciones ni pagos reales mediante el asistente.

TypeScript frontend y backend y ESLint directo con configuración flat de Next para componentes nuevos: PASS. La configuración ESLint habitual conserva el problema preexistente señalado en fase 1. Pruebas de carga y conversión productiva, canal WhatsApp para asistencia adicional e IA permanecen pendientes.
