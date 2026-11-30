import { AssessmentCircumferences } from '../api';

export type SkinfoldKey =
  | 'chest_mm'
  | 'midaxillary_mm'
  | 'triceps_mm'
  | 'subscapular_mm'
  | 'abdominal_mm'
  | 'suprailiac_mm'
  | 'thigh_mm';

export interface SkinfoldSiteMeta {
  key: SkinfoldKey;
  label: string;
  shortLabel: string;
  anatomicalTip: string;
}

export const POLLOCK_7_SKINFOLDS: SkinfoldSiteMeta[] = [
  {
    key: 'chest_mm',
    label: 'Peitoral (Tórax)',
    shortLabel: 'Peitoral',
    anatomicalTip:
      'Dobra diagonal no ponto médio entre a linha axilar anterior e o mamilo (homens) ou a 1/3 da distância a partir da axila (mulheres).',
  },
  {
    key: 'midaxillary_mm',
    label: 'Axilar Média',
    shortLabel: 'Axilar Média',
    anatomicalTip:
      'Dobra vertical ou oblíqua na linha axilar média, na altura da junção xifoesternal (processo xifoide).',
  },
  {
    key: 'triceps_mm',
    label: 'Tríceps',
    shortLabel: 'Tríceps',
    anatomicalTip:
      'Dobra vertical na face posterior do braço direito, no ponto médio entre o acrômio e o olécrano, com o braço relaxado.',
  },
  {
    key: 'subscapular_mm',
    label: 'Subescapular',
    shortLabel: 'Subescapular',
    anatomicalTip:
      'Dobra diagonal (45°) logo abaixo (1 a 2 cm) do ângulo inferior da escápula.',
  },
  {
    key: 'abdominal_mm',
    label: 'Abdominal',
    shortLabel: 'Abdominal',
    anatomicalTip:
      'Dobra vertical localizada cerca de 2 cm à direita da cicatriz umbilical.',
  },
  {
    key: 'suprailiac_mm',
    label: 'Supra-ilíaca',
    shortLabel: 'Supra-ilíaca',
    anatomicalTip:
      'Dobra diagonal seguindo a inclinação natural logo acima da crista ilíaca, na linha axilar anterior.',
  },
  {
    key: 'thigh_mm',
    label: 'Coxa',
    shortLabel: 'Coxa',
    anatomicalTip:
      'Dobra vertical na face anterior da coxa, no ponto médio entre a prega inguinal e a borda superior da patela.',
  },
];

export interface CircumferenceMeta {
  key: keyof AssessmentCircumferences;
  label: string;
  shortLabel: string;
}

export type AssessmentPhotoKey = 'photo_front' | 'photo_back' | 'photo_right' | 'photo_left';

export const ASSESSMENT_PHOTO_SLOTS: { key: AssessmentPhotoKey; label: string }[] = [
  { key: 'photo_front', label: 'Frente' },
  { key: 'photo_back', label: 'Costas' },
  { key: 'photo_right', label: 'Perfil Direito' },
  { key: 'photo_left', label: 'Perfil Esquerdo' },
];

export const CIRCUMFERENCE_FIELDS: CircumferenceMeta[] = [
  { key: 'neck_cm', label: 'Pescoço (cm)', shortLabel: 'Pescoço' },
  { key: 'shoulders_cm', label: 'Ombros (cm)', shortLabel: 'Ombros' },
  { key: 'chest_cm', label: 'Tórax / Peito (cm)', shortLabel: 'Tórax' },
  { key: 'waist_cm', label: 'Cintura (cm)', shortLabel: 'Cintura' },
  { key: 'abdomen_cm', label: 'Abdômen (cm)', shortLabel: 'Abdômen' },
  { key: 'hip_cm', label: 'Quadril (cm)', shortLabel: 'Quadril' },
  { key: 'arm_right_cm', label: 'Braço Direito (cm)', shortLabel: 'Braço D' },
  { key: 'arm_left_cm', label: 'Braço Esquerdo (cm)', shortLabel: 'Braço E' },
  { key: 'thigh_right_cm', label: 'Coxa Direita (cm)', shortLabel: 'Coxa D' },
  { key: 'thigh_left_cm', label: 'Coxa Esquerda (cm)', shortLabel: 'Coxa E' },
  { key: 'calf_right_cm', label: 'Panturrilha Direita (cm)', shortLabel: 'Pant. D' },
  { key: 'calf_left_cm', label: 'Panturrilha Esquerda (cm)', shortLabel: 'Pant. E' },
];

