import { findTrimDefinition } from './kdpSpecs.ts';
import type { IllustrationPlacementMode } from './illustrationSchemas.ts';

export type ImageQcSeverity = 'pass' | 'warning' | 'error';

export interface ImageQcFinding {
  id: string;
  severity: ImageQcSeverity;
  kind: 'automated_technical' | 'human_review';
  category:
    | 'format'
    | 'dimensions'
    | 'resolution'
    | 'integrity'
    | 'aspect_ratio'
    | 'duplicate'
    | 'print_compatibility'
    | 'consistency'
    | 'text_artifacts'
    | 'licensing';
  label: string;
  message: string;
}

export interface ImageValidationReport {
  status: ImageQcSeverity;
  errorCount: number;
  warningCount: number;
  passedCount: number;
  estimatedPrintDpi: number | null;
  findings: ImageQcFinding[];
  licensingDisclaimer: string;
  consistencyDisclaimer: string;
  checkedAt: string;
}

export interface ImageQcInput {
  mimeType: string;
  widthPx: number | null;
  heightPx: number | null;
  fileSizeBytes: number;
  sha256Hash?: string | null;
  existingHashesInBook?: string[];
  placementMode: IllustrationPlacementMode;
  trimSize: string;
  interiorType: string;
  hasCharacterRef?: boolean;
  hasStyleProfile?: boolean;
  isAiGenerated: boolean;
  maxUploadBytes?: number;
}

const SUPPORTED_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

/**
 * Computes automated technical checks for print-ready KDP illustrations and
 * clearly separates them from subjective human-review items.
 * Never claims automated checks guarantee originality, copyright, or legal clearance.
 */
