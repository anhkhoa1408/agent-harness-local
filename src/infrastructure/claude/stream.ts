import type { AgentEvent } from "../../application/execution-contracts";

export type ClaudeResultLine = {
  type: "result";
  isError: boolean;
  text: string;
  apiErrorStatus: number | null;
  structuredOutput: unknown;
  usage: unknown;
  denials: { tool: string; input: unknown }[];
};
export type ClaudeAuthFailure = { type: "auth_failed" };
export type ClaudeStreamItem =
  AgentEvent | ClaudeResultLine | ClaudeAuthFailure;

const syntheticTool = "StructuredOutput";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function contentBlocks(value: Record<string, unknown>): unknown[] {
  const message = value.message;

  if (!isRecord(message) || !Array.isArray(message.content)) return [];

  return message.content;
}

function parseResult(value: Record<string, unknown>): ClaudeResultLine {
  const denials = Array.isArray(value.permission_denials)
    ? value.permission_denials.filter(isRecord).map((denial) => ({
        tool: String(denial.tool_name),
        input: denial.tool_input,
      }))
    : [];

  return {
    type: "result",
    isError: value.is_error === true,
    text: typeof value.result === "string" ? value.result : "",
    apiErrorStatus:
      typeof value.api_error_status === "number"
        ? value.api_error_status
        : null,
    structuredOutput: value.structured_output,
    usage: value.usage,
    denials,
  };
}

export function parseClaudeLine(line: string): ClaudeStreamItem[] {
  let value: unknown;

  try {
    value = JSON.parse(line);
  } catch {
    return [];
  }

  if (!isRecord(value)) return [];

  if (value.type === "system" && value.subtype === "init") {
    const sessionId = String(value.session_id);

    return [
      { type: "started", data: { threadId: sessionId, turnId: sessionId } },
    ];
  }

  if (value.type === "assistant") {
    if (value.error === "authentication_failed") {
      return [{ type: "auth_failed" }];
    }

    const items: ClaudeStreamItem[] = [];

    for (const block of contentBlocks(value)) {
      if (!isRecord(block)) continue;

      if (block.type === "text" && typeof block.text === "string") {
        items.push({ type: "message", data: { text: block.text } });
      } else if (block.type === "tool_use" && block.name !== syntheticTool) {
        items.push({
          type: "tool",
          data: { method: String(block.name), input: block.input },
        });
      }
    }

    return items;
  }

  if (value.type === "result") return [parseResult(value)];

  return [];
}
