export class ClaudeEnvironment {
  private constructor() {}
  static readonly ALLOWED_KEYS = [
    "HOME",
    "PATH",
    "USER",
    "LOGNAME",
    "CLAUDE_CONFIG_DIR",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "TMPDIR",
    "LANG",
  ] as const;
}
