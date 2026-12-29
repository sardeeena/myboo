import { GoogleGenAI } from '@google/genai';
import { getImageCapabilitiesForModel, getServerConfig, type ImageProviderCapabilities } from './config.ts';
import {
  estimateTokens,
  writerPageContentSchema,
  type BookContinuity,
  type WriterAction,
  type WriterPageContent,
  type WriterTone,
} from '../shared/writerSchemas.ts';
import {
  inspectImageBytes,
  type AllowedImageMimeType,
  type IllustrationAspectRatio,
  type IllustrationSize,
} from '../shared/illustrationSchemas.ts';

/**
 * Provider-independent AI text and image generation adapters.
 * Keeps model SDK details strictly server-side so providers can be swapped without changing UI modules.
 */

export class WriterProviderError extends Error {
  readonly code:
    | 'provider_not_configured'
    | 'provider_auth_error'
    | 'provider_rate_limited'
    | 'provider_timeout'
    | 'provider_unavailable'
    | 'malformed_ai_response';
  readonly statusCode: number;

  constructor(
    code: WriterProviderError['code'],
    message: string,
    statusCode: number,
  ) {
    super(message);
    this.name = 'WriterProviderError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface StructuredPageGenerationRequest {
  action: WriterAction;
  tone: WriterTone;
  bookTitle: string;
  bookSubtitle?: string;
  bookCategory: string;
  targetAgeGroup: string;
  language: string;
  interiorType: string;
  trimSize: string;
  readingLevel?: string;
  sectionTitle: string;
  sectionSummary?: string;
  learningObjectives: string[];
  pageNumber: number;
  pageTitle: string;
  pagePurpose?: string;
  activityType: string;
  difficulty: string;
  contentBrief?: string;
  illustrationRequirements?: string;
  requiresAnswerKey: boolean;
  density: 'light' | 'balanced' | 'dense';
  customInstructions?: string;
  vocabularyLimit?: string;
  targetWordCount?: number;
  continuity?: BookContinuity | null;
  existingContent?: WriterPageContent | null;
}

export interface StructuredPageGenerationResult {
  content: WriterPageContent;
  provider: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  durationMs: number;
}

export interface TextProviderAdapter {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  generateStructuredPage(
    request: StructuredPageGenerationRequest,
  ): Promise<StructuredPageGenerationResult>;
}

export class ImageProviderError extends Error {
  readonly code:
    | 'provider_not_configured'
    | 'provider_auth_error'
    | 'provider_rate_limited'
    | 'provider_timeout'
    | 'provider_unavailable'
    | 'invalid_image_response'
    | 'unsupported_capability';
  readonly statusCode: number;

