import { Type } from '@google/genai';
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import PptxGenJS from 'pptxgenjs';
import * as XLSX from 'xlsx';
import { generateStructuredJson } from './geminiClient.ts';

export type OfficeFormat = 'docx' | 'xlsx' | 'pptx' | 'pdf' | 'csv' | 'md';

export type OfficeConversionTarget =
  | 'merge_pdf'
  | 'to_pdf'
  | 'to_docx'
  | 'to_xlsx'
  | 'to_pptx';

export interface StructuredSection {
  heading: string;
  paragraphs: string[];
  bullets?: string[];
  table?: {
    headers: string[];
    rows: string[][];
  };
}

export interface StructuredSheet {
  name: string;
  columns: string[];
  rows: string[][];
}

export interface StructuredSlide {
  title: string;
  bullets: string[];
  notes?: string;
}

export interface OfficeDocumentPlan {
  title: string;
  subtitle?: string;
  sections: StructuredSection[];
  sheets?: StructuredSheet[];
  slides?: StructuredSlide[];
}

export interface GeneratedOfficeArtifact {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  base64Data: string;
  plan?: OfficeDocumentPlan;
  summary?: string;
  usedAi?: boolean;
}

const FORMAT_MIME: Record<OfficeFormat, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
  csv: 'text/csv;charset=utf-8',
  md: 'text/markdown;charset=utf-8',
};

function sanitizeBaseFilename(raw: string, fallback = 'document'): string {
  const cleaned = raw
    .trim()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9-_ ]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

// Standard PDF Helvetica supports WinAnsi (0x20-0xFF). Sanitize unsupported characters cleanly
// so PDF generation never throws on exotic Unicode symbols or emojis.
function toWinAnsiSafe(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/\u2026/g, '...')
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '?');
}

