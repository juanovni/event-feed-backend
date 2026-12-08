# Recepción de correo SmartPay

1. Aplica la migración del backend de prueba. Configura `SMARTPAY_EMAIL_DOMAIN` con `smartpay.thenextticket.com` y define `SMARTPAY_EMAIL_SECRET` con un secreto aleatorio de al menos 32 caracteres.
2. Inicia sesión como organizador y llama a `POST /api/smartpay/connections` con `bankAccount`, `beneficiaryName` y `accountType` (`AHORROS` o `CORRIENTE`). La respuesta incluye el alias y la cuenta enmascarada. `GET /api/smartpay/connections` lista las conexiones propias.
3. Publica `worker.mjs` en un Email Worker de prueba. Configura `SMARTPAY_BACKEND_URL` con el origen HTTPS del backend y agrega `SMARTPAY_EMAIL_SECRET` como secreto de Cloudflare, con el mismo valor que en el backend. Para conservar una copia en el piloto, configura `SMARTPAY_PILOT_INBOX` con un destino verificado.
4. Crea la regla **Send to a Worker** con el alias generado. En Gmail del beneficiario, verifica ese alias y conserva el reenvío general desactivado. Para el piloto, crea un filtro con remitente `bancavirtual@bancoguayaquil.com` y asunto `TRANSFERENCIAS INTERNAS`. En la acción del filtro, selecciona el alias.
5. Envía un aviso de prueba. El Worker hace `POST /api/smartpay/email` con el MIME crudo y el destinatario SMTP. El backend devuelve `201` para un aviso nuevo y `200` para la misma entrega. Los avisos interpretados pasan a revisión aunque se haya encontrado un movimiento.

La conexión creada entra en estado pendiente. El piloto de ingreso no cambia el estado de las compras.
