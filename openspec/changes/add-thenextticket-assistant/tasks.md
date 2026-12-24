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
- [x] Implementar y validar la clasificación selectiva pública de fase 4 en QA simulado y con OpenAI real.
- [ ] Medir demanda, costo y calidad con un piloto autorizado; validar política de datos y condiciones del canal antes de habilitar un proveedor real.

Evidencias de paridad, webhook, consentimiento y recuperación en `qa-phase-3.md`. Migración de claims validada exclusivamente en QA.


## 6. IA selectiva (fase 4)

- [x] Incorporar clasificación opt-in de lenguaje público ambiguo con función estricta y argumentos validados.
- [x] Minimizar los datos enviados al proveedor mediante vocabulario permitido; mantener FAQ, consultas privadas y operaciones financieras deterministas.
- [x] Solicitar aclaraciones de ciudad y presupuesto, preservando el cálculo oficial de precio y stock.
- [x] Compartir el motor con WhatsApp, con activación independiente y llamada fuera de la transacción de contexto.
- [x] Limitar timeout, concurrencia, cuota diaria por proceso y tokens de salida; registrar métricas agregadas y degradar al motor existente.
- [x] Ejecutar pruebas con proveedor simulado y base aislada. Evidencias: `qa-phase-4.md`.

- [x] Corregir tiempo de espera y clasificación regional, evaluar GPT-6 Luna, repetir R401–R410 con OpenAI real y medir tokens y latencia. Resultado 10/10 y regresión simulada 11/11; evidencias en `qa-phase-4.md`.

- [x] Verificar y corregir la orientación de compra por nombre del evento y el contexto de compra; repetir Q1–Q10, comprobar precio, cupo y botón Ver evento en navegador de escritorio y móvil, y preservar el enlace atribuido de WhatsApp. Evidencias: `qa-phase-1.md`.