function wrapTextLines(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const safe = toWinAnsiSafe(text);
  const paragraphs = safe.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (font.widthOfTextAtSize(word, size) > maxWidth) {
          let chunk = '';
          for (const ch of word) {
            if (font.widthOfTextAtSize(chunk + ch, size) <= maxWidth) {
              chunk += ch;
            } else {
              if (chunk) lines.push(chunk);
              chunk = ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

export async function generateAiOfficePlan(input: {
  format: OfficeFormat;
  prompt: string;
  title?: string;
  language?: 'en' | 'fa';
}): Promise<{ plan: OfficeDocumentPlan; model: string }> {
  const formatHint: Record<OfficeFormat, string> = {
    docx: 'a crisp Word document with title, subtitle, 3-5 clear sections, bullet points, and a concise summary table',
    xlsx: 'a structured Excel workbook with 1-2 named sheets, clear column headers, and 6-12 realistic rows',
    pptx: 'a crisp PowerPoint deck with 4-6 structured slides, each with a concise title, 3-5 bullet points, and brief speaker notes',
    pdf: 'a clean formatted PDF report with title, subtitle, 3-5 structured sections, bullet points, and a summary table',
    csv: 'a clean structured spreadsheet table with clear columns and 6-15 rows',
    md: 'a well-structured Markdown report with 3-5 headings, bullets, and a summary table',
  };

  const langNote =
    input.language === 'fa' && (input.format === 'docx' || input.format === 'xlsx' || input.format === 'pptx' || input.format === 'md' || input.format === 'csv')
      ? 'Match the language of the user prompt (Persian or English).'
      : input.format === 'pdf'
        ? 'Write clear, professional English content (since built-in PDF rendering uses Latin typography).'
        : 'Match the language of the user prompt.';

  const sectionSchema = {
    type: Type.ARRAY,
    items: {
      type: Type.OBJECT,
      properties: {
        heading: { type: Type.STRING },
        paragraphs: { type: Type.ARRAY, items: { type: Type.STRING } },
        bullets: { type: Type.ARRAY, items: { type: Type.STRING } },
        table: {
          type: Type.OBJECT,
          properties: {
            headers: { type: Type.ARRAY, items: { type: Type.STRING } },
            rows: {
              type: Type.ARRAY,
              items: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
          },
          required: ['headers', 'rows'],
        },
      },
      required: ['heading', 'paragraphs'],
    },
  };

  const sheetsSchema = {
    type: Type.ARRAY,
    items: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        columns: { type: Type.ARRAY, items: { type: Type.STRING } },
        rows: {
          type: Type.ARRAY,
          items: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
      },
      required: ['name', 'columns', 'rows'],
    },
  };

  const slidesSchema = {
    type: Type.ARRAY,
    items: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        bullets: { type: Type.ARRAY, items: { type: Type.STRING } },
        notes: { type: Type.STRING },
      },
      required: ['title', 'bullets'],
    },
  };

  const isSpreadsheet = input.format === 'xlsx' || input.format === 'csv';
  const isPresentation = input.format === 'pptx';

  const properties: Record<string, unknown> = {
    title: { type: Type.STRING },
    subtitle: { type: Type.STRING },
    sections: sectionSchema,
    ...(isSpreadsheet ? { sheets: sheetsSchema } : {}),
    ...(isPresentation ? { slides: slidesSchema } : {}),
  };

  const requiredFields = isSpreadsheet
    ? ['title', 'sections', 'sheets']
    : isPresentation
      ? ['title', 'sections', 'slides']
      : ['title', 'sections'];

  const { data, model } = await generateStructuredJson<OfficeDocumentPlan>({
    systemInstruction: `You are an executive document designer building ${formatHint[input.format]}.
${langNote}
Keep text crisp, well-structured, and ready to export immediately. Return ONLY valid JSON conforming to the schema.`,
    userPrompt: `Requested document title: ${input.title?.trim() || '(auto)'}\nFormat: ${input.format}\nTopic / Instructions:\n${input.prompt.trim()}`,
    deadlineMs: 40000,
    responseSchema: {
      type: Type.OBJECT,
      properties: properties as Record<string, never>,
      required: requiredFields,
    },
  });

  const normalized: OfficeDocumentPlan = {
    title: data.title?.trim() || input.title?.trim() || 'Generated Document',
    subtitle: data.subtitle?.trim() || undefined,
    sections: Array.isArray(data.sections) && data.sections.length > 0
      ? data.sections
      : [{ heading: 'Overview', paragraphs: [input.prompt.trim()] }],
    sheets: Array.isArray(data.sheets) ? data.sheets : undefined,
    slides: Array.isArray(data.slides) ? data.slides : undefined,
  };

  return { plan: normalized, model };
}

export function buildManualPlan(input: {
  title: string;
  subtitle?: string;
  content: string;
}): OfficeDocumentPlan {
  const raw = input.content.trim();
  const blocks = raw ? raw.split(/\n{2,}/) : [''];
  const sections: StructuredSection[] = [];
  const rows: string[][] = [];

  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;

    // Detect CSV/pipe lines for spreadsheet friendliness
    const looksTabular =
      lines.length >= 2 &&
      lines.every((l) => l.includes(',') || l.includes('\t') || l.includes('|'));
    if (looksTabular) {
      const sep = lines[0].includes('|') ? '|' : lines[0].includes('\t') ? '\t' : ',';
      const parsed = lines.map((l) =>
        l
          .split(sep)
          .map((c) => c.trim())
          .filter((c, i, arr) => !(sep === '|' && (i === 0 || i === arr.length - 1) && c === ''))
      );
      if (parsed.length >= 2) {
        rows.push(...parsed);
        sections.push({
          heading: 'Data Table',
          paragraphs: [],
          table: { headers: parsed[0], rows: parsed.slice(1) },
        });
        continue;
      }
    }

    const first = lines[0];
    const isHeading = first.startsWith('#') || (lines.length > 1 && first.length < 72);
    const heading = isHeading ? first.replace(/^#+\s*/, '') : `Section ${sections.length + 1}`;
    const bodyLines = isHeading ? lines.slice(1) : lines;
    const bullets = bodyLines
      .filter((l) => /^[-*•]\s+/.test(l))
      .map((l) => l.replace(/^[-*•]\s+/, ''));
    const paragraphs = bodyLines.filter((l) => !/^[-*•]\s+/.test(l));
    sections.push({ heading, paragraphs, bullets });
  }

  if (sections.length === 0) {
    sections.push({ heading: 'Overview', paragraphs: [raw || input.title] });
  }

  const sheets: StructuredSheet[] =
    rows.length >= 2
      ? [{ name: 'Sheet1', columns: rows[0], rows: rows.slice(1) }]
      : [
          {
            name: 'Summary',
            columns: ['Section', 'Details'],
            rows: sections.map((s) => [
              s.heading,
              [...s.paragraphs, ...(s.bullets ?? [])].join(' | ') || '—',
            ]),
          },
        ];

  const slides: StructuredSlide[] = sections.map((s) => ({
    title: s.heading,
    bullets: [
      ...(s.bullets ?? []),
      ...s.paragraphs.slice(0, 4),
    ].slice(0, 6),
  }));

  return {
    title: input.title.trim() || 'Untitled Document',
    subtitle: input.subtitle?.trim() || undefined,
    sections,
    sheets,
    slides,
  };
}

export async function renderDocxBuffer(plan: OfficeDocumentPlan): Promise<Buffer> {
  const children: Array<Paragraph | Table> = [
    new Paragraph({
      text: plan.title,
      heading: HeadingLevel.TITLE,
      spacing: { after: 140 },
    }),
  ];

  if (plan.subtitle) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: plan.subtitle, italics: true, color: '475569' })],
        spacing: { after: 220 },
      })
    );
  }

  for (const section of plan.sections) {
    children.push(
      new Paragraph({
        text: section.heading,
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 220, after: 100 },
      })
    );

    for (const para of section.paragraphs ?? []) {
      if (!para.trim()) continue;
      children.push(
        new Paragraph({
          text: para,
          spacing: { after: 120 },
        })
      );
    }

    for (const bullet of section.bullets ?? []) {
      if (!bullet.trim()) continue;
      children.push(
        new Paragraph({
          text: bullet,
          bullet: { level: 0 },
          spacing: { after: 70 },
        })
      );
    }

    if (section.table && section.table.headers.length > 0) {
      const tableRows: TableRow[] = [
        new TableRow({
          children: section.table.headers.map(
            (h) =>
              new TableCell({
                children: [
                  new Paragraph({
                    children: [new TextRun({ text: String(h), bold: true })],
                  }),
                ],
              })
          ),
        }),
        ...(section.table.rows ?? []).map(
          (row) =>
            new TableRow({
              children: section.table!.headers.map(
                (_h, idx) =>
                  new TableCell({
                    children: [new Paragraph(String(row[idx] ?? ''))],
                  })
              ),
            })
        ),
      ];
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: tableRows,
        })
      );
      children.push(new Paragraph({ text: '', spacing: { after: 120 } }));
    }
  }

  const doc = new Document({
    sections: [{ children }],
  });
  return Buffer.from(await Packer.toBuffer(doc));
}

