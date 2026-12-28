import { z } from 'zod';
import { findTrimDefinition } from './kdpSpecs.ts';

export const illustrationAssetKindEnum = z.enum([
  'page_illustration',
  'character_reference',
  'scene',
  'background',
  'decorative',
]);

export const illustrationPlacementModeEnum = z.enum([
  'full_page',
  'half_page',
  'decorative',
  'background',
  'character_spot',
]);

export const illustrationActionEnum = z.enum([
  'upload',
  'generate',
  'regenerate',
  'alternative',
  'change_style',
  'change_background',
  'change_composition',
  'change_pose',
  'adjust_colors',
  'simplify_details',
  'restore',
]);

export const illustrationGenerateActionEnum = z.enum([
  'generate',
  'regenerate',
  'alternative',
  'change_style',
  'change_background',
  'change_composition',
  'change_pose',
  'adjust_colors',
  'simplify_details',
]);

export const illustrationAspectRatioEnum = z.enum([
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '21:9',
]);

export const illustrationSizeEnum = z.enum(['1K', '2K', '4K']);

export const illustrationComplexityEnum = z.enum(['simple', 'balanced', 'detailed']);

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];
export type IllustrationAssetKind = z.infer<typeof illustrationAssetKindEnum>;
export type IllustrationPlacementMode = z.infer<typeof illustrationPlacementModeEnum>;
export type IllustrationAction = z.infer<typeof illustrationActionEnum>;
export type IllustrationGenerateAction = z.infer<typeof illustrationGenerateActionEnum>;
export type IllustrationAspectRatio = z.infer<typeof illustrationAspectRatioEnum>;
export type IllustrationSize = z.infer<typeof illustrationSizeEnum>;
export type IllustrationComplexity = z.infer<typeof illustrationComplexityEnum>;

export const illustrationCollectionSchema = z
  .object({
    name: z.string().trim().min(1, 'Collection name is required').max(120),
    description: z.string().trim().max(600).optional().default(''),
  })
  .strict();

export const illustrationStyleInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Style name is required').max(120),
    preset_key: z.string().trim().max(60).optional().default('custom'),
    color_palette: z.string().trim().max(400).optional().default(''),
    line_weight: z.string().trim().max(120).optional().default('medium'),
    texture: z.string().trim().max(240).optional().default(''),
    shading: z.string().trim().max(240).optional().default(''),
    background_treatment: z.string().trim().max(300).optional().default(''),
    complexity: illustrationComplexityEnum.optional().default('balanced'),
    intended_age_group: z.string().trim().max(60).optional().default(''),
    consistency_instructions: z.string().trim().max(1000).optional().default(''),
    is_default: z.boolean().optional().default(false),
  })
  .strict();

export const characterVisualRefInputSchema = z
  .object({
    character_key: z.string().trim().min(1).max(120),
    character_id: z.string().uuid().optional().nullable(),
    name: z.string().trim().min(1, 'Character name is required').max(120),
    description: z.string().trim().max(1000).optional().default(''),
    physical_appearance: z.string().trim().max(800).optional().default(''),
    clothing: z.string().trim().max(500).optional().default(''),
    colors: z.string().trim().max(400).optional().default(''),
    accessories: z.string().trim().max(400).optional().default(''),
    personality: z.string().trim().max(400).optional().default(''),
    visual_prompt: z.string().trim().max(1200).optional().default(''),
    reference_storage_path: z.string().trim().max(500).optional().nullable(),
    reference_illustration_id: z.string().uuid().optional().nullable(),
    parent_ref_id: z.string().uuid().optional().nullable(),
  })
  .strict();

export const illustrationPromptSpecSchema = z
  .object({
    subject: z.string().trim().min(1, 'Subject is required').max(500),
    scene: z.string().trim().max(500).optional().default(''),
    action: z.string().trim().max(400).optional().default(''),
    composition: z.string().trim().max(300).optional().default(''),
    camera_angle: z.string().trim().max(200).optional().default(''),
    environment: z.string().trim().max(400).optional().default(''),
    palette: z.string().trim().max(300).optional().default(''),
    lighting: z.string().trim().max(240).optional().default(''),
    background: z.string().trim().max(300).optional().default('clean uncluttered background'),
    placement_notes: z.string().trim().max(300).optional().default(''),
    extra_instructions: z.string().trim().max(800).optional().default(''),
  })
  .strict();

