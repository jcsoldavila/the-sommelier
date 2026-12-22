# Plan y modelo

## Problema

Dada un arma, elegir qué attachment va en cada slot (y en los slots que abren esos
attachments) para optimizar **ergonomía**, **recoil** o un **equilibrio**, respetando
las reglas del juego. El M4A1 tiene 588 piezas alcanzables, unas 5.500 combinaciones
slot→pieza y más de 1.300 conflictos: probar todo a mano es imposible y un algoritmo
"goloso" se equivoca, porque a veces conviene una pieza peor que abre mejores slots.

## Fórmulas

- `ergo = ergo_base + Σ ergo_pieza`
- `recoil = recoil_base × (1 + Σ modificador_pieza)` (igual para vertical y horizontal)

Se contrastan en los tests contra los presets que publica la API.

- Ergo útil: una suma negativa vale 0, porque el cliente del juego le pone ese piso.

- Cada modo de juego (PvP, PvE) tiene su propio archivo de datos y la build se calcula con el del
  modo elegido.
- El arma se compra de fábrica, entera (`weaponOffer`): su precio de mercado sola no es algo que se pueda comprar.
  Si no se vende, otra versión armada, y si no, sola. Las piezas que trae no se pagan, hasta la cantidad que trae,
  y se pueden usar aunque no se consigan sueltas. Si con los filtros no se consigue el arma, la build se arma igual y se avisa.

- Mira: libre, por combinación exacta de aumentos o una puntual. Con las dos últimas las demás
  miras quedan afuera, salvo que la pedida sólo se monte sobre otra. El montaje sale del óptimo.
  Se combina con el tipo: normal, térmica o nocturna.
- Precio del mercado: promedio de 24 h o última oferta más baja (`src/core/prices.js`), siempre con
  la hora del chequeo. 12 h y 6 h saldrían del historial (`/{modo}/prices/{id}`), un pedido por pieza.
- Láser y linterna: cualquiera, por funciones (las marcadas, y si se quiere ninguna más) o un modelo puntual. Las
  funciones no están en la API: se cargan a mano en `src/core/tactical.js` desde la wiki.
- Cargador: capacidad exacta, de las que admite el arma.

- Si los filtros no dejan armar nada se muestra la build más cercana al límite pedido o, si no
  existe, el arma de fábrica, siempre con el motivo.

## Reglas

1. Cada slot acepta sólo sus piezas permitidas, y como máximo una.
2. Los slots obligatorios de cada pieza instalada tienen que estar ocupados.
3. Dos piezas en conflicto no conviven (el conflicto vale aunque lo declare una sola).
4. Algunas piezas bloquean slots puntuales.

## Motores

El grafo de piezas no tiene ciclos (se verifica en los tests), así que toda solución se
puede armar de verdad. Los dos motores son exactos: dan el **óptimo demostrado**.

