import JSZip from 'jszip';
import { PhotoSlotData } from '../types/character';
import { downloadBlob } from './exporters';

export interface CompanionHealth {
  online: boolean;
  gpuName?: string;
  vramTotalGb?: number;
  vramFreeGb?: number;
  smplxReady?: boolean;
  micaReady?: boolean;
  message?: string;
}

export interface CompanionJobStatus {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  stage: string;
  progress: number;
  modelUrl?: string;
  params?: Record<string, unknown>;
  error?: string;
}

export const COMPANION_MICA_RUNNER_PY = `"""
mica_runner.py — Envoltorio para Zielon/MICA (FLAME2020)
Pensado para ejecutarse de forma aislada y liberar la GPU inmediatamente,
respetando el presupuesto de 8 GB VRAM de la RTX 5070 portátil.
"""

import gc
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Dict, Optional

import torch


def clear_cuda() -> None:
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
        torch.cuda.ipc_collect()


def infer_mica_face(
    face_image: Path,
    models_dir: Path,
    output_dir: Path,
    mica_repo_dir: Path = Path("./external/MICA"),
    device: str = "cuda",
) -> Dict[str, object]:
    """
    Ejecuta MICA si ./external/MICA y ./models/mica/mica.tar están presentes.
    Devuelve un diccionario con metadata honesta sobre si se aplicó la inferencia facial.
    """
    result: Dict[str, object] = {
        "applied": False,
        "mesh_path": None,
        "identity_code_path": None,
        "note": "",
    }

    # demo.py se lanza con cwd dentro del repositorio de MICA: todas las rutas deben ser absolutas
    face_image = face_image.resolve()
    models_dir = models_dir.resolve()
    output_dir = output_dir.resolve()
    mica_repo_dir = mica_repo_dir.resolve()

    mica_weights = models_dir / "mica" / "mica.tar"
    flame_model = models_dir / "FLAME2020" / "generic_model.pkl"

    if not mica_weights.exists() or not flame_model.exists():
        result["note"] = "Faltan pesos de MICA (./models/mica/mica.tar) o FLAME2020."
        return result

    if not mica_repo_dir.exists():
        result["note"] = (
            "Pesos detectados, pero falta clonar https://github.com/Zielon/MICA en ./external/MICA."
        )
        return result

    output_dir.mkdir(parents=True, exist_ok=True)
    input_dir = output_dir / "mica_input"
    input_dir.mkdir(parents=True, exist_ok=True)
    target_img = input_dir / face_image.name
    if not target_img.exists():
        target_img.write_bytes(face_image.read_bytes())

    demo_script = mica_repo_dir / "demo.py"
    if not demo_script.exists():
        result["note"] = "No se encontró ./external/MICA/demo.py."
        return result

    try:
        # MICA lee FLAME2020 de su propia carpeta data/, no de ./models
        mica_flame = mica_repo_dir / "data" / "FLAME2020" / "generic_model.pkl"
        if not mica_flame.exists():
            mica_flame.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(flame_model, mica_flame)

        # Ejecuta demo.py en un subproceso para garantizar liberación total de VRAM al terminar
        env_cmd = [
            sys.executable,
            str(demo_script),
            "-i",
            str(input_dir),
            "-o",
            str(output_dir),
            "-a",
            str(output_dir / "arcface"),
            "-m",
            str(mica_weights),
        ]
        # Nota: algunos forks de MICA leen configuraciones desde configs/config.yml
        proc = subprocess.run(
            env_cmd,
            cwd=str(mica_repo_dir),
            capture_output=True,
            text=True,
            timeout=240,
            check=False,
        )
        if proc.returncode != 0:
            tail = (proc.stderr or proc.stdout or "").strip()[-300:]
            result["note"] = f"MICA devolvió código {proc.returncode}: {tail}"
            return result

        # Localiza el mesh.ply / identity.npy generado por MICA
        mesh_hits = list(output_dir.rglob("mesh.ply"))
        id_hits = list(output_dir.rglob("identity.npy"))
        if mesh_hits:
            result["mesh_path"] = str(mesh_hits[0])
            result["applied"] = True
        if id_hits:
            result["identity_code_path"] = str(id_hits[0])
        result["note"] = (
            "Inferencia MICA (FLAME2020) completada; el rostro queda en mesh.ply, sin fusionar con SMPL-X."
            if result["applied"]
            else "MICA terminó sin producir mesh.ply (verifica ruta de ArcFace/InsightFace)."
        )
        return result
    except Exception as exc:
        result["note"] = f"Error ejecutando MICA: {exc}"
        return result
    finally:
        clear_cuda()


def transfer_flame_shape_note(identity_npy: Optional[Path]) -> str:
    """
    Punto de extensión opcional para proyectar la forma facial FLAME (300 dim)
    hacia los vértices faciales de SMPL-X usando flame2smplx o transferencia ICP.
    """
    if identity_npy is None or not identity_npy.exists():
        return "Sin código de identidad FLAME para transferir."
    return f"Código de identidad FLAME guardado en {identity_npy.name} listo para flame2smplx."
`;

