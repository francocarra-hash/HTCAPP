# Integración continua, entorno de pruebas y datos ficticios

Esta guía cubre cuatro cosas que trabajan juntas:

1. **Integración continua** (GitHub Actions): revisa cada cambio antes de que llegue a la app real.
2. **Entorno de pruebas (staging)**: una copia de la app, aparte, para probar y auditar.
3. **Datos ficticios**: un escenario inventado que se carga y se reinicia cuando haga falta.
4. **Playwright**: pruebas que usan la app en un navegador, como una persona.

Nada de esto cambia la app real: sin la variable `APP_ENV`, la app se comporta como siempre.

---

## 1. Integración continua

Archivo: `.github/workflows/ci.yml`. Corre sola en cada cambio de cualquier rama y en cada pull request. No despliega nada y no usa ningún secreto.

| Trabajo | Qué hace |
|---|---|
| **Servidor** | `npm ci` (instalación reproducible) · chequeo de TypeScript · Jest completo · compilación de producción |
| **Web** | `npm ci` · chequeo de TypeScript · compilación de producción |
| **Integración** | Levanta un PostgreSQL 16 temporal y corre `npm run test:integration` |
| **Navegador** | Levanta PostgreSQL, carga el escenario ficticio, arranca la app y corre Playwright (celular y escritorio) |

Usa la misma versión de Node que producción (22.15.0, la de `render.yaml`).

### Lo mismo, en tu computadora

```bash
npm ci && npm run type-check && npm test && npm run build     # servidor
npm --prefix web ci && npm --prefix web run build             # web

# Integración: hace falta un PostgreSQL local y una base VACÍA y descartable (se borra entera).
APP_ENV=test PGSSL=disable DATABASE_URL=postgres://usuario:clave@localhost:5432/autonom_test npm run test:integration
```

---

## 2. Entornos: `APP_ENV`

| `APP_ENV` | Entorno | Datos ficticios y reinicio | Correo |
|---|---|---|---|
| sin definir (o cualquier otro valor) | **Producción** | No existen | Según `HTC_SMTP_*` |
| `staging` | Pruebas desplegadas | Sí | Bloqueado |
| `test` | Pruebas automáticas | Sí | Bloqueado |

Ante la duda, la app es producción. **Nunca definas `APP_ENV` en el servicio real.**

### Los candados

Están en `src/staging/guard.ts`, `src/server.ts` y `src/training/backup.ts`, y cada uno tiene su prueba en `tests/integration/candados.itest.ts`.

- **El generador y el borrado sólo corren con `APP_ENV=staging` o `test`.** En producción se niegan.
- **Sólo sobre una base de pruebas.** La base tiene que estar vacía o tener la marca que deja el propio generador (tabla `staging_marker`, que no la crea ninguna migración: en producción no existe). Una base con alumnos y sin esa marca se trata como real: el entorno de pruebas **no arranca** sobre ella y el reinicio responde que no, sin borrar nada.
- **Las rutas de reinicio no existen en producción** (`/api/staging/*` ni siquiera se montan).
- **Staging no arranca a medias:** exige `DATABASE_URL`, `HTC_AUTH_PASSWORD` y `HTC_AUTH_SECRET` propios.
- **Correo bloqueado dos veces:** con `APP_ENV` de pruebas la configuración de correo se ignora aunque se carguen las variables, y el envío mismo falla con «Correo bloqueado».
- **Playwright no corre contra la app real:** antes de empezar pregunta `/api/entorno` y corta si la respuesta no es `staging` o `test`.
- La web muestra un cartel amarillo «Entorno de pruebas · datos ficticios» y el servidor pide a los buscadores que no lo indexen.

Si alguien definiera `APP_ENV=staging` por error en el servicio real, la app se negaría a arrancar (la base tiene alumnos y no tiene la marca). Se cae, pero no se pierde nada: se quita la variable y vuelve.

---

## 3. Datos ficticios

Archivos: `src/staging/scenario.ts` (quiénes son y en qué situación están) y `src/staging/seed.ts` (cómo se cargan).

Se cargan **usando la propia app** (las mismas rutas que usan el profe y los alumnos), así que pasan por las mismas validaciones que en el uso real. Las fechas se calculan desde «hoy»: siempre hay ocho semanas de historia, clases para hoy y cosas programadas para adelante. Cada reinicio carga exactamente lo mismo.

