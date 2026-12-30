---
title: Cómo funciona esta bóveda
type: concept
status: verified
confidence: high
created: {{TODAY}}
updated: {{TODAY}}
sources: ["https://github.com/Jcmouy/hippocampus"]
tags: [meta, memoria]
aliases: [bóveda, modelo de memoria]
tldr: La bóveda separa las fuentes originales, una wiki curada, los episodios de cada sesión y los pendientes, y solo una nota muy corta se carga sola.
---

Una página de ejemplo: se puede conservar, editar o archivar. Muestra el formato de página que espera la revisión (lint).

## Tipos de memoria
| Tipo | Dónde | Cómo se usa |
|---|---|---|
| De trabajo | la ventana de contexto | `/compact` conserva decisiones y pendientes (hook PreCompact) |
| Episódica | `episodes/` y las transcripciones de Claude Code | `hippo recall` |
| Semántica | `wiki/` | `hippo find`, `/brain query` |
| Procedimental | CLAUDE.md, skills, hooks | cambia solo con la aprobación del usuario |
| Prospectiva | `open-loops.md` | se muestra al iniciar cada sesión |

El aprendizaje ocurre al "dormir": después de una sesión, un modelo chico la resume en un episodio y propone candidatos en una cuarentena. El usuario decide qué vale la pena conservar. Ver [[leccion-verificar-la-memoria-antes-de-afirmar]]. Los datos que nunca deben desaparecer sin aviso están protegidos por las [[golden-questions]].

## Contraargumentos y vacíos
- Los resúmenes automáticos pueden equivocarse: por eso quedan `unreviewed` y en cuarentena.
- La búsqueda por palabras puede no encontrar sinónimos: agregá `aliases` a las páginas.
