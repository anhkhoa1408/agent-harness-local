// Two-phase record for Git/GitHub side effects: intent before I/O, confirmed after.
export class EffectState {
  private constructor() {}
  static readonly INTENT = "intent" as const;
  static readonly CONFIRMED = "confirmed" as const;
}
