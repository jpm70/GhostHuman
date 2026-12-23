import {
  CharacterParams,
  computeMeasurements,
  deriveSmplxBetas,
} from '../types/character';

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function slugifyName(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'ghosthuman-character'
  );
}

export function exportMeasurementsCsv(params: CharacterParams): void {
  const m = computeMeasurements(params);
  const betas = deriveSmplxBetas(params.body);

  const rows: string[][] = [
    ['campo', 'valor', 'unidad'],
    ['nombre', params.name, 'texto'],
    ['arquetipo', params.body.archetype, 'texto'],
    ['altura', String(m.alturaCm), 'cm'],
    ['anchura_hombros', String(m.hombrosCm), 'cm'],
    ['contorno_pecho', String(m.pechoCm), 'cm'],
    ['contorno_cintura', String(m.cinturaCm), 'cm'],
    ['contorno_cadera', String(m.caderaCm), 'cm'],
    ['longitud_brazo', String(m.brazoCm), 'cm'],
    ['entrepierna', String(m.entrepiernaCm), 'cm'],
    ['perimetro_cabeza', String(m.cabezaCm), 'cm'],
    ['perimetro_cuello', String(m.cuelloCm), 'cm'],
    ['peso_estimado', String(m.pesoEstimadoKg), 'kg'],
    ...betas.map((b, i) => [`smplx_beta_${i}`, String(b), 'coeff']),
  ];

  const csv = rows
    .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
    .join('\n');

  downloadBlob(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    `${slugifyName(params.name)}-medidas.csv`
  );
}

export function exportParamsJson(params: CharacterParams): void {
  const payload = {
    schema: 'ghosthuman-studio/v1',
    pipeline: 'SMPL-X + MICA',
    exportedAt: new Date().toISOString(),
    character: {
      ...params,
      smplxBetas: deriveSmplxBetas(params.body),
    },
    measurements: computeMeasurements(params),
  };

  downloadBlob(
    new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8;',
    }),
    `${slugifyName(params.name)}-params.json`
  );
}
