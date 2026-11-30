import React from 'react';

interface BodyFatPieChartProps {
  bodyFatPercent: number;
  svgRef?: React.RefObject<SVGSVGElement | null>;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describePieSlice(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return [
    'M', cx, cy,
    'L', start.x, start.y,
    'A', r, r, 0, largeArc, 0, end.x, end.y,
    'Z',
  ].join(' ');
}

/**
 * Gráfico de pizza comparando % Massa Magra vs % de Gordura.
 */
export const BodyFatPieChart: React.FC<BodyFatPieChartProps> = ({
  bodyFatPercent,
  svgRef,
}) => {
  const fatPct = Math.max(0.1, Math.min(99.9, Number(bodyFatPercent) || 0));
  const leanPct = Number((100 - fatPct).toFixed(2));
  const fatAngle = (fatPct / 100) * 360;

  const cx = 110;
  const cy = 100;
  const r = 74;

  const fatMid = fatAngle / 2;
  const leanMid = fatAngle + (360 - fatAngle) / 2;
  const fatLabelPos = polarToCartesian(cx, cy, r * 0.62, fatMid);
  const leanLabelPos = polarToCartesian(cx, cy, r * 0.62, leanMid);

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 360 200"
      className="w-full h-44 sm:h-48 overflow-visible"
      role="img"
      aria-label={`Gráfico de pizza: ${leanPct.toFixed(1)}% Massa Magra vs ${fatPct.toFixed(1)}% Gordura`}
    >
      {/* Fatia Massa Magra */}
      <path
        d={describePieSlice(cx, cy, r, fatAngle, 360)}
        fill="#0ea5e9"
        stroke="#ffffff"
        strokeWidth={2}
      />
      {/* Fatia % Gordura */}
      <path
        d={describePieSlice(cx, cy, r, 0, fatAngle)}
        fill="#f59e0b"
        stroke="#ffffff"
        strokeWidth={2}
      />

      {/* Rótulos percentuais dentro das fatias */}
      {fatPct >= 8 && (
        <text
          x={fatLabelPos.x}
          y={fatLabelPos.y + 4}
          textAnchor="middle"
          fill="#ffffff"
          fontSize={11}
          fontWeight="bold"
        >
          {fatPct.toFixed(1)}%
        </text>
      )}
      {leanPct >= 8 && (
        <text
          x={leanLabelPos.x}
          y={leanLabelPos.y + 4}
          textAnchor="middle"
          fill="#ffffff"
          fontSize={11}
          fontWeight="bold"
        >
          {leanPct.toFixed(1)}%
        </text>
      )}

      {/* Legenda lateral */}
      <g transform="translate(212, 66)">
        <rect x={0} y={0} width={14} height={14} rx={4} fill="#0ea5e9" />
        <text x={22} y={11} className="fill-slate-700 dark:fill-slate-200" fontSize={12} fontWeight="600">
          Massa Magra
        </text>
        <text x={22} y={27} className="fill-slate-400" fontSize={11} fontWeight="bold">
          {leanPct.toFixed(1)}%
        </text>

        <rect x={0} y={46} width={14} height={14} rx={4} fill="#f59e0b" />
        <text x={22} y={57} className="fill-slate-700 dark:fill-slate-200" fontSize={12} fontWeight="600">
          Gordura Corporal
        </text>
        <text x={22} y={73} className="fill-slate-400" fontSize={11} fontWeight="bold">
          {fatPct.toFixed(1)}%
        </text>
      </g>
    </svg>
  );
};

interface LeanVsFatBarChartProps {
  leanMassKg: number;
  fatMassKg: number;
  svgRef?: React.RefObject<SVGSVGElement | null>;
}

/**
 * Gráfico de barras comparando Massa Magra (kg) vs Massa Gorda (kg).
 */
export const LeanVsFatBarChart: React.FC<LeanVsFatBarChartProps> = ({
  leanMassKg,
  fatMassKg,
  svgRef,
}) => {
  const lean = Math.max(0, Number(leanMassKg) || 0);
  const fat = Math.max(0, Number(fatMassKg) || 0);
  const maxVal = Math.max(lean, fat, 1) * 1.2;

  const width = 360;
  const height = 200;
  const padLeft = 42;
  const padRight = 20;
  const padTop = 26;
  const padBottom = 34;
  const plotH = height - padTop - padBottom;
  const plotW = width - padLeft - padRight;

  const bars = [
    { label: 'Massa Magra', value: lean, color: '#0ea5e9', x: padLeft + plotW * 0.22 },
    { label: 'Massa Gorda', value: fat, color: '#f59e0b', x: padLeft + plotW * 0.68 },
  ];
  const barW = 58;

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-44 sm:h-48 overflow-visible"
      role="img"
      aria-label={`Gráfico de barras: Massa Magra ${lean.toFixed(1)} kg vs Massa Gorda ${fat.toFixed(1)} kg`}
    >
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const y = padTop + plotH * (1 - t);
        const val = maxVal * t;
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
              className="fill-slate-400"
              fontSize={10}
            >
              {val.toFixed(0)}
            </text>
          </g>
        );
      })}

      {bars.map((b) => {
        const barH = Math.max(2, (b.value / maxVal) * plotH);
        const y = padTop + plotH - barH;
        return (
          <g key={b.label}>
            <rect
              x={b.x - barW / 2}
              y={y}
              width={barW}
              height={barH}
              rx={8}
              fill={b.color}
            />
            <text
              x={b.x}
              y={y - 7}
              textAnchor="middle"
              className="fill-slate-800 dark:fill-slate-100"
              fontSize={12}
              fontWeight="bold"
            >
              {b.value.toFixed(1)} kg
            </text>
            <text
              x={b.x}
              y={height - 10}
              textAnchor="middle"
              className="fill-slate-600 dark:fill-slate-300"
              fontSize={11}
              fontWeight="600"
            >
              {b.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
};