export function renderXlsxBuffer(plan: OfficeDocumentPlan): Buffer {
  const wb = XLSX.utils.book_new();
  const sheets =
    plan.sheets && plan.sheets.length > 0
      ? plan.sheets
      : [
          {
            name: 'Overview',
            columns: ['Section', 'Content'],
            rows: plan.sections.map((s) => [
              s.heading,
              [...s.paragraphs, ...(s.bullets ?? [])].join(' · '),
            ]),
          },
        ];

  sheets.forEach((sheet, idx) => {
    const safeName = (sheet.name || `Sheet${idx + 1}`)
      .replace(/[\\/?*[\]:]/g, '')
      .slice(0, 31) || `Sheet${idx + 1}`;
    const aoa: string[][] = [
      sheet.columns.map(String),
      ...sheet.rows.map((r) => sheet.columns.map((_c, ci) => String(r[ci] ?? ''))),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, safeName);
  });

  // Also include any embedded section tables as extra sheets if sheets wasn't provided
  if (!plan.sheets) {
    plan.sections.forEach((sec, idx) => {
      if (sec.table && sec.table.headers.length > 0) {
        const ws = XLSX.utils.aoa_to_sheet([sec.table.headers, ...sec.table.rows]);
        const name = sec.heading.replace(/[\\/?*[\]:]/g, '').slice(0, 28) || `Table${idx + 1}`;
        XLSX.utils.book_append_sheet(wb, ws, name);
      }
    });
  }

  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

export async function renderPptxBuffer(plan: OfficeDocumentPlan): Promise<Buffer> {
  const PptxCtor =
    (PptxGenJS as unknown as { default?: typeof PptxGenJS }).default ?? PptxGenJS;
  const pptx = new PptxCtor();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title = plan.title;

  // Title slide
  const cover = pptx.addSlide();
  cover.background = { color: '0B1B3B' };
  cover.addText(plan.title, {
    x: 0.8,
    y: 2.1,
    w: 11.7,
    h: 1.4,
    fontSize: 34,
    bold: true,
    color: 'FFFFFF',
    fontFace: 'Arial',
  });
  if (plan.subtitle) {
    cover.addText(plan.subtitle, {
      x: 0.8,
      y: 3.6,
      w: 11.7,
      h: 0.9,
      fontSize: 16,
      color: 'CBD5E1',
      fontFace: 'Arial',
    });
  }

  const slides: StructuredSlide[] =
    plan.slides && plan.slides.length > 0
      ? plan.slides
      : plan.sections.map((s) => ({
          title: s.heading,
          bullets: [
            ...(s.bullets ?? []),
            ...s.paragraphs,
          ].slice(0, 7),
        }));

  for (const s of slides) {
    const slide = pptx.addSlide();
    slide.background = { color: 'F8FAFD' };
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 13.33,
      h: 0.9,
      fill: { color: '102A5C' },
    });
    slide.addText(s.title, {
      x: 0.6,
      y: 0.18,
      w: 12.1,
      h: 0.55,
      fontSize: 22,
      bold: true,
      color: 'FFFFFF',
      fontFace: 'Arial',
    });

    const bulletsText = (s.bullets.length > 0 ? s.bullets : ['Key details']).map((b) => ({
      text: String(b),
      options: { bullet: true, breakLine: true, fontSize: 16, color: '0F172A' },
    }));

    slide.addText(bulletsText, {
      x: 0.7,
      y: 1.25,
      w: 11.9,
      h: 5.5,
      valign: 'top',
      paraSpaceAfter: 10,
      fontFace: 'Arial',
    });

    if (s.notes) {
      slide.addNotes(s.notes);
    }
  }

  const out = await pptx.write({ outputType: 'nodebuffer' });
  return Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer);
}

