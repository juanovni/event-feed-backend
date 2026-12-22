## 1. Privacidad y credenciales P1

- [x] Restringir el listado general a administradores y reducir los campos.
- [x] Unificar la proyección explícita de perfiles públicos y propios y excluir credenciales.
- [x] Repetir C01–C03 con sesiones de compradores, organizadores y administrador en QA aislado.

## 2. Integridad de sesión y órdenes P2

- [x] Alinear la validación temporal del endpoint legado con el checkout.
- [x] Comprobar el token vigente en renovación y revocación atómicas y generar jti único.
- [x] Homogeneizar las respuestas del login y el trabajo de verificación de contraseña.
- [x] Repetir A26, B16 y C05, incluida concurrencia de refresh y compatibilidad con tokens previos.

## 3. Evidencias

- [x] Registrar resultados de QA definitivos y limitaciones de certificación.
- [x] Validar TypeScript sin emitir cambios de compilación y conservar la evidencia de las repeticiones.
- [x] Retirar el ambiente de pruebas desechable.
