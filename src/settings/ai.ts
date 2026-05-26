export type AIProvider = "openai" | "deepseek" | "anthropic" | "gemini";

export type AIProviderTransport = "openai-compatible" | "anthropic";

export type AIProviderSettings = {
  apiKey: string;
  baseUrl: string;
  model: string;
  provider: AIProvider;
};

export type AIProviderOption = {
  baseUrl: string;
  defaultModel: string;
  description: string;
  label: string;
  provider: AIProvider;
  transport: AIProviderTransport;
};

export const AI_SETTINGS_KEY = "ai-provider-settings";

export const AI_PROVIDER_OPTIONS: AIProviderOption[] = [
  {
    provider: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    transport: "openai-compatible",
    description: "Official OpenAI chat completions endpoint.",
  },
  {
    provider: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    defaultModel: "deepseek-chat",
    transport: "openai-compatible",
    description: "DeepSeek's OpenAI-compatible endpoint with tool calls.",
  },
  {
    provider: "anthropic",
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-4-20250514",
    transport: "anthropic",
    description: "Native Claude Messages API with tool use.",
  },
  {
    provider: "gemini",
    label: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.5-flash",
    transport: "openai-compatible",
    description: "Gemini through Google's OpenAI-compatible endpoint.",
  },
];

export const DEFAULT_AI_SETTINGS: AIProviderSettings = {
  provider: "openai",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-4o-mini",
  apiKey: "",
};

export const getProviderOption = (provider: AIProvider) =>
  AI_PROVIDER_OPTIONS.find((option) => option.provider === provider) ??
  AI_PROVIDER_OPTIONS[0];

export const sanitizeAIProviderSettings = (
  settings: Partial<AIProviderSettings>
): AIProviderSettings => {
  const provider = settings.provider ?? DEFAULT_AI_SETTINGS.provider;
  const option = getProviderOption(provider);

  return {
    provider: option.provider,
    baseUrl: option.baseUrl,
    model: settings.model?.trim() || option.defaultModel,
    apiKey: settings.apiKey?.trim() ?? "",
  };
};
