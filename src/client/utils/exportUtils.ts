import { jsPDF } from 'jspdf';
import { PhysicalAssessment, Student } from '../api';
import {
  ASSESSMENT_PHOTO_SLOTS,
  CIRCUMFERENCE_FIELDS,
  POLLOCK_7_SKINFOLDS,
  calculateCircumferencesSum,
  calculateWaistHipRatio,
  formatAssessmentDate,
  getBmiClassification,
  getBodyFatClassification,
  getWhRClassification,
} from './pollock7';

function sanitizeFilename(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
}

function addPdfHeader(doc: jsPDF, title: string, subtitle: string, orgName?: string) {
  doc.setFillColor(16, 185, 129); // emerald-500
  doc.rect(0, 0, 210, 26, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(title, 14, 12);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(subtitle, 14, 19);

  if (orgName) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(orgName, 196, 12, { align: 'right' });
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Gerado em ${new Date().toLocaleDateString('pt-BR')}`, 196, 19, { align: 'right' });
}

function drawSectionTitle(doc: jsPDF, text: string, y: number): number {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(text, 14, y);
  doc.setDrawColor(226, 232, 240);
  doc.line(14, y + 2, 196, y + 2);
  return y + 8;
}

function checkPageBreak(doc: jsPDF, y: number, needed = 20): number {
  if (y + needed > 282) {
    doc.addPage();
    return 18;
  }
  return y;
}

function drawBodyCompositionChartsInPdf(
  doc: jsPDF,
  assessment: PhysicalAssessment,
  startY: number
): number {
  const boxH = 44;
  const boxW = 88;
  const fatPct = Math.max(0.1, Math.min(99.9, Number(assessment.body_fat_percent) || 0));
  const leanPct = Number((100 - fatPct).toFixed(1));

  // --- Caixa Esquerda: Gráfico de Pizza (% Massa Magra vs % Gordura) ---
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(14, startY, boxW, boxH, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text('% de Gordura (Massa Magra vs Gordura)', 18, startY + 6);

  const cx = 35;
  const cy = startY + 25;
  const r = 13.5;

  // Base azul: Massa Magra
  doc.setFillColor(14, 165, 233);
  doc.circle(cx, cy, r, 'F');

  // Fatia âmbar: % Gordura (sentido horário a partir do topo -90 deg)
  const fatAngleDeg = (fatPct / 100) * 360;
  const steps = Math.max(1, Math.ceil(fatAngleDeg / 3));
  doc.setFillColor(245, 158, 11);
  for (let i = 0; i < steps; i++) {
    const a1 = ((-90 + (i * fatAngleDeg) / steps) * Math.PI) / 180;
    const a2 = ((-90 + ((i + 1) * fatAngleDeg) / steps) * Math.PI) / 180;
    doc.triangle(
      cx,
      cy,
      cx + r * Math.cos(a1),
      cy + r * Math.sin(a1),
      cx + r * Math.cos(a2),
      cy + r * Math.sin(a2),
      'F'
    );
  }

  // Borda branca ao redor da pizza
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.5);
  doc.circle(cx, cy, r, 'S');
  doc.setLineWidth(0.2);

  // Legenda da Pizza
  const legX = 55;
  doc.setFillColor(14, 165, 233);
  doc.roundedRect(legX, startY + 15, 3.5, 3.5, 0.7, 0.7, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text('Massa Magra', legX + 5.5, startY + 18);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text(`${leanPct.toFixed(1)}%`, legX + 5.5, startY + 22);

  doc.setFillColor(245, 158, 11);
  doc.roundedRect(legX, startY + 26, 3.5, 3.5, 0.7, 0.7, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('Gordura', legX + 5.5, startY + 29);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text(`${fatPct.toFixed(1)}%`, legX + 5.5, startY + 33);

  // --- Caixa Direita: Gráfico de Barras (Massa Magra X Massa Gorda kg) ---
  const rightX = 108;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(rightX, startY, boxW, boxH, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text('Massa Magra X Massa Gorda (kg)', rightX + 4, startY + 6);

  const leanKg = Math.max(0, Number(assessment.lean_mass_kg) || 0);
  const fatKg = Math.max(0, Number(assessment.fat_mass_kg) || 0);
  const maxKg = Math.max(leanKg, fatKg, 1) * 1.2;

  const baseLineY = startY + 36;
  const maxBarH = 21;

  // Linha de base
  doc.setDrawColor(203, 213, 225);
  doc.line(rightX + 10, baseLineY, rightX + boxW - 10, baseLineY);

  const bars = [
    {
      label: 'Massa Magra',
      value: leanKg,
      rgb: [14, 165, 233] as const,
      centerX: rightX + 30,
    },
    {
      label: 'Massa Gorda',
      value: fatKg,
      rgb: [245, 158, 11] as const,
      centerX: rightX + 62,
    },
  ];

  const barW = 16;
  bars.forEach((b) => {
    const h = Math.max(1.5, (b.value / maxKg) * maxBarH);
    const barY = baseLineY - h;
    doc.setFillColor(b.rgb[0], b.rgb[1], b.rgb[2]);
    doc.roundedRect(b.centerX - barW / 2, barY, barW, h, 1.5, 1.5, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(`${b.value.toFixed(1)} kg`, b.centerX, barY - 1.5, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(b.label, b.centerX, baseLineY + 4.5, { align: 'center' });
  });

  return startY + boxH + 7;
}

/**
 * Redimensiona e comprime uma foto selecionada no navegador para JPEG.
 */
export function compressImageFileToDataUrl(
  file: File,
  maxDim = 1280,
  quality = 0.82
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Erro ao ler o arquivo de imagem.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Arquivo de imagem inválido.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

interface LoadedPhoto {
  img: HTMLImageElement;
  dataUrl: string;
  width: number;
  height: number;
}

async function loadPhotoForExport(url?: string | null): Promise<LoadedPhoto | null> {
  if (!url) return null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width || 800;
    canvas.height = img.naturalHeight || img.height || 800;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    return {
      img,
      dataUrl: canvas.toDataURL('image/jpeg', 0.88),
      width: canvas.width,
      height: canvas.height,
    };
  } catch {
    return null;
  }
}

function drawContainedImageInPdf(
  doc: jsPDF,
  photo: LoadedPhoto,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
) {
  const ratio = Math.min(boxW / photo.width, boxH / photo.height);
  const drawW = photo.width * ratio;
  const drawH = photo.height * ratio;
  const drawX = boxX + (boxW - drawW) / 2;
  const drawY = boxY + (boxH - drawH) / 2;
  doc.addImage(photo.dataUrl, 'JPEG', drawX, drawY, drawW, drawH);
}

function drawContainedImageOnCanvas(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
) {
  const w = img.naturalWidth || img.width || 1;
  const h = img.naturalHeight || img.height || 1;
  const ratio = Math.min(boxW / w, boxH / h);
  const drawW = w * ratio;
  const drawH = h * ratio;
  const drawX = boxX + (boxW - drawW) / 2;
  const drawY = boxY + (boxH - drawH) / 2;
  ctx.drawImage(img, drawX, drawY, drawW, drawH);
}

/**
 * Exporta uma avaliação física individual (Pollock 7 Dobras) para PDF.
 */
export async function exportAssessmentToPdf(
  student: Student,
  assessment: PhysicalAssessment,
  orgName?: string
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const dateLabel = formatAssessmentDate(assessment.assessment_date);
  const fatClass = getBodyFatClassification(
    assessment.sex,
    assessment.age,
    assessment.body_fat_percent
  );
  const bmiClass = getBmiClassification(assessment.bmi);

  addPdfHeader(
    doc,
    'Avaliação Física — Pollock 7 Dobras',
    `Aluno: ${student.name} • Data: ${dateLabel}`,
    orgName || 'ViraFit'
  );

  let y = 35;

  // Dados Biométricos
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(14, y, 182, 16, 2, 2, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(`Sexo (Fórmula): ${assessment.sex}`, 18, y + 6.5);
  doc.text(`Idade: ${assessment.age} anos`, 72, y + 6.5);
  doc.text(`Peso: ${assessment.weight_kg.toFixed(1)} kg`, 114, y + 6.5);
  doc.text(`Estatura: ${assessment.height_cm.toFixed(1)} cm`, 154, y + 6.5);
  doc.text(
    `Densidade Corporal: ${assessment.body_density.toFixed(5)} g/cm³`,
    18,
    y + 12.5
  );
  doc.text(`Soma 7 Dobras: ${assessment.sum_skinfolds_mm.toFixed(1)} mm`, 114, y + 12.5);

  y += 24;

  // Cards de Composição Corporal
  y = drawSectionTitle(doc, 'Composição Corporal', y);
  const kpis = [
    {
      label: '% GORDURA',
      value: `${assessment.body_fat_percent.toFixed(2)}%`,
      sub: fatClass.label,
    },
    {
      label: 'MASSA MAGRA',
      value: `${assessment.lean_mass_kg.toFixed(1)} kg`,
      sub: `${(100 - assessment.body_fat_percent).toFixed(1)}% do peso`,
    },
    {
      label: 'MASSA GORDA',
      value: `${assessment.fat_mass_kg.toFixed(1)} kg`,
      sub: `Soma: ${assessment.sum_skinfolds_mm.toFixed(1)} mm`,
    },
    {
      label: 'IMC',
      value: `${assessment.bmi.toFixed(1)} kg/m²`,
      sub: bmiClass.label,
    },
  ];

  const cardW = 43;
  kpis.forEach((k, i) => {
    const x = 14 + i * (cardW + 3.3);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(x, y, cardW, 20, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(k.label, x + 3, y + 5.5);

    doc.setFontSize(12.5);
    doc.setTextColor(15, 23, 42);
    doc.text(k.value, x + 3, y + 12.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(16, 185, 129);
    doc.text(k.sub, x + 3, y + 17.5);
  });

  y += 26;

  // Gráficos de Composição Corporal (Pizza e Barras)
  y = checkPageBreak(doc, y, 50);
  y = drawBodyCompositionChartsInPdf(doc, assessment, y);

  // 7 Dobras Cutâneas
  y = drawSectionTitle(doc, 'Dobras Cutâneas — Pollock 7 Pontos (mm)', y);
  doc.setFontSize(9);

  POLLOCK_7_SKINFOLDS.forEach((site, idx) => {
    const val = Number(assessment[site.key]);
    if (idx % 2 === 0) {
      doc.setFillColor(248, 250, 252);
      doc.rect(14, y - 4, 182, 7, 'F');
    }
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(`${idx + 1}. ${site.label}`, 18, y + 0.5);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`${val.toFixed(1)} mm`, 192, y + 0.5, { align: 'right' });
    y += 7;
  });

  y += 6;

  // Perimetria (se houver)
  const circEntries = CIRCUMFERENCE_FIELDS.filter(
    (cf) => assessment.circumferences?.[cf.key] !== undefined
  );
  if (circEntries.length > 0) {
    y = checkPageBreak(doc, y, 45);
    y = drawSectionTitle(doc, 'Perimetria / Circunferências (cm)', y);

    const circSum = calculateCircumferencesSum(assessment.circumferences);
    const rcq = calculateWaistHipRatio(
      assessment.circumferences?.waist_cm,
      assessment.circumferences?.hip_cm
    );
    const rcqClass = rcq ? getWhRClassification(assessment.sex, rcq) : null;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(16, 185, 129);
    const summaryParts: string[] = [];
    if (circSum > 0) summaryParts.push(`Soma da Perimetria: ${circSum.toFixed(1)} cm`);
    if (rcq !== null) {
      summaryParts.push(
        `RCQ (Cintura/Quadril): ${rcq.toFixed(2)}${rcqClass ? ` (${rcqClass.label})` : ''}`
      );
    }
    if (summaryParts.length > 0) {
      doc.text(summaryParts.join('   •   '), 14, y);
      y += 6;
    }

    doc.setFontSize(9);
    circEntries.forEach((cf, idx) => {
      const val = Number(assessment.circumferences[cf.key]);
      const col = idx % 2;
      const x = col === 0 ? 14 : 108;
      if (col === 0) {
        y = checkPageBreak(doc, y, 8);
      }
      doc.setFillColor(248, 250, 252);
      doc.rect(x, y - 4, 88, 6.5, 'F');
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      doc.text(cf.label, x + 3, y + 0.5);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(`${val.toFixed(1)} cm`, x + 85, y + 0.5, { align: 'right' });
      if (col === 1 || idx === circEntries.length - 1) {
        y += 7.5;
      }
    });
    y += 4;
  }

  // Observações
  if (assessment.notes) {
    y = checkPageBreak(doc, y, 25);
    y = drawSectionTitle(doc, 'Observações e Metas', y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    const lines = doc.splitTextToSize(assessment.notes, 180);
    doc.text(lines, 14, y);
    y += lines.length * 4.5 + 4;
  }

  // Registro Fotográfico (Frente, Costas, Perfil Direito, Perfil Esquerdo)
  const loadedPhotos = await Promise.all(
    ASSESSMENT_PHOTO_SLOTS.map(async (slot) => ({
      slot,
      photo: await loadPhotoForExport(assessment[slot.key]),
    }))
  );
  const validPhotos = loadedPhotos.filter(
    (item): item is { slot: (typeof ASSESSMENT_PHOTO_SLOTS)[number]; photo: LoadedPhoto } =>
      item.photo !== null
  );

  if (validPhotos.length > 0) {
    y = checkPageBreak(doc, y, 86);
    y = drawSectionTitle(doc, 'Registro Fotográfico', y);
    const cellW = 88;
    const cellH = 74;
    const gapX = 6;
    const gapY = 6;

    for (let i = 0; i < validPhotos.length; i++) {
      const col = i % 2;
      if (col === 0 && i > 0) {
        y += cellH + gapY;
        y = checkPageBreak(doc, y, cellH + 4);
      }
      const x = 14 + col * (cellW + gapX);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(x, y, cellW, cellH, 2, 2, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(51, 65, 85);
      doc.text(validPhotos[i].slot.label, x + cellW / 2, y + 5.5, { align: 'center' });

      drawContainedImageInPdf(doc, validPhotos[i].photo, x + 2, y + 8, cellW - 4, cellH - 10);
    }
  }

  doc.save(
    `avaliacao_${sanitizeFilename(student.name)}_${assessment.assessment_date}.pdf`
  );
}

/**
 * Exporta a comparação entre duas avaliações físicas para PDF.
 */
export async function exportAssessmentComparisonToPdf(
  student: Student,
  left: PhysicalAssessment,
  right: PhysicalAssessment,
  orgName?: string
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const leftDate = formatAssessmentDate(left.assessment_date);
  const rightDate = formatAssessmentDate(right.assessment_date);

  addPdfHeader(
    doc,
    'Comparativo de Avaliações Físicas',
    `Aluno: ${student.name} • ${leftDate} vs ${rightDate}`,
    orgName || 'ViraFit'
  );

  let y = 35;

  const drawComparisonTable = (
    title: string,
    rows: { label: string; l: number; r: number; unit: string; invertGood?: boolean }[]
  ) => {
    y = checkPageBreak(doc, y, 24);
    y = drawSectionTitle(doc, title, y);

    // Header da tabela
    doc.setFillColor(241, 245, 249);
    doc.rect(14, y - 4, 182, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text('MÉTRICA', 17, y + 1);
    doc.text(leftDate, 112, y + 1, { align: 'right' });
    doc.text(rightDate, 150, y + 1, { align: 'right' });
    doc.text('DIFERENÇA', 193, y + 1, { align: 'right' });
    y += 7.5;

    rows.forEach((row, idx) => {
      y = checkPageBreak(doc, y, 8);
      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(14, y - 4, 182, 7, 'F');
      }

      const diff = Number((row.r - row.l).toFixed(2));
      const diffText =
        Math.abs(diff) < 0.01
          ? `0.0 ${row.unit}`
          : `${diff > 0 ? '+' : ''}${diff.toFixed(1)} ${row.unit}`;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(51, 65, 85);
      doc.text(row.label, 17, y + 0.5);

      doc.setTextColor(100, 116, 139);
      doc.text(`${row.l.toFixed(1)} ${row.unit}`, 112, y + 0.5, { align: 'right' });

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(`${row.r.toFixed(1)} ${row.unit}`, 150, y + 0.5, { align: 'right' });

      if (Math.abs(diff) < 0.01) {
        doc.setTextColor(148, 163, 184);
      } else {
        const isGood = row.invertGood ? diff < 0 : diff > 0;
        if (isGood) doc.setTextColor(5, 150, 105);
        else doc.setTextColor(225, 29, 72);
      }
      doc.text(diffText, 193, y + 0.5, { align: 'right' });

      y += 7;
    });

    y += 6;
  };

  drawComparisonTable('Composição Corporal', [
    { label: '% Gordura Corporal', l: left.body_fat_percent, r: right.body_fat_percent, unit: '%', invertGood: true },
    { label: 'Massa Magra', l: left.lean_mass_kg, r: right.lean_mass_kg, unit: 'kg', invertGood: false },
    { label: 'Massa Gorda', l: left.fat_mass_kg, r: right.fat_mass_kg, unit: 'kg', invertGood: true },
    { label: 'Peso Corporal', l: left.weight_kg, r: right.weight_kg, unit: 'kg', invertGood: true },
    { label: 'IMC', l: left.bmi, r: right.bmi, unit: 'kg/m²', invertGood: true },
    { label: 'Soma das 7 Dobras', l: left.sum_skinfolds_mm, r: right.sum_skinfolds_mm, unit: 'mm', invertGood: true },
  ]);

  drawComparisonTable(
    'Dobras Cutâneas — Pollock 7 Pontos (mm)',
    POLLOCK_7_SKINFOLDS.map((s) => ({
      label: s.label,
      l: Number(left[s.key]),
      r: Number(right[s.key]),
      unit: 'mm',
      invertGood: true,
    }))
  );

  const circRows = CIRCUMFERENCE_FIELDS.filter(
    (cf) =>
      left.circumferences?.[cf.key] !== undefined &&
      right.circumferences?.[cf.key] !== undefined
  ).map((cf) => ({
    label: cf.label,
    l: Number(left.circumferences[cf.key]),
    r: Number(right.circumferences[cf.key]),
    unit: 'cm',
    invertGood: false,
  }));

  if (circRows.length > 0) {
    drawComparisonTable('Perimetria / Circunferências (cm)', circRows);
  }

  y = checkPageBreak(doc, y, 56);
  y = drawSectionTitle(doc, `Composição Corporal Atual (${rightDate})`, y);
  y = drawBodyCompositionChartsInPdf(doc, right, y);

  // Comparação Fotográfica (Frente 1 X Frente 2, Costas 1 X Costas 2, etc.)
  const photoPairs = await Promise.all(
    ASSESSMENT_PHOTO_SLOTS.map(async (slot) => ({
      slot,
      leftPhoto: await loadPhotoForExport(left[slot.key]),
      rightPhoto: await loadPhotoForExport(right[slot.key]),
    }))
  );
  const validPairs = photoPairs.filter((p) => p.leftPhoto || p.rightPhoto);

  if (validPairs.length > 0) {
    y = checkPageBreak(doc, y, 86);
    y = drawSectionTitle(doc, 'Comparação Fotográfica', y);
    const rowH = 74;
    const cellW = 88;

    for (const pair of validPairs) {
      y = checkPageBreak(doc, y, rowH + 10);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(15, 23, 42);
      doc.text(`${pair.slot.label} (${leftDate}  X  ${rightDate})`, 14, y);
      y += 4;

      const cols = [
        { x: 14, dateLabel: leftDate, photo: pair.leftPhoto },
        { x: 108, dateLabel: rightDate, photo: pair.rightPhoto },
      ];
      cols.forEach((c) => {
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.roundedRect(c.x, y, cellW, rowH, 2, 2, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        doc.text(c.dateLabel, c.x + cellW / 2, y + 5, { align: 'center' });

        if (c.photo) {
          drawContainedImageInPdf(doc, c.photo, c.x + 2, y + 7, cellW - 4, rowH - 9);
        } else {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8);
          doc.setTextColor(148, 163, 184);
          doc.text('Sem foto', c.x + cellW / 2, y + rowH / 2, { align: 'center' });
        }
      });

      y += rowH + 6;
    }
  }

  doc.save(
    `comparativo_${sanitizeFilename(student.name)}_${left.assessment_date}_vs_${right.assessment_date}.pdf`
  );
}

/**
 * Exporta apenas as fotos de uma avaliação em uma única imagem JPG (montagem 2x2).
 */
export async function exportAssessmentPhotosMontageJpg(
  student: Student,
  assessment: PhysicalAssessment
): Promise<void> {
  const loaded = await Promise.all(
    ASSESSMENT_PHOTO_SLOTS.map(async (slot) => ({
      slot,
      photo: await loadPhotoForExport(assessment[slot.key]),
    }))
  );
  const valid = loaded.filter(
    (item): item is { slot: (typeof ASSESSMENT_PHOTO_SLOTS)[number]; photo: LoadedPhoto } =>
      item.photo !== null
  );
  if (valid.length === 0) return;

  const cols = valid.length === 1 ? 1 : 2;
  const rows = Math.ceil(valid.length / cols);
  const cellW = 540;
  const cellH = 640;
  const gap = 24;
  const padX = 32;
  const headerH = 92;
  const footerH = 38;

  const canvasW = padX * 2 + cols * cellW + (cols - 1) * gap;
  const canvasH = headerH + rows * cellH + (rows - 1) * gap + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvasW, canvasH);

  ctx.fillStyle = '#10b981';
  ctx.fillRect(0, 0, canvasW, 8);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 26px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(`Avaliação Física — Fotos (${formatAssessmentDate(assessment.assessment_date)})`, padX, 46);

  ctx.fillStyle = '#64748b';
  ctx.font = '18px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(`Aluno: ${student.name}`, padX, 74);

  valid.forEach((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = padX + col * (cellW + gap);
    const y = headerH + row * (cellH + gap);

    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(x, y, cellW, cellH);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, cellW, cellH);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 18px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillText(item.slot.label, x + 16, y + 28);

    drawContainedImageOnCanvas(ctx, item.photo.img, x + 10, y + 40, cellW - 20, cellH - 50);
  });

  ctx.fillStyle = '#94a3b8';
  ctx.font = '14px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(
    `ViraFit • Exportado em ${new Date().toLocaleDateString('pt-BR')}`,
    padX,
    canvasH - 14
  );

  const jpgUrl = canvas.toDataURL('image/jpeg', 0.92);
  const a = document.createElement('a');
  a.href = jpgUrl;
  a.download = `fotos_${sanitizeFilename(student.name)}_${assessment.assessment_date}.jpg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/**
 * Exporta apenas a comparação fotográfica entre duas avaliações em uma única imagem JPG.
 */
export async function exportPhotoComparisonMontageJpg(
  student: Student,
  left: PhysicalAssessment,
  right: PhysicalAssessment
): Promise<void> {
  const pairs = await Promise.all(
    ASSESSMENT_PHOTO_SLOTS.map(async (slot) => ({
      slot,
      leftPhoto: await loadPhotoForExport(left[slot.key]),
      rightPhoto: await loadPhotoForExport(right[slot.key]),
    }))
  );
  const validPairs = pairs.filter((p) => p.leftPhoto || p.rightPhoto);
  if (validPairs.length === 0) return;

  const leftDate = formatAssessmentDate(left.assessment_date);
  const rightDate = formatAssessmentDate(right.assessment_date);

  const cellW = 500;
  const cellH = 560;
  const colGap = 20;
  const rowGap = 28;
  const padX = 32;
  const headerH = 98;
  const rowTitleH = 32;
  const footerH = 38;

  const canvasW = padX * 2 + cellW * 2 + colGap;
  const canvasH =
    headerH + validPairs.length * (rowTitleH + cellH) + (validPairs.length - 1) * rowGap + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvasW, canvasH);

  ctx.fillStyle = '#10b981';
  ctx.fillRect(0, 0, canvasW, 8);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 26px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(`Comparação Fotográfica — ${leftDate} X ${rightDate}`, padX, 46);

  ctx.fillStyle = '#64748b';
  ctx.font = '18px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(`Aluno: ${student.name}`, padX, 74);

  validPairs.forEach((pair, rIdx) => {
    const baseY = headerH + rIdx * (rowTitleH + cellH + rowGap);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 20px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillText(pair.slot.label, padX, baseY + 22);

    const cardY = baseY + rowTitleH;
    const cols = [
      { x: padX, dateLabel: leftDate, photo: pair.leftPhoto },
      { x: padX + cellW + colGap, dateLabel: rightDate, photo: pair.rightPhoto },
    ];

    cols.forEach((c) => {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(c.x, cardY, cellW, cellH);
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 2;
      ctx.strokeRect(c.x, cardY, cellW, cellH);

      ctx.fillStyle = '#475569';
      ctx.font = 'bold 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillText(c.dateLabel, c.x + 16, cardY + 26);

      if (c.photo) {
        drawContainedImageOnCanvas(ctx, c.photo.img, c.x + 10, cardY + 38, cellW - 20, cellH - 48);
      } else {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        ctx.fillText('Sem foto registrada', c.x + cellW / 2 - 75, cardY + cellH / 2);
      }
    });
  });

  ctx.fillStyle = '#94a3b8';
  ctx.font = '14px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(
    `ViraFit • Exportado em ${new Date().toLocaleDateString('pt-BR')}`,
    padX,
    canvasH - 14
  );

  const jpgUrl = canvas.toDataURL('image/jpeg', 0.92);
  const a = document.createElement('a');
  a.href = jpgUrl;
  a.download = `comparativo_fotos_${sanitizeFilename(student.name)}_${left.assessment_date}_vs_${right.assessment_date}.jpg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/**
 * Exporta um gráfico SVG para arquivo PNG com fundo branco, título e subtítulo.
 */
export async function exportSvgChartToPng(
  svgElement: SVGSVGElement,
  options: { title: string; subtitle?: string; filename: string }
): Promise<void> {
  const clone = svgElement.cloneNode(true) as SVGSVGElement;

  // Garantir dimensões explícitas a partir do viewBox
  const vb = svgElement.viewBox.baseVal;
  const svgW = vb && vb.width ? vb.width : svgElement.clientWidth || 640;
  const svgH = vb && vb.height ? vb.height : svgElement.clientHeight || 220;
  clone.setAttribute('width', String(svgW));
  clone.setAttribute('height', String(svgH));
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

  // Normalizar cores de classes Tailwind para estilos inline (garante leitura em fundo branco)
  clone.querySelectorAll('text').forEach((el) => {
    const cls = el.getAttribute('class') || '';
    if (cls.includes('fill-slate-400')) el.setAttribute('fill', '#64748b');
    else if (cls.includes('fill-slate-700') || cls.includes('fill-slate-800')) {
      el.setAttribute('fill', '#0f172a');
    } else if (!el.getAttribute('fill')) {
      el.setAttribute('fill', '#334155');
    }
    el.setAttribute('font-family', 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif');
  });

  clone.querySelectorAll('line').forEach((el) => {
    const cls = el.getAttribute('class') || '';
    if (cls.includes('text-slate-200')) {
      el.setAttribute('stroke', '#e2e8f0');
    }
  });

  clone.querySelectorAll('circle').forEach((el) => {
    const cls = el.getAttribute('class') || '';
    if (cls.includes('stroke-white')) {
      el.setAttribute('stroke', '#ffffff');
    }
  });

  const serializer = new XMLSerializer();
  const svgStr = serializer.serializeToString(clone);
  const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = url;
    });

    const scale = 2; // Alta resolução
    const padX = 28;
    const headerH = options.subtitle ? 64 : 46;
    const footerH = 24;
    const canvasW = svgW + padX * 2;
    const canvasH = svgH + headerH + footerH;

    const canvas = document.createElement('canvas');
    canvas.width = canvasW * scale;
    canvas.height = canvasH * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(scale, scale);

    // Fundo branco
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasW, canvasH);

    // Faixa superior discreta
    ctx.fillStyle = '#10b981';
    ctx.fillRect(0, 0, canvasW, 5);

    // Título
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillText(options.title, padX, 30);

    if (options.subtitle) {
      ctx.fillStyle = '#64748b';
      ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillText(options.subtitle, padX, 49);
    }

    // Desenhar SVG
    ctx.drawImage(img, padX, headerH, svgW, svgH);

    // Rodapé
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillText(
      `ViraFit • Exportado em ${new Date().toLocaleDateString('pt-BR')}`,
      padX,
      canvasH - 9
    );

    const pngUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = pngUrl;
    a.download = `${sanitizeFilename(options.filename)}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    URL.revokeObjectURL(url);
  }
}
