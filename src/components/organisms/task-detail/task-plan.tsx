import { useState } from "react";
import type { StorySelection } from "@/presentation/dto";
import { StoryPicker, validStorySelection } from "./story-picker";
import { Button } from "@/components/ui/button";

import { EmptyState } from "@/components/molecules/empty-state";
import type { TaskCommand } from "@/components/organisms/task-detail/types";
import type { TaskDetail } from "@/presentation/dto";
import { UiVerificationPlan } from "./ui-verification";
import { PlanStepCard } from "./plan-step-card";
import { PlanCommentForm, PlanCommentList } from "./plan-comments";

export function TaskPlan({
  task,
  plan,
  comments,
  stories,
  busy,
  command,
}: Pick<TaskDetail, "task" | "plan" | "comments" | "stories"> & {
  busy: boolean;
  command: TaskCommand;
}) {
  const [selection, setSelection] = useState<StorySelection>({
    storyIds: [],
    mode: "separate_pr",
    continueAutomatically: false,
    ...stories?.execution?.selection,
    planVersion: plan?.version ?? 1,
  });
  const currentComments = comments.filter(
    (comment) => comment.version === plan?.version,
  );
  const editable =
    task.stage === "plan" &&
    ["waiting_approval", "waiting_input"].includes(task.status);

  return plan ? (
    <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
      <h2>{plan.scope}</h2>
      <p className="break-words text-xs text-muted-foreground">
        Source {plan.sourceCommit.slice(0, 12)} · Version {plan.version}
      </p>
      {task.splitIntoStories && editable && plan.stories && (
        <StoryPicker
          plan={plan}
          selection={selection}
          onChange={setSelection}
          disabled={busy}
          locked={stories?.runs.some(
            (run) => run.state !== "pending" || !!run.childTaskId,
          )}
        />
      )}
      <h3>Acceptance criteria</h3>
      {plan.criteria.map((criterion) => (
        <p key={criterion.id}>
          <strong>{criterion.id}</strong> {criterion.description}
          <br />
          <small>{criterion.checkIds.join(", ")}</small>
        </p>
      ))}
      <h3>Các bước thực hiện</h3>
      <ol aria-label="Các bước thực hiện" className="space-y-4">
        {plan.steps.map((step) => (
          <PlanStepCard key={step.id} step={step} />
        ))}
      </ol>
      <h3>Test plan</h3>
      {plan.checks.map((check) => (
        <pre key={check.id}>
          {check.id} · {check.kind} · {check.required ? "required" : "optional"}
          {`\n`}
          {JSON.stringify([check.executable, ...check.args])}
          {`\n`}cwd: {check.cwd} · timeout: {check.timeoutMs}ms · min tests:{" "}
          {check.minimumTests}
        </pre>
      ))}
      <UiVerificationPlan plan={plan} />
      <h3>Phạm vi ngoài / môi trường</h3>
      <pre>
        {JSON.stringify(
          {
            outOfScope: plan.outOfScope,
            dependencies: plan.dependencies,
            environment: plan.environment,
            unresolved: plan.unresolved,
          },
          null,
          2,
        )}
      </pre>
      <h3>Góp ý Plan</h3>
      {comments.length === 0 && (
        <p className="break-words text-xs text-muted-foreground">
          Chưa có comment.
        </p>
      )}
      <PlanCommentList comments={comments} />
      {editable && (
        <PlanCommentForm plan={plan} busy={busy} command={command} />
      )}
      {editable && currentComments.length > 0 && (
        <>
          <p className="break-words text-xs text-muted-foreground">
            Có góp ý cho version hiện tại. Yêu cầu sửa để tạo Plan mới trước khi
            duyệt.
          </p>
          <Button
            disabled={busy}
            onClick={() => command("revise", { version: plan.version })}
          >
            Yêu cầu sửa plan
          </Button>
        </>
      )}
      {task.status === "waiting_approval" && (
        <Button
          variant="default"
          disabled={
            busy ||
            currentComments.length > 0 ||
            (!!task.splitIntoStories && !validStorySelection(plan, selection))
          }
          onClick={() =>
            command("approve", {
              version: plan.version,
              ...(task.splitIntoStories ? { selection } : {}),
            })
          }
        >
          Duyệt plan
        </Button>
      )}
    </div>
  ) : (
    <EmptyState
      title="Chưa có Plan"
      description="Plan sẽ xuất hiện sau khi requirement đã rõ."
    />
  );
}
