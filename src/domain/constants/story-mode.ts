export class StoryMode {
  private constructor() {}
  static readonly SEPARATE_PR = "separate_pr" as const;
  static readonly SHARED_PR = "shared_pr" as const;
  static readonly ALL = [StoryMode.SEPARATE_PR, StoryMode.SHARED_PR] as const;
}
