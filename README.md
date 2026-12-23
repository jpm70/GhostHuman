# GhostHuman

Estudio web 3D interactivo para crear, esculpir, vestir y exportar personajes humanos en el navegador. Utiliza geometría anatómica real **CC0 de MakeHuman / MPFB2 (`hm08`)**, texturas fotográficas de piel en **2K**, cabello, cejas, ropa y calzado `.mhclo`, y puede llevar la cara, las proporciones y los colores de unas **fotos** a la figura sin salir del navegador. De forma opcional se integra con un servidor local Python/FastAPI para reconstrucción 3D (**SMPL-X + MICA FLAME2020**), sin APIs de pago.

---

## Características principales

### Base anatómica y escultura corporal (`Cuerpo`)
- Malla base real **MPFB2 / MakeHuman `hm08`** (`13 380` vértices fuente) con **esqueleto de 53 huesos** y **respaldo procedural** conmutable en vivo desde *Pose y luz*.
- Arquetipos **Neutra**, **Masculina** y **Femenina**.
- Deslizadores de **Altura** (150–200 cm), **Complexión**, **Musculatura**, **Hombros**, **Pecho**, **Cintura**, **Cadera**, **Brazos** y **Piernas**.
- Deformaciones anatómicas corregidas (`bust_incr`/`bust_decr` en arquetipo femenino, `pec_incr`/`pec_decr` en masculino y una mezcla de ambos en neutro, cintura frontal/lateral y cadera lateral sin inflar la espalda).
- Cálculo automático de **10 parámetros `smplxBetas`** y medidas antropométricas estimadas.

### Rostro, expresiones y piel 2K (`Rostro`)
- **Expresiones faciales**: *Neutra*, *Sonrisa*, *Seria* y *Sorpresa*.
- Escultura facial: **Ancho facial**, **Mandíbula**, **Mentón**, **Pómulos**, **Largo nariz**, **Ancho nariz**, **Labios**, **Orejas**, **Tamaño ojos**, **Separación ojos**, **Grosor cejas** y **Ángulo cejas**.
- **Piel fotográfica CC0 2K** con mezcla entre bases jóvenes y maduras (`Edad`), re-tinte por proporción sRGB preservando poros/zonas naturales (`Tono de piel` y `Calidez piel`), mapas de normales alineados, mapa de cavidad/AO (`sss.png`), rugosidad por zonas (cuerpo mate, rostro satinado, labios húmedos, uñas brillantes) y shader *wrap-lighting* de dispersión subsuperficial (SSS) en Three.js.
- **Render fluido**: previsualización instantánea en `1024×1024` al arrastrar controles y refinamiento automático a `2048×2048` (~220 ms tras soltar).
- **Cejas reales CC0** (`eyebrow001`) con transparencia suave y tintado automático según el cabello.
- **Ojos fotográficos** (`eye_iris.png`) con cambio de color de iris en vivo y micro-movimientos oculares sutiles cuando la respiración está activa.

### Tu figura a partir de fotos (`Fotos`)
- **Rostro frontal** (basta con esta, o con una de cuerpo entero): ajusta la forma de la cara comparando la foto con la propia figura y pasa la piel fotográfica a un mapa 4K, retirando la luz de la foto. También toma los colores de ojos y pelo.
- **Rostro tres cuartos**: mejora el perfil y los laterales. **Cuerpo frontal**: ajusta complexión, hombros, cintura, cadera y brazos, y toma los colores de la ropa.
- El resultado es la figura de siempre: rostro, pelo, ropa, expresión y pose se siguen editando, y `Rostro → Quitar la cara de la foto` vuelve a la original.
- Mejor con luz uniforme, expresión seria, sin gafas ni pelo en la cara y con ropa ajustada. La altura y el largo de las piernas no se pueden deducir de una foto: se eligen a mano, igual que el peinado y las prendas.
- Usa los modelos de detección de **MediaPipe**, incluidos en el proyecto: no hace falta servidor, SMPL-X, MICA ni conexión, y las fotos no salen del equipo.