export async function renderPdfBuffer(plan: OfficeDocumentPlan): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const margin = 48;
  const contentWidth = pageWidth - margin * 2;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const ensureSpace = (needed: number) => {
    if (y - needed < margin + 18) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
  };

  // Title banner
  const titleLines = wrapTextLines(plan.title, fontBold, 18, contentWidth);
  for (const line of titleLines) {
    ensureSpace(24);
    page.drawText(line, {
      x: margin,
      y,
      size: 18,
      font: fontBold,
      color: rgb(0.043, 0.106, 0.231),
    });
    y -= 24;
  }

  if (plan.subtitle) {
    const subLines = wrapTextLines(plan.subtitle, fontRegular, 11, contentWidth);
    for (const line of subLines) {
      ensureSpace(16);
      page.drawText(line, {
        x: margin,
        y,
        size: 11,
        font: fontRegular,
        color: rgb(0.28, 0.34, 0.42),
      });
      y -= 15;
    }
  }

  y -= 6;
  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 1,
    color: rgb(0.8, 0.85, 0.92),
  });
  y -= 18;

  for (const sec of plan.sections) {
    const hLines = wrapTextLines(sec.heading, fontBold, 13, contentWidth);
    ensureSpace(hLines.length * 18 + 20);
    for (const line of hLines) {
      page.drawText(line, {
        x: margin,
        y,
        size: 13,
        font: fontBold,
        color: rgb(0.063, 0.165, 0.361),
      });
      y -= 18;
    }
    y -= 2;

    for (const para of sec.paragraphs ?? []) {
      const pLines = wrapTextLines(para, fontRegular, 10.5, contentWidth);
      for (const line of pLines) {
        ensureSpace(15);
        if (line) {
          page.drawText(line, {
            x: margin,
            y,
            size: 10.5,
            font: fontRegular,
            color: rgb(0.09, 0.12, 0.18),
          });
        }
        y -= 14.5;
      }
      y -= 4;
    }

    for (const bullet of sec.bullets ?? []) {
      const bLines = wrapTextLines(`- ${bullet}`, fontRegular, 10.5, contentWidth - 12);
      for (const line of bLines) {
        ensureSpace(14.5);
        page.drawText(line, {
          x: margin + 10,
          y,
          size: 10.5,
          font: fontRegular,
          color: rgb(0.12, 0.16, 0.24),
        });
        y -= 14.5;
      }
    }

    if (sec.table && sec.table.headers.length > 0) {
      y -= 6;
      const cols = sec.table.headers.length;
      const colW = contentWidth / Math.max(1, cols);
      const drawTableRow = (cells: string[], isHeader: boolean) => {
        ensureSpace(20);
        if (isHeader) {
          page.drawRectangle({
            x: margin,
            y: y - 4,
            width: contentWidth,
            height: 18,
            color: rgb(0.92, 0.94, 0.98),
          });
        }
        cells.forEach((cell, idx) => {
          const safeCell = toWinAnsiSafe(String(cell ?? '')).slice(
            0,
            Math.max(8, Math.floor(colW / 5.5))
          );
          page.drawText(safeCell, {
            x: margin + idx * colW + 4,
            y,
            size: 9,
            font: isHeader ? fontBold : fontRegular,
            color: rgb(0.07, 0.11, 0.2),
          });
        });
        y -= 18;
      };
      drawTableRow(sec.table.headers, true);
      for (const row of sec.table.rows ?? []) {
        drawTableRow(
          sec.table.headers.map((_h, i) => String(row[i] ?? '')),
          false
        );
      }
      y -= 6;
    }
    y -= 8;
  }

  // Also render workbook sheets if PDF generated from Excel data without matching sections
  if (plan.sheets && plan.sheets.length > 0 && plan.sections.every((s) => !s.table)) {
    for (const sheet of plan.sheets) {
      ensureSpace(48);
      page.drawText(toWinAnsiSafe(`Sheet: ${sheet.name}`), {
        x: margin,
        y,
        size: 12,
        font: fontBold,
        color: rgb(0.063, 0.165, 0.361),
      });
      y -= 18;
      const cols = sheet.columns.length || 1;
      const colW = contentWidth / cols;
      const drawSheetRow = (cells: string[], isHeader: boolean) => {
        ensureSpace(18);
        if (isHeader) {
          page.drawRectangle({
            x: margin,
            y: y - 4,
            width: contentWidth,
            height: 17,
            color: rgb(0.92, 0.94, 0.98),
          });
        }
        cells.forEach((cell, idx) => {
          const maxChars = Math.max(6, Math.floor(colW / 5.2));
          page.drawText(toWinAnsiSafe(String(cell ?? '')).slice(0, maxChars), {
            x: margin + idx * colW + 4,
            y,
            size: 8.5,
            font: isHeader ? fontBold : fontRegular,
            color: rgb(0.08, 0.12, 0.2),
          });
        });
        y -= 17;
      };
      if (sheet.columns.length > 0) drawSheetRow(sheet.columns, true);
      for (const row of sheet.rows) {
        drawSheetRow(
          sheet.columns.map((_c, idx) => String(row[idx] ?? '')),
          false
        );
      }
      y -= 12;
    }
  }

  return Buffer.from(await pdfDoc.save());
}

