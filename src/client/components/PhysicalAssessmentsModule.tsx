import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowLeftRight,
  Calendar,
  Camera,
  ChevronDown,
  ChevronUp,
  Eye,
  FileDown,
  HelpCircle,
  ImageDown,
  Pencil,
  Plus,
  Ruler,
  Scale,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { AssessmentCircumferences, PhysicalAssessment, Student, apiFetch, calculateAge } from '../api';
import {
  ASSESSMENT_PHOTO_SLOTS,
  AssessmentPhotoKey,
  CIRCUMFERENCE_FIELDS,
  POLLOCK_7_SKINFOLDS,
  SkinfoldKey,
  calculateCircumferencesSum,
  calculatePollock7,
  calculateWaistHipRatio,
  formatAssessmentDate,
  getBmiClassification,
  getBodyFatClassification,
  getWhRClassification,
} from '../utils/pollock7';
import {
  compressImageFileToDataUrl,
  exportAssessmentComparisonToPdf,
  exportAssessmentPhotosMontageJpg,
  exportAssessmentToPdf,
  exportPhotoComparisonMontageJpg,
} from '../utils/exportUtils';
import { BodyFatPieChart, LeanVsFatBarChart } from './BodyCompositionCharts';
import { ErrorBox, Modal, btnGhost, btnIcon, btnPrimary, cardCls, inputCls, labelCls } from './ui';

interface PhysicalAssessmentsModuleProps {
  student: Student;
  assessments: PhysicalAssessment[];
  orgName?: string;
  onRefresh: () => Promise<void> | void;
}

type ChartMetric = 'body_fat_percent' | 'lean_mass_kg' | 'weight_kg' | 'sum_skinfolds_mm';

const CHART_METRICS: { key: ChartMetric; label: string; unit: string; color: string }[] = [
  { key: 'body_fat_percent', label: '% Gordura', unit: '%', color: '#10b981' },
  { key: 'lean_mass_kg', label: 'Massa Magra', unit: 'kg', color: '#0ea5e9' },
  { key: 'weight_kg', label: 'Peso Corporal', unit: 'kg', color: '#6366f1' },
  { key: 'sum_skinfolds_mm', label: 'Soma 7 Dobras', unit: 'mm', color: '#f59e0b' },
];