export const COMPANION_TEXTURE_BAKER_PY = `"""
texture_baker.py — Proyección multivista de fotos a color de vértices
Proyecta fotos frontal (+Z) y lateral (±X, reflejada) sobre la malla SMPL-X y deduce la espalda (-Z)
usando la orientación de cada normal. Cada parte del cuerpo se encaja con las articulaciones
detectadas en la foto, así que la postura es libre y el fondo no se copia.
Solo requiere NumPy, Pillow y Trimesh (sin dependencia obligatoria de OpenCV).
"""

from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import trimesh
from PIL import Image, ImageFilter, ImageOps


def _load_rgb_array(path: Path) -> np.ndarray:
    # Las fotos verticales del móvil guardan el giro en EXIF
    img = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    return np.asarray(img, dtype=np.float32) / 255.0


# Huesos usados para encajar la foto: (inicio, fin, tramo que cubre en múltiplos de su longitud)
_LIMBS = (
    ("shoulder_{}", "elbow_{}", 0.0, 1.0),
    ("elbow_{}", "wrist_{}", 0.0, 2.0),
    ("hip_{}", "knee_{}", 0.0, 1.0),
    ("knee_{}", "ankle_{}", 0.0, 1.3),
)
_PAIRS = ("shoulder", "hip", "knee", "ankle", "ear")


def _with_midpoints(points: Dict[str, np.ndarray]) -> Dict[str, np.ndarray]:
    out = {k: np.asarray(v, dtype=np.float32) for k, v in points.items()}
    for name in _PAIRS:
        out[name] = 0.5 * (out[name + "_l"] + out[name + "_r"])
    return out


def _fit_vertices_to_photo(
    verts: np.ndarray,
    joints: Dict[str, np.ndarray],
    photo: Dict[str, np.ndarray],
    view: str,
) -> np.ndarray:
    """
    Lleva cada vértice de la malla (en T) a su píxel en la foto, sea cual sea la postura:
    cada hueso define un giro y una escala, y cada vértice mezcla los de sus huesos cercanos.
    """
    mesh_j = _with_midpoints(joints)
    # En la foto la Y crece hacia abajo; aquí se trabaja con la Y hacia arriba
    photo_j = {k: v * np.array([1.0, -1.0], dtype=np.float32) for k, v in _with_midpoints(photo).items()}
    if view == "side":
        facing = 1.0 if photo_j["nose"][0] >= photo_j["ear"][0] else -1.0
        flat = lambda p: np.stack([p[..., 2] * facing, p[..., 1]], axis=-1)
    else:
        flat = lambda p: p[..., :2]
    pts = flat(verts)
    mesh_j = {k: flat(v) for k, v in mesh_j.items()}

    def length(j, a, b):
        return max(float(np.linalg.norm(j[a] - j[b])), 1e-4)

    scale = length(photo_j, "hip", "shoulder") / length(mesh_j, "hip", "shoulder")

    def width(name):
        """Semiancho en la malla y escala lateral; de perfil no hay anchura que medir."""
        if view == "side":
            return 0.09, scale
        ratio = length(photo_j, name + "_l", name + "_r") / length(mesh_j, name + "_l", name + "_r")
        half = 0.5 * length(mesh_j, name + "_l", name + "_r")
        return half, float(np.clip(ratio, 0.75 * scale, 1.3 * scale))

    hip_w, shoulder_w, ear_w = width("hip"), width("shoulder"), width("ear")
    bones = [
        ("hip", "shoulder", 0.0, 1.0, hip_w, shoulder_w),
        ("shoulder", "ear", 0.35, 2.2, (0.0, ear_w[1]), ear_w),
    ]
    thin = (0.0, scale)
    if view == "side":
        bones += [("hip", "knee", 0.0, 1.0, thin, thin), ("knee", "ankle", 0.0, 1.3, thin, thin)]
    else:
        bones += [
            (a.format(s), b.format(s), lo, hi, thin, thin) for s in ("l", "r") for a, b, lo, hi in _LIMBS
        ]

    total = np.zeros((len(pts), 1), dtype=np.float32)
    mapped = np.zeros((len(pts), 2), dtype=np.float32)
    for a, b, lo, hi, (half_a, scale_a), (half_b, scale_b) in bones:
        size = length(mesh_j, a, b)
        axis = (mesh_j[b] - mesh_j[a]) / size
        photo_axis = photo_j[b] - photo_j[a]
        photo_dir = photo_axis / max(float(np.linalg.norm(photo_axis)), 1e-4)
        rel = pts - mesh_j[a]
        t = rel @ axis / size
        side = rel @ np.array([-axis[1], axis[0]])
        mix = np.clip(t, 0.0, 1.0)
        k = scale_a + (scale_b - scale_a) * mix
        half = half_a + (half_b - half_a) * mix
        outside = np.hypot((t - np.clip(t, lo, hi)) * size, np.maximum(np.abs(side) - half, 0.0))
        w = (1.0 / (outside + 0.015) ** 4)[:, None]
        normal = np.array([-photo_dir[1], photo_dir[0]])
        mapped += w * (photo_j[a] + t[:, None] * photo_axis + (side * k)[:, None] * normal)
        total += w
    return mapped / total * np.array([1.0, -1.0], dtype=np.float32)


def _sample_person(img: np.ndarray, mask: np.ndarray, pixels: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Lee el color en cada píxel; solo es válido dentro de la silueta de la persona."""
    h, w, _ = img.shape
    # Recorta el borde de la silueta, donde el color ya se mezcla con el fondo
    size = max(3, int(h * 0.004) * 2 + 1)
    solid = np.asarray(Image.fromarray(mask.astype(np.uint8) * 255).filter(ImageFilter.MinFilter(size))) > 0
    px = pixels.round().astype(np.int64)
    inside = (px[:, 0] >= 0) & (px[:, 0] < w) & (px[:, 1] >= 0) & (px[:, 1] < h)
    x = np.clip(px[:, 0], 0, w - 1)
    y = np.clip(px[:, 1], 0, h - 1)
    return img[y, x], inside & solid[y, x]


def find_view(image_paths: List[Path], keywords: Tuple[str, ...]) -> Optional[Path]:
    """Busca por orden de prioridad de keywords; devuelve None si no hay esa vista."""
    for k in keywords:
        for p in image_paths:
            if k in p.stem.lower():
                return p
    return None


def _covered_by_arms(pixels: np.ndarray, photo: Dict[str, np.ndarray]) -> np.ndarray:
    """Píxeles que en la foto caen sobre un antebrazo o una mano."""
    points = _with_midpoints(photo)
    radius = 0.2 * float(np.linalg.norm(points["shoulder"] - points["hip"]))
    covered = np.zeros(len(pixels), dtype=bool)
    for s in ("l", "r"):
        start = points["elbow_" + s]
        # Se prolonga más allá de la muñeca para incluir la mano
        axis = (points["wrist_" + s] - start) * 1.7
        t = np.clip((pixels - start) @ axis / max(float(axis @ axis), 1e-4), 0.0, 1.0)
        covered |= np.linalg.norm(pixels - start - t[:, None] * axis, axis=1) < radius
    return covered


def infer_hidden_colors(
    verts: np.ndarray,
    normals: np.ndarray,
    front_rgb: np.ndarray,
    front_valid: np.ndarray,
    ear_y: float,
) -> Tuple[np.ndarray, np.ndarray]:
    """
    Deduce lo que la foto frontal no enseña: la espalda, que casi nunca se fotografía, y las
    zonas delanteras tapadas. Cada punto toma la mediana de los puntos visibles que tiene a su
    altura, de modo que ropa y piel continúan por detrás pero logotipos, botones y rasgos no
    se copian. La parte trasera de la cabeza usa el color de la coronilla (pelo, o piel si no hay).
    Devuelve (colores, índices de los vértices deducidos).
    """
    hidden = np.flatnonzero((normals[:, 2] < 0.0) | ~front_valid)
    skull = float(verts[:, 1].max()) - ear_y
    above_ear = (verts[:, 1] - ear_y) / skull
    # Ojos y boca no sirven para deducir la nuca: entre barbilla y frente no se toma color
    face = (above_ear > -1.0) & (above_ear < 0.7)
    source = np.flatnonzero((normals[:, 2] > 0.3) & front_valid & ~face)
    if len(hidden) == 0 or len(source) == 0:
        return np.zeros((0, 3), dtype=np.float32), np.zeros(0, dtype=np.int64)

    # La altura pesa más que el ancho: así no se difuminan cintura, mangas ni bajos
    axes = np.array([1.0, 2.5], dtype=np.float32)
    src_xy = verts[source, :2] * axes
    src_rgb = front_rgb[source]
    k = min(60, len(source))
    colors = np.empty((len(hidden), 3), dtype=np.float32)
    for start in range(0, len(hidden), 512):
        chunk = hidden[start:start + 512]
        delta = verts[chunk, None, :2] * axes - src_xy[None, :, :]
        nearest = np.argpartition((delta ** 2).sum(axis=2), k - 1, axis=1)[:, :k]
        colors[start:start + 512] = np.median(src_rgb[nearest], axis=1)

    crown = above_ear[source] >= 0.7
    if np.any(crown):
        nape = (normals[hidden, 2] < 0.0) & (above_ear[hidden] > -0.35)
        colors[nape] = np.median(src_rgb[crown], axis=0)
    return colors, hidden


def bake_multiview_vertex_colors(
    mesh: trimesh.Trimesh,
    image_paths: List[Path],
    joints: Dict[str, np.ndarray],
    poses: Dict[str, Dict[str, object]],
    skin_fallback_rgb: Tuple[float, float, float] = (0.76, 0.62, 0.54),
) -> Dict[str, object]:
    """
    Aplica color por vértice directamente sobre \`mesh.visual.vertex_colors\`
    ponderando cada vista disponible según el coseno de la normal.
    \`joints\` son las articulaciones de la malla en T y \`poses\` las detectadas en cada foto
    ("front" / "side"): {"points": {nombre: (x, y) en píxeles}, "mask": silueta}.
    """
    # Prefijo body_/face_ obligatorio: "front" a secas confundiría face_front con body_front
    views = {
        key: path
        for key, path in (
            ("front", find_view(image_paths, ("body_front",))),
            ("side", find_view(image_paths, ("body_side",))),
        )
        if path is not None
    }
    face = find_view(image_paths, ("face_front", "face_three_quarter"))
    # Sin articulaciones no se sabe dónde está el cuerpo: proyectar pintaría el fondo
    skipped = [key for key in views if key not in poses]

    verts = np.asarray(mesh.vertices, dtype=np.float32)
    normals = np.asarray(mesh.vertex_normals, dtype=np.float32)
    ear_y = float(0.5 * (joints["ear_l"][1] + joints["ear_r"][1]))
    skull = float(verts[:, 1].max()) - ear_y

    accum_color = np.zeros((len(verts), 3), dtype=np.float32)
    accum_weight = np.zeros((len(verts), 1), dtype=np.float32)
    used_views: List[str] = []

    for key, path in views.items():
        if key not in poses:
            continue
        img = _load_rgb_array(path)
        pixels = _fit_vertices_to_photo(verts, joints, poses[key]["points"], key)
        rgb, valid = _sample_person(img, poses[key]["mask"], pixels)
        if key == "side":
            # Un único perfil reflejado en ambos costados. Solo para cabeza y piernas: de lado,
            # el brazo caído tapa el torso, y la mano puede tapar el muslo
            valid &= np.abs(verts[:, 0]) < abs(float(joints["shoulder_l"][0]))
            valid &= (verts[:, 1] < joints["hip_l"][1]) | (verts[:, 1] > joints["shoulder_l"][1])
            valid &= ~_covered_by_arms(pixels, poses[key]["points"])
            facing = np.abs(normals[:, 0])
        else:
            facing = np.maximum(normals[:, 2], 0.0)
        w = ((facing ** 1.6) * valid)[:, None]
        accum_color += rgb * w
        accum_weight += w
        used_views.append(key)
        if key == "front":
            hidden_rgb, hidden = infer_hidden_colors(verts, normals, rgb, valid, ear_y)
            hidden_w = np.abs(normals[hidden, 2])[:, None] ** 1.6
            accum_color[hidden] += hidden_rgb * hidden_w
            accum_weight[hidden] += hidden_w
            used_views.append("back_inferred")

    # Refuerzo opcional del tono de la cara si hay primer plano facial
    if face is not None:
        face_img = _load_rgb_array(face)
        fh, fw, _ = face_img.shape
        crop = face_img[int(fh * 0.3):int(fh * 0.7), int(fw * 0.3):int(fw * 0.7)]
        if crop.size > 0:
            median_rgb = np.median(crop.reshape(-1, 3), axis=0)
            on_face = (verts[:, 1] > ear_y - 0.8 * skull) & (verts[:, 1] < ear_y + 0.4 * skull)
            hw = (on_face & (normals[:, 2] > 0.15)).astype(np.float32)[:, None] * 0.25
            accum_color += median_rgb[None, :] * hw
            accum_weight += hw
            used_views.append("face_tint")

    warning = f" Sin persona detectada en: {', '.join(skipped)}." if skipped else ""
    if not used_views:
        return {"baked": False, "views": [], "note": "Sin fotos utilizables para proyectar color." + warning}

    base_rgb = np.array(skin_fallback_rgb, dtype=np.float32)
    if accum_weight.sum() > 0:
        valid_mask = (accum_weight[:, 0] > 0.05)
        if np.any(valid_mask):
            base_rgb = np.median(
                accum_color[valid_mask] / accum_weight[valid_mask], axis=0
            )

    blended = np.where(
        accum_weight > 1e-4,
        accum_color / np.maximum(accum_weight, 1e-4),
        base_rgb[None, :],
    )
    # Mezcla suave hacia la base para suavizar saltos de iluminación entre vistas
    final_rgb = np.clip((blended * 0.84 + base_rgb[None, :] * 0.16) * 255.0, 0, 255).astype(np.uint8)
    alpha = np.full((len(verts), 1), 255, dtype=np.uint8)
    rgba = np.concatenate([final_rgb, alpha], axis=1)
    mesh.visual = trimesh.visual.ColorVisuals(mesh=mesh, vertex_colors=rgba)

    return {
        "baked": True,
        "views": used_views,
        "note": f"Color por vértice proyectado desde: {', '.join(used_views)}." + warning,
    }
`;

