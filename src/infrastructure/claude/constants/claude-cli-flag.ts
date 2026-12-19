export class ClaudeCliFlag {
  private constructor() {}
  static readonly PRINT = "-p" as const;
  static readonly OUTPUT_FORMAT = "--output-format" as const;
  static readonly VERBOSE = "--verbose" as const;
  static readonly MODEL = "--model" as const;
  static readonly EFFORT = "--effort" as const;
  static readonly APPEND_SYSTEM_PROMPT_FILE =
    "--append-system-prompt-file" as const;
  static readonly JSON_SCHEMA = "--json-schema" as const;
  static readonly PERMISSION_MODE = "--permission-mode" as const;
  static readonly SETTING_SOURCES = "--setting-sources" as const;
  static readonly STRICT_MCP_CONFIG = "--strict-mcp-config" as const;
  static readonly TOOLS = "--tools" as const;
  static readonly ALLOWED_TOOLS = "--allowedTools" as const;
  static readonly READ_TOOLS = ["Read", "Glob", "Grep"] as const;
  static readonly WRITE_TOOLS = [
    "Read",
    "Glob",
    "Grep",
    "Edit",
    "Write",
    "Bash",
  ] as const;
}
