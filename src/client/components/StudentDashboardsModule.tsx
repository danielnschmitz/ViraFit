import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Dumbbell,
  FileDown,
  ImageDown,
  Scale,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  PhysicalAssessment,
  Student,
  StudentExerciseProgression,
  apiFetch,
} from '../api';
import {
  ASSESSMENT_PHOTO_SLOTS,
  POLLOCK_7_SKINFOLDS,
  formatAssessmentDate,
  getBmiClassification,
  getBodyFatClassification,
} from '../utils/pollock7';
import {
  exportAssessmentComparisonToPdf,
  exportPhotoComparisonMontageJpg,
  exportSvgChartToPng,
} from '../utils/exportUtils';
import { BodyFatPieChart, LeanVsFatBarChart } from './BodyCompositionCharts';
import { LoadingState, btnGhost, cardCls, inputCls, labelCls } from './ui';

interface StudentDashboardsModuleProps {
  student: Student;
  assessments: PhysicalAssessment[];
  orgName?: string;
}

type DashboardSection = 'all' | 'assessments' | 'weight' | 'bmi' | 'equipment';
type AssessmentChartMetric =
  | 'body_fat_percent'
  | 'lean_mass_kg'
  | 'fat_mass_kg'
  | 'sum_skinfolds_mm';

const ASSESSMENT_METRICS: {
  key: AssessmentChartMetric;
  label: string;
  unit: string;
  color: string;
}[] = [
  { key: 'body_fat_percent', label: '% Gordura', unit: '%', color: '#10b981' },
  { key: 'lean_mass_kg', label: 'Massa Magra', unit: 'kg', color: '#0ea5e9' },
  { key: 'fat_mass_kg', label: 'Massa Gorda', unit: 'kg', color: '#f59e0b' },
  { key: 'sum_skinfolds_mm', label: 'Soma 7 Dobras', unit: 'mm', color: '#8b5cf6' },
];

interface ChartPoint {
  label: string;
  value: number;
  secondaryValue?: number;
}

