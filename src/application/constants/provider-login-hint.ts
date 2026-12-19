export class ProviderLoginHint {
  private constructor() {}
  static readonly CLAUDE = "claude" as const;
  static readonly CODEX = "codex login" as const;
}