export function validateIllustrationAsset(input: ImageQcInput): ImageValidationReport {
  const findings: ImageQcFinding[] = [];
  const maxBytes = input.maxUploadBytes ?? 15 * 1024 * 1024;

  // 1. File integrity & format
  if (!input.fileSizeBytes || input.fileSizeBytes <= 0) {
    findings.push({
      id: 'empty_file',
      severity: 'error',
      kind: 'automated_technical',
      category: 'integrity',
      label: 'Empty or missing image file',
      message: 'Image payload has zero bytes and cannot be placed in a book.',
    });
  } else if (input.fileSizeBytes > maxBytes) {
    findings.push({
      id: 'file_too_large',
      severity: 'error',
      kind: 'automated_technical',
      category: 'integrity',
      label: 'File size exceeds storage limit',
      message: `${(input.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MB limit.`,
    });
  } else {
    findings.push({
      id: 'file_size_ok',
      severity: 'pass',
      kind: 'automated_technical',
      category: 'integrity',
      label: 'File integrity & size OK',
      message: `${(input.fileSizeBytes / 1024).toFixed(0)} KB is within the storage limit.`,
    });
  }

  if (!SUPPORTED_MIMES.has(input.mimeType)) {
    findings.push({
      id: 'unsupported_format',
      severity: 'error',
      kind: 'automated_technical',
      category: 'format',
      label: 'Unsupported image format',
      message: `Format "${input.mimeType}" is unsupported. Use PNG, JPEG, or WebP.`,
    });
  } else {
    findings.push({
      id: 'format_ok',
      severity: 'pass',
      kind: 'automated_technical',
      category: 'format',
      label: 'Supported print format',
      message: `Format ${input.mimeType} is accepted by private Storage and PDF assembly.`,
    });
  }

  // 2. Pixel dimensions & estimated print DPI at target placement size
  let estimatedPrintDpi: number | null = null;
  if (!input.widthPx || !input.heightPx || input.widthPx <= 0 || input.heightPx <= 0) {
    findings.push({
      id: 'missing_dimensions',
      severity: 'error',
      kind: 'automated_technical',
      category: 'dimensions',
      label: 'Invalid pixel dimensions',
      message: 'Could not read positive width and height from this image file.',
    });
  } else {
    const trim = findTrimDefinition(input.trimSize);
    const pageW = trim?.widthIn ?? 8.5;
    const pageH = trim?.heightIn ?? 11;
    let targetWIn = pageW - 1.25;
    let targetHIn = (pageH - 1.25) * 0.46;

    if (input.placementMode === 'full_page' || input.placementMode === 'background') {
      targetWIn = pageW;
      targetHIn = pageH;
    } else if (input.placementMode === 'character_spot') {
      targetWIn = Math.min(3.2, pageW * 0.4);
      targetHIn = Math.min(3.2, pageH * 0.35);
    } else if (input.placementMode === 'decorative') {
      targetWIn = 1.6;
      targetHIn = 1.6;
    }

    const dpiX = input.widthPx / Math.max(0.5, targetWIn);
    const dpiY = input.heightPx / Math.max(0.5, targetHIn);
    estimatedPrintDpi = Math.round(Math.min(dpiX, dpiY));

    if (estimatedPrintDpi < 150) {
      findings.push({
        id: 'resolution_low',
        severity: 'warning',
        kind: 'automated_technical',
        category: 'resolution',
        label: 'Low estimated print resolution',
        message: `${input.widthPx}×${input.heightPx} px is ~${estimatedPrintDpi} DPI for "${input.placementMode.replace(/_/g, ' ')}". KDP recommends 300 DPI for crisp print quality.`,
      });
    } else if (estimatedPrintDpi < 300) {
      findings.push({
        id: 'resolution_below_300',
        severity: 'warning',
        kind: 'automated_technical',
        category: 'resolution',
        label: 'Below 300 DPI KDP target',
        message: `${input.widthPx}×${input.heightPx} px is ~${estimatedPrintDpi} DPI at target placement. Consider regenerating or uploading a higher-resolution asset.`,
      });
    } else {
      findings.push({
        id: 'resolution_ok',
        severity: 'pass',
        kind: 'automated_technical',
        category: 'resolution',
        label: 'Print resolution meets 300 DPI target',
        message: `${input.widthPx}×${input.heightPx} px (~${estimatedPrintDpi} DPI) is crisp for "${input.placementMode.replace(/_/g, ' ')}".`,
      });
    }

    // 3. Aspect ratio check vs placement
    const aspect = input.widthPx / input.heightPx;
    const pageAspect = pageW / pageH;
    if (
      (input.placementMode === 'full_page' || input.placementMode === 'background') &&
      Math.abs(aspect - pageAspect) > 0.35
    ) {
      findings.push({
        id: 'aspect_ratio_mismatch',
        severity: 'warning',
        kind: 'automated_technical',
        category: 'aspect_ratio',
        label: 'Aspect ratio differs from page trim',
        message: `Image ratio (${aspect.toFixed(2)}) differs notably from ${input.trimSize} (${pageAspect.toFixed(2)}). Cropping may occur in Page Designer.`,
      });
    }
  }

  // 4. Duplicate check via SHA-256
  if (
    input.sha256Hash &&
    input.existingHashesInBook &&
    input.existingHashesInBook.includes(input.sha256Hash)
  ) {
    findings.push({
      id: 'duplicate_asset',
      severity: 'warning',
      kind: 'automated_technical',
      category: 'duplicate',
      label: 'Identical image already exists in this book',
      message: 'SHA-256 digest matches another asset in this book. Verify this is intentional reuse.',
    });
  }

  // 5. Black-and-white interior compatibility warning
  if (input.interiorType === 'black_and_white') {
    findings.push({
      id: 'bw_interior_check',
      severity: 'warning',
      kind: 'human_review',
      category: 'print_compatibility',
      label: 'Black & White interior print review',
      message:
        'This book is set to Black & White interior. Visually confirm strong grayscale contrast and clear linework without relying on color.',
    });
  }

  // 6. Subjective human review items
  if (input.hasCharacterRef) {
    findings.push({
      id: 'character_consistency_review',
      severity: 'warning',
      kind: 'human_review',
      category: 'consistency',
      label: 'Human review: Character consistency',
      message:
        'Image models can vary between generations. Compare this image side-by-side with the approved character reference before approving.',
    });
  }

  if (input.hasStyleProfile) {
    findings.push({
      id: 'style_consistency_review',
      severity: 'warning',
      kind: 'human_review',
      category: 'consistency',
      label: 'Human review: Style consistency',
      message: 'Confirm line weight, texture, and palette match your book’s style profile.',
    });
  }

  if (input.isAiGenerated) {
    findings.push({
      id: 'text_artifact_review',
      severity: 'warning',
      kind: 'human_review',
      category: 'text_artifacts',
      label: 'Human review: Unwanted text or artifacts',
      message: 'Inspect the artwork for garbled text, extra fingers, or stray AI artifacts.',
    });
  }

  const licensingDisclaimer =
    'Automated checks cannot guarantee copyright originality, commercial licensing, or legal clearance. Verify your image provider’s commercial-use terms and KDP AI-content disclosure rules before publishing.';
  const consistencyDisclaimer =
    'AI image models cannot guarantee identical character likeness across generations; human side-by-side inspection is always required.';

  findings.push({
    id: 'licensing_verification',
    severity: 'warning',
    kind: 'human_review',
    category: 'licensing',
    label: 'Human verification: Licensing & KDP disclosure',
    message: licensingDisclaimer,
  });

  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const passedCount = findings.filter((f) => f.severity === 'pass').length;
  const status: ImageQcSeverity =
    errorCount > 0 ? 'error' : warningCount > 0 ? 'warning' : 'pass';

  return {
    status,
    errorCount,
    warningCount,
    passedCount,
    estimatedPrintDpi,
    findings,
    licensingDisclaimer,
    consistencyDisclaimer,
    checkedAt: new Date().toISOString(),
  };
}
