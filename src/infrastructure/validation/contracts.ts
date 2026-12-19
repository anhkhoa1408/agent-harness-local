import { ExecutionMode } from "../../domain/constants/execution-mode";
import { ValidationLimits } from "../../domain/constants/validation-limits";
import { StoryMode } from "../../domain/constants/story-mode";
import {
  stages,
  aiStages,
  statuses,
  type AiStage,
  type Analysis,
  type ControlCommand,
  type NewTask,
  type Plan,
  type RepoProfile,
  type Repository,
  type Review,
  type Story,
  type StorySelection,
  type Task,
  type VisualReview,
} from "../../domain/contracts";

import { z } from "zod";
const StageSchema = z.enum(stages);
const StatusSchema = z.enum(statuses);
export const ModelChoiceSchema = z.object({
  model: z.string().min(1),
  effort: z.string().min(1),
});
export const ModelMapSchema = z.object(
  Object.fromEntries(
    aiStages.map((aiStage) => [aiStage, ModelChoiceSchema]),
  ) as Record<AiStage, typeof ModelChoiceSchema>,
);
export const ExecutionModeSchema = z.enum(ExecutionMode.ALL);
export const NewTaskSchema = z.object({
  splitIntoStories: z.boolean().optional(),
  featureId: z.string().optional(),
  storyId: z.string().optional(),
  repositoryId: z.string().min(1),
  title: z.string().trim().min(1).max(ValidationLimits.MAX_TITLE_CHARACTERS),
  requirement: z
    .string()
    .trim()
    .min(1)
    .max(ValidationLimits.MAX_REQUIREMENT_CHARACTERS),
  sourceCommit: z.string().regex(/^[a-f0-9]{40,64}$/),
  targetBranch: z.string().min(1),
  deliveryMode: z.enum(["github", "local"]),
  executionMode: ExecutionModeSchema.optional(),
  models: ModelMapSchema,
}) satisfies z.ZodType<NewTask>;
export const TaskSchema = NewTaskSchema.extend({
  id: z.string().min(1),
  stage: StageSchema,
  status: StatusSchema,
  reason: z.string().nullable(),
  revision: z.number().int().nonnegative(),
  planVersion: z.number().int().positive().nullable(),
  approvedPlanVersion: z.number().int().positive().nullable(),
  repairCount: z.number().int().nonnegative(),
  worktree: z.string().nullable(),
  branch: z.string().min(1),
  resumeStage: StageSchema.nullable(),
  providers: z
    .object({
      mode: z.enum(["split", "claude_only", "codex_only"]),
      selfReview: z.boolean(),
    })
    .optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
}) satisfies z.ZodType<Task>;
export const ControlCommandSchema = z.object({
  id: z.string().min(1).max(ValidationLimits.MAX_COMMAND_ID_CHARACTERS),
  taskId: z.string().min(1),
  kind: z.enum([
    "start",
    "answer",
    "approve",
    "pause",
    "resume",
    "cancel",
    "configure",
    "grant",
    "comment",
    "revise",
  ]),
  expectedRevision: z.number().int().nonnegative(),
  payload: z.unknown(),
}) satisfies z.ZodType<ControlCommand>;
export const RepositorySchema = z.object({
  id: z.string(),
  root: z.string(),
  baseBranch: z.string(),
  remote: z.string().nullable(),
  head: z.string(),
  dirty: z.boolean(),
}) satisfies z.ZodType<Repository>;
export const CommandSpecSchema = z.object({
  id: z.string().min(1),
  executable: z.string().min(1),
  args: z.array(z.string()),
  cwd: z.string().min(1),
  envNames: z.array(z.string()),
  timeoutMs: z
    .number()
    .int()
    .min(ValidationLimits.MIN_CHECK_TIMEOUT_MS)
    .max(ValidationLimits.MAX_CHECK_TIMEOUT_MS),
  reportPath: z.string().nullable(),
});
export const RepoProfileSchema = z.object({
  repositoryId: z.string(),
  sourceCommit: z.string(),
  languages: z.array(z.string()),
  areas: z.array(z.object({ path: z.string(), purpose: z.string() })),
  commands: z.array(CommandSpecSchema),
  prerequisites: z.array(z.string()),
  evidence: z.array(z.object({ path: z.string(), reason: z.string() })),
  unknowns: z.array(z.string()),
}) satisfies z.ZodType<RepoProfile>;
export const CheckSpecSchema = CommandSpecSchema.extend({
  kind: z.enum(["unit", "integration", "e2e", "build", "typecheck"]),
  required: z.boolean(),
  minimumTests: z.number().int().nonnegative(),
  reportFormat: z.enum(["junit", "tap", "exit-code"]),
  successPattern: z.string().nullable(),
});
export const UiVerificationSchema = z.object({
  screenshots: z
    .array(
      z.object({
        id: z
          .string()
          .regex(/^[a-zA-Z0-9_-]+$/)
          .max(ValidationLimits.MAX_SCREENSHOT_ID_CHARACTERS),
        checkId: z.string().min(1),
        path: z.string().min(1),
        criterionIds: z.array(z.string().min(1)).min(1),
        viewport: z.object({
          width: z
            .number()
            .int()
            .min(1)
            .max(ValidationLimits.MAX_VIEWPORT_PIXELS),
          height: z
            .number()
            .int()
            .min(1)
            .max(ValidationLimits.MAX_VIEWPORT_PIXELS),
        }),
        referencePath: z.string().min(1).nullable(),
      }),
    )
    .min(1)
    .max(ValidationLimits.MAX_SELECTED_SCREENSHOTS),
});
export const VisualReviewSchema = z.object({
  screenshots: z
    .array(
      z.object({
        id: z.string(),
        passed: z.boolean(),
        evidence: z
          .string()
          .trim()
          .min(1)
          .max(ValidationLimits.MAX_VISUAL_EVIDENCE_CHARACTERS),
      }),
    )
    .max(ValidationLimits.MAX_SELECTED_SCREENSHOTS),
}) satisfies z.ZodType<VisualReview>;
export const StorySchema = z.object({
  id: z
    .string()
    .min(1)
    .max(ValidationLimits.MAX_STORY_ID_CHARACTERS)
    .regex(/^[a-zA-Z0-9_-]+$/),
  title: z.string().min(1),
  outcome: z.string().min(1),
  points: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(5),
    z.literal(8),
  ]),
  dependsOn: z.array(z.string()),
  criterionIds: z.array(z.string()).min(1),
  stepIds: z.array(z.string()).min(1),
}) satisfies z.ZodType<Story>;
export const StorySelectionSchema = z.object({
  planVersion: z.number().int().positive(),
  storyIds: z.array(z.string()).min(1),
  mode: z.enum(StoryMode.ALL),
  continueAutomatically: z.boolean().default(false),
}) satisfies z.ZodType<StorySelection>;
export const PlanSchema = z.object({
  stories: z.array(StorySchema).min(1).optional(),
  taskId: z.string(),
  version: z.number().int().positive(),
  sourceCommit: z.string(),
  scope: z.string().min(1),
  outOfScope: z.array(z.string()),
  criteria: z.array(
    z.object({
      id: z.string().min(1),
      description: z.string().min(1),
      checkIds: z.array(z.string()),
    }),
  ),
  steps: z.array(
    z.object({
      id: z.string().min(1),
      description: z.string().min(1),
      files: z.array(z.string()),
      dependsOn: z.array(z.string()),
      inputs: z.string().min(1),
      outputs: z.string().min(1),
      verification: z.string().min(1),
    }),
  ),
  checks: z.array(CheckSpecSchema),
  uiVerification: UiVerificationSchema.nullable().optional(),
  dependencies: z.array(z.string()),
  environment: z.array(z.string()),
  unresolved: z.array(z.string()),
}) satisfies z.ZodType<Plan>;
export const AnalysisSchema = z.object({
  requirement: z.string().min(1),
  questions: z.array(
    z.object({
      id: z.string(),
      question: z.string(),
      recommendation: z.string(),
    }),
  ),
}) satisfies z.ZodType<Analysis>;
export const ReviewSchema = z.object({
  taskId: z.string(),
  fingerprint: z.string(),
  planVersion: z.number().int().positive(),
  findings: z.array(
    z.object({
      id: z.string(),
      severity: z.enum(["critical", "important", "minor"]),
      criterionId: z.string().nullable(),
      path: z.string(),
      line: z.number().int().nonnegative(),
      description: z.string(),
      evidence: z.string(),
      status: z.enum(["open", "resolved", "disputed"]),
    }),
  ),
  criteria: z.array(
    z.object({ id: z.string(), passed: z.boolean(), evidence: z.string() }),
  ),
  verdict: z.enum(["pass", "changes_requested", "needs_input"]),
}) satisfies z.ZodType<Review>;
export const PlanCommentInputSchema = z.object({
  version: z.number().int().positive(),
  target: z.string().min(1),
  text: z
    .string()
    .trim()
    .min(1)
    .max(ValidationLimits.MAX_PLAN_COMMENT_CHARACTERS),
});
