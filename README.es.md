# Hippocampus

**Una capa de memoria persistente para Claude Code que aprende entre sesiones, guarda todo en Markdown plano y carga solo unos pocos cientos de tokens por sesión.**

[English](README.md) · [Diseño e investigación (en inglés)](docs/design.md) · [Ideas](docs/ideas.md)

Claude empieza cada sesión sin recuerdos. Hippocampus le da una memoria de largo plazo inspirada en la memoria humana:

| Tipo de memoria | Qué guarda | Dónde vive |
|---|---|---|
| Semántica | hechos, decisiones, lecciones, fuentes | `wiki/` (páginas Markdown curadas) |
| Episódica | qué pasó en cada sesión | `episodes/` y los transcripts de Claude Code |
| Prospectiva | cosas pendientes de hacer | `open-loops.md` |
| Procedimental | cómo te gusta trabajar | tu `CLAUDE.md`, reglas y skills (solo cambian con tu aprobación) |
| De trabajo | la conversación actual | la ventana de contexto (protegida durante `/compact`) |

Como el hipocampo del cerebro, **consolida mientras "duerme"**: al terminar una sesión, un modelo chico lee una copia censurada de la sesión y escribe un episodio breve más lecciones, pendientes y propuestas de páginas *candidatas* en una cuarentena. Además **repasa lo que ya sabés**: compara las pocas páginas de la wiki más cercanas a la sesión con lo que pasó, y si la sesión contradice una página, deja una corrección *candidata*. Vos las revisás (`/brain inbox`) y solo lo que aceptás se vuelve conocimiento.

## Por qué gasta poco
- **Solo se carga sola una pista mínima** (pendientes, tu última sesión en este proyecto, revisiones pendientes): entre 100 y 300 tokens, con tope fijo. La wiki se lee cuando hace falta, empezando por el resumen de una línea (`tldr`) de cada página.
- **La consolidación corre una vez por sesión, con el modelo más chico y con topes** (por defecto USD 0,15 por corrida, USD 0,50 y 12 corridas por día). Las sesiones con menos de 3 mensajes se saltean. Toda llamada al modelo cuenta para los topes, aunque su respuesta no sirva, y una sesión que falla dos veces no se reintenta hasta que crezca (o le pases `--force`).
- **La deduplicación es determinista** (superposición de palabras contra páginas y pendientes existentes): no gasta tokens.
- **El buscador viene incluido y no gasta tokens**: `hippo find` ordena las páginas con BM25 (por campos, sin importar tildes ni plurales), así Claude abre una o dos páginas en vez de leer muchas.
- **Las lecciones se ganan su lugar**: cada vez que una sesión aplica o vuelve a aprender una lección, suma una confirmación (y sube en `find`); las que ninguna sesión confirma en 120 días se archivan, así la memoria queda chica.
- **Alarma de tamaño**: `hippo lint` avisa si una página pasa los ~3.000 tokens o si la wiki crece más que sus fuentes en `raw/`.
- **`hippo bench` lo mide**: con tus preguntas de prueba compara los tokens que lee Claude con memoria, solo con el índice y sin memoria, y revisa que el buscador encuentre la página correcta. Esa corrida es gratis; `--live` además le pregunta al modelo chico con y sin memoria.
- **`/compact` conserva lo importante**: un hook PreCompact le pide al resumen que mantenga decisiones, correcciones y pendientes.
- `hippo metrics` muestra el costo real, para comprobarlo en vez de creerlo.