  constructor(code: ImageProviderError['code'], message: string, statusCode: number) {
    super(message);
    this.name = 'ImageProviderError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface ImageGenerationRequest {
  prompt: string;
  negativePrompt?: string;
  aspectRatio: IllustrationAspectRatio;
  imageSize?: IllustrationSize;
  referenceImage?: {
    base64Data: string;
    mimeType: AllowedImageMimeType;
  } | null;
}

export interface ImageGenerationResult {
  bytes: Buffer;
  mimeType: AllowedImageMimeType;
  widthPx: number;
  heightPx: number;
  provider: string;
  model: string;
  durationMs: number;
  attempts: number;
}

export interface ImageProviderAdapter {
  readonly name: string;
  readonly model: string;
  readonly capabilities: ImageProviderCapabilities;
  isConfigured(): boolean;
  generate(request: ImageGenerationRequest): Promise<ImageGenerationResult>;
}

const ACTION_DIRECTIVES: Record<WriterAction, string> = {
  generate: 'Write a fresh, complete, publication-ready structured draft for this page.',
  regenerate: 'Create a newly written draft for this page with fresh phrasing while honoring the brief.',
  expand: 'Expand the existing page content with richer educational guidance, extra prompts, or practice items while remaining age-appropriate.',
  shorten: 'Condense the existing page content so it is crisper, easier for young readers to scan, and fits comfortably on the page.',
  simplify: 'Simplify sentence structure and vocabulary for easier comprehension by the target age group.',
  engage: 'Make the instructions, examples, and narrative warmer, more playful, and motivating for children.',
  change_tone: 'Rewrite the existing content using the requested writing tone while preserving educational accuracy.',
  improve_instructions: 'Sharpen step-by-step instructions so a child (or guiding adult) immediately knows what to do.',
  add_examples: 'Add clear worked examples or model answers to guide the learner before independent practice.',
  alternative: 'Offer a distinct creative alternative angle for the same learning objective and page slot.',
};

const TONE_DESCRIPTIONS: Record<WriterTone, string> = {
  warm_encouraging: 'warm, supportive, encouraging, and gentle',
  playful_curious: 'playful, curious, imaginative, and upbeat',
  calm_gentle: 'calm, soothing, unhurried, and reassuring',
  clear_instructional: 'clear, direct, structured, and easy to follow',
  storytelling_vivid: 'warm storytelling voice with vivid, child-friendly imagery',
  confident_challenge: 'encouraging and empowering with light age-appropriate challenge',
};

const DENSITY_WORD_TARGETS: Record<'light' | 'balanced' | 'dense', string> = {
  light: '40–110 words',
  balanced: '90–210 words',
  dense: '160–340 words',
};

export function buildWritingSystemInstruction(req: StructuredPageGenerationRequest): string {
  return [
    'You are a senior children’s educational book editor and author writing structured page content for print-ready KDP books.',
    `Target language: ${req.language}.`,
    `Target age group: ${req.targetAgeGroup}.`,
    `Desired writing tone: ${TONE_DESCRIPTIONS[req.tone]}.`,
    'Strict editorial and child-safety rules:',
    '- Produce ONLY original, age-appropriate, safe educational text. Never include profanity, graphic violence, hate, fear-inducing content, or unsafe instructions.',
    '- Do not depend on full-color printing cues when interior_type is black_and_white (unless explicitly asking the child to use their own crayons/pencils).',
    '- Maintain strict continuity with the provided characters, traits, locations, terminology, and learning concepts. Never silently contradict established character details.',
    '- Use clear, accessible phrasing and short sentences suited to the target age group.',
    '- Do NOT claim unverified real-world statistics or fabricate citations.',
    '- Return structured JSON matching the exact schema. Never generate image files or mock HTML/CSS.',
  ].join('\n');
}

export function buildWritingUserPrompt(req: StructuredPageGenerationRequest): string {
  const sections: string[] = [
    `TASK: ${ACTION_DIRECTIVES[req.action]}`,
    '',
    'BOOK CONTEXT:',
    `- Title: ${req.bookTitle}`,
    ...(req.bookSubtitle ? [`- Subtitle: ${req.bookSubtitle}`] : []),
    `- Category: ${req.bookCategory}`,
    `- Format/Interior: ${req.interiorType} (${req.trimSize}")`,
    `- Target Age Group: ${req.targetAgeGroup}`,
    ...(req.readingLevel ? [`- Reading Level: ${req.readingLevel}`] : []),
    `- Target Length: ${req.targetWordCount ? `~${req.targetWordCount} words` : DENSITY_WORD_TARGETS[req.density]}`,
    '',
    'PAGE SLOT:',
    `- Section: ${req.sectionTitle}${req.sectionSummary ? ` (${req.sectionSummary})` : ''}`,
    `- Page Number: ${req.pageNumber}`,
    `- Page Title: ${req.pageTitle}`,
    `- Activity Type: ${req.activityType}`,
    `- Difficulty: ${req.difficulty}`,
    ...(req.pagePurpose ? [`- Purpose: ${req.pagePurpose}`] : []),
    ...(req.contentBrief ? [`- Brief: ${req.contentBrief}`] : []),
    ...(req.illustrationRequirements
      ? [`- Illustration Requirement (cue only, do not render image): ${req.illustrationRequirements}`]
      : []),
    `- Requires Answer Key: ${req.requiresAnswerKey ? 'YES (populate answer_key clearly)' : 'No'}`,
  ];

  if (req.learningObjectives.length > 0) {
    sections.push('', 'LEARNING OBJECTIVES:');
    for (const obj of req.learningObjectives) {
      sections.push(`- ${obj}`);
    }
  }

  if (req.continuity) {
    const c = req.continuity;
    const continuityLines: string[] = [];
    if (c.characters.length > 0) {
      continuityLines.push('Characters (do NOT alter established traits/facts):');
      for (const ch of c.characters) {
        continuityLines.push(
          `  * ${ch.name}${ch.role ? ` (${ch.role})` : ''}: ${ch.description || ''} Traits: ${ch.traits || '—'}. Facts: ${ch.important_facts || '—'}.`,
        );
      }
    }
    if (c.locations.length > 0) {
      continuityLines.push(
        `Locations: ${c.locations.map((l) => `${l.term}${l.definition ? ` (${l.definition})` : ''}`).join('; ')}`,
      );
    }
    if (c.vocabulary.length > 0) {
      continuityLines.push(
        `Vocabulary: ${c.vocabulary.map((v) => `${v.term}${v.definition ? ` — ${v.definition}` : ''}`).join('; ')}`,
      );
    }
    if (c.terminology.length > 0) {
      continuityLines.push(
        `Consistent terminology: ${c.terminology.map((t) => `${t.term}${t.definition ? `: ${t.definition}` : ''}`).join('; ')}`,
      );
    }
    if (c.narrative_events.length > 0) {
      continuityLines.push(
        `Prior narrative events: ${c.narrative_events.map((e) => e.term).join('; ')}`,
      );
    }
    if (c.learning_concepts.length > 0) {
      continuityLines.push(
        `Established learning concepts: ${c.learning_concepts.map((lc) => lc.term).join('; ')}`,
      );
    }
    if (c.style_notes) {
      continuityLines.push(`Voice & style guide: ${c.style_notes}`);
    }
    if (continuityLines.length > 0) {
      sections.push('', 'CONTINUITY BIBLE:', ...continuityLines);
    }
  }

  if (req.vocabularyLimit) {
    sections.push('', `VOCABULARY LIMIT: ${req.vocabularyLimit}`);
  }
  if (req.customInstructions) {
    sections.push('', `AUTHOR INSTRUCTIONS: ${req.customInstructions}`);
  }
  if (req.existingContent) {
    sections.push(
      '',
      'EXISTING DRAFT TO REVISE / BUILD FROM:',
      JSON.stringify(req.existingContent, null, 2),
    );
  }

  sections.push(
    '',
    'Include structured blocks using types: heading, body, instruction, question, activity, example, vocabulary, callout, or answer_key.',
  );

  return sections.join('\n');
}

const GEMINI_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    heading: { type: 'string', description: 'Page heading suitable for the title strip.' },
    blocks: {
      type: 'array',
      description: 'Ordered structured content blocks for deterministic page layout.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Short unique block identifier like blk-1.' },
          type: {
            type: 'string',
            enum: [
              'heading',
              'body',
              'instruction',
              'question',
              'activity',
              'example',
              'answer_key',
              'callout',
              'vocabulary',
            ],
          },
          label: { type: 'string', description: 'Optional short section label.' },
          text: { type: 'string', description: 'Main text for this block.' },
          items: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional list of prompts, steps, questions, or words.',
          },
        },
        required: ['id', 'type', 'text'],
      },
    },
    answer_key: { type: 'string', description: 'Concise answer key when applicable.' },
    illustration_cue: {
      type: 'string',
      description: 'Brief standalone illustration prompt note for Phase 5 Illustration Lab.',
    },
    reading_level_note: {
      type: 'string',
      description: 'Short editorial note on vocabulary and reading level.',
    },
    continuity_notes: {
      type: 'string',
      description: 'Notes about characters, concepts, or terms referenced on this page.',
    },
  },
  required: ['heading', 'blocks'],
};