function renderCsvBuffer(plan: OfficeDocumentPlan): Buffer {
  const sheet = plan.sheets?.[0];
  const rows: string[][] = sheet
    ? [sheet.columns, ...sheet.rows]
    : [
        ['Section', 'Content'],
        ...plan.sections.map((s) => [
          s.heading,
          [...s.paragraphs, ...(s.bullets ?? [])].join(' | '),
        ]),
      ];
  const escape = (v: string) =>
    /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  const csv = rows.map((r) => r.map((c) => escape(String(c ?? ''))).join(',')).join('\n');
  return Buffer.from(csv, 'utf8');
}

function renderMarkdownBuffer(plan: OfficeDocumentPlan): Buffer {
  const out: string[] = [`# ${plan.title}`, ''];
  if (plan.subtitle) out.push(`*${plan.subtitle}*`, '');
  for (const s of plan.sections) {
    out.push(`## ${s.heading}`, '');
    for (const p of s.paragraphs) out.push(p, '');
    for (const b of s.bullets ?? []) out.push(`- ${b}`);
    if ((s.bullets ?? []).length > 0) out.push('');
    if (s.table && s.table.headers.length > 0) {
      out.push(`| ${s.table.headers.join(' | ')} |`);
      out.push(`| ${s.table.headers.map(() => '---').join(' | ')} |`);
      for (const row of s.table.rows) {
        out.push(`| ${s.table.headers.map((_h, i) => row[i] ?? '').join(' | ')} |`);
      }
      out.push('');
    }
  }
  return Buffer.from(out.join('\n'), 'utf8');
}

