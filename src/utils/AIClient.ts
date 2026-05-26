import { Storage } from "../storage/Storage";
import {
  AI_SETTINGS_KEY,
  DEFAULT_AI_SETTINGS,
  getProviderOption,
  sanitizeAIProviderSettings,
  type AIProviderSettings,
} from "../settings/ai";

export type AIChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
};

export type AIToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type NormalizedToolCall = {
  id: string;
  name: string;
  arguments: unknown;
};

type OpenAIChatCompletionsResponse = {
  choices?: Array<{
    message?: {
      content?: string;
      tool_calls?: Array<{
        id?: string;
        type: "function";
        function: {
          name: string;
          arguments: string;
        };
      }>;
    };
  }>;
};

type AnthropicMessageResponse = {
  content?: Array<
    | {
        type: "text";
        text: string;
      }
    | {
        type: "tool_use";
        id: string;
        name: string;
        input: unknown;
      }
  >;
};

const parseJsonArguments = (raw: string) => {
  try {
    return JSON.parse(raw || "{}") as unknown;
  } catch {
    throw new Error("The AI provider returned invalid tool call JSON.");
  }
};

export class AIClient {
  private storage = new Storage();

  async getSettings(): Promise<AIProviderSettings> {
    const settings = await this.storage.getJSON<AIProviderSettings | null>(
      AI_SETTINGS_KEY,
      null
    );

    if (settings) {
      return sanitizeAIProviderSettings(settings);
    }

    return DEFAULT_AI_SETTINGS;
  }

  async saveSettings(settings: AIProviderSettings) {
    await this.storage.setJSON(
      AI_SETTINGS_KEY,
      sanitizeAIProviderSettings(settings)
    );
  }

  async createToolCall({
    messages,
    toolChoice,
    tools,
  }: {
    messages: AIChatMessage[];
    toolChoice: string;
    tools: AIToolDefinition[];
  }): Promise<NormalizedToolCall> {
    const settings = await this.getSettings();

    if (!settings.apiKey.trim()) {
      throw new Error(`${getProviderOption(settings.provider).label} API key is not configured`);
    }

    const option = getProviderOption(settings.provider);

    if (option.transport === "anthropic") {
      return this.createAnthropicToolCall({ messages, settings, toolChoice, tools });
    }

    return this.createOpenAICompatibleToolCall({
      messages,
      settings,
      toolChoice,
      tools,
    });
  }

  private async createOpenAICompatibleToolCall({
    messages,
    settings,
    toolChoice,
    tools,
  }: {
    messages: AIChatMessage[];
    settings: AIProviderSettings;
    toolChoice: string;
    tools: AIToolDefinition[];
  }): Promise<NormalizedToolCall> {
    const baseUrl = settings.baseUrl.replace(/\/$/, "");
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: settings.model,
        messages,
        tools: tools.map((tool) => ({
          type: "function",
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
          },
        })),
        tool_choice: {
          type: "function",
          function: { name: toolChoice },
        },
      }),
    });

    if (!response.ok) {
      throw new Error(
        `${getProviderOption(settings.provider).label} request failed with ${response.status}`
      );
    }

    const result = (await response.json()) as OpenAIChatCompletionsResponse;
    const toolCall = result.choices?.[0]?.message?.tool_calls?.find(
      (call) => call.function.name === toolChoice
    );

    if (!toolCall) {
      throw new Error(
        `${getProviderOption(settings.provider).label} did not return the requested tool call.`
      );
    }

    return {
      id: toolCall.id ?? `${toolChoice}-${Date.now()}`,
      name: toolCall.function.name,
      arguments: parseJsonArguments(toolCall.function.arguments),
    };
  }

  private async createAnthropicToolCall({
    messages,
    settings,
    toolChoice,
    tools,
  }: {
    messages: AIChatMessage[];
    settings: AIProviderSettings;
    toolChoice: string;
    tools: AIToolDefinition[];
  }): Promise<NormalizedToolCall> {
    const systemMessage = messages.find((message) => message.role === "system");
    const anthropicMessages = messages
      .filter((message) => message.role !== "system")
      .map((message) => ({
        role: message.role === "assistant" ? "assistant" : "user",
        content: message.content,
      }));
    const response = await fetch(`${settings.baseUrl.replace(/\/$/, "")}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
        "x-api-key": settings.apiKey.trim(),
      },
      body: JSON.stringify({
        model: settings.model,
        max_tokens: 4096,
        ...(systemMessage ? { system: systemMessage.content } : {}),
        messages: anthropicMessages,
        tools: tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          input_schema: tool.parameters,
        })),
        tool_choice: {
          type: "tool",
          name: toolChoice,
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Anthropic request failed with ${response.status}`);
    }

    const result = (await response.json()) as AnthropicMessageResponse;
    const toolUse = result.content?.find(
      (block) => block.type === "tool_use" && block.name === toolChoice
    );

    if (!toolUse || toolUse.type !== "tool_use") {
      throw new Error("Anthropic did not return the requested tool call.");
    }

    return {
      id: toolUse.id,
      name: toolUse.name,
      arguments: toolUse.input,
    };
  }
}

export const aiClient = new AIClient();