export const COMPANION_SERVER_PY = `"""
GhostHuman Local Companion Server — Pipeline SMPL-X + MICA + Baking Multivista
Optimizado para GPU NVIDIA RTX 5070 portátil (8 GB VRAM) en ejecución secuencial.
Sin APIs externas ni envío de imágenes a la nube.
"""

import gc
import json
import os
import shutil
import threading
import uuid
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
from PIL import Image, ImageOps
import torch
import trimesh
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from mica_runner import infer_mica_face
from texture_baker import bake_multiview_vertex_colors, find_view

WORK_DIR = Path("./workspace_jobs")
MODELS_DIR = Path("./models")
WORK_DIR.mkdir(parents=True, exist_ok=True)
MODELS_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="GhostHuman Local Companion (SMPL-X + MICA)")

# Permite la conexión local desde la interfaz web (incluyendo Chromium Private Network Access)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_pna_header(request, call_next):
    response = await call_next(request)
    response.headers["Access-Control-Allow-Private-Network"] = "true"
    return response


JOBS: Dict[str, dict] = {}


def clear_vram() -> None:
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
        torch.cuda.ipc_collect()


def resolve_smplx_file(archetype: str) -> Optional[Path]:
    gender_map = {"masculine": "MALE", "feminine": "FEMALE", "neutral": "NEUTRAL"}
    preferred = gender_map.get(archetype, "NEUTRAL")
    for name in (preferred, "NEUTRAL"):
        for ext in ("npz", "pkl"):
            candidate = MODELS_DIR / "smplx" / f"SMPLX_{name}.{ext}"
            if candidate.exists():
                return candidate
    return None


def check_models() -> dict:
    smplx_ok = resolve_smplx_file("neutral") is not None
    mica_ok = (MODELS_DIR / "mica" / "mica.tar").exists() and (
        MODELS_DIR / "FLAME2020" / "generic_model.pkl"
    ).exists()
    return {"smplx": smplx_ok, "mica": mica_ok}


# Articulación -> (landmark de MediaPipe Pose, índice en \`joints\` de SMPL-X)
BODY_POINTS = {
    "nose": (0, 55),
    "ear_l": (7, 59), "ear_r": (8, 58),
    "shoulder_l": (11, 16), "shoulder_r": (12, 17),
    "elbow_l": (13, 18), "elbow_r": (14, 19),
    "wrist_l": (15, 20), "wrist_r": (16, 21),
    "hip_l": (23, 1), "hip_r": (24, 2),
    "knee_l": (25, 4), "knee_r": (26, 5),
    "ankle_l": (27, 7), "ankle_r": (28, 8),
}


def detect_body_pose(image: Optional[Path]) -> Tuple[Optional[Dict[str, object]], str]:
    """
    Detecta en CPU las articulaciones (en píxeles) y la silueta de la persona con MediaPipe Pose.
    Devuelve None de forma limpia si no hay foto, librería o persona.
    """
    if image is None or not image.exists():
        return None, "Sin foto corporal."
    try:
        # MediaPipe 1.x eliminó este módulo: hace falta la versión fijada en requirements.txt
        from mediapipe.python.solutions.pose import Pose
    except ImportError:
        return None, "MediaPipe no disponible: reinstala con pip install -r requirements.txt."

    img = np.ascontiguousarray(ImageOps.exif_transpose(Image.open(image)).convert("RGB"))
    with Pose(static_image_mode=True, model_complexity=1, enable_segmentation=True) as pose:
        res = pose.process(img)
    if not res.pose_landmarks or res.segmentation_mask is None:
        return None, "MediaPipe no detectó a ninguna persona en la foto."

    h, w = img.shape[:2]
    lm = res.pose_landmarks.landmark
    points = {
        name: np.array([lm[i].x * w, lm[i].y * h], dtype=np.float32)
        for name, (i, _) in BODY_POINTS.items()
    }
    return {"points": points, "mask": np.asarray(res.segmentation_mask) > 0.6}, "Persona detectada."


def body_ratios(points: Dict[str, np.ndarray]) -> Dict[str, float]:
    """Proporciones 2D de hombros, cadera y pierna respecto al torso."""

    def dist(a, b):
        return float(np.linalg.norm(a - b))

    mid_sh = 0.5 * (points["shoulder_l"] + points["shoulder_r"])
    mid_hip = 0.5 * (points["hip_l"] + points["hip_r"])
    mid_ank = 0.5 * (points["ankle_l"] + points["ankle_r"])
    torso_h = max(dist(mid_sh, mid_hip), 1e-3)
    return {
        "shoulder_to_torso": round(dist(points["shoulder_l"], points["shoulder_r"]) / torso_h, 4),
        "hip_to_torso": round(dist(points["hip_l"], points["hip_r"]) / torso_h, 4),
        "leg_to_torso": round(dist(mid_hip, mid_ank) / torso_h, 4),
    }


def fit_smplx_betas_from_ratios(
    model,
    ratios: Optional[Dict[str, float]],
    device: str,
    steps: int = 45,
) -> Tuple[torch.Tensor, bool]:
    """
    Ajuste ligero en PyTorch de los 10 parámetros \`betas\` de SMPL-X sobre CPU/CUDA
    comparando proporciones de hombros, cadera y pierna respecto al torso.
    Consume < 1.5 GB de VRAM en RTX 5070.
    """
    betas = torch.zeros([1, 10], dtype=torch.float32, device=device)
    if ratios is None:
        return betas, False

    betas = betas.clone().detach().requires_grad_(True)
    optimizer = torch.optim.Adam([betas], lr=0.06)

    target_sh = torch.tensor(ratios["shoulder_to_torso"], dtype=torch.float32, device=device)
    target_hip = torch.tensor(ratios["hip_to_torso"], dtype=torch.float32, device=device)
    target_leg = torch.tensor(ratios["leg_to_torso"], dtype=torch.float32, device=device)

    for _ in range(steps):
        optimizer.zero_grad()
        out = model(betas=betas, return_verts=False)
        j = out.joints[0]
        # Índices estándar SMPL-X: 16/17 hombros, 1/2 caderas, 7/8 tobillos
        sh_w = torch.norm(j[16] - j[17])
        hip_w = torch.norm(j[1] - j[2])
        mid_sh = 0.5 * (j[16] + j[17])
        mid_hip = 0.5 * (j[1] + j[2])
        mid_ank = 0.5 * (j[7] + j[8])
        torso_h = torch.clamp(torch.norm(mid_sh - mid_hip), min=1e-3)
        leg_h = torch.clamp(torch.norm(mid_hip - mid_ank), min=1e-3)

        loss = (
            (sh_w / torso_h - target_sh) ** 2
            + (hip_w / torso_h - target_hip) ** 2
            + 0.35 * (leg_h / torso_h - target_leg) ** 2
            + 0.015 * (betas ** 2).mean()
        )
        loss.backward()
        optimizer.step()

    with torch.no_grad():
        betas.clamp_(-2.5, 2.5)
    return betas.detach(), True


@app.get("/health")
def health():
    gpu_name = None
    vram_total = 0.0
    vram_free = 0.0
    if torch.cuda.is_available():
        props = torch.cuda.get_device_properties(0)
        gpu_name = props.name
        free_b, total_b = torch.cuda.mem_get_info(0)
        vram_total = round(total_b / (1024 ** 3), 2)
        vram_free = round(free_b / (1024 ** 3), 2)

    flags = check_models()
    return {
        "online": True,
        "gpuName": gpu_name or "CPU (sin CUDA detectada)",
        "vramTotalGb": vram_total,
        "vramFreeGb": vram_free,
        "smplxReady": flags["smplx"],
        "micaReady": flags["mica"],
        "message": (
            "Listo para reconstrucción SMPL-X + MICA en 8 GB VRAM."
            if (flags["smplx"] and flags["mica"])
            else "Servidor activo. Faltan pesos oficiales en ./models (ver README_RTX5070_8GB.md)."
        ),
    }


def run_reconstruction_pipeline(job_id: str, job_dir: Path, image_paths: List[Path], archetype: str):
    """
    Ejecuta las etapas de forma estrictamente secuencial liberando CUDA entre fases
    para no superar los 8 GB de VRAM de la RTX 5070 portátil.
    """
    try:
        JOBS[job_id]["status"] = "running"
        device = "cuda" if torch.cuda.is_available() else "cpu"

        # Fase 1: Articulaciones y silueta en las fotos (MediaPipe, CPU)
        JOBS[job_id].update({"stage": "Fase 1/4: Extracción de proporciones 2D (CPU)", "progress": 18})
        front_body = find_view(image_paths, ("body_front",))
        face_img = find_view(image_paths, ("face_front", "face_three_quarter"))
        poses = {}
        front_pose, landmark_note = detect_body_pose(front_body)
        if front_pose is not None:
            poses["front"] = front_pose
        side_pose, _ = detect_body_pose(find_view(image_paths, ("body_side",)))
        if side_pose is not None:
            poses["side"] = side_pose
        ratios = body_ratios(front_pose["points"]) if front_pose is not None else None
        clear_vram()

        # Fase 2: MICA (FLAME2020 metric face reconstruction) en subproceso
        JOBS[job_id].update({"stage": "Fase 2/4: Inferencia facial MICA (FLAME)", "progress": 42})
        mica_result = (
            infer_mica_face(face_img, MODELS_DIR, job_dir / "mica_out", device=device)
            if face_img is not None
            else {"applied": False, "note": "Sin foto facial para MICA."}
        )
        clear_vram()

        # Fase 3: Ajuste corporal SMPL-X (betas + pose neutra)
        JOBS[job_id].update({"stage": "Fase 3/4: Ajuste de malla anatómica SMPL-X (low-VRAM)", "progress": 68})
        out_glb = job_dir / "model.glb"

        smplx_file = resolve_smplx_file(archetype)
        if smplx_file is None:
            raise FileNotFoundError(
                "No se encontraron los pesos oficiales SMPL-X en ./models/smplx/. "
                "Descárgalos desde smpl-x.is.tue.mpg.de siguiendo README_RTX5070_8GB.md."
            )

        import smplx

        gender = "neutral"
        if "MALE" in smplx_file.name and "FEMALE" not in smplx_file.name:
            gender = "male"
        elif "FEMALE" in smplx_file.name:
            gender = "female"

        model = smplx.create(
            str(MODELS_DIR),
            model_type="smplx",
            gender=gender,
            use_face_contour=True,
            num_betas=10,
            num_expression_coeffs=10,
            ext=smplx_file.suffix.lstrip("."),
        ).to(device)

        betas_tensor, betas_fitted = fit_smplx_betas_from_ratios(model, ratios, device=device)
        with torch.inference_mode():
            output = model(betas=betas_tensor, return_verts=True)
            vertices = output.vertices[0].detach().cpu().numpy()
            joints_3d = output.joints[0].detach().cpu().numpy()
            faces = model.faces
            betas_list = [round(float(x), 4) for x in betas_tensor[0].detach().cpu().numpy()]

        del model, output, betas_tensor
        clear_vram()

        # Fase 4: Proyección multivista de color sobre vértices y exportación GLB
        JOBS[job_id].update({"stage": "Fase 4/4: Proyección de color multivista y exportación GLB", "progress": 88})
        mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=False)
        joints = {name: joints_3d[j] for name, (_, j) in BODY_POINTS.items()}
        bake_info = bake_multiview_vertex_colors(mesh, image_paths, joints, poses)
        mesh.export(str(out_glb))

        meta = {
            "jobId": job_id,
            "archetype": archetype,
            "photos": [p.name for p in image_paths],
            "device": device,
            "betas": betas_list,
            "betasFitted": betas_fitted,
            "landmarksNote": landmark_note,
            "mica": mica_result,
            "textureBake": bake_info,
        }
        (job_dir / "job_meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")

        summary_parts = ["Malla SMPL-X exportada"]
        if betas_fitted:
            summary_parts.append("betas ajustadas")
        if mica_result.get("applied"):
            summary_parts.append("rostro MICA en archivo aparte (mica_out)")
        if bake_info.get("baked"):
            summary_parts.append("color multivista")

        JOBS[job_id].update({
            "status": "completed",
            "stage": " · ".join(summary_parts),
            "progress": 100,
            "modelUrl": f"/jobs/{job_id}/model.glb",
            "params": meta,
        })

    except Exception as exc:
        clear_vram()
        JOBS[job_id].update({
            "status": "failed",
            "stage": "Error en la reconstrucción",
            "progress": 0,
            "error": str(exc),
        })


@app.post("/reconstruct")
async def reconstruct(
    archetype: str = Form("neutral"),
    files: List[UploadFile] = File(...),
):
    if not files:
        raise HTTPException(status_code=400, detail="Debes adjuntar al menos una fotografía.")

    job_id = str(uuid.uuid4())[:10]
    job_dir = WORK_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    saved_paths: List[Path] = []
    for f in files:
        safe_name = Path(f.filename or f"photo_{len(saved_paths)}.jpg").name
        dest = job_dir / safe_name
        with dest.open("wb") as out:
            shutil.copyfileobj(f.file, out)
        saved_paths.append(dest)

    JOBS[job_id] = {
        "id": job_id,
        "status": "queued",
        "stage": "En cola",
        "progress": 5,
    }

    worker = threading.Thread(
        target=run_reconstruction_pipeline,
        args=(job_id, job_dir, saved_paths, archetype),
        daemon=True,
    )
    worker.start()
    return JOBS[job_id]


@app.get("/jobs/{job_id}")
def get_job(job_id: str):
    if job_id not in JOBS:
        raise HTTPException(status_code=404, detail="Trabajo no encontrado.")
    return JOBS[job_id]


@app.get("/jobs/{job_id}/model.glb")
def download_job_model(job_id: str):
    path = WORK_DIR / job_id / "model.glb"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Modelo GLB no disponible todavía.")
    return FileResponse(path, media_type="model/gltf-binary", filename=f"ghosthuman-{job_id}.glb")


if __name__ == "__main__":
    import uvicorn

    # Evita fragmentación CUDA en GPUs de portátil de 8 GB
    os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")
    uvicorn.run(app, host="127.0.0.1", port=8765)
`;

