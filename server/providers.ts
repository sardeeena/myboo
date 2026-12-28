import { getServerConfig } from './config.ts';

/**
 * Provider abstraction contracts for upcoming Phase 4 (AI Writer) and Phase 5 (Illustration Lab).
 * Keeping these interfaces isolated ensures providers can be swapped without rewriting UI modules.
 */

export interface TextGenerationRequest {
  taskType:
    | 'story'
    | 'instruction'
    | 'explanation'
    | 'activity'
    | 'question'
    | 'worksheet'
    | 'answer_key'
    | 'grammar_review';
  prompt: string;
  targetAgeGroup: string;
  language: string;
}

export interface TextGenerationResult {
  text: string;
  provider: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
}

export interface TextProviderAdapter {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  generate(request: TextGenerationRequest): Promise<TextGenerationResult>;
}

export interface ImageGenerationRequest {
  prompt: string;
  stylePreset: string;
  aspectRatio: '1:1' | '3:4' | '4:3' | '16:9';
}

export interface ImageProviderAdapter {
  readonly name: string;
  isConfigured(): boolean;
  generate(request: ImageGenerationRequest): Promise<{
    bytes: Buffer;
    mimeType: string;
    provider: string;
    model: string;
    estimatedCostUsd?: number;
  }>;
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

export function getImageProviderDescriptor(): {
  name: string;
  configured: boolean;
} {
  const cfg = getServerConfig();
  return {
    name: cfg.aiImageProvider,
    configured: cfg.aiImageProvider !== 'unconfigured' && Boolean(cfg.aiImageApiKey),
  };
}