export interface Pollock7Input {
  sex: 'Masculino' | 'Feminino';
  age: number;
  weight_kg: number;
  height_cm: number;
  chest_mm: number;
  midaxillary_mm: number;
  triceps_mm: number;
  subscapular_mm: number;
  abdominal_mm: number;
  suprailiac_mm: number;
  thigh_mm: number;
}

export interface Pollock7Result {
  sum_skinfolds_mm: number;
  body_density: number;
  body_fat_percent: number;
  fat_mass_kg: number;
  lean_mass_kg: number;
  bmi: number;
}

/**
 * Calcula densidade corporal (Jackson & Pollock 7 Dobras), %G (Siri 1961),
 * massa gorda, massa magra e IMC.
 */
export function calculatePollock7(input: Pollock7Input): Pollock7Result | null {
  const {
    sex,
    age,
    weight_kg,
    height_cm,
    chest_mm,
    midaxillary_mm,
    triceps_mm,
    subscapular_mm,
    abdominal_mm,
    suprailiac_mm,
    thigh_mm,
  } = input;

  if (
    !Number.isFinite(age) || age <= 0 ||
    !Number.isFinite(weight_kg) || weight_kg <= 0 ||
    !Number.isFinite(height_cm) || height_cm <= 0 ||
    !Number.isFinite(chest_mm) || chest_mm <= 0 ||
    !Number.isFinite(midaxillary_mm) || midaxillary_mm <= 0 ||
    !Number.isFinite(triceps_mm) || triceps_mm <= 0 ||
    !Number.isFinite(subscapular_mm) || subscapular_mm <= 0 ||
    !Number.isFinite(abdominal_mm) || abdominal_mm <= 0 ||
    !Number.isFinite(suprailiac_mm) || suprailiac_mm <= 0 ||
    !Number.isFinite(thigh_mm) || thigh_mm <= 0
  ) {
    return null;
  }

  const sum =
    chest_mm +
    midaxillary_mm +
    triceps_mm +
    subscapular_mm +
    abdominal_mm +
    suprailiac_mm +
    thigh_mm;

  const density =
    sex === 'Masculino'
      ? 1.112 - 0.00043499 * sum + 0.00000055 * sum * sum - 0.00028826 * age
      : 1.097 - 0.00046971 * sum + 0.00000056 * sum * sum - 0.00012828 * age;

  const rawBodyFat = (4.95 / density - 4.5) * 100;
  const bodyFatPercent = Math.max(0, Math.min(75, rawBodyFat));
  const fatMassKg = weight_kg * (bodyFatPercent / 100);
  const leanMassKg = Math.max(0, weight_kg - fatMassKg);
  const heightM = height_cm / 100;
  const bmi = weight_kg / (heightM * heightM);

  return {
    sum_skinfolds_mm: Number(sum.toFixed(2)),
    body_density: Number(density.toFixed(5)),
    body_fat_percent: Number(bodyFatPercent.toFixed(2)),
    fat_mass_kg: Number(fatMassKg.toFixed(2)),
    lean_mass_kg: Number(leanMassKg.toFixed(2)),
    bmi: Number(bmi.toFixed(2)),
  };
}

export function getBmiClassification(bmi: number): { label: string; colorCls: string } {
  if (bmi < 18.5) {
    return {
      label: 'Abaixo do peso',
      colorCls: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
    };
  }
  if (bmi < 25) {
    return {
      label: 'Peso normal',
      colorCls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
    };
  }
  if (bmi < 30) {
    return {
      label: 'Sobrepeso',
      colorCls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
    };
  }
  if (bmi < 35) {
    return {
      label: 'Obesidade Grau I',
      colorCls: 'bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300',
    };
  }
  if (bmi < 40) {
    return {
      label: 'Obesidade Grau II',
      colorCls: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
    };
  }
  return {
    label: 'Obesidade Grau III',
    colorCls: 'bg-red-100 text-red-800 dark:bg-red-950/80 dark:text-red-300',
  };
}

interface FatThreshold {
  maxAge: number;
  excellent: number;
  good: number;
  aboveAvg: number;
  avg: number;
  belowAvg: number;
  poor: number;
}

