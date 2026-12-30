---
title: Preguntas de prueba
type: synthesis
status: verified
confidence: high
created: {{TODAY}}
updated: {{TODAY}}
sources: ["[[como-funciona-esta-boveda]]"]
tags: [meta, pruebas]
tldr: Preguntas con palabras esperadas que la revisión vuelve a comprobar para detectar si se perdió un dato.
---

`hippo lint` comprueba que cada página siga teniendo sus palabras esperadas, así una edición que borra un dato clave falla a la vista. Agregá una pregunta cada vez que un dato importe lo suficiente como para que perderlo duela. Formato (una por línea; las palabras `Q:`, `page:` y `expect:` quedan así):

- Q: ¿Dónde se guardan los resúmenes de las sesiones? | page: como-funciona-esta-boveda | expect: episodes/
- Q: ¿Qué hay que hacer antes de afirmar un dato recordado? | page: leccion-verificar-la-memoria-antes-de-afirmar | expect: estado actual
