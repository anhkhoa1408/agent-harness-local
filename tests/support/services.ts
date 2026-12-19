import { createStoryGit } from "../../src/infrastructure/repositories/story-git";
import { PlanService as Plans } from "../../src/application/planning";
import { StoryService as Stories } from "../../src/application/stories";
import { TaskService as Tasks } from "../../src/application/tasks";
import { createRepositories } from "../../src/infrastructure/persistence/repositories";
import { validation } from "../../src/infrastructure/validation/gateway";
import { systemRuntime } from "../../src/infrastructure/runtime/system";
import type { Store } from "../../src/infrastructure/persistence/store";
import type { StoryRepositoryPort } from "../../src/application/ports";
export class PlanService extends Plans {
  constructor(store: Store, stories: Stories) {
    super(createRepositories(store), stories, validation, systemRuntime);
  }
}
export class StoryService extends Stories {
  constructor(
    store: Store,
    repository: {
      readGit: typeof import("../../src/infrastructure/repositories/git").gitText;
      fingerprintWorktree: StoryRepositoryPort["fingerprintWorktree"];
    },
  ) {
    super(
      createRepositories(store),
      createStoryGit(repository.readGit, repository.fingerprintWorktree),
      validation,
      systemRuntime,
    );
  }
}
export class TaskService extends Tasks {
  constructor(
    store: Store,
    repository: {
      readGit: typeof import("../../src/infrastructure/repositories/git").gitText;
    },
  ) {
    const data = createRepositories(store);
    super(data, createStoryGit(repository.readGit), validation);
  }
}
