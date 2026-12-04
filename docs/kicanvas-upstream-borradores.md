# Borradores de issues para KiCanvas (upstream)

Borradores para reportar en <https://github.com/theacodes/kicanvas>. No se ha publicado ninguno: los revisa y los envía una persona del equipo.

El archivo original de estos borradores se perdió. Estos se reescribieron el 4 de diciembre de 2026 leyendo el bundle que usa el portal (`public/vendor/kicanvas/kicanvas.js`).

## Antes de publicar

- **Versión.** El bundle no trae número de versión ni commit. Es el bundle oficial de kicanvas.org descargado el 2026-04-28 (ver `public/vendor/kicanvas/LICENSE`). Antes de enviar cada issue hay que repetir la prueba con el bundle actual de kicanvas.org y buscar si ya existe un issue igual.
- **Qué está medido y qué no.** Los cuatro borradores salen de leer el código minificado. El 1, el 2 y el 4 se reprodujeron después en Chromium con un `.kicad_pcb` pequeño; el 3 no se ha medido.
- **Nombres de archivo.** Las rutas de `src/…` son una suposición a partir de los nombres de clase que sobreviven en el bundle. Hay que confirmarlas en el repositorio antes de citarlas.
- **Idioma.** El repositorio está en inglés, así que el texto de cada issue va en inglés.

| # | Defecto | Estado |
|---|---------|--------|
| 1 | Los shaders se guardan por clase y no por contexto WebGL | Reproducido en Chromium |
| 2 | El zoom con la rueda no se ancla al cursor | Reproducido en Chromium |
| 3 | La cuadrícula no libera su geometría al regenerarse | Leído en el código, sin reproducir |
| 4 | El fondo del visor de PCB ignora el tema | Reproducido en Chromium |

## 1. Shaders compartidos entre contextos WebGL

**Title:** Board viewers on the same page share shader programs across WebGL contexts

**Body:**

When a page has more than one board viewer, the primitive sets can end up using a shader program that belongs to another viewer's WebGL context.

`ShaderProgram.load()` caches programs per context in a `WeakMap` keyed by `gl`, which is fine. The problem is one level up. `CircleSet`, `PolylineSet` and `PolygonSet` each keep the loaded program in a static class property:

```js
static async load_shader(gl) { this.shader = await ShaderProgram.load(gl, "polygon", ...) }
```

`WebGL2Renderer.setup()` calls `PrimitiveSet.load_shaders(gl)` for every viewer, so the static is overwritten with the program of whichever context was set up last. Instances then pick it up in their constructor (`this.shader = shader ?? PolygonSet.shader`), and `PrimitiveSet.commit()` creates them without passing a shader. A viewer created earlier can therefore call `useProgram` and set uniforms with a program from a different context.

**To reproduce (confirmed in Chromium with the bundle from 2026-04-28):**

1. Create a page with two or three `<kicanvas-embed controls="basic">` elements, each with an inline `<kicanvas-source>` containing a different `.kicad_pcb`.
2. Load the page and wait for all of them to finish.
3. In the first viewer, toggle a layer's visibility to force a repaint.

**Expected:** every viewer keeps drawing correctly.

**Actual:** in our test (two boards and one schematic on the same page) the first board stayed blank, the last one drew correctly, and the console filled with `WebGL: INVALID_OPERATION: drawArrays: no valid shader program in use`.

**Possible fix:** replace the static `shader` properties with a `WeakMap<WebGL2RenderingContext, ShaderProgram>` filled by `load_shader(gl)`, and have the constructors look up the program for their own `gl`. (`commit()` is synchronous and `ShaderProgram.load()` is async, so it cannot simply call `load()` there.)

Probable source: `src/graphics/webgl/vector.ts`.

**Falta comprobar:** de qué depende que falle. Con dos PCB que cargan a la vez (una página del portal con dos placas y un esquemático) el primero quedó en blanco. En otra prueba, con el segundo PCB creado cuando el primero ya había cargado, los dos dibujaron bien. Conviene decirlo en el issue y probar también en Firefox.

## 2. El zoom con la rueda no se ancla al cursor

**Title:** Wheel zoom is anchored to the view center instead of the cursor

**Body:**

Zooming with Ctrl + wheel does not keep the point under the cursor in place. The view zooms around its center.

The cursor position itself is computed correctly from `getBoundingClientRect()`. The issue is in the zoom handler of `PanAndZoom`: it changes `camera.zoom` first and then calls `screen_to_world()` twice with the same camera, so the difference is always zero and the `translate()` that should compensate does nothing:

```js
this.camera.zoom *= Math.exp(delta * -rate);
// ...
if (pos != null) {
    let a = this.camera.screen_to_world(pos),
        b = this.camera.screen_to_world(pos),
        d = a.sub(b);          // always (0, 0)
    this.camera.translate(d);
}
```

**To reproduce (confirmed in Chromium with the bundle from 2026-04-28):**

1. Open any board in a `<kicanvas-embed>`.
2. Put the cursor over a pad far from the center of the view.
3. Zoom in with Ctrl + wheel.

**Expected:** the pad stays under the cursor.