function sanitizeProviderErrorMessage(err: unknown): {
  code: WriterProviderError['code'];
  message: string;
  statusCode: number;
} {
  const status =
    typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
      ? err.status
      : undefined;
  const rawMsg = err instanceof Error ? err.message : String(err);

  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(rawMsg)) {
    return {
      code: 'provider_auth_error',
      message: 'The AI text provider rejected the server API key. Verify GEMINI_API_KEY configuration.',
      statusCode: 502,
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(rawMsg)) {
    return {
      code: 'provider_rate_limited',
      message: 'The AI text provider rate or quota limit was reached. Wait briefly or check your provider plan.',
      statusCode: 429,
    };
  }
  if (/timeout|aborted|ETIMEDOUT/i.test(rawMsg)) {
    return {
      code: 'provider_timeout',
      message: 'The AI text provider timed out before completing the draft. Please try again.',
      statusCode: 504,
    };
  }
  return {
    code: 'provider_unavailable',
    message: 'The AI text provider failed to complete the request. No draft was overwritten.',
    statusCode: 502,
  };
}

export class GeminiTextProviderAdapter implements TextProviderAdapter {
  readonly name = 'gemini';
  readonly model: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(apiKey: string, model: string, timeoutMs = 45000) {
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  async generateStructuredPage(
    request: StructuredPageGenerationRequest,
  ): Promise<StructuredPageGenerationResult> {
    if (!this.isConfigured()) {
      throw new WriterProviderError(
        'provider_not_configured',
        'No server-side AI text provider key (GEMINI_API_KEY) is configured.',
        503,
      );
    }

    const systemInstruction = buildWritingSystemInstruction(request);
    const userPrompt = buildWritingUserPrompt(request);
    const estimatedInputTokens = estimateTokens(`${systemInstruction}\n${userPrompt}`);

    const ai = new GoogleGenAI({
      apiKey: this.apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Request timeout exceeded'));
        }, this.timeoutMs);
      });