export async function generateOfficeFile(input: {
  format: OfficeFormat;
  title?: string;
  subtitle?: string;
  prompt?: string;
  content?: string;
  useAi?: boolean;
  language?: 'en' | 'fa';
}): Promise<GeneratedOfficeArtifact> {
  const useAi = Boolean(input.useAi && input.prompt?.trim());
  let plan: OfficeDocumentPlan;

  if (useAi) {
    const aiRes = await generateAiOfficePlan({
      format: input.format,
      prompt: input.prompt!.trim(),
      title: input.title,
      language: input.language,
    });
    plan = aiRes.plan;
  } else {
    plan = buildManualPlan({
      title: input.title?.trim() || 'Document',
      subtitle: input.subtitle,
      content: input.content?.trim() || input.prompt?.trim() || 'Created with Neuron Mind Office Studio.',
    });
  }

  let buffer: Buffer;
  switch (input.format) {
    case 'docx':
      buffer = await renderDocxBuffer(plan);
      break;
    case 'xlsx':
      buffer = renderXlsxBuffer(plan);
      break;
    case 'pptx':
      buffer = await renderPptxBuffer(plan);
      break;
    case 'pdf':
      buffer = await renderPdfBuffer(plan);
      break;
    case 'csv':
      buffer = renderCsvBuffer(plan);
      break;
    case 'md':
    default:
      buffer = renderMarkdownBuffer(plan);
      break;
  }

  const base = sanitizeBaseFilename(plan.title, 'office_document');
  return {
    filename: `${base}.${input.format}`,
    mimeType: FORMAT_MIME[input.format],
    sizeBytes: buffer.byteLength,
    base64Data: buffer.toString('base64'),
    plan,
    usedAi: useAi,
  };
}

async function extractPdfTextPages(buffer: Buffer): Promise<string[]> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    verbosity: 0,
  });
  const doc = await loadingTask.promise;
  const pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const textContent = await page.getTextContent();
    let lastY: number | null = null;
    let line = '';
    const pageLines: string[] = [];
    for (const item of textContent.items) {
      if (!('str' in item)) continue;
      const y = Array.isArray(item.transform) ? Number(item.transform[5]) : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 3) {
        if (line.trim()) pageLines.push(line.trim());
        line = '';
      }
      line += item.str;
      if ('hasEOL' in item && item.hasEOL) {
        if (line.trim()) pageLines.push(line.trim());
        line = '';
      } else {
        line += ' ';
      }
      if (y !== null) lastY = y;
    }
    if (line.trim()) pageLines.push(line.trim());
    pages.push(pageLines.join('\n'));
  }
  await (doc as unknown as { destroy?: () => Promise<void> }).destroy?.();
  return pages;
}

async function extractPptxSlides(buffer: Buffer): Promise<Array<{ title: string; lines: string[] }>> {
  const zip = await JSZip.loadAsync(buffer);
  const slidePaths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)/i)?.[1] ?? 0);
      const nb = Number(b.match(/slide(\d+)/i)?.[1] ?? 0);
      return na - nb;
    });

  const slides: Array<{ title: string; lines: string[] }> = [];
  for (let i = 0; i < slidePaths.length; i += 1) {
    const xml = await zip.files[slidePaths[i]].async('text');
    const texts: string[] = [];
    for (const match of xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)) {
      const val = match[1]
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .trim();
      if (val) texts.push(val);
    }
    slides.push({
      title: texts[0] || `Slide ${i + 1}`,
      lines: texts.slice(1),
    });
  }
  return slides;
}

interface ParsedInputDoc {
  name: string;
  ext: string;
  buffer: Buffer;
  sections: StructuredSection[];
  sheets: StructuredSheet[];
  slides: StructuredSlide[];
}

