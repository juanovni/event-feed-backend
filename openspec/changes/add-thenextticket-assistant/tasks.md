## 1. Fundaciones

- [x] Reconfirmar diferencias de precio, stock, archivo histórico, filtros y búsqueda actual sobre main.
- [ ] Acordar FAQ aprobadas y contratos de consulta con frontend antes de la fase pública. El contrato de precio `salePriceCents` ya quedó validado.
- [x] Reutilizar búsqueda del módulo de eventos y regla canónica de precio del checkout; validar límites y paginación.
- [x] Probar paridad de precios históricos/unificados y disponibilidad con cotización backend en QA. Evidencia: `qa-phase-0.md`.

## 2. Servicio público

- [ ] Incorporar router determinista, contexto efímero, DTO y validaciones de filtros; limitar tiempo, longitud y frecuencia.
- [ ] Reutilizar reglas existentes de búsqueda y resultados públicos de eventos, mesas y métodos elegibles.
- [ ] Integrar FAQ versionadas, aclaraciones y fallback a enlaces permitidos.
- [ ] Probar casos positivos, sin resultados, fecha, ciudad, presupuesto, edad/condición no disponible.

## 3. Incremento privado

- [ ] Adaptar recuperación de pagos y tickets a proyecciones privadas de solo lectura.
- [ ] Aplicar autenticación y propiedad, rechazar sesiones caducadas, actor ajeno y roles no permitidos.
- [ ] Validar que no se expongan QR, credenciales, referencias o datos bancarios; impedir herramientas mutantes.
- [ ] Definir orientación a soporte y política de retención/consentimiento.

## 4. Canal WhatsApp (fase posterior)

- [ ] Adaptar el catálogo WhatsApp al motor compartido después de validar el MVP web.
- [ ] Preservar enlaces atribuidos, consentimiento, plantillas y firma de webhook.
- [ ] Evaluar recuperación de claim del worker, límite de consultas y deduplicación ante reintentos.
- [ ] Ejecutar pruebas de paridad de canal simuladas, sin notificaciones reales.

## 5. QA y lanzamiento gradual

- [ ] Ejecutar pruebas de integración y seguridad multiusuario con datos ficticios en QA aislado.
- [ ] Medir tasa de resultados correctos, latencia y degradación; verificar checkout y canje bajo carga independiente.
- [ ] Documentar evidencias y criterios de aceptación antes de habilitar flag.
- [ ] Evaluar IA pública de forma separada tras medir demanda y validar presupuesto y política de datos.
