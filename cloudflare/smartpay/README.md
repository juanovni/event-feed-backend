# Recepción de correo SmartPay

1. Aplica la migración del backend de prueba. Configura `SMARTPAY_EMAIL_DOMAIN` con `smartpay.thenextticket.com` y define `SMARTPAY_EMAIL_SECRET` con un secreto aleatorio de al menos 32 caracteres.
2. Inicia sesión como organizador y llama a `POST /api/smartpay/connections` con `bankAccount`, `beneficiaryName` y `accountType` (`AHORROS` o `CORRIENTE`). La respuesta incluye el alias y la cuenta enmascarada. `GET /api/smartpay/connections` lista las conexiones propias.
3. Publica `worker.mjs` en un Email Worker de prueba. Configura `SMARTPAY_BACKEND_URL` con el origen HTTPS del backend y agrega `SMARTPAY_EMAIL_SECRET` como secreto de Cloudflare, con el mismo valor que en el backend. Para conservar una copia en el piloto, configura `SMARTPAY_PILOT_INBOX` con un destino verificado.
4. Crea la regla **Send to a Worker** con el alias generado. En Gmail del beneficiario, verifica ese alias y conserva el reenvío general desactivado. Para el piloto, crea un filtro con remitente `bancavirtual@bancoguayaquil.com` y asunto `TRANSFERENCIAS INTERNAS`. En la acción del filtro, selecciona el alias.
5. Envía un aviso de prueba. El Worker hace `POST /api/smartpay/email` con el MIME crudo y el destinatario SMTP. El backend devuelve `201` para un aviso nuevo y `200` para la misma entrega. Los avisos interpretados pasan a revisión aunque se haya encontrado un movimiento.

La conexión creada entra en estado pendiente. Tras comprobar el abono de prueba en la banca del beneficiario, el organizador puede llamar a `POST /api/smartpay/connections/:id/activate` con `reference` como texto y `confirmedCredit: true`. La referencia debe corresponder a un aviso del alias y a la cuenta registrada. La activación devuelve `204` y conserva el aviso usado como evidencia. El piloto de ingreso no cambia el estado de las compras.

El Worker marca el origen como `BANCO_GUAYAQUIL` cuando el primer resultado de autenticación corresponde al MX de Cloudflare y el resultado DMARC alinea el remitente con el dominio del banco. Ante un resultado ausente, ambiguo o de otro dominio, guarda `UNVERIFIED`. Ambos casos siguen sujetos a revisión. El estado del origen del aviso es independiente de la confirmación humana del abono.

El formato comprobado para Banco Guayaquil es un aviso de transferencias internas con una parte HTML codificada en Base64. Las copias del ordenante y del beneficiario pueden mostrar el mismo comprobante. Los avisos incompletos quedan sin movimiento interpretable. Las muestras sintéticas de `tests/smartpay/email.test.cjs` cubren los campos observados sin guardar comprobantes reales.

## Checkout piloto

Vincula una conexión activa a un evento propio mediante `PUT /api/smartpay/events/:eventId` con `{"connectionId":"<id de la conexión>"}`. Envía `null` en `connectionId` para retirar el método del evento. La cotización informa `smartPayAvailable` para compras pagadas en USD con una conexión activa.

El checkout usa el contrato habitual de preparación con `method: "SMARTPAY"` y la misma cabecera de idempotencia. La respuesta incluye el vencimiento de la reserva, el importe en centavos y los datos bancarios congelados. El comprador autenticado puede reabrir el intento por evento o consultarlo por su identificador. Registra el número con `POST /api/payments/smartpay/:attemptId/reference` y un cuerpo `{"reference":"0000001234"}`. Una referencia reportada sigue pendiente de revisión.

Si el comprador todavía no transfirió, puede liberar la reserva con `POST /api/payments/smartpay/:attemptId/cancel` y `{"notTransferred":true}`. La cancelación es idempotente y requiere que la compra le pertenezca y siga sin comprobante.

## Candidatos de conciliación

El organizador puede consultar un intento propio con `GET /api/smartpay/reconciliation/:attemptId`. La respuesta devuelve un `reason` y, para una coincidencia única (`MATCHED`), los identificadores del movimiento y del aviso. Los casos con importes distintos, referencias ambiguas, reservas vencidas, avisos en conflicto u origen sin verificar se distinguen por su motivo. Los movimientos usados para activar la cuenta quedan fuera de las sugerencias de pago. Una sugerencia deja la compra pendiente de aprobación.

## Bandeja de revisión

Usa `GET /api/smartpay/reconciliation?page=1` como organizador para listar reportes propios y consultar sus motivos, importes y decisiones. La respuesta separa el estado de pago (`paid`) de la auditoría de revisión (`review`).