const LineEvolutionSvg: React.FC<{
  svgRef: React.RefObject<SVGSVGElement | null>;
  points: ChartPoint[];
  unit: string;
  color: string;
  secondaryColor?: string;
  primaryLabel?: string;
  secondaryLabel?: string;
  ariaLabel: string;
}> = ({
  svgRef,
  points,
  unit,
  color,
  secondaryColor = '#94a3b8',
  primaryLabel,
  secondaryLabel,
  ariaLabel,
}) => {
  const allValues = points.flatMap((p) =>
    p.secondaryValue !== undefined ? [p.value, p.secondaryValue] : [p.value]
  );
  const minVal = Math.min(...allValues);
  const maxVal = Math.max(...allValues);
  const range = maxVal - minVal || 1;
  const padY = range * 0.22;
  const yMin = Math.max(0, minVal - padY);
  const yMax = maxVal + padY;
  const yRange = yMax - yMin || 1;

  const width = 660;
  const height = 220;
  const padLeft = 48;
  const padRight = 24;
  const padTop = 24;
  const padBottom = 36;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const coords = points.map((p, idx) => {
    const x =
      points.length === 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (points.length - 1)) * plotW;
    const y = padTop + plotH - ((p.value - yMin) / yRange) * plotH;
    const y2 =
      p.secondaryValue !== undefined
        ? padTop + plotH - ((p.secondaryValue - yMin) / yRange) * plotH
        : undefined;
    return { ...p, x, y, y2 };
  });

  const primaryPolyline = coords.map((c) => `${c.x},${c.y}`).join(' ');
  const hasSecondary = coords.some((c) => c.y2 !== undefined);
  const secondaryPolyline = hasSecondary
    ? coords.map((c) => `${c.x},${c.y2 ?? c.y}`).join(' ')
    : '';

  return (
    <div className="w-full overflow-hidden">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-48 sm:h-56 overflow-visible"
        role="img"
        aria-label={ariaLabel}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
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

        {hasSecondary && coords.length > 1 && (
          <polyline
            fill="none"
            stroke={secondaryColor}
            strokeWidth={2}
            strokeDasharray="5 4"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={secondaryPolyline}
          />
        )}

        {coords.length > 1 && (
          <polyline
            fill="none"
            stroke={color}
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
            points={primaryPolyline}
          />
        )}

        {coords.map((c, idx) => (
          <g key={idx}>
            {c.y2 !== undefined && (
              <circle
                cx={c.x}
                cy={c.y2}
                r={3.5}
                fill={secondaryColor}
                className="stroke-white dark:stroke-slate-900"
                strokeWidth={1.5}
              />
            )}
            <circle
              cx={c.x}
              cy={c.y}
              r={5}
              fill={color}
              className="stroke-white dark:stroke-slate-900"
              strokeWidth={2}
            />
            <text
              x={c.x}
              y={c.y - 10}
              textAnchor="middle"
              className="fill-slate-700 dark:fill-slate-200 text-[10px] font-bold"
            >
              {c.value.toFixed(1)}
              {unit}
            </text>
            <text
              x={c.x}
              y={height - 10}
              textAnchor="middle"
              className="fill-slate-400 text-[10px]"
            >
              {c.label}
            </text>
          </g>
        ))}

        {hasSecondary && primaryLabel && secondaryLabel && (
          <g transform={`translate(${padLeft}, 10)`}>
            <circle cx={0} cy={0} r={4} fill={color} />
            <text x={8} y={3.5} className="fill-slate-600 dark:fill-slate-300 text-[10px] font-semibold">
              {primaryLabel}
            </text>
            <circle cx={110} cy={0} r={3.5} fill={secondaryColor} />
            <text x={118} y={3.5} className="fill-slate-400 text-[10px]">
              {secondaryLabel}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
};

function formatDeltaBadge(current: number, previous: number, unit: string, invertGood = false) {
  const diff = Number((current - previous).toFixed(2));
  if (Math.abs(diff) < 0.01) {
    return { text: `0.0 ${unit}`, cls: 'text-slate-400', sign: 'neutral' as const };
  }
  const up = diff > 0;
  const good = invertGood ? !up : up;
  return {
    text: `${up ? '+' : ''}${diff.toFixed(1)} ${unit}`,
    cls: good ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400',
    sign: up ? ('up' as const) : ('down' as const),
  };
}

export const StudentDashboardsModule: React.FC<StudentDashboardsModuleProps> = ({
  student,
  assessments,
  orgName,
}) => {
  const [section, setSection] = useState<DashboardSection>('all');
  const [assessmentMetric, setAssessmentMetric] =
    useState<AssessmentChartMetric>('body_fat_percent');

  // Comparação entre 2 avaliações
  const [compareLeftId, setCompareLeftId] = useState<string>('');
  const [compareRightId, setCompareRightId] = useState<string>('');

  // Evolução de peso por aparelho/exercício
  const [progression, setProgression] = useState<StudentExerciseProgression | null>(null);
  const [loadingProgression, setLoadingProgression] = useState(true);
  const [selectedMuscleGroup, setSelectedMuscleGroup] = useState<string>('');
  const [selectedExerciseId, setSelectedExerciseId] = useState<string>('');

  // Refs para exportação PNG
  const assessmentSvgRef = useRef<SVGSVGElement | null>(null);
  const pieSvgRef = useRef<SVGSVGElement | null>(null);
  const barSvgRef = useRef<SVGSVGElement | null>(null);
  const weightSvgRef = useRef<SVGSVGElement | null>(null);
  const bmiSvgRef = useRef<SVGSVGElement | null>(null);
  const equipmentSvgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (assessments.length >= 2) {
      setCompareLeftId((prev) =>
        assessments.some((a) => a.id === prev) ? prev : assessments[1].id
      );
      setCompareRightId((prev) =>
        assessments.some((a) => a.id === prev) ? prev : assessments[0].id
      );
    }
  }, [assessments]);

  useEffect(() => {
    let active = true;
    setLoadingProgression(true);
    apiFetch<StudentExerciseProgression>(
      `/api/org/students/${student.id}/exercise-progression`
    )
      .then((data) => {
        if (!active) return;
        setProgression(data);
        if (data.exercises.length > 0) {
          setSelectedExerciseId((prev) =>
            data.exercises.some((e) => e.exercise_id === prev)
              ? prev
              : data.exercises[0].exercise_id
          );
        }
      })
      .catch(() => {
        if (active) setProgression({ exercises: [], history: [] });
      })
      .finally(() => {
        if (active) setLoadingProgression(false);
      });
    return () => {
      active = false;
    };
  }, [student.id]);

  const chronologicalAssessments = useMemo(() => [...assessments].reverse(), [assessments]);
  const latestAssessment = assessments[0] || null;
  const activeAssessmentMetric =
    ASSESSMENT_METRICS.find((m) => m.key === assessmentMetric) || ASSESSMENT_METRICS[0];

  const compareLeft = assessments.find((a) => a.id === compareLeftId) || null;
  const compareRight = assessments.find((a) => a.id === compareRightId) || null;

  const muscleGroups = useMemo(() => {
    if (!progression) return [];
    const set = new Set<string>();
    progression.exercises.forEach((e) => {
      if (e.muscle_group_name) set.add(e.muscle_group_name);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [progression]);

  const filteredExercises = useMemo(() => {
    if (!progression) return [];
    if (!selectedMuscleGroup) return progression.exercises;
    return progression.exercises.filter((e) => e.muscle_group_name === selectedMuscleGroup);
  }, [progression, selectedMuscleGroup]);

  useEffect(() => {
    if (
      filteredExercises.length > 0 &&
      !filteredExercises.some((e) => e.exercise_id === selectedExerciseId)
    ) {
      setSelectedExerciseId(filteredExercises[0].exercise_id);
    }
  }, [filteredExercises, selectedExerciseId]);

  const selectedExerciseMeta =
    filteredExercises.find((e) => e.exercise_id === selectedExerciseId) || null;

  const exerciseHistory = useMemo(() => {
    if (!progression || !selectedExerciseId) return [];
    return progression.history.filter((h) => h.exercise_id === selectedExerciseId);
  }, [progression, selectedExerciseId]);

  const handleExportPng = async (
    svgRef: React.RefObject<SVGSVGElement | null>,
    title: string,
    subtitle: string,
    filename: string
  ) => {
    if (!svgRef.current) return;
    await exportSvgChartToPng(svgRef.current, { title, subtitle, filename });
  };

  return (
    <div className="space-y-5">
      {/* Cabeçalho e Filtro de Seções */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            Dashboards de Evolução
          </h3>
          <p className="text-xs text-slate-500">
            Acompanhe indicadores físicos, cargas por aparelho e exporte gráficos em PNG para o aluno
          </p>
        </div>
      </div>

      {/* Pills de Navegação Rápida (Mobile-friendly horizontal scroll) */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: 'all', label: 'Todos os Gráficos' },
            { id: 'assessments', label: 'Avaliação & Comparação' },
            { id: 'weight', label: 'Peso Corporal' },
            { id: 'bmi', label: 'Evolução de IMC' },
            { id: 'equipment', label: 'Peso por Aparelho' },
          ] as { id: DashboardSection; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSection(tab.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
              section === tab.id
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* ====================================================================
          1. DADOS DE AVALIAÇÃO + COMPARAÇÃO ENTRE DUAS AVALIAÇÕES
         ==================================================================== */}
      {(section === 'all' || section === 'assessments') && (
        <div className="space-y-4">
          <div className={`${cardCls} p-4 sm:p-5 space-y-4`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  Evolução da Avaliação Física ({activeAssessmentMetric.label})
                </h4>
                <p className="text-xs text-slate-500">
                  Histórico das medições pelo protocolo Pollock 7 Dobras
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap gap-1">
                  {ASSESSMENT_METRICS.map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => setAssessmentMetric(m.key)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                        assessmentMetric === m.key
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                {chronologicalAssessments.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      handleExportPng(
                        assessmentSvgRef,
                        `Evolução: ${activeAssessmentMetric.label}`,
                        `Aluno: ${student.name} • Metodologia Pollock 7 Dobras`,
                        `evolucao_${assessmentMetric}_${student.name}`
                      )
                    }
                    className={`${btnGhost} border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs`}
                  >
                    <ImageDown className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    Exportar PNG
                  </button>
                )}
              </div>
            </div>

            {chronologicalAssessments.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                Nenhuma avaliação física registrada para exibir este gráfico.
              </div>
            ) : (
              <LineEvolutionSvg
                svgRef={assessmentSvgRef}
                points={chronologicalAssessments.map((a) => ({
                  label: formatAssessmentDate(a.assessment_date).slice(0, 5),
                  value: Number(a[assessmentMetric]),
                }))}
                unit={activeAssessmentMetric.unit}
                color={activeAssessmentMetric.color}
                ariaLabel={`Evolução de ${activeAssessmentMetric.label}`}
              />
            )}
          </div>

          {/* Gráficos da Última Avaliação: Pizza (% Gordura) e Barras (Massa Magra x Massa Gorda) */}
          {latestAssessment && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className={`${cardCls} p-4 sm:p-5 space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                      % de Gordura (Massa Magra vs Gordura)
                    </h4>
                    <p className="text-xs text-slate-500">
                      Avaliação de {formatAssessmentDate(latestAssessment.assessment_date)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleExportPng(
                        pieSvgRef,
                        '% de Gordura: Massa Magra vs Gordura',
                        `Aluno: ${student.name} • Avaliação ${formatAssessmentDate(latestAssessment.assessment_date)}`,
                        `composicao_pizza_${student.name}`
                      )
                    }
                    className={`${btnGhost} border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs`}
                  >
                    <ImageDown className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    Exportar PNG
                  </button>
                </div>
                <BodyFatPieChart
                  svgRef={pieSvgRef}
                  bodyFatPercent={latestAssessment.body_fat_percent}
                />
              </div>

              <div className={`${cardCls} p-4 sm:p-5 space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                      Massa Magra X Massa Gorda (kg)
                    </h4>
                    <p className="text-xs text-slate-500">
                      Avaliação de {formatAssessmentDate(latestAssessment.assessment_date)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleExportPng(
                        barSvgRef,
                        'Massa Magra X Massa Gorda (kg)',
                        `Aluno: ${student.name} • Avaliação ${formatAssessmentDate(latestAssessment.assessment_date)}`,
                        `massa_magra_vs_gorda_${student.name}`
                      )
                    }
                    className={`${btnGhost} border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs`}
                  >
                    <ImageDown className="w-3.5 h-3.5 text-sky-500" />
                    Exportar PNG
                  </button>
                </div>
                <LeanVsFatBarChart
                  svgRef={barSvgRef}
                  leanMassKg={latestAssessment.lean_mass_kg}
                  fatMassKg={latestAssessment.fat_mass_kg}
                />
              </div>
            </div>
          )}

          {/* Comparação entre duas avaliações */}
          {assessments.length >= 2 && (
            <div className={`${cardCls} p-4 sm:p-5 space-y-4`}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                    <ArrowLeftRight className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    Comparação entre Duas Avaliações
                  </h4>
                  <p className="text-xs text-slate-500">
                    Selecione duas datas para comparar composição corporal e dobras cutâneas
                  </p>
                </div>

                {compareLeft && compareRight && (
                  <div className="flex flex-wrap items-center gap-2">
                    {ASSESSMENT_PHOTO_SLOTS.some((s) =>
                      Boolean(compareLeft[s.key] || compareRight[s.key])
                    ) && (
                      <button
                        type="button"
                        onClick={() =>
                          exportPhotoComparisonMontageJpg(student, compareLeft, compareRight)
                        }
                        className={`${btnGhost} border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs`}
                      >
                        <ImageDown className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        Exportar Fotos (JPG)
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        exportAssessmentComparisonToPdf(student, compareLeft, compareRight, orgName)
                      }
                      className={`${btnGhost} border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 px-3 py-1.5 text-xs`}
                    >
                      <FileDown className="w-3.5 h-3.5" /> Exportar Comparação PDF
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="dash-cmp-left" className={labelCls}>
                    Avaliação Base (Anterior)
                  </label>
                  <select
                    id="dash-cmp-left"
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
                  <label htmlFor="dash-cmp-right" className={labelCls}>
                    Avaliação Comparada (Atual)
                  </label>
                  <select
                    id="dash-cmp-right"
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
                <div className="space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {[
                      { label: '% Gordura', l: compareLeft.body_fat_percent, r: compareRight.body_fat_percent, unit: '%', invert: true },
                      { label: 'Massa Magra', l: compareLeft.lean_mass_kg, r: compareRight.lean_mass_kg, unit: 'kg', invert: false },
                      { label: 'Massa Gorda', l: compareLeft.fat_mass_kg, r: compareRight.fat_mass_kg, unit: 'kg', invert: true },
                      { label: 'Soma 7 Dobras', l: compareLeft.sum_skinfolds_mm, r: compareRight.sum_skinfolds_mm, unit: 'mm', invert: true },
                    ].map((item) => {
                      const d = formatDeltaBadge(item.r, item.l, item.unit, item.invert);
                      return (
                        <div key={item.label} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                          <div className="text-[10px] uppercase font-semibold text-slate-400">
                            {item.label}
                          </div>
                          <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                            {item.l.toFixed(1)} → {item.r.toFixed(1)} {item.unit}
                          </div>
                          <div className={`text-xs font-bold mt-0.5 inline-flex items-center gap-0.5 ${d.cls}`}>
                            {d.sign === 'up' && <TrendingUp className="w-3 h-3" />}
                            {d.sign === 'down' && <TrendingDown className="w-3 h-3" />}
                            {d.text}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                    {POLLOCK_7_SKINFOLDS.map((s) => {
                      const l = Number(compareLeft[s.key]);
                      const r = Number(compareRight[s.key]);
                      const d = formatDeltaBadge(r, l, 'mm', true);
                      return (
                        <div key={s.key} className="p-2.5 rounded-xl border border-slate-200/70 dark:border-slate-800 text-xs">
                          <div className="text-[10px] font-semibold text-slate-400 truncate">
                            {s.shortLabel}
                          </div>
                          <div className="font-bold text-slate-800 dark:text-slate-100 mt-0.5">
                            {r.toFixed(1)} mm
                          </div>
                          <div className={`text-[11px] font-semibold ${d.cls}`}>{d.text}</div>
                        </div>
                      );
                    })}
                  </div>

                  {ASSESSMENT_PHOTO_SLOTS.some(
                    (s) => Boolean(compareLeft[s.key] || compareRight[s.key])
                  ) && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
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
                            <div className="grid grid-cols-2 gap-2">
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
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ====================================================================
          2. EVOLUÇÃO DE PESO CORPORAL E 3. EVOLUÇÃO DE IMC
         ==================================================================== */}
      {(section === 'all' || section === 'weight' || section === 'bmi') && (
        <div
          className={`grid grid-cols-1 ${
            section === 'all' ? 'lg:grid-cols-2' : ''
          } gap-4`}
        >
          {(section === 'all' || section === 'weight') && (
            <div className={`${cardCls} p-4 sm:p-5 space-y-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                    <Scale className="w-4 h-4 text-indigo-500" />
                    Evolução de Peso Corporal
                  </h4>
                  {latestAssessment && (
                    <p className="text-xs text-slate-500">
                      Atual: <strong className="text-slate-800 dark:text-slate-200">{latestAssessment.weight_kg.toFixed(1)} kg</strong>
                    </p>
                  )}
                </div>

                {chronologicalAssessments.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      handleExportPng(
                        weightSvgRef,
                        'Evolução de Peso Corporal',
                        `Aluno: ${student.name}`,
                        `peso_corporal_${student.name}`
                      )
                    }
                    className={`${btnGhost} border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs`}
                  >
                    <ImageDown className="w-3.5 h-3.5 text-indigo-500" />
                    Exportar PNG
                  </button>
                )}
              </div>

              {chronologicalAssessments.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  Sem registros de peso nas avaliações físicas.
                </div>
              ) : (
                <LineEvolutionSvg
                  svgRef={weightSvgRef}
                  points={chronologicalAssessments.map((a) => ({
                    label: formatAssessmentDate(a.assessment_date).slice(0, 5),
                    value: a.weight_kg,
                  }))}
                  unit=" kg"
                  color="#6366f1"
                  ariaLabel="Evolução de Peso Corporal"
                />
              )}
            </div>
          )}

          {(section === 'all' || section === 'bmi') && (
            <div className={`${cardCls} p-4 sm:p-5 space-y-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                    <Activity className="w-4 h-4 text-teal-500" />
                    Evolução de IMC
                  </h4>
                  {latestAssessment && (
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="text-xs text-slate-500">
                        Atual: <strong className="text-slate-800 dark:text-slate-200">{latestAssessment.bmi.toFixed(1)} kg/m²</strong>
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                          getBmiClassification(latestAssessment.bmi).colorCls
                        }`}
                      >
                        {getBmiClassification(latestAssessment.bmi).label}
                      </span>
                    </div>
                  )}
                </div>

                {chronologicalAssessments.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      handleExportPng(
                        bmiSvgRef,
                        'Evolução de IMC (Índice de Massa Corporal)',
                        `Aluno: ${student.name}`,
                        `evolucao_imc_${student.name}`
                      )
                    }
                    className={`${btnGhost} border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs`}
                  >
                    <ImageDown className="w-3.5 h-3.5 text-teal-500" />
                    Exportar PNG
                  </button>
                )}
              </div>

              {chronologicalAssessments.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  Sem registros de IMC nas avaliações físicas.
                </div>
              ) : (
                <LineEvolutionSvg
                  svgRef={bmiSvgRef}
                  points={chronologicalAssessments.map((a) => ({
                    label: formatAssessmentDate(a.assessment_date).slice(0, 5),
                    value: a.bmi,
                  }))}
                  unit=""
                  color="#14b8a6"
                  ariaLabel="Evolução de IMC"
                />
              )}
            </div>
          )}
        </div>
      )}

      {/* ====================================================================
          4. EVOLUÇÃO DE PESO POR APARELHO / EXERCÍCIO
         ==================================================================== */}
      {(section === 'all' || section === 'equipment') && (
        <div className={`${cardCls} p-4 sm:p-5 space-y-4`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h4 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                <Dumbbell className="w-4 h-4 text-amber-500" />
                Evolução de Peso por Aparelho / Exercício
              </h4>
              <p className="text-xs text-slate-500">
                Progressão de carga máxima e média registrada nos atendimentos realizados
              </p>
            </div>

            {exerciseHistory.length > 0 && selectedExerciseMeta && (
              <button
                type="button"
                onClick={() =>
                  handleExportPng(
                    equipmentSvgRef,
                    `Evolução de Carga: ${selectedExerciseMeta.exercise_name}`,
                    `Aluno: ${student.name}${
                      selectedExerciseMeta.muscle_group_name
                        ? ` • ${selectedExerciseMeta.muscle_group_name}`
                        : ''
                    }`,
                    `carga_${selectedExerciseMeta.exercise_name}_${student.name}`
                  )
                }
                className={`${btnGhost} border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs`}
              >
                <ImageDown className="w-3.5 h-3.5 text-amber-500" />
                Exportar PNG
              </button>
            )}
          </div>

          {loadingProgression ? (
            <LoadingState message="Carregando histórico de cargas..." />
          ) : !progression || progression.exercises.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              Ainda não há registros de carga (kg) nos atendimentos concluídos deste aluno.
            </div>
          ) : (
            <div className="space-y-4">
              {/* Filtros por Grupo Muscular e Aparelho/Exercício */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="dash-muscle-filter" className={labelCls}>
                    Filtrar por Grupo Muscular
                  </label>
                  <select
                    id="dash-muscle-filter"
                    value={selectedMuscleGroup}
                    onChange={(e) => setSelectedMuscleGroup(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">Todos os grupos musculares</option>
                    {muscleGroups.map((mg) => (
                      <option key={mg} value={mg}>
                        {mg}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="dash-exercise-filter" className={labelCls}>
                    Aparelho / Exercício *
                  </label>
                  <select
                    id="dash-exercise-filter"
                    value={selectedExerciseId}
                    onChange={(e) => setSelectedExerciseId(e.target.value)}
                    className={inputCls}
                  >
                    {filteredExercises.map((ex) => (
                      <option key={ex.exercise_id} value={ex.exercise_id}>
                        {ex.exercise_name}
                        {ex.muscle_group_name ? ` (${ex.muscle_group_name})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {exerciseHistory.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400">
                  Nenhum registro de carga encontrado para este aparelho.
                </div>
              ) : (
                <>
                  {/* Resumo do Aparelho */}
                  <div className="grid grid-cols-3 gap-2.5 text-center">
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                      <div className="text-[10px] uppercase font-semibold text-slate-400">
                        Carga Inicial
                      </div>
                      <div className="text-sm sm:text-base font-bold text-slate-800 dark:text-slate-100 mt-0.5">
                        {exerciseHistory[0].max_weight_kg.toFixed(1)} kg
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                      <div className="text-[10px] uppercase font-semibold text-slate-400">
                        Última Carga Máx.
                      </div>
                      <div className="text-sm sm:text-base font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                        {exerciseHistory[exerciseHistory.length - 1].max_weight_kg.toFixed(1)} kg
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                      <div className="text-[10px] uppercase font-semibold text-slate-400">
                        Recorde Pessoal
                      </div>
                      <div className="text-sm sm:text-base font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                        {Math.max(...exerciseHistory.map((h) => h.max_weight_kg)).toFixed(1)} kg
                      </div>
                    </div>
                  </div>

                  <LineEvolutionSvg
                    svgRef={equipmentSvgRef}
                    points={exerciseHistory.map((h) => ({
                      label: formatAssessmentDate(h.session_date).slice(0, 5),
                      value: h.max_weight_kg,
                      secondaryValue: h.avg_weight_kg,
                    }))}
                    unit=" kg"
                    color="#f59e0b"
                    secondaryColor="#94a3b8"
                    primaryLabel="Carga Máxima (kg)"
                    secondaryLabel="Carga Média (kg)"
                    ariaLabel={`Evolução de carga em ${selectedExerciseMeta?.exercise_name || 'exercício'}`}
                  />
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