export type IllustrationPromptSpec = z.infer<typeof illustrationPromptSpecSchema>;
export type IllustrationStyleInput = z.infer<typeof illustrationStyleInputSchema>;
export type CharacterVisualRefInput = z.infer<typeof characterVisualRefInputSchema>;

export const illustrationGenerateRequestSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(160),
    action: illustrationGenerateActionEnum.default('generate'),
    asset_kind: illustrationAssetKindEnum.default('page_illustration'),
    placement_mode: illustrationPlacementModeEnum.default('half_page'),
    plan_page_id: z.string().trim().max(120).optional().nullable(),
    collection_id: z.string().uuid().optional().nullable(),
    style_id: z.string().uuid().optional().nullable(),
    character_ref_id: z.string().uuid().optional().nullable(),
    character_key: z.string().trim().max(120).optional().nullable(),
    parent_illustration_id: z.string().uuid().optional().nullable(),
    aspect_ratio: illustrationAspectRatioEnum.default('1:1'),
    image_size: illustrationSizeEnum.default('1K'),
    prompt_spec: illustrationPromptSpecSchema,
    custom_prompt_override: z.string().trim().max(3500).optional().default(''),
    negative_prompt: z.string().trim().max(800).optional().default(''),
    tags: z.array(z.string().trim().min(1).max(40)).max(15).optional().default([]),
    is_black_and_white_book: z.boolean().optional(),
  })
  .strict();

export const illustrationUploadRequestSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(160),
    asset_kind: illustrationAssetKindEnum.default('page_illustration'),
    placement_mode: illustrationPlacementModeEnum.default('half_page'),
    plan_page_id: z.string().trim().max(120).optional().nullable(),
    collection_id: z.string().uuid().optional().nullable(),
    style_id: z.string().uuid().optional().nullable(),
    character_ref_id: z.string().uuid().optional().nullable(),
    character_key: z.string().trim().max(120).optional().nullable(),
    parent_illustration_id: z.string().uuid().optional().nullable(),
    mime_type: z.enum(ALLOWED_IMAGE_MIME_TYPES),
    base64_data: z.string().min(16),
    prompt: z.string().trim().max(3500).optional().default(''),
    negative_prompt: z.string().trim().max(800).optional().default(''),
    tags: z.array(z.string().trim().min(1).max(40)).max(15).optional().default([]),
  })
  .strict();

export const illustrationStatusActionSchema = z
  .object({
    action: z.enum(['approve', 'reject', 'in_review', 'attach_to_page']),
    plan_page_id: z.string().trim().max(120).optional().nullable(),
    placement_mode: illustrationPlacementModeEnum.optional(),
  })
  .strict();

export interface StylePresetDefinition extends IllustrationStyleInput {
  preset_key: string;
}