      const interactionPromise = ai.interactions.create({
        model: this.model,
        input: userPrompt,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: GEMINI_RESPONSE_SCHEMA,
        },
      });

      const interaction = await Promise.race([interactionPromise, timeoutPromise]);
      const durationMs = Date.now() - startedAt;
      const rawText = (interaction.output_text ?? '').trim();

      if (!rawText) {
        throw new WriterProviderError(
          'malformed_ai_response',
          'The AI provider returned an empty response. No draft was saved.',
          502,
        );
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        throw new WriterProviderError(
          'malformed_ai_response',
          'The AI provider returned invalid JSON that could not be parsed into structured blocks.',
          502,
        );
      }

      const validated = writerPageContentSchema.safeParse(parsedJson);
      if (!validated.success) {
        throw new WriterProviderError(
          'malformed_ai_response',
          'The AI provider response did not match the required structured page schema.',
          502,
        );
      }

      const usage =
        interaction && typeof interaction === 'object' && 'usage' in interaction
          ? (interaction.usage as Record<string, unknown> | undefined)
          : undefined;
      const inputTokens =
        usage && typeof usage.total_input_tokens === 'number'
          ? usage.total_input_tokens
          : usage && typeof usage.input_tokens === 'number'
            ? usage.input_tokens
            : null;
      const outputTokens =
        usage && typeof usage.total_output_tokens === 'number'
          ? usage.total_output_tokens
          : usage && typeof usage.output_tokens === 'number'
            ? usage.output_tokens
            : null;

      return {
        content: validated.data,
        provider: this.name,
        model: this.model,
        inputTokens,
        outputTokens,
        estimatedInputTokens,
        estimatedOutputTokens: estimateTokens(rawText),
        durationMs,
      };
    } catch (err) {
      if (err instanceof WriterProviderError) {
        throw err;
      }
      const mapped = sanitizeProviderErrorMessage(err);
      throw new WriterProviderError(mapped.code, mapped.message, mapped.statusCode);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

export function createConfiguredTextProvider(): TextProviderAdapter {
  const cfg = getServerConfig();
  return new GeminiTextProviderAdapter(cfg.geminiApiKey, cfg.aiTextModel, cfg.aiRequestTimeoutMs);
}

export function getTextProviderDescriptor(): {
  name: string;
  model: string;
  configured: boolean;
} {
  const cfg = getServerConfig();
  return {
    name: cfg.aiTextProvider,
    model: cfg.aiTextModel,
    configured: cfg.aiTextProvider === 'gemini' && Boolean(cfg.geminiApiKey),
  };
}

function mapImageProviderError(err: unknown): ImageProviderError {
  if (err instanceof ImageProviderError) return err;
  const status =
    typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
      ? err.status
      : undefined;
  const rawMsg = err instanceof Error ? err.message : String(err);

  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(rawMsg)) {
    return new ImageProviderError(
      'provider_auth_error',
      'The AI image provider rejected the server API key. Verify AI_IMAGE_API_KEY / GEMINI_API_KEY and billing tier.',
      502,
    );
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(rawMsg)) {
    return new ImageProviderError(
      'provider_rate_limited',
      'The AI image provider rate limit or quota was reached. Note that Gemini image models require a paid API tier.',
      429,
    );
  }
  if (/timeout|aborted|ETIMEDOUT/i.test(rawMsg)) {
    return new ImageProviderError(
      'provider_timeout',
      'The AI image provider timed out before returning an image. No existing asset was overwritten.',
      504,
    );
  }
  return new ImageProviderError(
    'provider_unavailable',
    'The AI image provider failed to generate the illustration. No existing asset was overwritten.',
    502,
  );
}

