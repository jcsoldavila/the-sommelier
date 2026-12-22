# The Sommelier: builds óptimas para Escape from Tarkov

App local que encuentra la mejor build posible de cada arma, considerando todos sus
attachments: máxima ergonomía, mínimo recoil o un equilibrio entre los dos. También con
límites: "el menor recoil con al menos 50 de ergo" o "la mayor
ergo con hasta 50 de recoil". También podés pedir un MOA máximo, con una guía de qué número buscar. En "Dónde comprás" elegís: sin filtro, sólo a tus
comerciantes (con el nivel de cada uno) o también en el mercado, entero o hasta tu nivel.
Podés sumar los trueques, y marcar que ya tenés el arma para que no cuente en el total ni en el presupuesto.

## Usarla

Necesita Node 22 o más nuevo.

```powershell
npm install
npm start
```

Abrí <http://localhost:4173>. Para usar otro puerto: `$env:PORT=4200; npm start`.

Las cuentas se hacen en tu máquina y los datos ya vienen descargados. Internet sólo hace
falta para las imágenes (se guardan en `cache/` la primera vez) y para actualizar datos.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm start` | Levanta la app |
| `npm run test:quick` | Prueba rápida (unos 6 segundos), para el día a día |
| `npm test` | Corre todos los tests |
| `npm run simulate` | Simula todas las armas × 3 modos y deja el informe en `reports/` |
| `npm run update-data` | Baja stats y precios nuevos de tarkov.dev para PvP y PvE (hacelo después de cada parche) |

El botón "Avisar un problema" guarda tu mensaje, los filtros y la build que estás viendo en
`reports/debug/`. No se manda a internet.

La página tiene un solo scroll. Arriba están el arma, el objetivo y el resultado; debajo, ocho botones que
dicen lo que está elegido y abren su panel; después, las piezas, el orden de armado, el gráfico y las demás
stats en pestañas. Cada pieza tiene tres botones: usarla siempre, no usarla en esta build y no usarla nunca.

Al vetar una pieza elegís si vale sólo para esa build (se recuerda en el navegador) o siempre, en todas
las armas. Los vetos para siempre quedan en `settings.json`, en la carpeta de la app; se puede editar a
mano y recargar la página.

## Cómo está armado

- `src/core/problem.js`: arma + filtros → problema a resolver
- `src/core/reduce.js`: descarta piezas que nunca convienen
- `src/core/pareto.js`: motor principal (programación dinámica + branch & bound)
- `src/core/milp.js`: precio y presupuesto (HiGHS); en los tests audita al motor principal
- `src/core/evaluate.js`: stats y reglas del juego, independiente de los motores
- `src/server.js`, `public/`: servidor local e interfaz (`public/bench.js` reparte las piezas en pasos para la vista "Orden de armado"; `public/icons.js` elige los iconos de cada lugar, que son los del juego: `public/slots`, tomados del proyecto SPT)

El modelo matemático está en [docs/PLAN.md](docs/PLAN.md).

## Límites conocidos

- **Tope de 100 de ergo**: se asume que pasar de 100 no suma. No hay una fuente oficial
  que lo confirme, por eso se puede apagar en la app.
- **Precio**: suma el arma de fábrica entera, como se compra en el juego, más las piezas que no trae.
  Las que ya vienen con ella no se cobran de nuevo. No descuenta lo que ganás vendiendo las que sobran.
  Los trueques cuentan sólo si los incluís.
- **Recoil**: es el número que muestra el juego. No incluye habilidades ni munición.