export const COMPANION_REQUIREMENTS_TXT = `fastapi>=0.115.0
uvicorn>=0.32.0
python-multipart>=0.0.12
numpy>=1.26.4,<2.0
pillow>=10.4.0
trimesh>=4.4.9
smplx>=0.1.28
# chumpy solo hace falta para archivos .pkl antiguos (usa .npz para evitar errores de compilación):
# pip install --no-build-isolation chumpy
insightface>=0.7.3
onnxruntime-gpu>=1.19.0
# Articulaciones y silueta de las fotos. Las versiones 1.x quitaron el módulo que usa el servidor:
mediapipe==0.10.21
# Instala PyTorch CUDA acorde a tu driver (RTX 5070 / Blackwell requiere CUDA 12.8+):
# pip install --pre torch torchvision --index-url https://download.pytorch.org/whl/cu128
`;

export const COMPANION_START_WIN_BAT = `@echo off
set PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True
echo Iniciando GhostHuman Local Companion (SMPL-X + MICA · RTX 5070 8GB)...
call conda activate ghosthuman-local 2>nul
python companion_server.py
pause
`;

export const COMPANION_START_LINUX_SH = `#!/usr/bin/env bash
set -e
export PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True
echo "Iniciando GhostHuman Local Companion (SMPL-X + MICA · RTX 5070 8GB)..."
python3 companion_server.py
`;

