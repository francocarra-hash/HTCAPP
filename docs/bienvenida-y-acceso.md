# Bienvenida y acceso de los alumnos

Qué hace, cómo se configura y cómo se vuelve atrás. Capturas en `docs/bienvenida/capturas/`.

## Cómo funciona

1. **Alta.** En «Nuevo alumno» el profe carga el nombre y el correo. La casilla «Enviar correo de
   bienvenida y activación» viene marcada. Al guardar se crea el alumno y sale el correo. Si la
   desmarca, lo manda después desde la ficha. El profe puede seguir planificando aunque la cuenta
   todavía no esté activada.
2. **Correo.** Remitente «Autonom by Nico Carra», asunto «Bienvenido/Bienvenida a Autonom, {nombre}.»,
   el texto de Nico, el botón «Activar mi cuenta» y, debajo, el usuario y el enlace alternativo.
   **No lleva contraseña.** El enlace vale 24 horas y sirve una sola vez.
3. **Activación.** El enlace abre `autonompractice.com/activar`: saluda por el nombre, muestra el
   usuario, pide la contraseña dos veces (mínimo 8 caracteres, con mostrar/ocultar) y entra directo.
4. **Primer ingreso.** Tres pantallas: el texto de Nico, «Tu app» y «Agregá Autonom a tu pantalla de
   inicio». Queda guardado en la cuenta: no vuelve a aparecer, tampoco en otro dispositivo.
   Si todavía no tiene nada asignado, Hoy muestra «Estamos preparando tu planificación.»
5. **Recuperación.** «¿Olvidaste tu contraseña?» en la entrada. La respuesta es siempre la misma,
   exista o no el correo. El enlace vale 30 minutos, sirve una vez y cierra las sesiones abiertas.
6. **Ficha del profe → Datos → «Acceso a la plataforma».** Estado (Sin invitación, Invitación enviada,
   Invitación vencida, Cuenta activada, Error de envío, Acceso suspendido), fechas de envío, activación
   y último ingreso, y los botones: enviar / reenviar invitación, corregir correo, generar contraseña
   nueva, suspender / reactivar. No tiene relación con los pagos.

### Decisiones tomadas

- **La contraseña inicial se conserva**: el profe la sigue viendo al crear al alumno y puede generar
  una nueva. Entrar con ella también activa la cuenta. El correo deja que el alumno cree la suya.
- **Saludo por nombre**: se deduce del nombre de pila; si no se puede saber, «Te damos la bienvenida».
  Se corrige desde «Corregir correo» en la ficha.
- **Un correo por alumno.** También se puede entrar con el correo en lugar del usuario.
- «Generar contraseña nueva» ahora además cierra las sesiones abiertas de ese alumno.
- **Instalar como app**: en Android y en Chrome/Edge de computadora aparece el botón «Agregar Autonom»
  cuando el navegador lo permite. En iPhone no existe esa posibilidad (lo decide Apple): se muestran
  los tres pasos de Safari. La opción queda también en Perfil.

### Alumnos que ya usaban la app

No cambia nada para ellos: misma contraseña, sin reactivar, cuenta «activada». La migración sólo
agrega tablas. La primera vez que entren desde `autonompractice.com` van a ver la bienvenida nueva
una vez. El profe puede cargarles el correo cuando quiera (sirve para recuperar la contraseña).

## Seguridad

- Enlaces de 256 bits al azar; en la base sólo se guarda su hash. Van después del `#` de la
  dirección, así no quedan en registros del servidor.
- Un solo uso, con invalidación atómica (probado con pedidos simultáneos sobre PostgreSQL).
  Abrir el enlace no lo gasta. Emitir uno nuevo anula los anteriores.
- Contraseñas con scrypt, como hasta ahora. Ni contraseñas ni enlaces se escriben en logs.
- Frenos: una invitación por minuto y seis por hora por alumno; tres recuperaciones por hora por
  alumno; ocho pedidos de recuperación cada 15 minutos por conexión.
- Suspender corta las sesiones abiertas y los enlaces; el historial queda intacto.
- En `staging` y `test` ningún correo sale: quedan en una bandeja de pruebas (doble candado).

## Configuración externa pendiente

1. **Resend** (plan gratuito): crear la cuenta, agregar el dominio `autonompractice.com` y copiar en
   Namecheap → Advanced DNS los registros que Resend muestra (SPF, DKIM y DMARC). Esperar «Verified».
2. Crear una clave de API en Resend (permiso de envío).
3. **Render → AUTONOM → Environment**, agregar:

| Variable | Valor |
| --- | --- |
| `RESEND_API_KEY` | la clave de Resend (secreta: sólo acá) |
| `HTC_MAIL_REPLY_TO` | el correo de Nico, para que le lleguen las respuestas |
| `HTC_MAIL_FROM` | opcional; por defecto `Autonom by Nico Carra <notificaciones@autonompractice.com>` |
| `HTC_PUBLIC_URL` | opcional; por defecto `https://autonompractice.com` |

Sin `RESEND_API_KEY` la app funciona igual: el alumno se crea, y la ficha avisa «El envío de correos
todavía no está configurado».

## Costos

- Resend gratuito: 3.000 correos por mes y 100 por día. Alcanza de sobra. USD 0.
- No se contrató nada. Sin cambios en Render ni en la base.

## Pruebas

- Jest: 613 pruebas (37 nuevas en `src/__tests__/acceso_alumnos.test.ts`).
- Integración con PostgreSQL: 34 (9 nuevas en `tests/integration/acceso.itest.ts`).
- Playwright, celular y escritorio: 24 (8 nuevas en `e2e/tests/acceso.spec.ts`).

Cubren: alta con y sin invitación, contenido del correo, activación, requisitos de contraseña, primer
ingreso, segundo ingreso, otro dispositivo, invitación vencida, reenvío e invalidación del enlace
anterior, recuperación, reutilización de enlaces, suspensión y reactivación, fallo del proveedor,
alumnos y contraseñas existentes, y bloqueo de correos reales en pruebas.

**Falta** (necesita la cuenta de Resend): recibir un correo real en una casilla de prueba y mirarlo
en Gmail, Apple Mail y Outlook.

## Volver atrás

1. En Render, «Rollback» al despliegue anterior (o revertir los commits en `main`).
2. No hace falta tocar la base: la migración `020` sólo agrega tres tablas
   (`training_student_access`, `training_access_tokens`, `training_mail_log`) que el código anterior
   ignora. Las contraseñas que los alumnos hayan creado siguen valiendo.
3. Para apagar sólo los correos sin volver atrás: borrar `RESEND_API_KEY` en Render.