interface FormState {
  assessment_date: string;
  sex: 'Masculino' | 'Feminino';
  age: string;
  weight_kg: string;
  height_cm: string;
  chest_mm: string;
  midaxillary_mm: string;
  triceps_mm: string;
  subscapular_mm: string;
  abdominal_mm: string;
  suprailiac_mm: string;
  thigh_mm: string;
  circumferences: Record<string, string>;
  photo_front: string | null;
  photo_back: string | null;
  photo_right: string | null;
  photo_left: string | null;
  notes: string;
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDelta(current: number, previous: number, unit: string, invertGood = false) {
  const diff = Number((current - previous).toFixed(2));
  if (Math.abs(diff) < 0.01) {
    return { text: `0 ${unit}`, cls: 'text-slate-400', sign: 'neutral' as const };
  }
  const isPositive = diff > 0;
  const isGood = invertGood ? !isPositive : isPositive;
  return {
    text: `${isPositive ? '+' : ''}${diff.toFixed(1)} ${unit}`,
    cls: isGood ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400',
    sign: isPositive ? ('up' as const) : ('down' as const),
  };
}

export const PhysicalAssessmentsModule: React.FC<PhysicalAssessmentsModuleProps> = ({
  student,
  assessments,
  orgName,
  onRefresh,
}) => {
  const [mode, setMode] = useState<'list' | 'form'>('list');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewingAssessment, setViewingAssessment] = useState<PhysicalAssessment | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareLeftId, setCompareLeftId] = useState<string>('');
  const [compareRightId, setCompareRightId] = useState<string>('');
  const [chartMetric, setChartMetric] = useState<ChartMetric>('body_fat_percent');

  const [openTipKey, setOpenTipKey] = useState<SkinfoldKey | null>(null);
  const [showCircumferences, setShowCircumferences] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const latest = assessments[0] || null;
  const previous = assessments[1] || null;

  const [form, setForm] = useState<FormState>(() => {
    const defaultDate = todayIso();
    const computedAge = calculateAge(student.birth_date, defaultDate);
    return {
      assessment_date: defaultDate,
      sex: student.gender === 'Feminino' ? 'Feminino' : 'Masculino',
      age: computedAge !== null ? String(computedAge) : '',
      weight_kg: '',
      height_cm: '',
      chest_mm: '',
      midaxillary_mm: '',
      triceps_mm: '',
      subscapular_mm: '',
      abdominal_mm: '',
      suprailiac_mm: '',
      thigh_mm: '',
      circumferences: {},
      photo_front: null,
      photo_back: null,
      photo_right: null,
      photo_left: null,
      notes: '',
    };
  });

  const openNewForm = () => {
    setError(null);
    setEditingId(null);
    setOpenTipKey(null);
    setShowCircumferences(false);
    const defaultDate = todayIso();
    const computedAge = calculateAge(student.birth_date, defaultDate);
    setForm({
      assessment_date: defaultDate,
      sex: latest?.sex || (student.gender === 'Feminino' ? 'Feminino' : 'Masculino'),
      age: computedAge !== null ? String(computedAge) : latest ? String(latest.age) : '',
      weight_kg: latest ? String(latest.weight_kg) : '',
      height_cm: latest ? String(latest.height_cm) : '',
      chest_mm: '',
      midaxillary_mm: '',
      triceps_mm: '',
      subscapular_mm: '',
      abdominal_mm: '',
      suprailiac_mm: '',
      thigh_mm: '',
      circumferences: {},
      photo_front: null,
      photo_back: null,
      photo_right: null,
      photo_left: null,
      notes: '',
    });
    setMode('form');
  };

  const openEditForm = (a: PhysicalAssessment) => {
    setError(null);
    setEditingId(a.id);
    setOpenTipKey(null);
    const circStrings: Record<string, string> = {};
    let hasCirc = false;
    for (const f of CIRCUMFERENCE_FIELDS) {
      const val = a.circumferences?.[f.key];
      if (val !== undefined && val !== null) {
        circStrings[f.key] = String(val);
        hasCirc = true;
      }
    }
    setShowCircumferences(hasCirc);
    setForm({
      assessment_date: a.assessment_date,
      sex: a.sex,
      age: String(a.age),
      weight_kg: String(a.weight_kg),
      height_cm: String(a.height_cm),
      chest_mm: String(a.chest_mm),
      midaxillary_mm: String(a.midaxillary_mm),
      triceps_mm: String(a.triceps_mm),
      subscapular_mm: String(a.subscapular_mm),
      abdominal_mm: String(a.abdominal_mm),
      suprailiac_mm: String(a.suprailiac_mm),
      thigh_mm: String(a.thigh_mm),
      circumferences: circStrings,
      photo_front: a.photo_front || null,
      photo_back: a.photo_back || null,
      photo_right: a.photo_right || null,
      photo_left: a.photo_left || null,
      notes: a.notes || '',
    });
    setMode('form');
  };

  const handlePhotoSelect = async (key: AssessmentPhotoKey, file?: File | null) => {
    if (!file) return;
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      setForm((f) => ({ ...f, [key]: dataUrl }));
    } catch (err: any) {
      setError(err.message || 'Não foi possível processar a imagem selecionada.');
    }
  };

  const liveCalc = useMemo(() => {
    return calculatePollock7({
      sex: form.sex,
      age: Number(form.age),
      weight_kg: Number(form.weight_kg),
      height_cm: Number(form.height_cm),
      chest_mm: Number(form.chest_mm),
      midaxillary_mm: Number(form.midaxillary_mm),
      triceps_mm: Number(form.triceps_mm),
      subscapular_mm: Number(form.subscapular_mm),
      abdominal_mm: Number(form.abdominal_mm),
      suprailiac_mm: Number(form.suprailiac_mm),
      thigh_mm: Number(form.thigh_mm),
    });
  }, [form]);

  const partialSkinfoldSum = useMemo(() => {
    return POLLOCK_7_SKINFOLDS.reduce((acc, s) => {
      const n = Number(form[s.key]);
      return acc + (Number.isFinite(n) && n > 0 ? n : 0);
    }, 0);
  }, [form]);

  const filledSkinfoldCount = useMemo(() => {
    return POLLOCK_7_SKINFOLDS.filter((s) => {
      const n = Number(form[s.key]);
      return Number.isFinite(n) && n > 0;
    }).length;
  }, [form]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);

    try {
      const circumferencesPayload: AssessmentCircumferences = {};
      for (const f of CIRCUMFERENCE_FIELDS) {
        const raw = form.circumferences[f.key];
        if (raw && Number(raw) > 0) {
          circumferencesPayload[f.key] = Number(raw);
        }
      }

      const payload = {
        assessment_date: form.assessment_date,
        sex: form.sex,
        age: Number(form.age),
        weight_kg: Number(form.weight_kg),
        height_cm: Number(form.height_cm),
        chest_mm: Number(form.chest_mm),
        midaxillary_mm: Number(form.midaxillary_mm),
        triceps_mm: Number(form.triceps_mm),
        subscapular_mm: Number(form.subscapular_mm),
        abdominal_mm: Number(form.abdominal_mm),
        suprailiac_mm: Number(form.suprailiac_mm),
        thigh_mm: Number(form.thigh_mm),
        circumferences: circumferencesPayload,
        photo_front: form.photo_front,
        photo_back: form.photo_back,
        photo_right: form.photo_right,
        photo_left: form.photo_left,
        notes: form.notes.trim() || null,
      };

      if (editingId) {
        await apiFetch(`/api/org/students/${student.id}/assessments/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch(`/api/org/students/${student.id}/assessments`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }

      await onRefresh();
      setMode('list');
      setEditingId(null);
    } catch (err: any) {
      setError(err.message || 'Erro ao salvar avaliação física.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (assessment: PhysicalAssessment) => {
    if (!confirm(`Excluir avaliação física de ${formatAssessmentDate(assessment.assessment_date)}?`)) {
      return;
    }
    setError(null);
    try {
      await apiFetch(`/api/org/students/${student.id}/assessments/${assessment.id}`, {
        method: 'DELETE',
      });
      await onRefresh();
    } catch (err: any) {
      setError(err.message || 'Erro ao excluir avaliação física.');
    }
  };

  const openCompareModal = () => {
    if (assessments.length < 2) return;
    setCompareLeftId(assessments[1].id); // anterior
    setCompareRightId(assessments[0].id); // mais recente
    setCompareOpen(true);
  };

  // ============================================================================
  // MODO FORMULÁRIO (OTIMIZADO PARA WEB E MOBILE)
  // ============================================================================
  if (mode === 'form') {
    const liveFatClass =
      liveCalc && Number(form.age) > 0
        ? getBodyFatClassification(form.sex, Number(form.age), liveCalc.body_fat_percent)
        : null;
    const liveBmiClass = liveCalc ? getBmiClassification(liveCalc.bmi) : null;

    return (
      <div className="space-y-4 pb-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setMode('list');
                setEditingId(null);
                setError(null);
              }}
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
              aria-label="Voltar para avaliações"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                {editingId ? 'Editar Avaliação Física' : 'Nova Avaliação Física'}
              </h3>
              <p className="text-xs text-slate-500">
                Metodologia Jackson &amp; Pollock — 7 Dobras Cutâneas • {student.name}
              </p>
            </div>
          </div>
        </div>

        <ErrorBox error={error} onClose={() => setError(null)} />

        {/* Barra de resumo ao vivo no Mobile (sticky no topo durante preenchimento) */}
        <div className="lg:hidden sticky top-2 z-20 rounded-2xl bg-slate-900 dark:bg-slate-800 text-white p-3.5 shadow-lg border border-slate-700/80">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                Resultado ao Vivo ({filledSkinfoldCount}/7 dobras)
              </div>
              <div className="flex items-baseline gap-2 mt-0.5">
                <span className="text-xl font-bold text-emerald-400">
                  {liveCalc ? `${liveCalc.body_fat_percent.toFixed(1)}%` : '--%'}
                </span>
                <span className="text-xs text-slate-300">Gordura</span>
                {liveCalc && (
                  <span className="text-xs text-slate-400">
                    • Magra: <strong className="text-white">{liveCalc.lean_mass_kg.toFixed(1)} kg</strong>
                  </span>
                )}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] uppercase text-slate-400 font-semibold">Soma Dobras</div>
              <div className="text-sm font-bold text-amber-300">
                {partialSkinfoldSum.toFixed(1)} mm
              </div>
            </div>
          </div>
        </div>

        <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Coluna Esquerda: Inputs */}
          <div className="lg:col-span-8 space-y-5">
            {/* Seção 1: Dados Biométricos */}
            <section className={`${cardCls} p-4 sm:p-5 space-y-4`}>
              <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                <Scale className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                  1. Dados Biométricos Básicos
                </h4>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                <div>
                  <label htmlFor="pa-date" className={labelCls}>
                    Data da Avaliação *
                  </label>
                  <input
                    id="pa-date"
                    type="date"
                    required
                    value={form.assessment_date}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setForm((f) => {
                        const computedAge =
                          !editingId && student.birth_date
                            ? calculateAge(student.birth_date, nextDate)
                            : null;
                        return {
                          ...f,
                          assessment_date: nextDate,
                          age: computedAge !== null ? String(computedAge) : f.age,
                        };
                      });
                    }}
                    className={`${inputCls} min-h-[44px]`}
                  />
                </div>

                <div>
                  <label className={labelCls}>Sexo (Fórmula Pollock) *</label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['Masculino', 'Feminino'] as const).map((sexOpt) => (
                      <button
                        key={sexOpt}
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, sex: sexOpt }))}
                        className={`min-h-[44px] px-3 py-2 rounded-xl text-sm font-semibold border transition cursor-pointer ${
                          form.sex === sexOpt
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-500'
                            : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {sexOpt}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label htmlFor="pa-age" className={labelCls}>
                    Idade (anos) *
                  </label>
                  <input
                    id="pa-age"
                    type="number"
                    inputMode="numeric"
                    min={10}
                    max={120}
                    required
                    placeholder="Ex: 28"
                    value={form.age}
                    onChange={(e) => setForm((f) => ({ ...f, age: e.target.value }))}
                    className={`${inputCls} min-h-[44px]`}
                  />
                </div>

                <div>
                  <label htmlFor="pa-weight" className={labelCls}>
                    Peso Corporal (kg) *
                  </label>
                  <input
                    id="pa-weight"
                    type="number"
                    inputMode="decimal"
                    step="0.1"
                    min={20}
                    max={400}
                    required
                    placeholder="Ex: 76.5"
                    value={form.weight_kg}
                    onChange={(e) => setForm((f) => ({ ...f, weight_kg: e.target.value }))}
                    className={`${inputCls} min-h-[44px]`}
                  />
                </div>

                <div>
                  <label htmlFor="pa-height" className={labelCls}>
                    Estatura / Altura (cm) *
                  </label>
                  <input
                    id="pa-height"
                    type="number"
                    inputMode="decimal"
                    step="0.5"
                    min={100}
                    max={250}
                    required
                    placeholder="Ex: 175"
                    value={form.height_cm}
                    onChange={(e) => setForm((f) => ({ ...f, height_cm: e.target.value }))}
                    className={`${inputCls} min-h-[44px]`}
                  />
                </div>
              </div>
            </section>

            {/* Seção 2: 7 Dobras Cutâneas (mm) */}
            <section className={`${cardCls} p-4 sm:p-5 space-y-4`}>
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                    2. Dobras Cutâneas — Pollock 7 Pontos (mm)
                  </h4>
                </div>
                <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {filledSkinfoldCount}/7
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {POLLOCK_7_SKINFOLDS.map((site, idx) => {
                  const isTipOpen = openTipKey === site.key;
                  return (
                    <div
                      key={site.key}
                      className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`pa-${site.key}`}
                          className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
                        >
                          <span className="w-5 h-5 rounded-md bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 inline-flex items-center justify-center text-[11px] font-bold">
                            {idx + 1}
                          </span>
                          {site.label}
                        </label>
                        <button
                          type="button"
                          onClick={() => setOpenTipKey(isTipOpen ? null : site.key)}
                          className="p-1 rounded-lg text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer"
                          aria-label={`Dica anatômica para ${site.label}`}
                          title="Ver ponto anatômico"
                        >
                          <HelpCircle className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="relative">
                        <input
                          id={`pa-${site.key}`}
                          type="number"
                          inputMode="decimal"
                          step="0.1"
                          min={0.5}
                          max={150}
                          required
                          placeholder="0.0"
                          value={form[site.key]}
                          onChange={(e) => setForm((f) => ({ ...f, [site.key]: e.target.value }))}
                          className={`${inputCls} pr-11 min-h-[44px] font-semibold`}
                        />
                        <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400 pointer-events-none">
                          mm
                        </span>
                      </div>

                      {isTipOpen && (
                        <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700">
                          {site.anatomicalTip}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Seção 3: Perimetria Opcional (Colapsável) */}
            <section className={`${cardCls} overflow-hidden`}>
              <button
                type="button"
                onClick={() => setShowCircumferences((v) => !v)}
                className="w-full p-4 sm:p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <Ruler className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                      3. Perimetria / Circunferências (Opcional)
                    </h4>
                    <p className="text-xs text-slate-500">
                      Cintura, quadril, tórax, braços, coxas e panturrilhas em cm
                    </p>
                  </div>
                </div>
                {showCircumferences ? (
                  <ChevronUp className="w-5 h-5 text-slate-400 shrink-0" />
                ) : (
                  <ChevronDown className="w-5 h-5 text-slate-400 shrink-0" />
                )}
              </button>

              {showCircumferences && (
                <div className="px-4 pb-4 sm:px-5 sm:pb-5 pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {CIRCUMFERENCE_FIELDS.map((cf) => (
                    <div key={cf.key}>
                      <label htmlFor={`pa-circ-${cf.key}`} className={labelCls}>
                        {cf.shortLabel} (cm)
                      </label>
                      <input
                        id={`pa-circ-${cf.key}`}
                        type="number"
                        inputMode="decimal"
                        step="0.1"
                        min={5}
                        max={250}
                        placeholder="0.0"
                        value={form.circumferences[cf.key] || ''}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            circumferences: { ...f.circumferences, [cf.key]: e.target.value },
                          }))
                        }
                        className={`${inputCls} min-h-[44px]`}
                      />
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Seção 4: Fotos da Avaliação (Opcional) */}
            <section className={`${cardCls} p-4 sm:p-5 space-y-3`}>
              <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                <Camera className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                    4. Fotos do Aluno (Opcional)
                  </h4>
                  <p className="text-xs text-slate-500">
                    Frente, Costas, Perfil Direito e Perfil Esquerdo — incluídas no PDF e montagem JPG
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {ASSESSMENT_PHOTO_SLOTS.map((slot) => {
                  const preview = form[slot.key];
                  return (
                    <div
                      key={slot.key}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 p-2.5 flex flex-col gap-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                          {slot.label}
                        </span>
                        {preview && (
                          <button
                            type="button"
                            onClick={() => setForm((f) => ({ ...f, [slot.key]: null }))}
                            className="p-1 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                            aria-label={`Remover foto ${slot.label}`}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {preview ? (
                        <label className="relative block aspect-[3/4] rounded-lg overflow-hidden bg-slate-200 dark:bg-slate-800 cursor-pointer group">
                          <img
                            src={preview}
                            alt={slot.label}
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute inset-0 bg-slate-950/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-white text-xs font-semibold">
                            Trocar foto
                          </div>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              handlePhotoSelect(slot.key, e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      ) : (
                        <label className="aspect-[3/4] rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 dark:hover:border-emerald-500 transition flex flex-col items-center justify-center gap-1.5 text-slate-400 hover:text-emerald-600 cursor-pointer p-2 text-center">
                          <Camera className="w-5 h-5" />
                          <span className="text-[11px] font-semibold">Adicionar foto</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              handlePhotoSelect(slot.key, e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Seção 5: Observações */}
            <section className={`${cardCls} p-4 sm:p-5 space-y-2`}>
              <label htmlFor="pa-notes" className={labelCls}>
                5. Observações e Metas da Avaliação
              </label>
              <textarea
                id="pa-notes"
                rows={3}
                placeholder="Ex: Aluno em fase de recomposição corporal, foco em redução de dobra abdominal..."
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                className={inputCls}
              />
            </section>

            {/* Botões de Ação no Mobile / Fim do Form */}
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setMode('list');
                  setEditingId(null);
                  setError(null);
                }}
                className={`${btnGhost} w-full sm:w-auto min-h-[44px]`}
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className={`${btnPrimary} w-full sm:w-auto min-h-[44px]`}
              >
                {busy
                  ? 'Salvando...'
                  : editingId
                  ? 'Salvar Alterações'
                  : 'Concluir e Salvar Avaliação'}
              </button>
            </div>
          </div>

          {/* Coluna Direita (Desktop Sticky): Preview em Tempo Real */}
          <aside className="hidden lg:block lg:col-span-4 lg:sticky lg:top-6 space-y-4">
            <div className={`${cardCls} p-5 space-y-4`}>
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                  Prévia Pollock 7 Dobras
                </h4>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                  {form.sex}
                </span>
              </div>

              {!liveCalc ? (
                <div className="py-8 text-center text-xs text-slate-400 space-y-2">
                  <Activity className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-700" />
                  <p>
                    Preencha idade, peso, altura e as 7 dobras cutâneas para calcular a composição
                    corporal automaticamente.
                  </p>
                  <p className="font-semibold text-slate-500">
                    Soma parcial: {partialSkinfoldSum.toFixed(1)} mm ({filledSkinfoldCount}/7)
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-gradient-to-br from-emerald-500/10 to-teal-500/5 border border-emerald-500/20 text-center">
                    <div className="text-xs font-semibold uppercase text-slate-500 dark:text-slate-400">
                      Percentual de Gordura (%G)
                    </div>
                    <div className="text-3xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1">
                      {liveCalc.body_fat_percent.toFixed(2)}%
                    </div>
                    {liveFatClass && (
                      <span
                        className={`inline-block mt-2 text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${liveFatClass.colorCls}`}
                      >
                        {liveFatClass.label}
                      </span>
                    )}
                  </div>

                  {/* Barra visual Massa Magra vs Gorda */}
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs font-semibold">
                      <span className="text-sky-600 dark:text-sky-400">
                        Massa Magra: {liveCalc.lean_mass_kg.toFixed(1)} kg
                      </span>
                      <span className="text-amber-600 dark:text-amber-400">
                        Gorda: {liveCalc.fat_mass_kg.toFixed(1)} kg
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-amber-200 dark:bg-amber-900/50 overflow-hidden">
                      <div
                        className="h-full bg-sky-500 rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(0, Math.min(100, 100 - liveCalc.body_fat_percent))}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                      <div className="text-slate-400 text-[10px] uppercase font-semibold">
                        Soma 7 Dobras
                      </div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                        {liveCalc.sum_skinfolds_mm.toFixed(1)} mm
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                      <div className="text-slate-400 text-[10px] uppercase font-semibold">
                        Densidade Corp.
                      </div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                        {liveCalc.body_density.toFixed(4)} g/cm³
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 col-span-2 flex items-center justify-between">
                      <div>
                        <div className="text-slate-400 text-[10px] uppercase font-semibold">
                          IMC
                        </div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                          {liveCalc.bmi.toFixed(1)} kg/m²
                        </div>
                      </div>
                      {liveBmiClass && (
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${liveBmiClass.colorCls}`}
                        >
                          {liveBmiClass.label}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* RCQ & Soma Perimetria na Prévia */}
              {(() => {
                const liveCircSum = calculateCircumferencesSum(form.circumferences);
                const liveRcq = calculateWaistHipRatio(
                  form.circumferences.waist_cm,
                  form.circumferences.hip_cm
                );
                const liveRcqClass = liveRcq ? getWhRClassification(form.sex, liveRcq) : null;
                if (liveCircSum <= 0 && !liveRcq) return null;
                return (
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                      <div className="text-slate-400 text-[10px] uppercase font-semibold">
                        Soma Perimetria
                      </div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                        {liveCircSum.toFixed(1)} cm
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                      <div className="text-slate-400 text-[10px] uppercase font-semibold">
                        RCQ
                      </div>
                      {liveRcq ? (
                        <div className="mt-0.5 flex flex-wrap items-center gap-1">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">
                            {liveRcq.toFixed(2)}
                          </span>
                          {liveRcqClass && (
                            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${liveRcqClass.colorCls}`}>
                              {liveRcqClass.label}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="text-xs text-slate-400 mt-0.5">Cintura + Quadril</div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          </aside>
        </form>
      </div>
    );
  }

  // ============================================================================
  // MODO LISTA / VISÃO GERAL DE AVALIAÇÕES
  // ============================================================================
  const sortedChronological = [...assessments].reverse();
  const activeMetricMeta = CHART_METRICS.find((m) => m.key === chartMetric) || CHART_METRICS[0];

  const renderEvolutionChart = () => {
    if (sortedChronological.length < 2) return null;
    const values = sortedChronological.map((a) => Number(a[chartMetric]));
    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const range = maxVal - minVal || 1;
    const padY = range * 0.2;
    const yMin = minVal - padY;
    const yMax = maxVal + padY;
    const yRange = yMax - yMin || 1;

    const width = 640;
    const height = 190;
    const padLeft = 44;
    const padRight = 24;
    const padTop = 20;
    const padBottom = 32;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const points = sortedChronological.map((a, idx) => {
      const x =
        sortedChronological.length === 1
          ? padLeft + plotW / 2
          : padLeft + (idx / (sortedChronological.length - 1)) * plotW;
      const val = Number(a[chartMetric]);
      const y = padTop + plotH - ((val - yMin) / yRange) * plotH;
      return { x, y, val, date: formatAssessmentDate(a.assessment_date) };
    });

    const polylinePoints = points.map((p) => `${p.x},${p.y}`).join(' ');

    return (
      <div className={`${cardCls} p-4 sm:p-5 space-y-3`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h4 className="font-bold text-sm text-slate-900 dark:text-white">
            Evolução Corporal
          </h4>
          <div className="flex flex-wrap gap-1.5">
            {CHART_METRICS.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => setChartMetric(m.key)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  chartMetric === m.key
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="w-full overflow-hidden">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-44 sm:h-48 overflow-visible"
            role="img"
            aria-label={`Gráfico de evolução de ${activeMetricMeta.label}`}
          >
            {/* Linhas de grade horizontais */}
            {[0, 0.5, 1].map((t) => {
              const y = padTop + plotH * (1 - t);
              const labelVal = yMin + yRange * t;
              return (
                <g key={t}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={width - padRight}
                    y2={y}
                    stroke="currentColor"
                    className="text-slate-200 dark:text-slate-800"
                    strokeDasharray="4 4"
                  />
                  <text
                    x={padLeft - 8}
                    y={y + 4}
                    textAnchor="end"
                    className="fill-slate-400 text-[10px]"
                  >
                    {labelVal.toFixed(1)}
                  </text>
                </g>
              );
            })}

            {/* Linha principal */}
            <polyline
              fill="none"
              stroke={activeMetricMeta.color}
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
              points={polylinePoints}
            />

            {/* Pontos e rótulos */}
            {points.map((p, i) => (
              <g key={i}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={5}
                  fill={activeMetricMeta.color}
                  className="stroke-white dark:stroke-slate-900"
                  strokeWidth={2}
                />
                <text
                  x={p.x}
                  y={p.y - 10}
                  textAnchor="middle"
                  className="fill-slate-700 dark:fill-slate-200 text-[10px] font-bold"
                >
                  {p.val.toFixed(1)}
                  {activeMetricMeta.unit}
                </text>
                <text
                  x={p.x}
                  y={height - 8}
                  textAnchor="middle"
                  className="fill-slate-400 text-[10px]"
                >
                  {p.date.slice(0, 5)}
                </text>
              </g>
            ))}
          </svg>
        </div>
      </div>
    );
  };

  const compareLeft = assessments.find((a) => a.id === compareLeftId) || null;
  const compareRight = assessments.find((a) => a.id === compareRightId) || null;

  return (
    <div className="space-y-4">
      {/* Cabeçalho da Aba */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            Avaliação Física (Pollock 7 Dobras)
          </h3>
          <p className="text-xs text-slate-500">
            Composição corporal, dobras cutâneas, perimetria e evolução histórica
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          {assessments.length >= 2 && (
            <button
              type="button"
              onClick={openCompareModal}
              className={`${btnGhost} border border-slate-200 dark:border-slate-700 min-h-[42px]`}
            >
              <ArrowLeftRight className="w-4 h-4" /> Comparar Avaliações
            </button>
          )}
          <button
            type="button"
            onClick={openNewForm}
            className={`${btnPrimary} min-h-[42px]`}
          >
            <Plus className="w-4 h-4" /> Nova Avaliação
          </button>
        </div>
      </div>

      <ErrorBox error={error} onClose={() => setError(null)} />

      {/* Cards KPI da última avaliação */}
      {latest && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {(() => {
            const fatClass = getBodyFatClassification(latest.sex, latest.age, latest.body_fat_percent);
            const bmiClass = getBmiClassification(latest.bmi);
            const fatDelta = previous
              ? formatDelta(latest.body_fat_percent, previous.body_fat_percent, '%', true)
              : null;
            const leanDelta = previous
              ? formatDelta(latest.lean_mass_kg, previous.lean_mass_kg, 'kg', false)
              : null;
            const fatMassDelta = previous
              ? formatDelta(latest.fat_mass_kg, previous.fat_mass_kg, 'kg', true)
              : null;
            const weightDelta = previous
              ? formatDelta(latest.weight_kg, previous.weight_kg, 'kg', true)
              : null;

            return (
              <>
                <div className={`${cardCls} p-4`}>
                  <div className="text-[11px] font-semibold uppercase text-slate-400">
                    % Gordura Corporal
                  </div>
                  <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
                    {latest.body_fat_percent.toFixed(1)}%
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${fatClass.colorCls}`}>
                      {fatClass.label}
                    </span>
                    {fatDelta && (
                      <span className={`text-[11px] font-semibold ${fatDelta.cls}`}>
                        {fatDelta.text}
                      </span>
                    )}
                  </div>
                </div>

                <div className={`${cardCls} p-4`}>
                  <div className="text-[11px] font-semibold uppercase text-slate-400">
                    Massa Magra
                  </div>
                  <div className="text-2xl font-extrabold text-sky-600 dark:text-sky-400 mt-1">
                    {latest.lean_mass_kg.toFixed(1)} <span className="text-sm font-semibold">kg</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1.5 flex items-center gap-1.5">
                    <span>{(100 - latest.body_fat_percent).toFixed(1)}% do peso</span>
                    {leanDelta && (
                      <span className={`font-semibold ${leanDelta.cls}`}>{leanDelta.text}</span>
                    )}
                  </div>
                </div>

                <div className={`${cardCls} p-4`}>
                  <div className="text-[11px] font-semibold uppercase text-slate-400">
                    Massa Gorda
                  </div>
                  <div className="text-2xl font-extrabold text-amber-600 dark:text-amber-400 mt-1">
                    {latest.fat_mass_kg.toFixed(1)} <span className="text-sm font-semibold">kg</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1.5 flex items-center gap-1.5">
                    <span>Soma: {latest.sum_skinfolds_mm.toFixed(1)} mm</span>
                    {fatMassDelta && (
                      <span className={`font-semibold ${fatMassDelta.cls}`}>{fatMassDelta.text}</span>
                    )}
                  </div>
                </div>

                <div className={`${cardCls} p-4`}>
                  <div className="text-[11px] font-semibold uppercase text-slate-400">
                    Peso / IMC
                  </div>
                  <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
                    {latest.weight_kg.toFixed(1)} <span className="text-sm font-semibold">kg</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${bmiClass.colorCls}`}>
                      IMC {latest.bmi.toFixed(1)}
                    </span>
                    {weightDelta && (
                      <span className={`text-[11px] font-semibold ${weightDelta.cls}`}>
                        {weightDelta.text}
                      </span>
                    )}
                  </div>
                </div>
              </>
            );
          })()}
        </div>
      )}

      {/* Gráfico de Evolução */}
      {renderEvolutionChart()}

      {/* Lista / Tabela de Avaliações */}
      {assessments.length === 0 ? (
        <div className={`${cardCls} p-8 sm:p-12 text-center space-y-3`}>
          <Activity className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-700" />
          <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            Nenhuma avaliação física registrada ainda
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Registre a primeira avaliação seguindo o protocolo Jackson &amp; Pollock (7 dobras
            cutâneas) para acompanhar % de gordura, massa magra e evolução do aluno.
          </p>
          <button type="button" onClick={openNewForm} className={`${btnPrimary} mx-auto`}>
            <Plus className="w-4 h-4" /> Realizar Primeira Avaliação
          </button>
        </div>
      ) : (
        <>
          {/* Cards Mobile */}
          <div className="md:hidden space-y-3">
            {assessments.map((a) => {
              const fatClass = getBodyFatClassification(a.sex, a.age, a.body_fat_percent);
              return (
                <div key={a.id} className={`${cardCls} p-4 space-y-3`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                        <Calendar className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        {formatAssessmentDate(a.assessment_date)}
                      </div>
                      <span
                        className={`inline-block mt-1 text-[11px] font-semibold px-2 py-0.5 rounded-full ${fatClass.colorCls}`}
                      >
                        {a.body_fat_percent.toFixed(1)}% Gordura • {fatClass.label}
                      </span>
                    </div>
                    <div className="text-right">
                      <div className="text-base font-bold text-slate-900 dark:text-white">
                        {a.weight_kg.toFixed(1)} kg
                      </div>
                      <div className="text-[11px] text-slate-400">IMC {a.bmi.toFixed(1)}</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 dark:bg-slate-800/60 rounded-xl p-2.5 text-xs">
                    <div>
                      <div className="text-[10px] text-slate-400 uppercase">Magra</div>
                      <div className="font-bold text-sky-600 dark:text-sky-400">
                        {a.lean_mass_kg.toFixed(1)} kg
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 uppercase">Gorda</div>
                      <div className="font-bold text-amber-600 dark:text-amber-400">
                        {a.fat_mass_kg.toFixed(1)} kg
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 uppercase">7 Dobras</div>
                      <div className="font-bold text-slate-700 dark:text-slate-200">
                        {a.sum_skinfolds_mm.toFixed(1)} mm
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setViewingAssessment(a)}
                      className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> Detalhes
                    </button>
                    <button
                      type="button"
                      onClick={() => exportAssessmentToPdf(student, a, orgName)}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      aria-label="Exportar avaliação em PDF"
                    >
                      <FileDown className="w-3.5 h-3.5" /> PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditForm(a)}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      aria-label="Editar avaliação"
                    >
                      <Pencil className="w-3.5 h-3.5" /> Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(a)}
                      className="min-h-[40px] px-2.5 py-1.5 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                      aria-label="Excluir avaliação"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Tabela Desktop */}
          <div className={`${cardCls} hidden md:block overflow-x-auto`}>
            <table className="w-full text-sm">
              <thead className="text-xs uppercase text-slate-400 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50">
                <tr>
                  <th className="text-left px-4 py-3">Data</th>
                  <th className="text-left px-4 py-3">Peso</th>
                  <th className="text-left px-4 py-3">% Gordura</th>
                  <th className="text-left px-4 py-3">Massa Magra</th>
                  <th className="text-left px-4 py-3">Massa Gorda</th>
                  <th className="text-left px-4 py-3">Soma 7 Dobras</th>
                  <th className="text-left px-4 py-3">IMC</th>
                  <th className="text-right px-4 py-3">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {assessments.map((a) => {
                  const fatClass = getBodyFatClassification(a.sex, a.age, a.body_fat_percent);
                  return (
                    <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                      <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                        {formatAssessmentDate(a.assessment_date)}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-200">
                        {a.weight_kg.toFixed(1)} kg
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-emerald-600 dark:text-emerald-400">
                            {a.body_fat_percent.toFixed(1)}%
                          </span>
                          <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${fatClass.colorCls}`}>
                            {fatClass.label}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-semibold text-sky-600 dark:text-sky-400">
                        {a.lean_mass_kg.toFixed(1)} kg
                      </td>
                      <td className="px-4 py-3 font-semibold text-amber-600 dark:text-amber-400">
                        {a.fat_mass_kg.toFixed(1)} kg
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {a.sum_skinfolds_mm.toFixed(1)} mm
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {a.bmi.toFixed(1)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setViewingAssessment(a)}
                            className={btnIcon}
                            title="Ver detalhes"
                            aria-label="Ver detalhes"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => exportAssessmentToPdf(student, a, orgName)}
                            className={`${btnIcon} text-emerald-600 dark:text-emerald-400`}
                            title="Exportar PDF"
                            aria-label="Exportar PDF"
                          >
                            <FileDown className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditForm(a)}
                            className={btnIcon}
                            title="Editar"
                            aria-label="Editar avaliação"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(a)}
                            className={`${btnIcon} text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40`}
                            title="Excluir"
                            aria-label="Excluir avaliação"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Modal de Detalhes da Avaliação */}
      {viewingAssessment && (
        <Modal
          title={`Avaliação Física — ${formatAssessmentDate(viewingAssessment.assessment_date)}`}
          onClose={() => setViewingAssessment(null)}
          size="lg"
        >
          {(() => {
            const a = viewingAssessment;
            const fatClass = getBodyFatClassification(a.sex, a.age, a.body_fat_percent);
            const bmiClass = getBmiClassification(a.bmi);
            const rcq = calculateWaistHipRatio(
              a.circumferences?.waist_cm,
              a.circumferences?.hip_cm
            );
            const rcqClass = rcq ? getWhRClassification(a.sex, rcq) : null;
            const circSum = calculateCircumferencesSum(a.circumferences);
            const maxSkinfold = Math.max(
              ...POLLOCK_7_SKINFOLDS.map((s) => Number(a[s.key]) || 0),
              1
            );

            return (
              <div className="space-y-5 max-h-[75vh] overflow-y-auto pr-1">
                {/* Resumo Principal */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/50">
                    <div className="text-[10px] uppercase font-semibold text-slate-500">% Gordura</div>
                    <div className="text-xl font-extrabold text-emerald-700 dark:text-emerald-300">
                      {a.body_fat_percent.toFixed(2)}%
                    </div>
                    <span className={`inline-block mt-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${fatClass.colorCls}`}>
                      {fatClass.label}
                    </span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                    <div className="text-[10px] uppercase font-semibold text-slate-500">Massa Magra</div>
                    <div className="text-xl font-extrabold text-sky-600 dark:text-sky-400">
                      {a.lean_mass_kg.toFixed(1)} kg
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1">
                      {(100 - a.body_fat_percent).toFixed(1)}% corporal
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                    <div className="text-[10px] uppercase font-semibold text-slate-500">Massa Gorda</div>
                    <div className="text-xl font-extrabold text-amber-600 dark:text-amber-400">
                      {a.fat_mass_kg.toFixed(1)} kg
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1">
                      Densidade: {a.body_density.toFixed(4)}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                    <div className="text-[10px] uppercase font-semibold text-slate-500">Peso / IMC</div>
                    <div className="text-xl font-extrabold text-slate-900 dark:text-white">
                      {a.weight_kg.toFixed(1)} kg
                    </div>
                    <span className={`inline-block mt-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${bmiClass.colorCls}`}>
                      IMC {a.bmi.toFixed(1)} • {bmiClass.label}
                    </span>
                  </div>
                </div>

                <div className="text-xs text-slate-500 flex flex-wrap gap-3">
                  <span>Sexo (Fórmula): <strong className="text-slate-700 dark:text-slate-200">{a.sex}</strong></span>
                  <span>• Idade: <strong className="text-slate-700 dark:text-slate-200">{a.age} anos</strong></span>
                  <span>• Estatura: <strong className="text-slate-700 dark:text-slate-200">{a.height_cm} cm</strong></span>
                  <span>• Soma 7 Dobras: <strong className="text-slate-700 dark:text-slate-200">{a.sum_skinfolds_mm.toFixed(1)} mm</strong></span>
                  {circSum > 0 && (
                    <span>• Soma Perimetria: <strong className="text-slate-700 dark:text-slate-200">{circSum.toFixed(1)} cm</strong></span>
                  )}
                  {rcq !== null && (
                    <span>
                      • RCQ: <strong className="text-slate-700 dark:text-slate-200">{rcq.toFixed(2)}</strong>
                      {rcqClass && (
                        <span className={`ml-1.5 text-[10px] font-semibold px-2 py-0.5 rounded-full ${rcqClass.colorCls}`}>
                          {rcqClass.label}
                        </span>
                      )}
                    </span>
                  )}
                </div>

                {/* Gráficos de Composição Corporal (Pizza e Barras) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/40 space-y-2">
                    <h5 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      % de Gordura (Massa Magra vs Gordura)
                    </h5>
                    <BodyFatPieChart bodyFatPercent={a.body_fat_percent} />
                  </div>
                  <div className="p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/40 space-y-2">
                    <h5 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Massa Magra X Massa Gorda (kg)
                    </h5>
                    <LeanVsFatBarChart
                      leanMassKg={a.lean_mass_kg}
                      fatMassKg={a.fat_mass_kg}
                    />
                  </div>
                </div>

                {/* 7 Dobras Cutâneas */}
                <div className="space-y-2.5">
                  <h5 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Dobras Cutâneas (mm)
                  </h5>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {POLLOCK_7_SKINFOLDS.map((site) => {
                      const val = Number(a[site.key]);
                      const pct = Math.min(100, (val / maxSkinfold) * 100);
                      return (
                        <div key={site.key} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {site.label}
                            </span>
                            <span className="font-bold text-slate-900 dark:text-white">
                              {val.toFixed(1)} mm
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                            <div
                              className="h-full bg-emerald-500 rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Perimetria se houver */}
                {Object.keys(a.circumferences || {}).length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h5 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Perimetria (cm)
                      </h5>
                      <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-slate-600 dark:text-slate-300">
                        {circSum > 0 && (
                          <span>
                            Soma Perimetria: <strong>{circSum.toFixed(1)} cm</strong>
                          </span>
                        )}
                        {rcq !== null && (
                          <span>
                            RCQ: <strong>{rcq.toFixed(2)}</strong>
                            {rcqClass && ` (${rcqClass.label})`}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {CIRCUMFERENCE_FIELDS.map((cf) => {
                        const val = a.circumferences?.[cf.key];
                        if (!val) return null;
                        return (
                          <div key={cf.key} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-xs">
                            <div className="text-slate-400 text-[10px] uppercase">{cf.shortLabel}</div>
                            <div className="font-bold text-slate-800 dark:text-slate-100 mt-0.5">
                              {Number(val).toFixed(1)} cm
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Fotos da Avaliação */}
                {ASSESSMENT_PHOTO_SLOTS.some((s) => Boolean(a[s.key])) && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h5 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Registro Fotográfico
                      </h5>
                      <button
                        type="button"
                        onClick={() => exportAssessmentPhotosMontageJpg(student, a)}
                        className={`${btnGhost} border border-slate-200 dark:border-slate-700 px-3 py-1 text-xs`}
                      >
                        <ImageDown className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        Exportar Fotos (JPG)
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {ASSESSMENT_PHOTO_SLOTS.map((slot) => {
                        const url = a[slot.key];
                        if (!url) return null;
                        return (
                          <div
                            key={slot.key}
                            className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-50 dark:bg-slate-900/40"
                          >
                            <div className="px-2.5 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 border-b border-slate-200/70 dark:border-slate-800 text-center">
                              {slot.label}
                            </div>
                            <img
                              src={url}
                              alt={slot.label}
                              className="w-full aspect-[3/4] object-cover"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {a.notes && (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-600 dark:text-slate-300">
                    <div className="font-bold text-slate-700 dark:text-slate-200 mb-1">Observações</div>
                    {a.notes}
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => exportAssessmentToPdf(student, a, orgName)}
                    className={`${btnGhost} border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300`}
                  >
                    <FileDown className="w-4 h-4" /> Exportar PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = a;
                      setViewingAssessment(null);
                      openEditForm(target);
                    }}
                    className={btnGhost}
                  >
                    <Pencil className="w-4 h-4" /> Editar
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewingAssessment(null)}
                    className={btnPrimary}
                  >
                    Fechar
                  </button>
                </div>
              </div>
            );
          })()}
        </Modal>
      )}

      {/* Modal de Comparação entre 2 Avaliações */}
      {compareOpen && assessments.length >= 2 && (
        <Modal
          title="Comparar Avaliações Físicas"
          onClose={() => setCompareOpen(false)}
          size="lg"
        >
          <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="cmp-left" className={labelCls}>
                  Avaliação Base (Anterior)
                </label>
                <select
                  id="cmp-left"
                  value={compareLeftId}
                  onChange={(e) => setCompareLeftId(e.target.value)}
                  className={inputCls}
                >
                  {assessments.map((a) => (
                    <option key={a.id} value={a.id}>
                      {formatAssessmentDate(a.assessment_date)} — {a.body_fat_percent.toFixed(1)}% ({a.weight_kg.toFixed(1)} kg)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="cmp-right" className={labelCls}>
                  Avaliação Comparada (Atual)
                </label>
                <select
                  id="cmp-right"
                  value={compareRightId}
                  onChange={(e) => setCompareRightId(e.target.value)}
                  className={inputCls}
                >
                  {assessments.map((a) => (
                    <option key={a.id} value={a.id}>
                      {formatAssessmentDate(a.assessment_date)} — {a.body_fat_percent.toFixed(1)}% ({a.weight_kg.toFixed(1)} kg)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {compareLeft && compareRight && (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <table className="w-full text-xs sm:text-sm">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 uppercase text-[11px]">
                      <tr>
                        <th className="text-left px-3 py-2.5">Métrica</th>
                        <th className="text-right px-3 py-2.5">
                          {formatAssessmentDate(compareLeft.assessment_date)}
                        </th>
                        <th className="text-right px-3 py-2.5">
                          {formatAssessmentDate(compareRight.assessment_date)}
                        </th>
                        <th className="text-right px-3 py-2.5">Diferença</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {[
                        {
                          label: '% Gordura',
                          l: compareLeft.body_fat_percent,
                          r: compareRight.body_fat_percent,
                          unit: '%',
                          invert: true,
                        },
                        {
                          label: 'Massa Magra',
                          l: compareLeft.lean_mass_kg,
                          r: compareRight.lean_mass_kg,
                          unit: 'kg',
                          invert: false,
                        },
                        {
                          label: 'Massa Gorda',
                          l: compareLeft.fat_mass_kg,
                          r: compareRight.fat_mass_kg,
                          unit: 'kg',
                          invert: true,
                        },
                        {
                          label: 'Peso Corporal',
                          l: compareLeft.weight_kg,
                          r: compareRight.weight_kg,
                          unit: 'kg',
                          invert: true,
                        },
                        {
                          label: 'Soma 7 Dobras',
                          l: compareLeft.sum_skinfolds_mm,
                          r: compareRight.sum_skinfolds_mm,
                          unit: 'mm',
                          invert: true,
                        },
                        ...POLLOCK_7_SKINFOLDS.map((s) => ({
                          label: `Dobra: ${s.shortLabel}`,
                          l: Number(compareLeft[s.key]),
                          r: Number(compareRight[s.key]),
                          unit: 'mm',
                          invert: true,
                        })),
                      ].map((row) => {
                        const d = formatDelta(row.r, row.l, row.unit, row.invert);
                        return (
                          <tr key={row.label}>
                            <td className="px-3 py-2 font-medium text-slate-700 dark:text-slate-200">
                              {row.label}
                            </td>
                            <td className="px-3 py-2 text-right text-slate-500">
                              {row.l.toFixed(1)} {row.unit}
                            </td>
                            <td className="px-3 py-2 text-right font-semibold text-slate-900 dark:text-white">
                              {row.r.toFixed(1)} {row.unit}
                            </td>
                            <td className={`px-3 py-2 text-right font-bold ${d.cls}`}>
                              <span className="inline-flex items-center gap-0.5 justify-end">
                                {d.sign === 'up' && <TrendingUp className="w-3 h-3" />}
                                {d.sign === 'down' && <TrendingDown className="w-3 h-3" />}
                                {d.text}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {/* Comparação de Fotos (Frente 1 X Frente 2, Costas 1 X Costas 2, Perfil D/E) */}
                {ASSESSMENT_PHOTO_SLOTS.some(
                  (s) => Boolean(compareLeft[s.key] || compareRight[s.key])
                ) && (
                  <div className="space-y-3 pt-2">
                    <h5 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Comparação Fotográfica
                    </h5>
                    <div className="space-y-3">
                      {ASSESSMENT_PHOTO_SLOTS.map((slot) => {
                        const leftUrl = compareLeft[slot.key];
                        const rightUrl = compareRight[slot.key];
                        if (!leftUrl && !rightUrl) return null;
                        return (
                          <div
                            key={slot.key}
                            className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/40 space-y-2"
                          >
                            <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                              {slot.label}: {formatAssessmentDate(compareLeft.assessment_date)} X{' '}
                              {formatAssessmentDate(compareRight.assessment_date)}
                            </div>
                            <div className="grid grid-cols-2 gap-2.5">
                              {[
                                { date: compareLeft.assessment_date, url: leftUrl },
                                { date: compareRight.assessment_date, url: rightUrl },
                              ].map((item, idx) => (
                                <div
                                  key={idx}
                                  className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900"
                                >
                                  <div className="px-2 py-1 text-[10px] font-semibold text-slate-500 text-center border-b border-slate-100 dark:border-slate-800">
                                    {formatAssessmentDate(item.date)}
                                  </div>
                                  {item.url ? (
                                    <img
                                      src={item.url}
                                      alt={`${slot.label} ${formatAssessmentDate(item.date)}`}
                                      className="w-full aspect-[3/4] object-cover"
                                    />
                                  ) : (
                                    <div className="w-full aspect-[3/4] flex items-center justify-center text-[11px] text-slate-400">
                                      Sem foto
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              {compareLeft && compareRight &&
                ASSESSMENT_PHOTO_SLOTS.some((s) =>
                  Boolean(compareLeft[s.key] || compareRight[s.key])
                ) && (
                  <button
                    type="button"
                    onClick={() =>
                      exportPhotoComparisonMontageJpg(student, compareLeft, compareRight)
                    }
                    className={`${btnGhost} border border-slate-200 dark:border-slate-700`}
                  >
                    <ImageDown className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    Exportar Comparação de Fotos (JPG)
                  </button>
                )}
              {compareLeft && compareRight && (
                <button
                  type="button"
                  onClick={() =>
                    exportAssessmentComparisonToPdf(student, compareLeft, compareRight, orgName)
                  }
                  className={`${btnGhost} border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300`}
                >
                  <FileDown className="w-4 h-4" /> Exportar Comparação em PDF
                </button>
              )}
              <button type="button" onClick={() => setCompareOpen(false)} className={btnPrimary}>
                Fechar
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};