async function parseUploadedFile(file: {
  name: string;
  buffer: Buffer;
}): Promise<ParsedInputDoc> {
  const ext = path.extname(file.name).toLowerCase();
  const baseName = sanitizeBaseFilename(file.name, 'file');

  if (ext === '.pdf') {
    const pages = await extractPdfTextPages(file.buffer);
    const sections: StructuredSection[] = pages.map((text, idx) => ({
      heading: `${baseName} — Page ${idx + 1}`,
      paragraphs: text.split(/\r?\n/).filter(Boolean),
    }));
    const allRows = pages
      .flatMap((p) => p.split(/\r?\n/))
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        if (l.includes('\t')) return l.split('\t').map((c) => c.trim());
        if (l.includes(',') && l.split(',').length >= 2) return l.split(',').map((c) => c.trim());
        if (/\s{2,}/.test(l)) return l.split(/\s{2,}/).map((c) => c.trim());
        return [l];
      });
    const maxCols = Math.max(1, ...allRows.map((r) => r.length));
    const columns =
      allRows.length > 0 && maxCols > 1
        ? allRows[0].concat(Array(Math.max(0, maxCols - allRows[0].length)).fill(''))
        : ['Line'];
    const dataRows = allRows.length > 0 && maxCols > 1 ? allRows.slice(1) : allRows;

    return {
      name: file.name,
      ext,
      buffer: file.buffer,
      sections:
        sections.length > 0
          ? sections
          : [{ heading: baseName, paragraphs: ['(No selectable text found in PDF)'] }],
      sheets: [{ name: baseName.slice(0, 31), columns, rows: dataRows }],
      slides: pages.map((text, idx) => ({
        title: `${baseName} (Page ${idx + 1})`,
        bullets: text.split(/\r?\n/).filter(Boolean).slice(0, 6),
      })),
    };
  }

  if (ext === '.docx') {
    const extracted = await mammoth.extractRawText({ buffer: file.buffer });
    const lines = extracted.value
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const sections: StructuredSection[] = [
      {
        heading: baseName,
        paragraphs: lines.length > 0 ? lines : ['(Empty Word document)'],
      },
    ];
    return {
      name: file.name,
      ext,
      buffer: file.buffer,
      sections,
      sheets: [
        {
          name: baseName.slice(0, 31),
          columns: ['Paragraph'],
          rows: lines.map((l) => [l]),
        },
      ],
      slides: [
        {
          title: baseName,
          bullets: lines.slice(0, 7),
        },
      ],
    };
  }

  if (ext === '.xlsx' || ext === '.xls' || ext === '.csv') {
    const wb = XLSX.read(file.buffer, { type: 'buffer' });
    const sheets: StructuredSheet[] = [];
    const sections: StructuredSection[] = [];
    const slides: StructuredSlide[] = [];

    for (const sheetName of wb.SheetNames) {
      const ws = wb.Sheets[sheetName];
      const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1 });
      const strRows = aoa
        .map((row) => (Array.isArray(row) ? row.map((c) => String(c ?? '')) : []))
        .filter((row) => row.some((c) => c.trim().length > 0));
      const columns = strRows[0] ?? ['Column 1'];
      const rows = strRows.slice(1);
      sheets.push({ name: sheetName, columns, rows });
      sections.push({
        heading: `${baseName} — ${sheetName}`,
        paragraphs: [],
        table: { headers: columns, rows },
      });
      slides.push({
        title: `${baseName}: ${sheetName}`,
        bullets: [
          `Columns: ${columns.join(', ')}`,
          ...rows.slice(0, 5).map((r) => r.join(' · ')),
        ],
      });
    }

    return {
      name: file.name,
      ext,
      buffer: file.buffer,
      sections,
      sheets,
      slides,
    };
  }

  if (ext === '.pptx') {
    const parsedSlides = await extractPptxSlides(file.buffer);
    return {
      name: file.name,
      ext,
      buffer: file.buffer,
      sections: parsedSlides.map((s) => ({
        heading: s.title,
        paragraphs: [],
        bullets: s.lines,
      })),
      sheets: [
        {
          name: baseName.slice(0, 31),
          columns: ['Slide', 'Content'],
          rows: parsedSlides.map((s) => [s.title, s.lines.join(' · ')]),
        },
      ],
      slides: parsedSlides.map((s) => ({ title: s.title, bullets: s.lines })),
    };
  }

  // Plain text / markdown / JSON / HTML fallback
  const text = file.buffer.toString('utf8');
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return {
    name: file.name,
    ext,
    buffer: file.buffer,
    sections: [{ heading: baseName, paragraphs: lines }],
    sheets: [{ name: baseName.slice(0, 31), columns: ['Line'], rows: lines.map((l) => [l]) }],
    slides: [{ title: baseName, bullets: lines.slice(0, 6) }],
  };
}