Todo es inventado: ningún nombre, usuario ni dato sale de la app real. Todos los usuarios empiezan con `demo.`.

### Las cuentas

El profe entra con el usuario `profe` y la clave de ese entorno (`HTC_AUTH_PASSWORD`). Los alumnos, con la clave de `STAGING_STUDENT_PASSWORD`.

| Usuario | Modalidad | Frecuencia | Pago | Situación |
|---|---|---|---|---|
| `demo.lucia` | Presencial | 2 por semana | Paquete de clases | Al día. Con evaluaciones, hábitos y práctica colectiva |
| `demo.diego` | Presencial (comparte clase con Lucía) | 2 | Paquete | Pagó una parte; el resto está vencido |
| `demo.martin` | Presencial | 3 | Paquete | Le queda una clase: por renovar |
| `demo.sofia` | Presencial | 1 | Paquete | Paquete nuevo sin pagar (pendiente) |
| `demo.valentina` | Presencial | 2 | Cuota mensual | Al día. Además tiene una rutina para hacer sola los sábados |
| `demo.joaquin` | Presencial | 3 | Cuota mensual | Debe el mes pasado (vencido) |
| `demo.camila` | Presencial | 1 | Cuota mensual | Mes actual sin pagar (pendiente) |
| `demo.elena` | Virtual en vivo | 4 | Paquete | Al día |
| `demo.tomas` | Virtual asincrónico | 3 | Programación | Al día. Recibió una devolución del profe |
| `demo.paula` | Virtual asincrónico | 2 | Programación | Por renovar. Su última rutina está sin revisar |
| `demo.ramiro` | Virtual asincrónico | 4 | Programación | Vencido |
| `demo.hugo` | Presencial | 2 | Paquete | En pausa; evaluación postergada por salud |
| `demo.ines` | Presencial | 2 | — | Recién llegada: sin historia, evaluación en borrador |

Además: historial de sesiones con series, cargas que suben semana a semana, esfuerzo y respuesta de cada sesión; asistencias (presentes, ausentes y «ejercicios enviados»); evaluaciones en borrador, confirmadas y publicadas, con reevaluación y progresión; hábitos con cinco semanas de registros, reflexiones semanales, devoluciones del profe y una práctica colectiva por empezar; rutinas asignadas por día de la semana; biblioteca de ejercicios, notas de calidad, informes de ciclo y mensajes de comunidad.

### Reiniciar

Borra todo lo que haya en ese entorno y vuelve a cargar el escenario.

- **Desde GitHub** (staging desplegado): pestaña *Actions* → **Staging** → *Run workflow* → `reiniciar`.
- **Por la API** (staging o local): entrar como profe y llamar `POST /api/staging/reset` con ese token. `GET /api/staging/status` dice qué hay cargado y qué cuentas existen (sin claves).
- **Desde la consola** (local o integración continua): `APP_ENV=test DATABASE_URL=… npm run build && npm run staging:reset`.

Como las fechas salen de «hoy», conviene reiniciar antes de cada ronda de pruebas: un escenario cargado hace semanas ya no tiene clases para hoy.

---

## 4. Playwright

Carpeta `e2e/`, con su propio `package.json` (no entra en la compilación de producción).

```bash
# Contra una app local en modo pruebas, ya levantada en el puerto 3100:
cd e2e && npm ci && npx playwright install chromium
E2E_BASE_URL=http://127.0.0.1:3100 E2E_COACH_PASSWORD=… E2E_STUDENT_PASSWORD=… npx playwright test
```

- Corre en dos tamaños: celular (Pixel 7) y escritorio.
- `tests/cuentas.ts` tiene el ingreso de profe y de alumno y las cuentas del escenario.
- Las claves llegan por variables de entorno; no se escriben en el repositorio.
- Identificadores estables para las pruebas: `login`, `login-usuario`, `login-clave`, `login-entrar`, `login-error`, `tab-<sección>` (por ejemplo `tab-alumnos`), `entorno` (el cartel) y el atributo `data-rol` en `<html>` (`login`, `coach` o `student`).

Hoy hay nueve pruebas de humo (ingreso, recorrido de secciones, ficha, bienvenida, cierre de sesión, permisos). Es la base: las pruebas de cada flujo se suman en `e2e/tests/`.

---

