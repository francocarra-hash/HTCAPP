# Rediseño de «Hoy» del alumno — identidad nueva

Cambio visual y de experiencia. No toca la base de datos, el servidor, la autenticación, el
cronómetro, las reglas de programación ni el panel del profe.

## Qué cambió

- **Identidad**: marfil cálido, verde bosque y dorado apagado; títulos en Cormorant Garamond
  (con cursiva) y la sans de siempre (Archivo) para lo funcional. Claro y oscuro.
- **Ancho completo**: sin tope general. Celular en una columna; desde 768 px, dos columnas
  (desde 1024 px, 65 % / 35 %): a la izquierda saludo, calendario y práctica; a la derecha
  hábitos, proceso y próxima clase.
- **Encabezado**: símbolo + AUTONOM + «by Nico Carra»; a la derecha día/noche y avatar (inicial si no hay foto).
- **Bloque principal** con todos los estados: pendiente, en curso (con reloj), sin guardar,
  completado, clase de hoy, día de descanso, próxima clase, sin planificación y varias actividades.
- **Calendario**, **hábitos** (se marcan y desmarcan ahí mismo, para el día elegido), **Tu proceso**
  y **Próxima clase** (con detalle) rediseñados sobre la misma lógica.
- **Navegación inferior** sobre el fondo, con línea fina y respeto del área segura.

## Decisiones

- **Día de descanso**: se muestra sólo si hoy no hay práctica ni clase *y* hay una práctica asignada
  más adelante. Si no hay nada asignado, se dice que la planificación está en preparación (alumno
  nuevo) o que no hay actividades programadas.
- **Tu proceso** usa sólo datos reales: devolución sin leer → avance comparable (evaluación o
  rutina) → prácticas del mes. Sin datos, no aparece.
- **Clase virtual**: la agenda no guarda enlaces, así que no se ofrece «Acceder a la clase».
- **Colores en todo el panel del alumno**: las demás pestañas toman la paleta y el título
  editorial, pero conservan su disposición hasta que se rediseñen.
- **La bienvenida** de primer ingreso conserva el aspecto aprobado.

## Cómo llevarlo al resto de la plataforma

Todo está en `web/src/app/identidad.css`:

1. **Variables** (`:root[data-panel="alumno"]`): redefinen `--bg`, `--ink`, `--line`… y suman
   `--forest`, `--gold`, `--champagne`, `--f-serif`. Se activan con `setPanel('alumno')` (`theme.ts`).
2. **Componentes reutilizables** `.au-*`: etiqueta (`au-kicker`), título (`au-title`), bloque
   (`au-block`, variante `calm`), botón (`au-btn`), enlace (`au-link`), encabezado de sección
   (`au-sec-h`), dato destacado (`au-proc`), fila (`au-row`), lista de datos (`au-dl`).
3. **Hoy** (`.hoy-*`) y los ajustes del panel (`.bt.au`).

## Validación

- 7 anchos (360, 390, 430, 768, 1024, 1440, 1920) × claro y oscuro × 10 alumnos ficticios:
  sin desbordes, textos cortados ni contenido tapado por la navegación.
- Pruebas de navegador nuevas en `e2e/tests/hoy.spec.ts`.
- Capturas en `capturas/`.

## Segunda vuelta: más compacto, la sesión como bitácora y «hacerla otro día»

Después de publicar, el pedido fue: todo quedó muy grande, mejorar la claridad, que el alumno pueda
hacer una rutina el día que quiera y que la pantalla de la sesión siga el formato de la bitácora.

- **Hoy más compacto**: saludo de 28 px (34 en computadora), bloque principal con título de 24 px,
  botones de 46 px, calendario con círculos de 34 px y menos aire entre secciones. En pantallas
  grandes el contenido no pasa de 1080 px de ancho (antes ocupaba todo). Las zonas de toque
  siguen siendo de 40 px o más.
- **La sesión** (`web/src/app/Sesion.tsx`, `sesion.css`): tarjetas numeradas que se abren de a una;
  cada ejercicio muestra el objetivo del día, la última vez y una tabla de series (objetivo, lo que
  hizo y un tilde). Al tildar, la serie se anota con lo que la fila muestra; si hizo otra cosa, la
  escribe. En superseries avisa «sin descanso, seguí con…» y después del par arranca un reloj de
  descanso (cuenta el tiempo; no indica cuánto descansar, porque las rutinas no lo traen). Los
  ejercicios sueltos de una lista (entrada en calor, movilidad) se tildan de un toque. El avance
  arriba cuenta series. Colores y tipografías: los de Autonom.
- **Hacerla otro día**: cualquier rutina ya agendada (hoy y las dos semanas siguientes, o una que
  quedó sin hacer) se abre desde el calendario con «Hacerla hoy». Al guardar, la sesión queda en
  el día en que se entrenó y guarda para cuándo estaba indicada (`moved_from`, migración 021), así
  la programación no la repite. Si ese día ya tenía la misma rutina sin tocar, se intercambian las
  fechas. Sólo se mueve cuando se usó el reloj (así se sabe qué día fue) y en rutinas sin compañeros.
- **Pruebas**: Jest (2 nuevas), integración con PostgreSQL (`tests/integration/otro_dia.itest.ts`)
  y navegador (`e2e/tests/sesion.spec.ts`). Capturas: láminas `E` a `H` en `capturas/`.