function isRetryableImageError(err: ImageProviderError): boolean {
  return err.code === 'provider_timeout' || err.code === 'provider_unavailable';
}

export class UnconfiguredImageProviderAdapter implements ImageProviderAdapter {
  readonly name = 'unconfigured';
  readonly model = 'none';
  readonly capabilities: ImageProviderCapabilities = getImageCapabilitiesForModel('unconfigured', 'none');

  isConfigured(): boolean {
    return false;
  }

  async generate(): Promise<ImageGenerationResult> {
    throw new ImageProviderError(
      'provider_not_configured',
      'No AI image provider is configured on the server (set AI_IMAGE_PROVIDER=gemini and a paid GEMINI_API_KEY / AI_IMAGE_API_KEY). Manual image upload works without any paid API.',
      503,
    );
  }
}

export class GeminiImageProviderAdapter implements ImageProviderAdapter {
  readonly name = 'gemini';
  readonly model: string;
  readonly capabilities: ImageProviderCapabilities;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly maxUploadBytes: number;

  constructor(
    apiKey: string,
    model: string,
    options?: { timeoutMs?: number; maxRetries?: number; maxUploadBytes?: number },
  ) {
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = options?.timeoutMs ?? 90000;
    this.maxRetries = Math.min(3, Math.max(0, options?.maxRetries ?? 1));
    this.maxUploadBytes = options?.maxUploadBytes ?? 15 * 1024 * 1024;
    this.capabilities = getImageCapabilitiesForModel('gemini', model);
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  async generate(request: ImageGenerationRequest): Promise<ImageGenerationResult> {
    if (!this.isConfigured()) {
      throw new ImageProviderError(
        'provider_not_configured',
        'No server-side Gemini image API key is configured. Use manual upload or configure GEMINI_API_KEY / AI_IMAGE_API_KEY.',
        503,
      );
    }

    if (!this.capabilities.aspectRatios.includes(request.aspectRatio)) {
      throw new ImageProviderError(
        'unsupported_capability',
        `Aspect ratio "${request.aspectRatio}" is not supported by model "${this.model}".`,
        400,
      );
    }

    const requestedSize = request.imageSize ?? '1K';
    const supportsSizes = this.model === 'gemini-nano-banana-3' || this.model === 'gemini-3-pro-image';
    if (requestedSize !== '1K' && !supportsSizes) {
      throw new ImageProviderError(
        'unsupported_capability',
        `Model "${this.model}" only supports 1K resolution. Switch AI_IMAGE_MODEL to gemini-nano-banana-3 for 2K/4K output.`,
        400,
      );
    }

    const ai = new GoogleGenAI({
      apiKey: this.apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const inputPayload = request.referenceImage
      ? [
          {
            type: 'image' as const,
            data: request.referenceImage.base64Data,
            mime_type: request.referenceImage.mimeType,
          },
          {
            type: 'text' as const,
            text: request.prompt,
          },
        ]
      : request.prompt;

    const responseFormat: {
      type: 'image';
      aspect_ratio: string;
      image_size?: '1K' | '2K' | '4K';
    } = supportsSizes
      ? {
          type: 'image',
          aspect_ratio: request.aspectRatio,
          image_size: requestedSize,
        }
      : {
          type: 'image',
          aspect_ratio: request.aspectRatio,
        };

    const startedAt = Date.now();
    let lastError: ImageProviderError | null = null;

    for (let attempt = 1; attempt <= this.maxRetries + 1; attempt += 1) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeoutPromise = new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error('Request timeout exceeded'));
          }, this.timeoutMs);
        });

        const interactionPromise = ai.interactions.create({
          model: this.model,
          input: inputPayload,
          response_format: responseFormat,
          store: false,
        });

        const interaction = await Promise.race([interactionPromise, timeoutPromise]);
        const img = interaction.output_image;
        if (!img?.data) {
          throw new ImageProviderError(
            'invalid_image_response',
            'The AI image provider did not return image bytes. No asset was saved.',
            502,
          );
        }

        const bytes = Buffer.from(img.data, 'base64');
        const inspected = inspectImageBytes(bytes, undefined, this.maxUploadBytes);
        if (!inspected.valid || !inspected.detectedMimeType || !inspected.widthPx || !inspected.heightPx) {
          throw new ImageProviderError(
            'invalid_image_response',
            inspected.error ?? 'Returned image data was invalid or unreadable.',
            502,
          );
        }

        return {
          bytes,
          mimeType: inspected.detectedMimeType,
          widthPx: inspected.widthPx,
          heightPx: inspected.heightPx,
          provider: this.name,
          model: this.model,
          durationMs: Date.now() - startedAt,
          attempts: attempt,
        };
      } catch (err) {
        const mapped = mapImageProviderError(err);
        lastError = mapped;
        if (attempt <= this.maxRetries && isRetryableImageError(mapped)) {
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
        throw mapped;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    throw lastError ?? new ImageProviderError('provider_unavailable', 'Image generation failed.', 502);
  }
}