export const ILLUSTRATION_STYLE_PRESETS: StylePresetDefinition[] = [
  {
    preset_key: 'watercolor',
    name: 'Children’s Watercolor',
    color_palette: 'warm sunlit pastels, honey yellow, soft sage, muted sky blue',
    line_weight: 'delicate hand-inked brown outlines',
    texture: 'visible cold-press watercolor paper grain and soft pigment blooms',
    shading: 'gentle translucent washes',
    background_treatment: 'airy white margins fading naturally around the subject',
    complexity: 'balanced',
    intended_age_group: '3-6 years',
    consistency_instructions: 'Keep rounded friendly proportions and soft hand-painted edges throughout.',
    is_default: false,
  },
  {
    preset_key: 'colored_pencil',
    name: 'Soft Colored Pencil',
    color_palette: 'earthy orchard greens, buttercream, terracotta, soft slate blue',
    line_weight: 'fine textured graphite edges',
    texture: 'dry wax colored-pencil grain on ivory drawing paper',
    shading: 'layered directional cross-hatching',
    background_treatment: 'light vignette on warm ivory paper',
    complexity: 'balanced',
    intended_age_group: '4-8 years',
    consistency_instructions: 'Keep consistent stroke direction and cozy picture-book warmth.',
    is_default: false,
  },
  {
    preset_key: 'flat_vector',
    name: 'Flat Vector Illustration',
    color_palette: 'high-clarity friendly primaries balanced with cream and charcoal',
    line_weight: 'clean uniform minimal strokes',
    texture: 'crisp smooth flat shapes with subtle paper tint',
    shading: 'minimal geometric tone blocks',
    background_treatment: 'uncluttered solid or softly tinted backdrop',
    complexity: 'simple',
    intended_age_group: '2-6 years',
    consistency_instructions: 'Maintain sharp silhouette readability suitable for young learners.',
    is_default: false,
  },
  {
    preset_key: 'gouache',
    name: 'Storybook Gouache',
    color_palette: 'rich velvety ochre, forest green, coral, deep twilight blue',
    line_weight: 'soft painterly edges without harsh black outlines',
    texture: 'opaque matte gouache brushwork',
    shading: 'warm directional highlights with matte shadows',
    background_treatment: 'layered storybook depth framing a clear central focal point',
    complexity: 'detailed',
    intended_age_group: '4-9 years',
    consistency_instructions: 'Keep expressive faces and balanced warm-vs-cool contrast.',
    is_default: false,
  },
  {
    preset_key: 'cartoon',
    name: 'Friendly Cartoon',
    color_palette: 'cheerful approachable colors with balanced contrast',
    line_weight: 'bold smooth dark-charcoal contours',
    texture: 'smooth cel-style finish',
    shading: 'simple soft two-tone shading',
    background_treatment: 'simple uncluttered scene with generous negative space',
    complexity: 'simple',
    intended_age_group: '4-10 years',
    consistency_instructions: 'Preserve expressive eyes, clear silhouettes, and uncluttered poses.',
    is_default: false,
  },
  {
    preset_key: 'educational_line_art',
    name: 'Educational Line Art',
    color_palette: 'pure black ink on crisp pure white background',
    line_weight: 'clean medium-bold printable strokes',
    texture: 'none — flat vector-like ink crispness',
    shading: 'none — open white interiors for easy reading and printing',
    background_treatment: 'pure white isolated background',
    complexity: 'simple',
    intended_age_group: '3-8 years',
    consistency_instructions: 'No gray gradients or muddy fills; crisp KDP black-and-white print clarity.',
    is_default: false,
  },
  {
    preset_key: 'bw_activity',
    name: 'Black-and-White Activity & Coloring',
    color_palette: 'black linework only, zero color, zero gray fill',
    line_weight: 'thick smooth coloring-book outlines (uniform weight)',
    texture: 'clean unshaded paper white',
    shading: 'zero shading or cross-hatching so children can color inside',
    background_treatment: 'pure solid white background, uncluttered shapes',
    complexity: 'simple',
    intended_age_group: '3-7 years',
    consistency_instructions: 'Closed clean shapes with large open coloring areas; no stray dots or text.',
    is_default: false,
  },
];

export interface ComposedPromptResult {
  prompt: string;
  negativePrompt: string;
}

const EDIT_ACTION_PREFIX: Record<IllustrationGenerateAction, string> = {
  generate: 'Create an original standalone children’s book illustration.',
  regenerate: 'Create a fresh standalone variation matching the brief while keeping key traits consistent.',
  alternative: 'Create a distinct creative composition alternative for the same subject and brief.',
  change_style: 'Re-render this illustration concept using the updated illustration style profile.',
  change_background: 'Keep the main subject and adjust only the background setting as specified.',
  change_composition: 'Adjust framing and visual balance for cleaner page placement.',
  change_pose: 'Show the same character in a new natural pose and action while keeping appearance consistent.',
  adjust_colors: 'Refine the color harmony and contrast according to the updated palette instructions.',
  simplify_details: 'Remove clutter and simplify fine details for clearer readability at print size.',
};

/**
 * Composes a clean, focused illustration prompt containing ONLY necessary context.
 * Never includes private user info, emails, unrelated book pages, or API credentials.
 */