## Habla en el momento justo (nuevo en 0.4.0)
La memoria que hay que pedir es memoria que te olvidás de pedir. Esto corre como hooks, no llama a ningún modelo, muestra cada cosa una vez por sesión y nunca bloquea nada:
- **Antes de repetir un error:** antes de un comando, una lección cuyos `triggers:` aparecen en él (por ejemplo `triggers: [git push --force]`), o que coincide mucho, se nombra con su resumen de una línea.
- **Un error conocido trae su arreglo:** anotá los errores resueltos en `known-errors.md` (`- error: ... | fix: ...`, o `hippo errors add`). Cuando un comando falla con uno de ellos, se le recuerda a Claude qué lo arregló. Se ignoran números, rutas y comillas, así que el mismo error en otro puerto también coincide. El "sueño" propone nuevos como candidatos `[known-error]`.
- **Recordatorios con disparador:** un pendiente con `@when:nginx` (una palabra), `@when:"deploy prod"` (una frase) o `@when:src/cache.js` (una ruta) no aparece en la pista hasta que la carpeta del proyecto, tu mensaje, un comando o un archivo editado lo menciona.
- **"Ya resolviste algo parecido":** con las pistas de mensaje activadas, un mensaje que se parece a una sesión pasada agrega una línea con la fecha, el título y cómo terminó.
- **Paquetes de lecciones:** `hippo pack export` guarda tus lecciones en un JSON sin texto privado, secretos, emails ni rutas de tu carpeta personal (las lecciones con `share: false` no salen). `hippo pack import` pone las lecciones de otra persona en tu cola de revisión, nunca directo en tu wiki.
- **Un mapa:** `hippo map` escribe una página HTML sin conexión con todas las páginas y enlaces, y lista huérfanas, centrales, enlaces rotos y páginas demasiado grandes.

## Por qué es seguro que aprenda
La memoria que se carga en cada sesión es una superficie de ataque (una nota envenenada se vuelve una instrucción permanente). Por eso:
- **Nada generado automáticamente se carga ni se promueve solo.** Los candidatos quedan en cuarentena hasta que decidís.
- Lo que escribas entre **`<private>` y `</private>`** se borra al leer el transcript, así que nunca llega al modelo que consolida, a un episodio, a un candidato ni a `recall` (un `<private>` sin cerrar oculta el resto de ese mensaje). El hook PreCompact también le pide al resumen que lo deje afuera.
- Los transcripts se leen **sin las entradas ni salidas de herramientas** (donde viven la mayoría de los secretos y el texto web no confiable) y se **censuran** (tokens, claves, URLs de bases de datos, emails) antes de que los vea un modelo.
- El modelo que consolida corre **sin herramientas y sin guardar sesión**, y su salida se revisa en busca de texto con forma de instrucción o caracteres invisibles.
- `raw/` solo admite agregar archivos (hook pre-commit de git), y `hippo lint` / `hippo scan` buscan secretos y Unicode oculto.
- Los paquetes de lecciones importados se tratan como cualquier texto no confiable: quedan en cuarentena como candidatos, se saltean los duplicados y se marca el texto con forma de instrucción.
- Olvidar **archiva, nunca borra**: una página por vez, con tu aprobación y con forma de deshacerlo. El único caso automático es una lección que ninguna sesión confirmó en `lessons.archiveDays`: queda en el log, se avisa en la pista siguiente y se recupera con `hippo decay --restore <nombre>` (o poné `lessons.autoArchive` en false).