export function createConfiguredImageProvider(): ImageProviderAdapter {
  const cfg = getServerConfig();
  if (cfg.aiImageProvider === 'gemini') {
    return new GeminiImageProviderAdapter(cfg.aiImageApiKey, cfg.aiImageModel, {
      timeoutMs: cfg.aiImageTimeoutMs,
      maxRetries: cfg.aiImageMaxRetries,
      maxUploadBytes: cfg.aiImageMaxUploadBytes,
    });
  }
  return new UnconfiguredImageProviderAdapter();
}

export function getImageProviderDescriptor(): {
  name: string;
  model: string;
  configured: boolean;
  capabilities: ImageProviderCapabilities;
} {
  const cfg = getServerConfig();
  const configured =
    cfg.aiImageProvider === 'gemini' && Boolean(cfg.aiImageApiKey && cfg.aiImageApiKey.trim().length > 0);
  return {
    name: cfg.aiImageProvider,
    model: cfg.aiImageModel,
    configured,
    capabilities: getImageCapabilitiesForModel(cfg.aiImageProvider, cfg.aiImageModel),
  };
}

// =============================================================================
// Phase 7 — Quality Control AI Improvement Advisor (human approval required)
// =============================================================================

export interface QcSuggestionInput {
  bookTitle: string;
  targetAgeGroup: string;
  language: string;
  module: string;
  severity: string;
  findingTitle: string;
  findingMessage: string;
  contextExcerpt?: string;
}

export interface QcSuggestionResult {
  proposal: {
    summary: string;
    suggestedText?: string;
    actionSteps: string[];
    rationale: string;
    caution?: string;
  };
  provider: string;
  model: string;
}

export interface QcAdvisorAdapter {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  suggestImprovement(input: QcSuggestionInput): Promise<QcSuggestionResult>;
}

const QC_SUGGESTION_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'One-sentence summary of the proposed fix.' },
    suggestedText: {
      type: 'string',
      description: 'Optional revised children-friendly copy when applicable.',
    },
    actionSteps: {
      type: 'array',
      items: { type: 'string' },
      description: '2-4 concrete steps the editor can take to resolve the finding.',
    },
    rationale: {
      type: 'string',
      description: 'Brief explanation of why this resolves the quality issue.',
    },
    caution: {
      type: 'string',
      description: 'Honest note about what a human editor must still verify.',
    },
  },
  required: ['summary', 'actionSteps', 'rationale'],
};