**Actual:** the pad drifts away, because the zoom is centered on the view. In our test, 40 synthetic `wheel` events with `ctrlKey` at a point away from the center took the zoom from 2.18 to 190 and left `camera.center` on the center of the sheet.

**Possible fix:** compute the world position under the cursor before changing `camera.zoom`, compute it again afterwards, and translate by the difference.

Probable source: `src/base/dom/pan-and-zoom.ts`.

**Falta comprobar:** la prueba usó eventos `wheel` sintéticos, no una rueda física; y el signo de la traslación una vez corregido el orden.

## 3. La cuadrícula no libera su geometría

**Title:** Grid leaks WebGL geometry every time it is regenerated

**Body:**

`Grid.update()` rebuilds the grid when the level of detail changes or when the camera leaves the cached area. `DocumentViewer.draw()` calls it on every draw, so this happens often while panning and zooming.

Each rebuild assigns a new layer without disposing of the previous geometry:

```js
this.gfx.start_layer(this.layer.name);
// ... draw the grid dots ...
this.layer.graphics = this.gfx.end_layer();
```

Only `reset()` calls `layer.clear()`. Every regeneration leaves behind a `PrimitiveSet` with its VAO and buffers.

There is a second problem that makes it worse and affects every layer, not just the grid. `WebGL2RenderLayer` overrides `dispose()` as `dispose() { this.clear() }` and does not call `super.dispose()`, so `renderer.remove_layer(this)` never runs. The renderer's internal layer list, which `end_layer()` pushes to, keeps growing for as long as the viewer lives.

The resources are released when the viewer itself is disposed, because `WebGL2Renderer.dispose()` walks that list. The leak happens during the life of the viewer.

**To reproduce (not yet measured):**

1. Open a board in a `<kicanvas-embed>`.
2. Pan and zoom for a few minutes, crossing the level-of-detail thresholds and moving outside the cached area.
3. Watch GPU memory or the number of live VAOs and buffers (for example with Spector.js).

**Expected:** the numbers stay stable.

**Actual (predicted from the code):** they grow steadily until the viewer is destroyed.

**Possible fix:** dispose of `this.layer.graphics` in `Grid.update()` before starting the new layer, and call `super.dispose()` from `WebGL2RenderLayer.dispose()`.

Probable sources: `src/viewers/base/grid.ts` and `src/graphics/webgl/renderer.ts`.

**Falta comprobar:** cuánta memoria se pierde y a qué ritmo.

## 4. El fondo del visor de PCB ignora el tema

**Title:** Board viewer background stays black regardless of the theme

**Body:**

The board viewer never shows the theme's `board.background` color. The canvas is always cleared to black.

`WebGL2Renderer.setup()` creates the context with `{ alpha: false }` and calls `gl.clearColor(...this.background_color.to_array())` once. At that point `background_color` still has its initial value, black. Later, `paint()` does `this.renderer.background_color = this.theme.background`, but the setter only updates `canvas.style.backgroundColor`, which is not visible on an opaque WebGL canvas. `clear_canvas()` calls `gl.clear()` and never calls `gl.clearColor()` again.

The schematic viewer is not affected, because the Canvas2D renderer fills the canvas with `background_color` on every clear.

With the built-in themes this is easy to miss: both board backgrounds are very dark (`rgb(0, 16, 35)` and `rgb(19, 18, 24)`), so black looks close enough. It becomes obvious with any theme that has a light board background.

**To reproduce (confirmed in Chromium with the bundle from 2026-04-28):**

1. Open a board in a `<kicanvas-embed>`.
2. Compare `gl.getParameter(gl.COLOR_CLEAR_VALUE)` on the viewer's context with the theme's `board.background`. In our test the theme background was `rgb(19, 18, 24)` and the clear color was `(0, 0, 0, 1)`.
3. Optionally, assign a theme object with a light `background` to the viewer and repaint. The layers pick up the new colors and the background stays black.

**Expected:** the canvas is cleared with the theme's board background.

**Actual:** the canvas is always black.

**Workaround we use:** after the theme is set, call `gl.clearColor(...theme.background.to_array())` on the renderer's context and redraw.

**Possible fix:** call `gl.clearColor()` from the `background_color` setter of `WebGL2Renderer`, or from `clear_canvas()` before `gl.clear()`.

Probable source: `src/graphics/webgl/renderer.ts`.

## Otras observaciones sin borrador

- La cruz del origen de la cuadrícula solo se dibuja si `origin.x != 0 && origin.y != 0`. Probablemente debería ser `||`. Sin verificar.
- Los nombres de red sobre los pads y el resaltado de red usan blanco fijo, sin pasar por el tema. Sobre un fondo claro se leen mal. Conviene mencionarlo en el issue 4 o abrir uno aparte, según lo que digan los mantenedores.
- El bundle original pedía `$$:0:$$` y recibía un 404 inofensivo. En la copia del portal ya no ocurre: el marcador se quitó con un segundo parche (lo comprueba U6 en `tests/sueltos-ui.test.mjs`). Con el bundle sin parchear se puede reportar aparte.