export async function convertAndMergeOfficeFiles(input: {
  files: Array<{ name: string; base64Data: string }>;
  operation: OfficeConversionTarget;
  title?: string;
}): Promise<GeneratedOfficeArtifact> {
  if (!input.files || input.files.length === 0) {
    throw new Error('Select at least one file to convert or merge.');
  }

  const cleanTitle = input.title?.trim() || (input.files.length === 1 ? sanitizeBaseFilename(input.files[0].name, 'converted') : 'Merged_Document');

  // If outputting PDF (PDF+PDF merge, Word->PDF, Excel->PDF, PPTX->PDF, Images->PDF)
  if (input.operation === 'merge_pdf' || input.operation === 'to_pdf') {
    const mergedPdf = await PDFDocument.create();

    for (const rawFile of input.files) {
      const buffer = Buffer.from(rawFile.base64Data, 'base64');
      const ext = path.extname(rawFile.name).toLowerCase();

      if (ext === '.pdf') {
        const srcPdf = await PDFDocument.load(buffer, { ignoreEncryption: true });
        const copied = await mergedPdf.copyPages(srcPdf, srcPdf.getPageIndices());
        copied.forEach((p) => mergedPdf.addPage(p));
      } else if (ext === '.png' || ext === '.jpg' || ext === '.jpeg') {
        const image =
          ext === '.png' ? await mergedPdf.embedPng(buffer) : await mergedPdf.embedJpg(buffer);
        const page = mergedPdf.addPage([595.28, 841.89]);
        const scale = Math.min(515 / image.width, 760 / image.height, 1);
        const w = image.width * scale;
        const h = image.height * scale;
        page.drawImage(image, {
          x: (595.28 - w) / 2,
          y: (841.89 - h) / 2,
          width: w,
          height: h,
        });
      } else {
        const parsed = await parseUploadedFile({ name: rawFile.name, buffer });
        const partPdfBuf = await renderPdfBuffer({
          title: sanitizeBaseFilename(rawFile.name, 'Document'),
          sections: parsed.sections,
          sheets: parsed.sheets,
        });
        const partPdf = await PDFDocument.load(partPdfBuf);
        const copied = await mergedPdf.copyPages(partPdf, partPdf.getPageIndices());
        copied.forEach((p) => mergedPdf.addPage(p));
      }
    }

    const outBuf = Buffer.from(await mergedPdf.save());
    const outName = `${sanitizeBaseFilename(cleanTitle, 'merged')}.pdf`;
    return {
      filename: outName,
      mimeType: FORMAT_MIME.pdf,
      sizeBytes: outBuf.byteLength,
      base64Data: outBuf.toString('base64'),
      summary: `Created ${outName} from ${input.files.length} input file(s) (${mergedPdf.getPageCount()} pages).`,
    };
  }

  // Parse all uploaded files for DOCX / XLSX / PPTX targets
  const parsedDocs: ParsedInputDoc[] = [];
  for (const f of input.files) {
    const buffer = Buffer.from(f.base64Data, 'base64');
    parsedDocs.push(await parseUploadedFile({ name: f.name, buffer }));
  }

  if (input.operation === 'to_docx') {
    const combinedPlan: OfficeDocumentPlan = {
      title: cleanTitle,
      subtitle: `Converted & merged from ${parsedDocs.length} file(s)`,
      sections: parsedDocs.flatMap((d) => d.sections),
    };
    const outBuf = await renderDocxBuffer(combinedPlan);
    const outName = `${sanitizeBaseFilename(cleanTitle, 'converted')}.docx`;
    return {
      filename: outName,
      mimeType: FORMAT_MIME.docx,
      sizeBytes: outBuf.byteLength,
      base64Data: outBuf.toString('base64'),
      summary: `Converted ${parsedDocs.length} file(s) into Word document ${outName}.`,
    };
  }

  if (input.operation === 'to_xlsx') {
    const allSheets: StructuredSheet[] = [];
    const usedNames = new Set<string>();
    for (const d of parsedDocs) {
      for (const s of d.sheets) {
        let name = s.name.replace(/[\\/?*[\]:]/g, '').slice(0, 28) || 'Sheet';
        let n = 2;
        while (usedNames.has(name)) {
          name = `${name.slice(0, 24)}_${n}`;
          n += 1;
        }
        usedNames.add(name);
        allSheets.push({ ...s, name });
      }
    }
    const outBuf = renderXlsxBuffer({
      title: cleanTitle,
      sections: parsedDocs.flatMap((d) => d.sections),
      sheets: allSheets,
    });
    const outName = `${sanitizeBaseFilename(cleanTitle, 'workbook')}.xlsx`;
    return {
      filename: outName,
      mimeType: FORMAT_MIME.xlsx,
      sizeBytes: outBuf.byteLength,
      base64Data: outBuf.toString('base64'),
      summary: `Converted ${parsedDocs.length} file(s) into Excel workbook ${outName} (${allSheets.length} sheet(s)).`,
    };
  }

  // to_pptx
  const outBuf = await renderPptxBuffer({
    title: cleanTitle,
    subtitle: `Generated from ${parsedDocs.length} file(s)`,
    sections: parsedDocs.flatMap((d) => d.sections),
    slides: parsedDocs.flatMap((d) => d.slides),
  });
  const outName = `${sanitizeBaseFilename(cleanTitle, 'presentation')}.pptx`;
  return {
    filename: outName,
    mimeType: FORMAT_MIME.pptx,
    sizeBytes: outBuf.byteLength,
    base64Data: outBuf.toString('base64'),
    summary: `Converted ${parsedDocs.length} file(s) into PowerPoint ${outName}.`,
  };
}