## Requisitos
- [Claude Code](https://code.claude.com) y Node.js 18 o superior. Sin dependencias de npm.
- Windows, macOS y Linux. Se recomienda git (versionado y hook pre-commit).

## Inicio rápido
**Como plugin de Claude Code (recomendado).** Dentro de Claude Code:
```
/plugin install hippocampus --marketplace Jcmouy/hippocampus
```
En versiones viejas son dos pasos: `/plugin marketplace add Jcmouy/hippocampus` y después `/plugin install hippocampus@hippocampus`. Reiniciá Claude Code y decile "armá mi bóveda de memoria": la skill `brain` crea la bóveda (por defecto `~/brain`). Para tenerla en otro lado, poné la carpeta en la opción **Vault folder** del plugin en `/config`. Con el plugin la skill se llama `/hippocampus:brain`, y se actualiza con `/plugin update`.

**Instalación manual** (sin sistema de plugins, o para tocar el código):
```bash
git clone https://github.com/Jcmouy/hippocampus.git
cd hippocampus
node bin/hippo.js init ~/brain          # crea tu bóveda (una carpeta aparte y privada)
node bin/hippo.js install --vault ~/brain
node bin/hippo.js doctor --vault ~/brain
```
En Windows (PowerShell) usá `$HOME\brain` en lugar de `~/brain`. Reiniciá Claude Code. Opcional: `npm link` dentro del repo te da el comando `hippo`. Usá un solo método de instalación (`hippo doctor` avisa si están los dos).

Después, en cualquier sesión de Claude Code:
- `/brain query ¿cómo desplegamos la API?`
- `/brain ingest https://example.org/articulo` (o un archivo)
- `/brain recall el bug del login` (busca en sesiones pasadas)
- `/brain inbox` (revisar lo que Claude aprendió)
- `/brain lint`

Tu bóveda es tuya: guardala en un repositorio git **privado**. Este repositorio solo tiene el código.

### Opciones de instalación
| Opción | Efecto |
|---|---|
| `--auto-memory` | guarda la memoria automática de Claude Code dentro de la bóveda (`<bóveda>/memory`, vía `autoMemoryDirectory`) para que también quede versionada |
| `--keep-transcripts 180` | conserva los transcripts más tiempo (`cleanupPeriodDays`), así `recall` busca más atrás |
| `--prompt-hint` | activa pistas en el momento: si un mensaje coincide mucho con páginas de la wiki, agrega uno o dos nombres de página (≤120 tokens) |
| `--shell-form` | escribe los hooks como comandos de shell, para versiones de Claude Code sin hooks en forma exec |
| `--dry-run` | muestra el `settings.json` resultante sin escribirlo |

`install` hace copia de `~/.claude/settings.json`, agrega sus hooks sin tocar los tuyos y se puede correr de nuevo sin duplicar. `hippo uninstall` quita solo sus hooks. Nunca edita un `CLAUDE.md`: imprime un fragmento de 3 líneas para que lo agregues después de leerlo.

### Usarlo desde Claude Desktop u otros clientes MCP
```bash
claude mcp add hippocampus -- node /ruta/a/hippocampus/bin/hippo.js mcp --vault ~/brain
```
El servidor MCP es **solo lectura**: `memory_find`, `memory_read_page`, `memory_recall`, `memory_open_loops` (con `context`, por ejemplo la carpeta del proyecto o un comando, dice qué recordatorios con disparador aplican) y `memory_known_errors` (con un mensaje de error, devuelve el arreglo que funcionó antes).

## Comandos
Los mismos que en el [README en inglés](README.md#commands): `init`, `install`, `uninstall`, `doctor`, `cue`, `find`, `recall`, `candidates`, `lint`, `decay`, `metrics`, `sleep`, `scan`, `mcp`, `bench`, `errors`, `pack`, `map`. Todos aceptan `--vault <carpeta>` (por defecto `HIPPO_HOME`, después la opción Vault folder del plugin, si no `~/brain`). `hippo --version` muestra la versión. `hippo lint --fix-links` arregla los enlaces rotos que tienen una página con nombre casi igual.

## Configuración
Archivo opcional `<bóveda>/.hippocampus.json`; los valores y su significado están en el [README en inglés](README.md#configuration). El trabajo de "sueño" usa `claude -p`, o sea la misma cuenta que usa tu Claude Code (uso de la suscripción o crédito de API). Busca `claude` primero en `CLAUDE_BIN`, después en la instalación nativa (`~/.local/bin`), después en la carpeta global de npm en Windows y por último en tu PATH; `hippo doctor` revisa ese mismo. Con `"sleep": { "enabled": false }` el aprendizaje se apaga, y con `"reviewPages": 0` solo se apaga el repaso de páginas.

## Créditos
La capa wiki sigue el [patrón LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) de Andrej Karpathy (raw / wiki / esquema; ingest, query, lint). Las capas de sueño, recuerdo, pendientes y olvido, y el modelo de seguridad, son agregados de este proyecto.

## Licencia
[MIT](LICENSE)