### Cabello (`Cabello`)
6 estilos CC0 reales de MakeHuman ajustados mediante anclajes baricéntricos `.mhclo`:
- **Corto** (`hair_05`, precargado)
- **Melena** (`bob02_alternative`)
- **Bob** (`bob_curled_under`)
- **Trenza** (`unkempt_mhbraidfr`)
- **Recogido** (`hair1`)
- **Ondulado** (`strawberry_cloud`)
- Además de **Rapado** y **Sin pelo**, con controles de **Volumen**, **Longitud**, **Rugosidad** y **Tinte** (preservando luces y raíces).

### Ropa y calzado (`Ropa`)
- Prendas superiores: **No**, **Base** (ajustada), **Camiseta** (`tshirt_male` / `tshirt_female` CC0) y **Abrigo** (`coat` CC0).
- Prendas inferiores: **No**, **Corto** (ajustado) y **Pantalón** (`trousers` CC0).
- Calzado: **Descalzo**, **Tenis** (`shoes02` CC0) y **Botas** (`ankle_boots_male` CC0) con textura tintable.
- Acabados de tejido: **Algodón**, **Satinado** y **Cuero**.
- Los anclajes de botas, tenis y cabello recogido están remapeados al cuerpo base `hm08` (`0..13379`) para seguir correctamente las poses y morphs sin vértices fuera de rango.

### Visor 3D, poses y utilidades (`Pose y luz` y `Presets`)
- **Poses**: *A-Pose*, *T-Pose*, *Natural*, *Contrapposto* y *Retrato*.
- **Iluminación**: *Neutra*, *Editorial*, *Técnica* y *Silueta* (rig de 3 puntos + entorno `RoomEnvironment` y sombra de contacto).
- **Modos de vista**: *PBR*, *Arcilla*, *Malla* y *Normales*.
- Alternadores de **Fondo claro/oscuro**, **Respiración**, **Giro 360°**, **Malla (MPFB2 2K / Procedural)**, **Rejilla** y botón **Centrar cámara**.
- **Presets locales** persistidos en `localStorage` (4 integrados + creación/borrado de presets propios).
- **Importación 3D** por botón o arrastrar y soltar: `.glb`, `.gltf`, `.obj`, `.ply` y `.json` (detecta esqueleto y morph targets editables en archivos GLB/GLTF compatibles).

### Exportación (`Exportar`)
- **`.glb` binario**: reemplaza temporalmente el shader SSS personalizado de la piel por un `MeshStandardMaterial` estándar con los mapas 2K (`map`, `normalMap`, `roughnessMap`) para compatibilidad fiel con Blender y otros visores glTF.
- **`.obj`**: malla de geometría con la pose actual aplicada (el formato no admite esqueleto).
- **`.png`**: captura limpia del render actual.
- **`.json`**: parámetros completos del personaje y betas SMPL-X derivadas.

---

## Estructura del proyecto