export function composeIllustrationPrompt(input: {
  action: IllustrationGenerateAction;
  spec: IllustrationPromptSpec;
  style?: Partial<IllustrationStyleInput> | null;
  characterRef?: Partial<CharacterVisualRefInput> | null;
  interiorType?: string;
  targetAgeGroup?: string;
  negativePrompt?: string;
  customPromptOverride?: string;
}): ComposedPromptResult {
  const defaultNegative = [
    'no text',
    'no letters',
    'no words',
    'no numbers',
    'no watermarks',
    'no signatures',
    'no book mockup',
    'no page borders or frames unless requested',
    'no blurry or distorted anatomy',
    ...(input.interiorType === 'black_and_white'
      ? ['pure black and white line art only', 'no color fills']
      : []),
  ];

  const userNegative = (input.negativePrompt ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const negativePrompt = Array.from(new Set([...defaultNegative, ...userNegative])).join(', ');

  if (input.customPromptOverride && input.customPromptOverride.trim().length > 0) {
    return {
      prompt: input.customPromptOverride.trim(),
      negativePrompt,
    };
  }

  const lines: string[] = [
    EDIT_ACTION_PREFIX[input.action],
    `Subject: ${input.spec.subject}.`,
  ];

  if (input.targetAgeGroup) lines.push(`Audience: children ages ${input.targetAgeGroup}.`);
  if (input.spec.scene) lines.push(`Scene: ${input.spec.scene}.`);
  if (input.spec.action) lines.push(`Action: ${input.spec.action}.`);
  if (input.spec.composition) lines.push(`Composition: ${input.spec.composition}.`);
  if (input.spec.camera_angle) lines.push(`Camera angle: ${input.spec.camera_angle}.`);
  if (input.spec.environment) lines.push(`Environment: ${input.spec.environment}.`);
  if (input.spec.palette) lines.push(`Palette: ${input.spec.palette}.`);
  if (input.spec.lighting) lines.push(`Lighting: ${input.spec.lighting}.`);
  if (input.spec.background) lines.push(`Background: ${input.spec.background}.`);
  if (input.spec.placement_notes) lines.push(`Page placement note: ${input.spec.placement_notes}.`);

  if (input.characterRef?.name) {
    const charParts = [
      `Character reference — ${input.characterRef.name}`,
      input.characterRef.physical_appearance && `appearance: ${input.characterRef.physical_appearance}`,
      input.characterRef.clothing && `clothing: ${input.characterRef.clothing}`,
      input.characterRef.colors && `colors: ${input.characterRef.colors}`,
      input.characterRef.accessories && `accessories: ${input.characterRef.accessories}`,
      input.characterRef.personality && `expression/mood: ${input.characterRef.personality}`,
      input.characterRef.visual_prompt && `visual cues: ${input.characterRef.visual_prompt}`,
    ].filter(Boolean);
    lines.push(`${charParts.join('; ')}.`);
  }

  if (input.style?.name) {
    const styleParts = [
      `Style: ${input.style.name}`,
      input.style.color_palette && `palette: ${input.style.color_palette}`,
      input.style.line_weight && `line weight: ${input.style.line_weight}`,
      input.style.texture && `texture: ${input.style.texture}`,
      input.style.shading && `shading: ${input.style.shading}`,
      input.style.background_treatment && `background treatment: ${input.style.background_treatment}`,
      input.style.complexity && `complexity: ${input.style.complexity}`,
      input.style.consistency_instructions && `consistency: ${input.style.consistency_instructions}`,
    ].filter(Boolean);
    lines.push(`${styleParts.join('; ')}.`);
  }

  if (input.interiorType === 'black_and_white') {
    lines.push('Print constraint: Crisp monochrome black-and-white interior artwork suitable for KDP print.');
  }
  if (input.spec.extra_instructions) {
    lines.push(`Additional guidance: ${input.spec.extra_instructions}`);
  }
  if (negativePrompt) {
    lines.push(`Avoid: ${negativePrompt}.`);
  }

  return {
    prompt: lines.join('\n'),
    negativePrompt,
  };
}

// =============================================================================
// PURE BINARY IMAGE INSPECTION (PNG / JPEG / WebP — zero native deps)
// =============================================================================

export interface InspectedImageMetadata {
  valid: boolean;
  detectedMimeType: AllowedImageMimeType | null;
  widthPx: number | null;
  heightPx: number | null;
  fileSizeBytes: number;
  error?: string;
}

export function detectImageMimeFromBytes(bytes: Uint8Array): AllowedImageMimeType | null {
  if (bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: "RIFF"...."WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function readUInt32BE(b: Uint8Array, offset: number): number {
  return ((b[offset] << 24) | (b[offset + 1] << 16) | (b[offset + 2] << 8) | b[offset + 3]) >>> 0;
}

function readUInt16BE(b: Uint8Array, offset: number): number {
  return ((b[offset] << 8) | b[offset + 1]) >>> 0;
}

function readUInt24LE(b: Uint8Array, offset: number): number {
  return (b[offset] | (b[offset + 1] << 8) | (b[offset + 2] << 16)) >>> 0;
}

function readUInt16LE(b: Uint8Array, offset: number): number {
  return (b[offset] | (b[offset + 1] << 8)) >>> 0;
}

export function extractImageDimensions(
  bytes: Uint8Array,
  mime: AllowedImageMimeType,
): { width: number; height: number } | null {
  try {
    if (mime === 'image/png' && bytes.length >= 24) {
      return {
        width: readUInt32BE(bytes, 16),
        height: readUInt32BE(bytes, 20),
      };
    }

    if (mime === 'image/jpeg') {
      let offset = 2;
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) break;
        const marker = bytes[offset + 1];
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
          return {
            height: readUInt16BE(bytes, offset + 5),
            width: readUInt16BE(bytes, offset + 7),
          };
        }
        const len = readUInt16BE(bytes, offset + 2);
        if (len < 2) break;
        offset += 2 + len;
      }
      return null;
    }

    if (mime === 'image/webp' && bytes.length >= 30) {
      const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
      if (chunk === 'VP8X' && bytes.length >= 30) {
        return {
          width: readUInt24LE(bytes, 24) + 1,
          height: readUInt24LE(bytes, 27) + 1,
        };
      }
      if (chunk === 'VP8 ' && bytes.length >= 30) {
        return {
          width: readUInt16LE(bytes, 26) & 0x3fff,
          height: readUInt16LE(bytes, 28) & 0x3fff,
        };
      }
      if (chunk === 'VP8L' && bytes.length >= 25) {
        const b1 = bytes[21];
        const b2 = bytes[22];
        const b3 = bytes[23];
        const b4 = bytes[24];
        return {
          width: 1 + (((b2 & 0x3f) << 8) | b1),
          height: 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6)),
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function inspectImageBytes(
  bytes: Uint8Array,
  declaredMime?: string,
  maxBytes = 15 * 1024 * 1024,
): InspectedImageMetadata {
  if (!bytes || bytes.length === 0) {
    return {
      valid: false,
      detectedMimeType: null,
      widthPx: null,
      heightPx: null,
      fileSizeBytes: 0,
      error: 'Image file is empty.',
    };
  }
  if (bytes.length > maxBytes) {
    return {
      valid: false,
      detectedMimeType: null,
      widthPx: null,
      heightPx: null,
      fileSizeBytes: bytes.length,
      error: `Image file exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`,
    };
  }
  const detected = detectImageMimeFromBytes(bytes);
  if (!detected) {
    return {
      valid: false,
      detectedMimeType: null,
      widthPx: null,
      heightPx: null,
      fileSizeBytes: bytes.length,
      error: 'Unsupported or corrupted image file. Upload a valid PNG, JPEG, or WebP image.',
    };
  }
  if (declaredMime && declaredMime !== detected) {
    return {
      valid: false,
      detectedMimeType: detected,
      widthPx: null,
      heightPx: null,
      fileSizeBytes: bytes.length,
      error: `File signature (${detected}) does not match declared MIME type (${declaredMime}).`,
    };
  }
  const dims = extractImageDimensions(bytes, detected);
  if (!dims || dims.width <= 0 || dims.height <= 0) {
    return {
      valid: false,
      detectedMimeType: detected,
      widthPx: null,
      heightPx: null,
      fileSizeBytes: bytes.length,
      error: 'Could not determine valid pixel dimensions from image header.',
    };
  }
  return {
    valid: true,
    detectedMimeType: detected,
    widthPx: dims.width,
    heightPx: dims.height,
    fileSizeBytes: bytes.length,
  };
}

// =============================================================================
// DETERMINISTIC PAGE DESIGNER & PDF ELEMENT PLACEMENT (Never whole-page raster)
// =============================================================================

export interface IllustrationPageElementDraft {
  element_type: 'image';
  z_index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  content: Record<string, unknown>;
  style: Record<string, unknown>;
}

export function convertIllustrationToPageElement(input: {
  title: string;
  trimSize: string;
  bleedConfig: 'no_bleed' | 'bleed';
  marginIn: number;
  placementMode: IllustrationPlacementMode;
  widthPx: number | null;
  heightPx: number | null;
  altText?: string;
}): IllustrationPageElementDraft {
  const trim = findTrimDefinition(input.trimSize);
  const pageW = trim?.widthIn ?? 8.5;
  const pageH = trim?.heightIn ?? 11;
  const bleedIn = input.bleedConfig === 'bleed' ? 0.125 : 0;
  const pt = (inches: number) => Math.round(inches * 72 * 100) / 100;

  const safeW = Math.max(2, pageW - input.marginIn * 2);
  const safeH = Math.max(2, pageH - input.marginIn * 2);
  const aspect =
    input.widthPx && input.heightPx && input.heightPx > 0
      ? input.widthPx / input.heightPx
      : 1;

  let boxW = safeW;
  let boxH = safeH * 0.5;
  let xIn = input.marginIn;
  let yIn = input.marginIn;
  let zIndex = 1;

  if (input.placementMode === 'full_page' || input.placementMode === 'background') {
    boxW = pageW + bleedIn * 2;
    boxH = pageH + bleedIn * 2;
    xIn = -bleedIn;
    yIn = -bleedIn;
    zIndex = 0; // stays behind editable text elements!
  } else if (input.placementMode === 'half_page') {
    const targetH = safeH * 0.46;
    const fitW = Math.min(safeW, targetH * aspect);
    const fitH = fitW / aspect;
    boxW = fitW;
    boxH = Math.min(targetH, fitH);
    xIn = input.marginIn + (safeW - boxW) / 2;
    yIn = input.marginIn + (safeH - boxH);
    zIndex = 1;
  } else if (input.placementMode === 'character_spot') {
    const maxDim = Math.min(safeW * 0.45, safeH * 0.35);
    boxW = aspect >= 1 ? maxDim : maxDim * aspect;
    boxH = aspect >= 1 ? maxDim / aspect : maxDim;
    xIn = input.marginIn + safeW - boxW;
    yIn = input.marginIn + safeH - boxH;
    zIndex = 2;
  } else {
    // decorative
    const maxDim = Math.min(safeW * 0.25, 1.8);
    boxW = aspect >= 1 ? maxDim : maxDim * aspect;
    boxH = aspect >= 1 ? maxDim / aspect : maxDim;
    xIn = input.marginIn;
    yIn = input.marginIn + safeH - boxH;
    zIndex = 1;
  }

  return {
    element_type: 'image',
    z_index: zIndex,
    x: pt(xIn),
    y: pt(yIn),
    width: pt(boxW),
    height: pt(boxH),
    content: {
      title: input.title,
      alt: input.altText ?? input.title,
      placement_mode: input.placementMode,
      preserve_aspect_ratio: true,
      bleed_aware: input.bleedConfig === 'bleed',
      natural_width_px: input.widthPx,
      natural_height_px: input.heightPx,
    },
    style: {
      objectFit: input.placementMode === 'full_page' || input.placementMode === 'background' ? 'cover' : 'contain',
      opacity: input.placementMode === 'background' ? 0.28 : 1,
    },
  };
}
