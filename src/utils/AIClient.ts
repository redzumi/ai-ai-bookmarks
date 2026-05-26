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

export type AITextResponse = {
  content: string;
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
  const trimmed = raw.trim();

  try {
    return JSON.parse(trimmed || "{}") as unknown;
  } catch {
    const jsonStart = trimmed.indexOf("{");
    const jsonEnd = trimmed.lastIndexOf("}");

    if (jsonStart >= 0 && jsonEnd > jsonStart) {
      try {
        return JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1)) as unknown;
      } catch {
        // Fall through to the clearer error below.
      }
    }

    throw new Error("The AI provider returned invalid tool call JSON.");
  }
};

const shouldRetryWithoutToolChoice = (body: string) =>
  body.toLowerCase().includes("tool_choice");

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

  async sendTextRequest(messages: AIChatMessage[]): Promise<AITextResponse> {
    const settings = await this.getSettings();

    if (!settings.apiKey.trim()) {
      throw new Error(`${getProviderOption(settings.provider).label} API key is not configured`);
    }

    const option = getProviderOption(settings.provider);

    if (option.transport === "anthropic") {
      return this.sendAnthropicTextRequest(messages, settings);
    }

    return this.sendOpenAICompatibleTextRequest(messages, settings);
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
    const forceToolChoice = settings.provider !== "deepseek";
    const result = await this.sendOpenAICompatibleToolRequest({
      baseUrl,
      forceToolChoice,
      messages,
      settings,
      toolChoice,
      tools,
    });
    const message = result.choices?.[0]?.message;
    const toolCall = message?.tool_calls?.find(
      (call) => toolChoice === "auto" || call.function.name === toolChoice
    );

    if (toolCall) {
      return {
        id: toolCall.id ?? `${toolChoice}-${Date.now()}`,
        name: toolCall.function.name,
        arguments: parseJsonArguments(toolCall.function.arguments),
      };
    }

    if (message?.content) {
      if (toolChoice === "auto") {
        return {
          id: `answer_user-${Date.now()}`,
          name: "answer_user",
          arguments: { content: message.content },
        };
      }

      return {
        id: `${toolChoice}-${Date.now()}`,
        name: toolChoice,
        arguments: parseJsonArguments(message.content),
      };
    }

    throw new Error(
      `${getProviderOption(settings.provider).label} did not return a tool call.`
    );
  }

  private async sendOpenAICompatibleTextRequest(
    messages: AIChatMessage[],
    settings: AIProviderSettings
  ): Promise<AITextResponse> {
    const response = await fetch(
      `${settings.baseUrl.replace(/\/$/, "")}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${settings.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: settings.model,
          messages,
        }),
      }
    );

    if (!response.ok) {
      throw new Error(
        `${getProviderOption(settings.provider).label} request failed with ${
          response.status
        }: ${await response.text()}`
      );
    }

    const result = (await response.json()) as OpenAIChatCompletionsResponse;
    return {
      content:
        result.choices?.[0]?.message?.content ??
        "I could not produce a response.",
    };
  }

  private async sendOpenAICompatibleToolRequest({
    baseUrl,
    forceToolChoice,
    messages,
    settings,
    toolChoice,
    tools,
  }: {
    baseUrl: string;
    forceToolChoice: boolean;
    messages: AIChatMessage[];
    settings: AIProviderSettings;
    toolChoice: string;
    tools: AIToolDefinition[];
  }): Promise<OpenAIChatCompletionsResponse> {
    const body = {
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
      ...(forceToolChoice && toolChoice !== "auto"
        ? {
            tool_choice: {
              type: "function",
              function: { name: toolChoice },
            },
          }
        : {}),
    };
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.apiKey.trim()}`,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const responseBody = await response.text();

      if (forceToolChoice && shouldRetryWithoutToolChoice(responseBody)) {
        return this.sendOpenAICompatibleToolRequest({
          baseUrl,
          forceToolChoice: false,
          messages,
          settings,
          toolChoice,
          tools,
        });
      }

      throw new Error(
        `${getProviderOption(settings.provider).label} request failed with ${
          response.status
        }: ${responseBody}`
      );
    }

    return (await response.json()) as OpenAIChatCompletionsResponse;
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
        ...(toolChoice === "auto"
          ? { tool_choice: { type: "auto" } }
          : {
              tool_choice: {
                type: "tool",
                name: toolChoice,
              },
            }),
      }),
    });

    if (!response.ok) {
      throw new Error(`Anthropic request failed with ${response.status}`);
    }

    const result = (await response.json()) as AnthropicMessageResponse;
    const toolUse = result.content?.find(
      (block) =>
        block.type === "tool_use" &&
        (toolChoice === "auto" || block.name === toolChoice)
    );

    if (!toolUse || toolUse.type !== "tool_use") {
      if (toolChoice === "auto") {
        const text = result.content
          ?.filter(
            (block): block is { type: "text"; text: string } =>
              block.type === "text"
          )
          .map((block) => block.text)
          .join("\n");

        if (text) {
          return {
            id: `answer_user-${Date.now()}`,
            name: "answer_user",
            arguments: { content: text },
          };
        }
      }

      throw new Error("Anthropic did not return the requested tool call.");
    }

    return {
      id: toolUse.id,
      name: toolUse.name,
      arguments: toolUse.input,
    };
  }

  private async sendAnthropicTextRequest(
    messages: AIChatMessage[],
    settings: AIProviderSettings
  ): Promise<AITextResponse> {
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
        max_tokens: 2048,
        ...(systemMessage ? { system: systemMessage.content } : {}),
        messages: anthropicMessages,
      }),
    });

    if (!response.ok) {
      throw new Error(`Anthropic request failed with ${response.status}: ${await response.text()}`);
    }

    const result = (await response.json()) as AnthropicMessageResponse;
    return {
      content:
        result.content
          ?.filter(
            (block): block is { type: "text"; text: string } =>
              block.type === "text"
          )
          .map((block) => block.text)
          .join("\n") || "I could not produce a response.",
    };
  }
}

export const aiClient = new AIClient();