```text
.
├── index.html                        # Punto de entrada HTML (título, metadatos y fuentes)
├── package.json                      # Dependencias y scripts de Vite / TypeScript
├── vite.config.ts                    # Configuración de Vite
├── tsconfig.json                     # Configuración de TypeScript
├── .env.example                      # Variables opcionales (no se requieren API keys)
├── public/
│   └── assets/
│       ├── mediapipe/                # Modelos de detección de cara y postura (~34 MB, Apache 2.0)
│       └── mpfb2/                    # Assets CC0 empaquetados (~14 MB en total)
│           ├── mpfb2_meta.json       # Metadatos (53 huesos, 51 morphs, prendas, ojos)
│           ├── mpfb2_mesh.bin        # Geometría base hm08, pesos skinning y deltas morph
│           ├── textures/             # Piel 2K/1K (joven/madura), normales, sss.png, eye_iris.png y máscaras
│           ├── hair/                 # hair_meta.json + 6 peinados CC0 (.bin + texturas)
│           └── extras/               # extras_meta.json + cejas, camisetas, abrigo, pantalón, tenis y botas
└── src/
    ├── App.tsx                       # Estado principal, atajos, drag & drop, toasts y modales
    ├── main.tsx                      # Montaje React
    ├── index.css                     # Estilos globales Tailwind CSS v4
    ├── types/
    │   └── character.ts              # Tipos, valores por defecto, presets y persistencia localStorage
    ├── components/
    │   ├── TopBar.tsx                # Barra superior (Estudio, Fotos, Servidor local, Exportar, Importar 3D)
    │   ├── BottomDock.tsx            # Panel inferior plegable con las 6 pestañas de edición
    │   ├── PhotosModal.tsx           # Fotos: aplicarlas a la figura, referencia en el visor y servidor local
    │   ├── CompanionModal.tsx        # Configuración y descarga del servidor local Python
    │   └── ExportModal.tsx           # Exportación GLB, OBJ, PNG y JSON
    ├── photo/
    │   ├── personalize.ts            # Orden de los pasos: de las fotos a los parámetros de la figura
    │   ├── detect.ts                 # Cara, postura y silueta con MediaPipe
    │   ├── fitFace.ts                # Ajuste de la cara comparando foto y figura
    │   ├── faceField.ts              # Deformación suave guiada por los puntos de la cara
    │   ├── faceLandmarks.json        # Correspondencia entre los puntos y la malla
    │   ├── pinhole.ts                # Cámara con la que se hizo cada foto
    │   ├── bakeSkin.ts               # Paso de la foto al mapa de piel 4K
    │   ├── fitBody.ts                # Proporciones del cuerpo
    │   ├── colors.ts                 # Colores de ojos, pelo y ropa
    │   └── skinStore.ts              # Piel guardada en IndexedDB
    ├── three/
    │   ├── studioEngine.ts           # Motor Three.js, cámara, luces, import/export y loop
    │   ├── mpfb2Builder.ts           # Cargador y constructor MPFB2/MakeHuman 2K + addons .mhclo + SSS
    │   ├── humanBuilder.ts           # Constructor procedural alternativo
    │   ├── garmentLayers.ts          # Ordena piel y prendas por capas y da grosor a los dobladillos
    │   ├── eyelashes.ts              # Pestañas pelo a pelo
    │   ├── surfaceDetail.ts          # Poros, tejidos, pliegues, mechones y pelo rapado
    │   └── proceduralTextures.ts     # Texturas procedurales (tela, cabello, sombra de contacto)
    └── lib/
        ├── companionBundle.ts        # Generador ZIP del servidor local FastAPI (SMPL-X + MICA)
        └── exporters.ts              # Utilidades de descarga y exportación JSON
```

---

## Inventario de assets MPFB2 / MakeHuman (`public/assets/mpfb2/`)

- **Base corporal**: `hm08` (`13 380` vértices fuente), `53` huesos, `51` morphs anatómicos y faciales (`arms_*`, `brow_*`, `bust_*`, `buttocks_incr`, `cheek_*`, `chest_*`, `chin_len_*`, `ear_*`, `expr_serious`, `expr_smile`, `expr_surprise`, `eye_size_*`, `eye_spacing_*`, `female`, `frontchest_incr`, `head_width_*`, `hips_*`, `jaw_width_*`, `legs_*`, `lips_*`, `male`, `muscle_*`, `nose_len_*`, `nose_width_*`, `pec_*`, `shoulders_*`, `waist_*`, `weight_*`).
- **Texturas (`textures/`)**: `skin_young_female.jpg`, `skin_young_male.jpg` (2048×2048), `skin_mature_female.jpg`, `skin_mature_male.jpg` (1024×1024), `skin_normal_female.jpg`, `skin_normal_male.jpg` (1024×1024), `sss.png`, `eye_iris.png` y máscaras anatómicas (`face`, `lips`, `ears`, `eyelids`, `fingernails`, `toenails`, `aureolae`, `crotch`).
- **Cabello (`hair/`)**: `short`, `medium`, `bob`, `ponytail`, `updo`, `curly`.
- **Extras (`extras/`)**: `eyebrows`, `tshirt_male`, `tshirt_female`, `coat`, `trousers`, `sneakers`, `boots`.
- **Tamaño total**: ~14 MB (ningún archivo supera los 2 MB; listo para GitHub sin necesidad de Git LFS).