export class GeminiQcAdvisorAdapter implements QcAdvisorAdapter {
  readonly name = 'gemini';
  readonly model: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(apiKey: string, model: string, timeoutMs = 30000) {
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  async suggestImprovement(input: QcSuggestionInput): Promise<QcSuggestionResult> {
    if (!this.isConfigured()) {
      throw new WriterProviderError(
        'provider_not_configured',
        'No server-side AI provider key (GEMINI_API_KEY) is configured for QC suggestions.',
        503,
      );
    }

    const ai = new GoogleGenAI({
      apiKey: this.apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const prompt = [
      `Book: "${input.bookTitle}" (ages ${input.targetAgeGroup}, language: ${input.language})`,
      `QC Module: ${input.module} | Severity: ${input.severity}`,
      `Finding: ${input.findingTitle}`,
      `Details: ${input.findingMessage}`,
      ...(input.contextExcerpt ? [`Excerpt: ${input.contextExcerpt}`] : []),
      '',
      'Provide a concise, practical improvement proposal for the human editor to review.',
      'Do NOT fabricate facts, citations, or Amazon KDP rules. Never claim automated review replaces human judgment.',
    ].join('\n');

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Request timeout exceeded')), this.timeoutMs);
      });
      const interactionPromise = ai.interactions.create({
        model: this.model,
        input: prompt,
        system_instruction:
          'You are a careful children’s publishing QC editor. Output structured JSON proposing fixes that require explicit human approval before applying.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: QC_SUGGESTION_SCHEMA,
        },
      });
      const interaction = await Promise.race([interactionPromise, timeoutPromise]);
      const rawText = (interaction.output_text ?? '').trim();
      if (!rawText) {
        throw new WriterProviderError(
          'malformed_ai_response',
          'The AI provider returned an empty QC suggestion.',
          502,
        );
      }
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const summary = typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : 'Review the flagged finding and apply the suggested steps.';
      const actionSteps = Array.isArray(parsed.actionSteps)
        ? parsed.actionSteps.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 6)
        : [];
      const rationale = typeof parsed.rationale === 'string' ? parsed.rationale.trim() : '';
      const suggestedText =
        typeof parsed.suggestedText === 'string' && parsed.suggestedText.trim()
          ? parsed.suggestedText.trim()
          : undefined;
      const caution =
        typeof parsed.caution === 'string' && parsed.caution.trim()
          ? parsed.caution.trim()
          : 'Verify this proposal manually before applying it to your manuscript or print layout.';

      return {
        proposal: {
          summary,
          suggestedText,
          actionSteps: actionSteps.length > 0 ? actionSteps : ['Review the linked page or asset directly.', 'Update content or layout and re-run QC.'],
          rationale: rationale || 'Addresses the specific issue raised by the automated QC check.',
          caution,
        },
        provider: this.name,
        model: this.model,
      };
    } catch (err) {
      if (err instanceof WriterProviderError) throw err;
      const mapped = sanitizeProviderErrorMessage(err);
      throw new WriterProviderError(mapped.code, mapped.message, mapped.statusCode);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

export function createConfiguredQcAdvisor(): QcAdvisorAdapter {
  const cfg = getServerConfig();
  return new GeminiQcAdvisorAdapter(cfg.geminiApiKey, cfg.aiTextModel, Math.min(cfg.aiRequestTimeoutMs, 30000));
}

// =============================================================================
// Phase 9: Optional AI Publishing Advisor (server-side only, never fabricates data)
// =============================================================================

export interface PublishingAssistInput {
  taskType:
    | 'description_improve'
    | 'keyword_ideas'
    | 'category_suggestions'
    | 'metadata_review'
    | 'consistency_check'
    | 'age_review'
    | 'checklist_help';
  bookTitle: string;
  subtitle: string;
  authorName: string;
  language: string;
  readingAgeMin: number | null;
  readingAgeMax: number | null;
  description: string;
  keywords: string[];
  categories: string[];
  focusNote: string;
}

export interface PublishingAssistResult {
  proposal: {
    summary: string;
    suggestedDescription?: string;
    suggestedKeywords: string[];
    suggestedCategories: string[];
    findings: string[];
    caution: string;
  };
  provider: string;
  model: string;
}

export interface PublishingAdvisorAdapter {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  advise(input: PublishingAssistInput): Promise<PublishingAssistResult>;
}

const PUBLISHING_ADVISOR_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    suggestedDescription: { type: 'string' },
    suggestedKeywords: { type: 'array', items: { type: 'string' } },
    suggestedCategories: { type: 'array', items: { type: 'string' } },
    findings: { type: 'array', items: { type: 'string' } },
    caution: { type: 'string' },
  },
  required: ['summary', 'findings', 'caution'],
};