**Stats: Pareto + branch & bound** (`pareto.js`). Sin conflictos, lo mejor que da una pieza
depende sólo de sus slots, así que su frontera (ergo, recoil) se calcula de abajo hacia
arriba. Eso da una cota; si la solución trae un conflicto se abren dos ramas ("sin la
pieza a" / "sin los enemigos de a") y se sigue por la más prometedora.

**Precio y presupuesto: programación lineal entera** (`milp.js`, HiGHS en WebAssembly).
`x[s,j]` = copias de la pieza `j` en el slot `s`; `n[j] = Σ x[s,j]`;
`Σ_j x[s,j] ≤ n[dueño de s]` (`=` si es obligatorio); a lo sumo una pieza por grupo de
incompatibles.

Con presupuesto son tres cosas a la vez (ergo, recoil y precio) y HiGHS solo tardaba hasta 27 s en el M4.
`Market` (`optimizer.js`) le pone un valor a cada rublo: "recoil + valor × precio" es un solo número por pieza,
que el motor de Pareto resuelve rápido y da una cota del óptimo. HiGHS recibe sólo las piezas que pueden llegar a ella.

Antes de pasarle el problema a HiGHS, el motor de Pareto descarta las piezas que ya no
pueden aparecer en ninguna build con las stats óptimas (`usable`).

La primera versión usaba sólo HiGHS y no terminaba con el M4. Descartar piezas dominadas,
agrupar conflictos y pasar las stats al motor de Pareto bajó la mediana a menos de 0,1 s.

### Objetivos

| Modo | 1º | 2º (desempate) | 3º |
|---|---|---|---|
| Ergo | máx. ergo útil | mín. recoil | desempates |
| Recoil | mín. recoil | máx. ergo útil | desempates |
| Equilibrado | mín. la peor de las dos pérdidas | mín. suma de pérdidas | desempates |

MOA = dispersión del caño × (1 − correcciones), con la precisión de la munición por defecto (÷ (1 + a) si mejora,
× (1 − a) si empeora); la del arma sólo cuenta si no lleva caño aparte.
tarkov.dev publica la suma de las dos, pero la ficha del juego no (`test/moa.test.js`).

Desempates, en orden: menos piezas que no se vendan, menor MOA, menor desgaste (durability burn),
menor calor, más enfriamiento, cargador más rápido de cargar y descargar, más rápido de revisar y
con menos fallas, menor peso y menor precio. El peso va casi al final porque casi
nunca empata exacto: antes, dejaría a los demás sin decidir.

*Pérdida* = qué fracción se resigna entre el mejor y el peor extremo posible de esa
stat para esa arma y esos filtros. El peso ergo/recoil es ajustable.

### Arma ya armada (`keep`)

Con "Ya tengo esta build" se busca primero el cambio más chico y recién después ergo o recoil:

1. Costo del cambio: 2 por cada pieza perdida que se podía conservar y 1 por cada lugar que antes no
   se usaba. Lo vetado no suma: se reemplaza sólo si el reemplazo mejora la build.
2. El objetivo elegido, los desempates y, al final, que cada pieza quede donde estaba.

Lo que ya se tiene vale aunque no se venda, y el presupuesto cuenta sólo lo nuevo. Si cambia el
objetivo (modo o equilibrio) se busca la mejor build completa, porque ya es otra arma.

### Piezas que no se pueden vetar (`locks.js`)

Después de mostrar la build se busca qué piezas son la única opción. Se vetan muchas a la vez: si igual
queda una build, ninguna es única; si no, se parte el grupo. Para cada una se afloja un filtro por vez y
se anota cuál deja otra opción (los de disponibilidad, con un ejemplo). Si ninguno alcanza solo, se
busca un grupo mínimo; si ni así, en el juego no hay otra.

### Vetos

- De una build: en el navegador, por arma.
- Siempre: en `settings.json` (`src/settings.js`), con id, nombre y fecha. Es un archivo por instalación:
  si algún día la app se publica para varias personas, hay que guardarlo por usuario.

Vetar una pieza veta también sus otros colores (`src/core/variants.js`): mismo nombre sin lo que va entre
paréntesis, aunque algún atributo cambie un poco entre colores.

Si los vetos dejan a un arma sin build posible, `fallback.vetoes` trae un grupo mínimo que alcanza con quitar.

### Montajes de mira con aumento

`mountsNeedScope` (prendida por defecto): si el lugar de mira de un montaje sólo acepta miras con aumento
(anillas, bases), ese lugar pasa a ser obligatorio. Así no se usa el montaje como base de un punto rojo.
Fijar el montaje a mano levanta la regla para ese montaje.

### Lugar de la mira

`opticOnTop` (prendida por defecto): la mira va sobre el arma (dustcover, receptor, montaje lateral) y no en lo que
cuelga del cañón, el guardamanos o el bloque de gases (`src/core/sight.js`). Ahí tampoco se ponen los montajes de mira
que también entran atrás. Si con lo pedido no sale ninguna build así, se resuelve de nuevo sin la regla y se avisa.
Un arma ya armada con la mira adelante la conserva ahí.

`secondSight` (apagada) suma un punto rojo u holográfica a una mira con aumento. El motor elige cuál y dónde. La de
aumento va siempre arriba; el punto rojo, junto a ella o de costado en un montaje a 45° (que puede colgar del
guardamanos). Si no entra así, se resigna en este orden, avisando: punto rojo derecho adelante, build sin punto rojo, y
recién al final la mira con aumento adelante.

### Límites

- `minErgo`: piso de ergonomía. Con el modo recoil da "el menor recoil con al menos X de ergo".
- `maxMoa`: techo de MOA (opcional). MOA = dispersión × (1 − precisión), con la dispersión del caño o, sin caño
  aparte, la del arma. Para un techo fijo eso equivale a una suma: cada dispersión necesita tantas centésimas de
  precisión, y cada pieza aporta las suyas (`aimFor`). Entra como tercera dimensión de la frontera y como una fila
  del MILP. `bestMoa` da el menor MOA posible; `data/moa.json` lo guarda para todas las armas (lo rehace `update-data`).
- `availability.level`: nivel de personaje. Deja afuera lo que el mercado pide con más nivel (`minLevelForFlea`).
- `hasWeapon`: ya tenés el arma, con sus piezas de fábrica; su precio no se suma ni sale del presupuesto.
- `barters`: cuenta los trueques, al precio más barato de las cosas que piden. Las que no se compran (monedas GP,
  chapas) van a su valor base en el juego, y la oferta queda marcada con `guess`. Ref aparece sólo con esta opción.
- `maxRecoil`: techo de recoil vertical. Con el modo ergo da "la mayor ergo con hasta X de recoil".
  Se compara contra el número redondeado que muestra el juego.

## Verificación

1. **Fórmula**: contra los presets de fábrica.
2. **Legalidad**: validador independiente que no comparte código con el solver.
3. **Optimalidad**: los dos motores tienen que llegar al mismo valor en todas las armas,
   y coincidir con la fuerza bruta en armas chicas y en arsenales inventados al azar.
4. **Simulación**: todas las armas × todos los modos.
5. **App**: tests de la API HTTP y del navegador.