const MALE_FAT_THRESHOLDS: FatThreshold[] = [
  { maxAge: 25, excellent: 6, good: 10, aboveAvg: 13, avg: 16, belowAvg: 20, poor: 24 },
  { maxAge: 35, excellent: 10, good: 14, aboveAvg: 17, avg: 20, belowAvg: 23, poor: 27 },
  { maxAge: 45, excellent: 12, good: 16, aboveAvg: 19, avg: 22, belowAvg: 25, poor: 29 },
  { maxAge: 55, excellent: 14, good: 18, aboveAvg: 21, avg: 24, belowAvg: 27, poor: 31 },
  { maxAge: 120, excellent: 15, good: 19, aboveAvg: 22, avg: 25, belowAvg: 28, poor: 32 },
];

const FEMALE_FAT_THRESHOLDS: FatThreshold[] = [
  { maxAge: 25, excellent: 13, good: 16, aboveAvg: 19, avg: 22, belowAvg: 26, poor: 30 },
  { maxAge: 35, excellent: 14, good: 17, aboveAvg: 20, avg: 23, belowAvg: 27, poor: 31 },
  { maxAge: 45, excellent: 16, good: 19, aboveAvg: 22, avg: 25, belowAvg: 29, poor: 33 },
  { maxAge: 55, excellent: 17, good: 21, aboveAvg: 24, avg: 27, belowAvg: 31, poor: 35 },
  { maxAge: 120, excellent: 18, good: 22, aboveAvg: 25, avg: 28, belowAvg: 32, poor: 36 },
];

/**
 * Classificação de % de gordura corporal baseada nas faixas ACSM / Pollock por sexo e idade.
 */
export function getBodyFatClassification(
  sex: 'Masculino' | 'Feminino',
  age: number,
  bodyFatPercent: number
): { label: string; colorCls: string } {
  const table = sex === 'Masculino' ? MALE_FAT_THRESHOLDS : FEMALE_FAT_THRESHOLDS;
  const row = table.find((t) => age <= t.maxAge) || table[table.length - 1];

  if (bodyFatPercent <= row.excellent) {
    return {
      label: 'Excelente / Atleta',
      colorCls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
    };
  }
  if (bodyFatPercent <= row.good) {
    return {
      label: 'Bom',
      colorCls: 'bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300',
    };
  }
  if (bodyFatPercent <= row.aboveAvg) {
    return {
      label: 'Acima da Média',
      colorCls: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
    };
  }
  if (bodyFatPercent <= row.avg) {
    return {
      label: 'Na Média',
      colorCls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    };
  }
  if (bodyFatPercent <= row.belowAvg) {
    return {
      label: 'Abaixo da Média',
      colorCls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
    };
  }
  if (bodyFatPercent <= row.poor) {
    return {
      label: 'Elevado',
      colorCls: 'bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300',
    };
  }
  return {
    label: 'Muito Elevado',
    colorCls: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  };
}

export function formatAssessmentDate(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function calculateWaistHipRatio(
  waistCm?: number | string | null,
  hipCm?: number | string | null
): number | null {
  const w = Number(waistCm);
  const h = Number(hipCm);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  return Number((w / h).toFixed(2));
}

export function getWhRClassification(
  sex: 'Masculino' | 'Feminino',
  rcq: number
): { label: string; colorCls: string } {
  const isLow = sex === 'Masculino' ? rcq < 0.9 : rcq < 0.8;
  const isModerate = sex === 'Masculino' ? rcq < 1.0 : rcq < 0.85;

  if (isLow) {
    return {
      label: 'Baixo Risco',
      colorCls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
    };
  }
  if (isModerate) {
    return {
      label: 'Risco Moderado',
      colorCls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
    };
  }
  return {
    label: 'Risco Alto',
    colorCls: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  };
}

export function calculateCircumferencesSum(
  circumferences?: AssessmentCircumferences | Record<string, unknown> | null
): number {
  if (!circumferences) return 0;
  let total = 0;
  for (const field of CIRCUMFERENCE_FIELDS) {
    const val = Number((circumferences as Record<string, unknown>)[field.key]);
    if (Number.isFinite(val) && val > 0) {
      total += val;
    }
  }
  return Number(total.toFixed(1));
}
