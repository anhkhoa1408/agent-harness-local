import type { ProviderId } from "./provider";

export class ModelTier {
  private constructor() {}
  static readonly STRONG = "strong" as const;
  static readonly STANDARD = "standard" as const;
  // Large-diff threshold for review escalation.
  static readonly LARGE_DIFF_LINES = 500 as const;
  static readonly WIDE_PLAN_AREAS = 3 as const;
  static readonly REPAIR_ESCALATION_ROUND = 3 as const;
  static readonly MODELS: Record<
    ProviderId,
    Record<"strong" | "standard", string>
  > = {
    claude: { strong: "opus", standard: "sonnet" },
    codex: { strong: "gpt-6-astra", standard: "gpt-6-luna" },
  };
}
