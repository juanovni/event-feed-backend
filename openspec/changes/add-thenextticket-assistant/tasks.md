## 1. Fundaciones

- [x] Reconfirmar diferencias de precio, stock, archivo histórico, filtros y búsqueda actual sobre main.
- [x] Definir FAQ v1 y contrato público de consulta con frontend según alcance aprobado. El contrato de precio `salePriceCents` quedó validado en fase 0.
- [x] Reutilizar búsqueda del módulo de eventos y regla canónica de precio del checkout; validar límites y paginación.
- [x] Probar paridad de precios históricos/unificados y disponibilidad con cotización backend en QA. Evidencia: `qa-phase-0.md`.

## 2. Servicio público

- [x] Incorporar router determinista, contexto efímero, DTO y validaciones de filtros; limitar tiempo, longitud y frecuencia.
- [x] Reutilizar reglas existentes de búsqueda y resultados públicos de eventos, mesas y métodos elegibles.
- [x] Integrar FAQ versionadas, aclaraciones y fallback a enlaces permitidos.
- [x] Probar casos positivos, sin resultados, fecha, ciudad, presupuesto, edad/condición no disponible.

## 3. Incremento privado

- [x] Adaptar recuperación de pagos y tickets a proyecciones privadas de solo lectura.
- [x] Aplicar autenticación y propiedad, rechazar sesiones caducadas, actor ajeno y roles no permitidos.
- [x] Validar que no se expongan QR, credenciales, referencias o datos bancarios; impedir herramientas mutantes.
- [x] Definir orientación vía FAQ, política de contexto privado sin persistencia y consentimiento para analítica agregada.
- [ ] Definir soporte humano operativo y su destino antes de activar handoff.

## 4. Canal WhatsApp (fase 3)

- [x] Adaptar el catálogo WhatsApp al motor compartido después de validar el MVP web.
- [x] Preservar enlaces atribuidos, consentimiento, plantillas y firma de webhook.
- [x] Evaluar recuperación de claim del worker, límite de consultas y deduplicación ante reintentos.
- [x] Ejecutar pruebas de paridad de canal simuladas, sin notificaciones reales.

## 5. QA y lanzamiento gradual

- [x] Ejecutar pruebas de integración pública, límites y protección de datos con datos ficticios en QA aislado.
- [x] Ejecutar pruebas de autorización multiusuario, IDOR/BOLA, token caducado, campos arbitrarios y lectura sin mutaciones. Evidencias: `qa-phase-2.md`.
- [ ] Medir tasa de resultados correctos, latencia y degradación; verificar checkout y canje bajo carga independiente.
- [x] Documentar evidencias de la fase pública en `qa-phase-1.md`; flag opt-in.
- [ ] Validar criterios de aceptación del piloto productivo antes de habilitarlo.
- [ ] Evaluar IA pública de forma separada tras medir demanda y validar presupuesto y política de datos.

Evidencias de paridad, webhook, consentimiento y recuperación en `qa-phase-3.md`. Migración de claims validada exclusivamente en QA.
