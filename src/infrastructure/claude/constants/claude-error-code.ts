export class ClaudeErrorCode {
  private constructor() {}
  static readonly UNAUTHENTICATED =
    "provider_unavailable: claude unauthenticated" as const;
  static readonly MODEL_UNAVAILABLE = "model_unavailable" as const;
  static readonly OUTPUT_INVALID = "claude_output_invalid" as const;
  static readonly INVALID_ALLOWED_COMMAND =
    "claude_invalid_allowed_command" as const;
}
