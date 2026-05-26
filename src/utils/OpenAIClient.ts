import { Storage } from "../storage/Storage";
import {
  DEFAULT_OPENAI_SETTINGS,
  sanitizeOpenAISettings,
  OPENAI_SETTINGS_KEY,
  type OpenAISettings,
} from "../settings/openai";

type OpenAIChatCompletionsResponse = {
  choices?: Array<{
    message?: {
      content?: string;
      tool_calls?: OpenAIToolCall[];
    };
  }>;
};

export type OpenAIChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
};

export type OpenAIToolDefinition = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type OpenAIToolCall = {
  id?: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

export class OpenAIClient {
  private storage = new Storage();

  async getSettings(): Promise<OpenAISettings> {
    const settings = await this.storage.getJSON(
      OPENAI_SETTINGS_KEY,
      DEFAULT_OPENAI_SETTINGS
    );

    return sanitizeOpenAISettings(settings);
  }

  async saveSettings(settings: OpenAISettings) {
    await this.storage.setJSON(OPENAI_SETTINGS_KEY, sanitizeOpenAISettings(settings));
  }

  async sendRequest(prompt: string): Promise<OpenAIChatCompletionsResponse> {
    return this.sendChatRequest({
      messages: [
        {
          role: "system",
          content: "You are a browser bookmark manager",
        },
        { role: "user", content: prompt },
      ],
      responseFormat: { type: "json_object" },
    });
  }

  async sendToolRequest({
    messages,
    tools,
    toolChoice,
  }: {
    messages: OpenAIChatMessage[];
    tools: OpenAIToolDefinition[];
    toolChoice?: string;
  }): Promise<OpenAIChatCompletionsResponse> {
    return this.sendChatRequest({
      messages,
      tools,
      toolChoice,
    });
  }

  private async sendChatRequest({
    messages,
    responseFormat,
    tools,
    toolChoice,
  }: {
    messages: OpenAIChatMessage[];
    responseFormat?: Record<string, unknown>;
    tools?: OpenAIToolDefinition[];
    toolChoice?: string;
  }): Promise<OpenAIChatCompletionsResponse> {
    const settings = await this.getSettings();

    if (!settings.token.trim()) {
      throw new Error("OpenAI token is not configured");
    }

    const baseUrl = settings.baseUrl.replace(/\/$/, "");

    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.token.trim()}`,
      },
      body: JSON.stringify({
        model: settings.model.trim() || DEFAULT_OPENAI_SETTINGS.model,
        ...(responseFormat ? { response_format: responseFormat } : {}),
        messages,
        ...(tools ? { tools } : {}),
        ...(toolChoice
          ? {
              tool_choice: {
                type: "function",
                function: { name: toolChoice },
              },
            }
          : {}),
      }),
    });

    if (!response.ok) {
      throw new Error(`OpenAI request failed with ${response.status}`);
    }

    return (await response.json()) as OpenAIChatCompletionsResponse;
  }
}

export const openAIClient = new OpenAIClient();