## 5. Cómo dejar andando el staging (una sola vez)

Lo hace el dueño de las cuentas; ninguno de estos pasos requiere pagar.

### Paso 1 — Base de datos propia (Neon)

1. En Neon, crear un **proyecto nuevo** (por ejemplo `autonom-staging`). Tiene que ser otro proyecto: **no** una rama del proyecto de producción, porque una rama arranca como copia de los datos reales.
2. Copiar la dirección de conexión *pooled* (la que tiene `-pooler` en el nombre).

### Paso 2 — Servicio propio (Render)

1. En Render, *New → Web Service*, conectar el mismo repositorio y elegir la rama que tiene este trabajo.
2. Cargar los valores de `render.staging.yaml`:
   - Build: `npm install --include=dev && npm run build && npm --prefix web install --include=dev && npm --prefix web run build`
   - Start: `npm start` · Plan: **Free** · Health check: `/`
3. Variables de entorno:
   - `NODE_VERSION` = `22.15.0`
   - `APP_ENV` = `staging`
   - `DATABASE_URL` = la dirección del paso 1
   - `HTC_AUTH_PASSWORD` = una clave nueva, distinta de la real
   - `HTC_AUTH_SECRET` = un texto largo al azar, distinto del real
   - `STAGING_STUDENT_PASSWORD` = una clave para los alumnos ficticios
   - **No cargar** ninguna `HTC_SMTP_*`.
4. Al arrancar por primera vez, la app carga sola el escenario ficticio (tarda uno o dos minutos).

### Paso 3 — Secretos en GitHub (para reiniciar y probar desde Actions)

En el repositorio: *Settings → Secrets and variables → Actions → New repository secret*:

- `STAGING_URL` (la dirección del servicio del paso 2, sin barra al final)
- `STAGING_COACH_PASSWORD` (el `HTC_AUTH_PASSWORD` de staging)
- `STAGING_STUDENT_PASSWORD`

### Paso 4 — Comprobar

1. Abrir la dirección de staging: tiene que verse el cartel amarillo «Entorno de pruebas · datos ficticios».
2. Entrar como `profe` y como `demo.lucia`.
3. En *Actions*, correr **Staging** con `reiniciar-y-probar`.

### Recomendado: que nada llegue a la app real sin pasar por la revisión

En GitHub, *Settings → Branches → Add rule* para `main`: exigir que pasen los cuatro trabajos de **CI** antes de aceptar cambios.

---

## 6. Costos

- **GitHub Actions:** gratis y sin tope de minutos en repositorios públicos (este lo es). Si el repositorio pasara a privado, el plan gratis incluye 2.000 minutos por mes; cada corrida completa usa unos 6 (los cuatro trabajos corren a la vez y terminan en un minuto y medio).
- **Render (plan Free):** sin costo, pero las horas gratis del mes se comparten entre todos los servicios gratis de la misma cuenta. Con dos servicios despiertos todo el día se pueden agotar, y Render suspende los servicios gratis hasta el mes siguiente — **incluida la app real, si también está en el plan gratis**. Para evitarlo: crear el staging en **otra cuenta o espacio de trabajo de Render** (también gratis), que además separa del todo las credenciales. Conviene confirmar los límites vigentes en la página de precios de Render antes de crearlo.
- **Neon (plan Free):** permite más de un proyecto; el de staging ocupa muy poco. Confirmar el límite de proyectos al crearlo.
- **Nada de esto contrata un servicio pago.**

---

## 7. Limitaciones

- El staging gratis de Render se duerme si nadie lo usa: la primera visita tarda cerca de un minuto en responder.
- El escenario es uno solo (`autonom-demo-v1`). Sumar otros (por ejemplo, un profe con cien alumnos) es agregar datos en `src/staging/scenario.ts`.
- La app tiene un solo profe por instalación: el escenario no puede tener dos.
- Las fechas de algunas cosas (rutinas hechas por el alumno, altas, pagos, mensajes) la app siempre las guarda como «ahora». El generador las corre hacia atrás directo en la base, sólo en entornos de pruebas (función `ajustarFechas`).
- Las pruebas de Playwright son de humo: cubren el ingreso y el recorrido, no cada flujo.
- No hay seguimiento de errores en producción (tipo Sentry) ni revisión automática de accesibilidad o rendimiento: queda para una fase siguiente.