---

## Servidor local opcional (SMPL-X + MICA FLAME2020)

GhostHuman funciona **de forma completamente independiente en el navegador** sin servidor, también con fotos.  
Si además quieres reconstruir una malla 3D desde fotografías en tu propia GPU:

1. Abre la pestaña **Servidor local** en la barra superior.
2. Descarga el paquete ZIP generado en cliente (incluye servidor FastAPI, envoltorio `mica_runner.py` y `texture_baker.py` con proyección multivista; la espalda se deduce de la foto frontal).
3. Configura en tu máquina local los pesos externos de **SMPL-X**, **MICA** (`./models/mica/mica.tar` + `./external/MICA`) y **FLAME2020** (`./models/FLAME2020/generic_model.pkl`).
4. Ejecuta el servidor (por defecto en `http://127.0.0.1:8765`), pulsa **Probar conexión** y usa **Usar el servidor local** en la pestaña **Fotos**.

Pensado para equipos locales con GPU NVIDIA (por ejemplo, portátil con **8 GB VRAM**).

---

## Requisitos e instalación local

- **Node.js** 20.19+ o 22.12+ (requisito de Vite 8)
- **npm** (o bun)

```bash
git clone <URL_DE_TU_REPOSITORIO>
cd ghosthuman
npm install
npm run dev
```

Abre `http://localhost:3000` en un navegador con soporte WebGL2.

### Scripts disponibles

| Comando | Descripción |
| :--- | :--- |
| `npm run dev` | Inicia el servidor de desarrollo Vite en el puerto `3000` |
| `npm run build` | Compila el proyecto para producción en `dist/` |
| `npm run preview` | Sirve localmente la compilación de `dist/` |
| `npm run lint` | Comprobación de tipos TypeScript (`tsc --noEmit`) |
| `npm run clean` | Elimina `dist/` y artefactos compilados |

---

## Atajos de teclado

- **`H`**: mostrar u ocultar el panel inferior de controles.
- **`1`**: vista de cuerpo completo.
- **`2`**: vista de rostro.
- **`3`**: vista de perfil.
- **`4`**: vista de espalda.
- **`Esc`**: cerrar la ventana modal activa.
- **Arrastrar y soltar** sobre el visor: importar `.glb`, `.gltf`, `.obj`, `.ply` o `.json`.

---

## Privacidad y almacenamiento local

- **Sin APIs de pago ni claves requeridas**: el editor 3D funciona 100 % en el navegador.
- **Persistencia local**: el personaje actual, los presets guardados y la URL del servidor local se almacenan únicamente en `localStorage` del navegador (claves `humanoit_studio_*_v1` mantenidas por compatibilidad con presets previos). La piel sacada de las fotos se guarda en `IndexedDB`; las fotos originales no se guardan.

---

## Tecnologías

- **React 19** + **TypeScript** + **Vite 8**
- **Tailwind CSS v4**
- **Three.js 0.188** (`OrbitControls`, `RoomEnvironment`, `GLTFLoader`, `OBJLoader`, `PLYLoader`, `GLTFExporter`, `OBJExporter`)
- **MediaPipe Tasks Vision 1.5.0** (detección de cara y postura en el navegador)
- **lucide-react** y **JSZip**

---

## Atribución y licencias

- **Código:** © 2026 José Pérez. Todos los derechos reservados; no se permite reutilizarlo sin autorización (ver [LICENSE.txt](LICENSE.txt)).
- Los modelos y texturas incluidos en `public/assets/mpfb2/` proceden de la comunidad **MakeHuman / MPFB2** bajo licencia **CC0 1.0 Universal (Dominio público)**.
- Los modelos de `public/assets/mediapipe/` son de **MediaPipe** (Google), bajo licencia **Apache 2.0**.
- El servidor local opcional se conecta a proyectos/modelos externos (**SMPL-X**, **MICA**, **FLAME2020**) cuyos pesos **no** se incluyen en este repositorio y están sujetos a sus respectivas licencias originales.
