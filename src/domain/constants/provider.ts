export class Provider {
  private constructor() {}
  static readonly CLAUDE = "claude" as const;
  static readonly CODEX = "codex" as const;
  static readonly ALL = [Provider.CLAUDE, Provider.CODEX] as const;
}

export type ProviderId = (typeof Provider.ALL)[number];
