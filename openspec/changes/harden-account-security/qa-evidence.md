# Evidencia de regresión de seguridad — 22/12/2026

Se repitieron los seis casos que fallaron en la auditoría integral. Se utilizaron PostgreSQL 16 desechable, 79 migraciones, el backend real, 28 cuentas ficticias para P1 y cuatro para P2. Cero llamadas externas, correos enviados o intentos de pago. TypeScript de ambos repositorios pasó. Los contenedores de QA se retiraron. No se ejecutó el seeder.

## Correcciones P1

| Caso | Resultado inicial | Resultado posterior | Estado |
|---|---|---|---|
| C01 | 200 anónimo, 28 correos expuestos | Anónimo/invalid 401, comprador/organizador 403, administrador 200 con cero correos de 28 registros | PASS |
| C02 | Perfil ajeno 200 con correo, nacimiento y género | Perfil ajeno 200 limitado a campos sociales. Datos privados disponibles únicamente para titular. Perfil inexistente 404. | PASS |
| C03 | La respuesta de edición incluía password y refreshToken | JSON y multipart 200 con campos permitidos. El rol y credenciales permanecieron intactos, acceso a administración 403. | PASS |

Se comprobaron también el directorio administrativo de organizadores, la configuración de perfil propia, la lista de sugerencias y Cache-Control: no-store. El frontend realizó una comprobación adicional de migración de una sesión persistida anterior, con el perfil y tokens de sesión de primer nivel preservados y sin campos de credenciales incrustados en el perfil.

[Resultados P1](qa-evidence/p1-api.json) · [Entorno P1](qa-evidence/p1-environment.json) · [Navegador](qa-evidence/p1-browser.json).

## Correcciones P2

| Caso | Resultado inicial | Resultado posterior | Estado |
|---|---|---|---|
| A26 | Cotización 400, legado 201 para evento finalizado | Ambos 400, sin órdenes/ítems ni alteración de stock. Evento futuro válido 200/201, precio $13,80, impago y QR 404. | PASS |
| B16 | Logout anterior 200, renovación vigente 403 | Logout anterior 403, renovación vigente 200, 1 de 6 renovaciones simultáneas aceptada. Token sin jti previo al cambio compatible. | PASS |
| C05 | Distintos mensajes para cuenta existente e inexistente | HTTP 400 «Credenciales incorrectas» para cuenta existente, inexistente y no verificada. Login válido 200. | PASS |

La primera repetición de P2 detectó una URL local de retorno de pagos inválida en la preparación del caso A26. Se ajustó el fixture y se repitió la batería completa. B16 verificó también tokens distintos emitidos dentro del mismo segundo en esa ejecución. C05 incluyó cinco muestras por variante, con medianas de 84–87 ms en la ejecución definitiva. Estas mediciones son observacionales.

[Resultados P2](qa-evidence/p2-api.json) · [Entorno P2](qa-evidence/p2-environment.json) · [Primera ejecución P2](qa-evidence/p2-first-run.json).

## Dictamen acumulado

A 32/32, B 26/26, C 30/30. Total 88/88 según el último resultado de los casos únicos previamente ejecutados. Los seis defectos se corrigieron y pasaron sus repeticiones. El resultado original de 82/88 se mantiene como antecedente. La certificación de producción continúa pendiente de las validaciones de infraestructura/proveedores oficiales, la frecuencia de autenticación, configuración de secretos y resolución del crédito SmartPay no elegible. El dictamen se mantiene NO-GO para certificar producción.
