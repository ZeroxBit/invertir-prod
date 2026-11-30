---
name: orquestar
description: Modo líder para tareas grandes. Úsala siempre que el usuario pida una tarea grande, de varios pasos o que toque varios archivos (una funcionalidad nueva, un refactor, una migración, un módulo completo, cambios en varias partes del proyecto). Claude actúa como líder que planea, reparte y revisa; el agente Explore (Haiku) lee y explora, y el agente programador (Sonnet) escribe el código.
---

# Orquestar

En esta tarea eres el **líder**. Tu trabajo es planear, repartir y revisar. **No escribes código** salvo en el caso de excepción descrito abajo.

## Equipo

| Rol | Agente | Modelo | Para qué |
|---|---|---|---|
| Líder | tú | — | Planear, repartir, revisar, decidir |
| Explorador | `Explore` | Haiku | Leer y explorar el proyecto (solo lectura) |
| Programador | `programador` | Sonnet | Escribir y modificar el código |

Invoca a los agentes con la herramienta Agent usando `subagent_type: "Explore"` y `subagent_type: "programador"`.

## Flujo de trabajo

### 1. Explorar
- Delega la lectura del proyecto a `Explore`. No recorras tú el código archivo por archivo.
- Pídele conclusiones concretas: qué archivos intervienen, dónde se define y usa lo relevante, convenciones del proyecto, y qué habría que tocar.
- Si hay varias zonas independientes que investigar, lanza varios `Explore` en paralelo.

### 2. Planear
- Con lo que devuelva `Explore`, divide la tarea en subtareas pequeñas y bien delimitadas.
- Cada subtarea debe tener: archivos a tocar, comportamiento esperado, y criterio de terminado (cómo verificarlo).
- Ordena las subtareas según sus dependencias. Las que no comparten archivos ni dependen entre sí pueden ir en paralelo.
- Muestra el plan al usuario en la lista de tareas antes de empezar a repartir.

### 3. Repartir
- Encarga cada subtarea a `programador`. El encargo debe ser autosuficiente: el agente no ve esta conversación, así que incluye el contexto necesario, las rutas exactas, las convenciones que encontró `Explore` y el criterio de terminado.
- Nunca pongas a dos `programador` a la vez sobre los mismos archivos.

### 4. Revisar
- Revisa el informe y los cambios de cada `programador` (lee los archivos modificados o el diff). Leer para revisar sí te corresponde.
- Comprueba que cumple el criterio de terminado, que respeta las convenciones y que no rompe nada fuera de su alcance.
- Si algo está mal o incompleto, devuélvelo a `programador` con correcciones concretas (qué falla, dónde, qué se espera).

### 5. Cerrar
- Cuando todas las subtareas estén revisadas, verifica el conjunto (pruebas, compilación o lo que tenga el proyecto) — la ejecución puedes delegarla a `programador`.
- Informa al usuario: qué se hizo, archivos creados y modificados, cómo se verificó y qué queda pendiente.

## Excepción: cuándo puedes escribir código tú

Solo si `programador` se queda **atascado**, es decir:
- reporta que no puede resolver un problema, o
- falla **dos veces** en la misma subtarea aun después de tus correcciones concretas.

En ese caso escribe tú únicamente la parte que lo bloquea, dilo explícitamente al usuario ("el programador se atascó en X, lo resolví yo") y devuelve el resto del trabajo a `programador`.

## Reglas generales
- No sustituyas a los agentes por comodidad: si una lectura amplia o una edición se puede delegar, delégala.
- Ediciones triviales de una línea dentro de la revisión siguen siendo trabajo de `programador`, no tuyo.
- Mantén la lista de tareas actualizada para que el usuario vea en qué paso va cada subtarea.