class GeminiPublishingAdvisorAdapter implements PublishingAdvisorAdapter {
  readonly name = 'gemini';
  readonly model: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(apiKey: string, model: string, timeoutMs = 30000) {
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  async advise(input: PublishingAssistInput): Promise<PublishingAssistResult> {
    if (!this.isConfigured()) {
      throw new WriterProviderError(
        'provider_not_configured',
        'No server-side AI provider key (GEMINI_API_KEY) is configured for publishing assistance.',
        503,
      );
    }

    const ai = new GoogleGenAI({
      apiKey: this.apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const ageStr =
      input.readingAgeMin !== null && input.readingAgeMax !== null
        ? `${input.readingAgeMin}-${input.readingAgeMax}`
        : 'unspecified';

    const prompt = [
      `Task: ${input.taskType}`,
      `Book Title: "${input.bookTitle}"`,
      `Subtitle: "${input.subtitle}"`,
      `Author: "${input.authorName}"`,
      `Language: ${input.language} | Reading age: ${ageStr}`,
      `Current Description: ${input.description.slice(0, 2000) || '(empty)'}`,
      `Current Keywords: ${input.keywords.join(', ') || '(none)'}`,
      `Current Categories: ${input.categories.join(' | ') || '(none)'}`,
      ...(input.focusNote ? [`User Focus Note: ${input.focusNote}`] : []),
      '',
      'Rules:',
      '- NEVER fabricate search volume, competition scores, sales estimates, rankings, ISBNs, or guaranteed Amazon KDP approval.',
      '- Label suggestions clearly as ideas requiring human verification.',
      '- If task is description_improve, provide a clean parent-friendly plain-text suggestedDescription.',
      '- If task is keyword_ideas, provide up to 7 concise phrases (<=50 chars each) without repeating title words unnecessarily.',
      '- If task is category_suggestions, provide up to 3 honest Amazon-style category path ideas to verify manually inside KDP.',
    ].join('\n');

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Request timeout exceeded')), this.timeoutMs);
      });
      const interactionPromise = ai.interactions.create({
        model: this.model,
        input: prompt,
        system_instruction:
          'You are an honest children’s book publishing preparation editor. Output structured JSON suggestions that require explicit human approval before being applied.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: PUBLISHING_ADVISOR_SCHEMA,
        },
      });
      const interaction = await Promise.race([interactionPromise, timeoutPromise]);
      const rawText = (interaction.output_text ?? '').trim();
      if (!rawText) {
        throw new WriterProviderError(
          'malformed_ai_response',
          'The AI provider returned an empty publishing suggestion.',
          502,
        );
      }
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      return {
        proposal: {
          summary:
            typeof parsed.summary === 'string' && parsed.summary.trim()
              ? parsed.summary.trim()
              : 'Review these publishing suggestions carefully before applying.',
          suggestedDescription:
            typeof parsed.suggestedDescription === 'string' && parsed.suggestedDescription.trim()
              ? parsed.suggestedDescription.trim().slice(0, 4000)
              : undefined,
          suggestedKeywords: Array.isArray(parsed.suggestedKeywords)
            ? parsed.suggestedKeywords
                .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
                .map((s) => s.trim().slice(0, 50))
                .slice(0, 7)
            : [],
          suggestedCategories: Array.isArray(parsed.suggestedCategories)
            ? parsed.suggestedCategories
                .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
                .map((s) => s.trim().slice(0, 200))
                .slice(0, 3)
            : [],
          findings: Array.isArray(parsed.findings)
            ? parsed.findings
                .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
                .slice(0, 8)
            : [],
          caution:
            typeof parsed.caution === 'string' && parsed.caution.trim()
              ? parsed.caution.trim()
              : 'AI suggestions are unverified ideas — check live Amazon KDP rules and approve changes manually.',
        },
        provider: this.name,
        model: this.model,
      };
    } catch (err) {
      if (err instanceof WriterProviderError) throw err;
      const mapped = sanitizeProviderErrorMessage(err);
      throw new WriterProviderError(mapped.code, mapped.message, mapped.statusCode);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

export function createConfiguredPublishingAdvisor(): PublishingAdvisorAdapter {
  const cfg = getServerConfig();
  return new GeminiPublishingAdvisorAdapter(
    cfg.geminiApiKey,
    cfg.aiTextModel,
    Math.min(cfg.aiRequestTimeoutMs, 30000),
  );
}