export const COMPANION_README_MD = `# GhostHuman Local Companion — Guía RTX 5070 Portátil (8 GB VRAM)

Este servidor local ejecuta **SMPL-X** + **MICA (FLAME2020)** + **proyección multivista de color** en tu propia GPU sin enviar fotografías a ninguna API externa.

## 1. Requisitos del equipo
- **GPU**: NVIDIA GeForce RTX 5070 Laptop (**8 GB VRAM**)
- **RAM**: Recomendado 16–32 GB para liberar caché entre etapas
- **Python**: 3.10 o 3.11 (Conda recomendado)
- **Driver CUDA**: 12.8+ para arquitectura Blackwell (serie RTX 50)

## 2. Archivos incluidos en este paquete
- \`companion_server.py\` — API FastAPI (con cabecera PNA para \`localhost\`), ajuste ligero en PyTorch de \`betas\` SMPL-X y control secuencial de VRAM.
- \`mica_runner.py\` — envoltorio aislado en subproceso para **Zielon/MICA (FLAME2020)** con limpieza CUDA automática.
- \`texture_baker.py\` — proyección frontal y lateral, encajada con las articulaciones de cada foto, hacia colores de vértice del \`.glb\`, con la espalda deducida de la frontal (solo requiere NumPy + Pillow + Trimesh).
- \`requirements.txt\`, \`start_windows.bat\`, \`start_linux.sh\`.

## 3. Instalación de entorno
\`\`\`bash
conda create -n ghosthuman-local python=3.10 -y
conda activate ghosthuman-local

# PyTorch con soporte RTX 50 / CUDA 12.8
pip install --pre torch torchvision --index-url https://download.pytorch.org/whl/cu128

# Dependencias del servidor compañero
pip install -r requirements.txt
\`\`\`

## 4. Descarga de pesos oficiales (licencia gratuita de investigación)
Por restricciones de licencia no se distribuyen junto a la app. Regístrate gratuitamente y coloca los archivos en \`./models/\`:

1. **SMPL-X**: [smpl-x.is.tue.mpg.de](https://smpl-x.is.tue.mpg.de/)
   - \`./models/smplx/SMPLX_NEUTRAL.npz\`
   - \`./models/smplx/SMPLX_MALE.npz\`
   - \`./models/smplx/SMPLX_FEMALE.npz\`
2. **FLAME2020**: [flame.is.tue.mpg.de](https://flame.is.tue.mpg.de/)
   - \`./models/FLAME2020/generic_model.pkl\`
3. **MICA**: [github.com/Zielon/MICA](https://github.com/Zielon/MICA)
   - Clona el repositorio en \`./external/MICA\`
   - Instala sus dependencias en el mismo entorno siguiendo su README
   - Coloca \`./models/mica/mica.tar\`
   - El rostro de MICA se guarda aparte (\`workspace_jobs/<id>/mica_out\`): todavía no se fusiona con la malla SMPL-X
   - (Opcional) transferencia FLAME → SMPL-X: \`FastFLAME2SMPLX\` o \`flame2smplx\`

## 5. Alternativa legal inmediata con morph targets: MakeHuman / MPFB2 (CC0)
Si deseas una malla hiperrealista **hoy mismo** sin esperar el registro en MPI, exporta un personaje en formato \`.glb\` desde **MakeHuman** o **MPFB2 (Blender, licencia CC0)** incluyendo sus blendshapes (*morph targets*) y esqueleto. Arrástralo directamente sobre el visor de **GhostHuman Studio**: la app detectará automáticamente los morph targets y el rig para esculpir y posar en tiempo real.

## 6. Arranque
- **Windows**: ejecuta \`start_windows.bat\`
- **Linux**: ejecuta \`chmod +x start_linux.sh && ./start_linux.sh\`

El servidor quedará escuchando en \`http://127.0.0.1:8765\`. Vuelve a **GhostHuman Studio** → **Servidor local** → pulsa **Probar conexión**.

## 7. Consejos para 8 GB de VRAM
- Sube imágenes reescaladas a **1024 px** o **1536 px** (la app web lo hace automáticamente).
- El servidor ejecuta **MediaPipe (CPU) → MICA (subproceso) → SMPL-X (PyTorch betas) → Texture Baker (CPU)** liberando CUDA tras cada fase.
- Mantén cerradas otras apps pesadas de GPU (Blender, juegos, navegadores con muchas pestañas 3D) durante la reconstrucción.
`;