En `POST /api/smartpay/reconciliation/:attemptId/decision` puedes rechazar con `{"decision":"REJECTED","reason":"<motivo>"}`. Para registrar que se comprobó el abono en banca, usa `decision: "CREDIT_CONFIRMED"` y completa `evidence` con `source: "BANK_MOVEMENTS"`, `confirmedCredit: true`, `reference`, `amountCents`, `currency: "USD"`, `beneficiaryLastFour` y `creditedAt` en ISO 8601 con zona horaria. Reporta los datos que verificaste en los movimientos bancarios. La API conserva quién revisó, cuándo, la evidencia y el movimiento. Repetir la misma decisión devuelve la auditoría existente.

Registrar la comprobación del abono deja el intento pendiente de finalización. La finalización se solicita por separado.

Para aplicar un abono comprobado, usa `POST /api/smartpay/reconciliation/:attemptId/finalize` como organizador titular. Una respuesta `approved` incluye el identificador de la compra y se conserva al reintentar. La finalización exige una reserva vigente y una evidencia aún compatible con el aviso. El movimiento queda asociado de forma exclusiva a la compra y las entradas se habilitan en la misma transacción.

Los reportes del organizador distinguen `paymentMethod` y `directTransferCents`. El resumen administrativo conserva las ventas SmartPay y registra el importe directo por separado. Las transferencias SmartPay quedan fuera de los desembolsos y de la conciliación de costos de PayPhone.

En el frontend, entra como organizador a **Mis ventas → SmartPay**. La bandeja muestra los comprobantes reportados aunque el evento todavía no tenga ventas pagadas. Para aprobar, compara el movimiento en tu banco con el monto, la referencia, la cuenta y la fecha que se muestran, marca la confirmación y pulsa **Aprobar y habilitar entradas**. El resumen de liquidación distingue los importes recibidos directamente por SmartPay.

### Configuración desde Mis ventas

En **Mis ventas → SmartPay → Cuentas bancarias**, el organizador puede registrar la cuenta, copiar el alias, consultar las instrucciones del filtro Gmail y ver cuándo llegó el último aviso bancario asociado. La activación exige reportar la referencia y confirmar el abono en los movimientos bancarios. En **Métodos de pago por evento** puede vincular una cuenta activa a sus eventos vigentes.

Durante el piloto, el equipo de TheNextTicket crea la regla del alias en Cloudflare y coordina la confirmación de Gmail desde el buzón de prueba. El panel muestra la recepción del aviso bancario a partir de los datos guardados por el backend.

## Piloto en producción

Configura estas variables en el servicio del backend:

```dotenv
NODE_ENV=production
SMARTPAY_PILOT_ORGANIZER_EMAIL=info@thenextticket.com
```

El backend autoriza la configuración solo para ese organizador y solo ofrece SmartPay en sus eventos con una cuenta SmartPay activa vinculada. La compra sigue disponible para cualquier comprador autorizado. En producción, una variable de piloto vacía deshabilita nuevas compras y la configuración de SmartPay. Las consultas y el reporte de comprobantes de intentos ya creados siguen accesibles para sus compradores.

Para probar el flujo, verifica la cuenta de Banco Guayaquil del organizador en producción y vincúlala únicamente a los eventos que participen en la prueba. El Worker debe apuntar al backend de producción con el secreto de esa instancia.

## Alta puntual de la cuenta de la tienda demo con alias fijo

`scripts/provision-smartpay-demo.cjs` trabaja con la tienda `info@thenextticket.com` y su alias fijo. Usa una sesión con `DATABASE_URL` del entorno elegido y carga los datos bancarios de forma privada en `SMARTPAY_DEMO_BANK_ACCOUNT`, `SMARTPAY_DEMO_BENEFICIARY_NAME`, `SMARTPAY_DEMO_ACCOUNT_TYPE` (`AHORROS` o `CORRIENTE`) y, si corresponde, `SMARTPAY_DEMO_BENEFICIARY_EMAIL`. El script no carga un archivo de entorno por su cuenta y no imprime los datos bancarios.

1. Ejecuta `node scripts/provision-smartpay-demo.cjs` para simular el alta. Comprueba la base indicada y el resultado.
2. Ejecuta `node scripts/provision-smartpay-demo.cjs --apply` con la misma configuración si el resultado corresponde al alta esperada. La conexión nueva queda pendiente. Si el alias, la tienda y la cuenta ya coinciden, se conservan todos los datos y el estado existentes. Si hay un conflicto de alias o cuenta, o la tienda tiene otra conexión activa, el alta se detiene.
3. Continúa la verificación desde **SmartPay** cuando llegue un aviso que corresponda a esa cuenta. La vinculación a eventos usa el flujo habitual de SmartPay.

El script solo modifica la conexión de la tienda demo en la base seleccionada. No ejecuta el seeder ni configura el Worker o Gmail. Para recibir avisos en esa base, el Worker existente debe estar apuntando a su backend.