export async function downloadCompanionBundleZip(): Promise<void> {
  const zip = new JSZip();
  const folder = zip.folder('ghosthuman-local-companion')!;
  folder.file('companion_server.py', COMPANION_SERVER_PY);
  folder.file('mica_runner.py', COMPANION_MICA_RUNNER_PY);
  folder.file('texture_baker.py', COMPANION_TEXTURE_BAKER_PY);
  folder.file('requirements.txt', COMPANION_REQUIREMENTS_TXT);
  folder.file('start_windows.bat', COMPANION_START_WIN_BAT);
  folder.file('start_linux.sh', COMPANION_START_LINUX_SH);
  folder.file('README_RTX5070_8GB.md', COMPANION_README_MD);

  const blob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(blob, 'ghosthuman-local-companion-rtx5070-8gb.zip');
}

export async function pingCompanionServer(baseUrl: string): Promise<CompanionHealth> {
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(`${cleanUrl}/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return {
        online: false,
        message: `El servidor respondió HTTP ${res.status}.`,
      };
    }
    const data = await res.json();
    return {
      online: true,
      gpuName: data.gpuName,
      vramTotalGb: data.vramTotalGb,
      vramFreeGb: data.vramFreeGb,
      smplxReady: data.smplxReady,
      micaReady: data.micaReady,
      message: data.message,
    };
  } catch (err) {
    clearTimeout(timer);
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return {
      online: false,
      message: isAbort
        ? 'Tiempo de espera agotado. Comprueba que companion_server.py está iniciado.'
        : 'No se detectó el servidor local en esa dirección (verifica localhost y CORS).',
    };
  }
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',');
  const mime = header.match(/:(.*?);/)?.[1] || 'image/jpeg';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function submitReconstructionJob(
  baseUrl: string,
  photos: PhotoSlotData[],
  archetype: string
): Promise<CompanionJobStatus> {
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  const form = new FormData();
  form.append('archetype', archetype);

  photos.forEach((p) => {
    if (p.dataUrl) {
      form.append('files', dataUrlToBlob(p.dataUrl), `${p.id}.jpg`);
    }
  });

  const res = await fetch(`${cleanUrl}/reconstruct`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Error HTTP ${res.status} al enviar fotos.`);
  }
  return (await res.json()) as CompanionJobStatus;
}

export async function pollJobStatus(
  baseUrl: string,
  jobId: string
): Promise<CompanionJobStatus> {
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${cleanUrl}/jobs/${jobId}`);
  if (!res.ok) {
    throw new Error(`No se pudo consultar el trabajo (${res.status}).`);
  }
  return (await res.json()) as CompanionJobStatus;
}

export function resizeImageFileFor8Gb(
  file: File,
  maxDimension: 1024 | 1536
): Promise<{ dataUrl: string; width: number; height: number; sizeKB: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Error leyendo la imagen.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Formato de imagen inválido.'));
      img.onload = () => {
        let w = img.naturalWidth;
        let h = img.naturalHeight;
        if (w > maxDimension || h > maxDimension) {
          if (w >= h) {
            h = Math.round((h * maxDimension) / w);
            w = maxDimension;
          } else {
            w = Math.round((w * maxDimension) / h);
            h = maxDimension;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        const sizeKB = Math.round((dataUrl.length * 3) / 4 / 1024);
        resolve({ dataUrl, width: w, height: h, sizeKB });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
