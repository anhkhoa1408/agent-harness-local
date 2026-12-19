"use client";
import { TaskStories } from "@/components/organisms/task-detail/task-stories";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { FormField } from "@/components/molecules/form-field";
import { SelectField } from "@/components/molecules/select-field";
import { FeedbackMessage } from "@/components/molecules/feedback-message";
import { StatusBadge } from "@/components/molecules/status-badge";
import { TaskDetailLayout } from "@/components/templates/task-detail-layout";
import { ArrowLeft } from "lucide-react";
import { Pipeline } from "@/components/organisms/pipeline";
import { useTaskDetail } from "@/components/organisms/task-detail/use-task-detail";
import { taskReasonHelp } from "@/components/organisms/task-detail/reason-help";
import { providerModeSummary } from "@/components/organisms/task-detail/route-label";
import { TaskRequests } from "@/components/organisms/task-detail/task-requests";
import { TaskEvidence } from "@/components/organisms/task-detail/task-evidence";
import { TaskTimeline } from "@/components/organisms/task-detail/task-timeline";

export function TaskDetailPage({ id }: { id: string }) {
  const { detail, events, error, busy, command } = useTaskDetail(id);

  if (!detail)
    return (
      <FeedbackMessage tone={error ? "error" : "info"}>
        {error || "Đang tải task…"}
      </FeedbackMessage>
    );
  const { task, analysis, delivery } = detail;
  const terminal = ["completed", "cancelled"].includes(task.status);
  const providerSummary = providerModeSummary(task.providers);

  return (
    <>
      <Link
        href="/"
        aria-label="← Workspace"
        className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-primary"
      >
        <ArrowLeft aria-hidden="true" className="size-3" />
        <span>Workspace</span>
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="mb-2 text-[10px] font-semibold tracking-[0.2em] text-primary">
            FEATURE TASK · {id.slice(0, 8)}
          </p>
          <h1 className="break-words">{task.title}</h1>
          <p className="mt-2 break-all text-xs text-muted-foreground">
            {task.branch}
          </p>
          {providerSummary && (
            <p className="mt-1 text-xs text-muted-foreground">
              {providerSummary}
            </p>
          )}
        </div>
        {delivery?.mode === "local" ? (
          <Badge variant="outline" className="border-primary/30 text-primary">
            Đã bàn giao local
          </Badge>
        ) : (
          <StatusBadge status={task.status} />
        )}
      </div>
      <div className="min-w-0">
        {detail.stories?.execution?.selection.mode === "separate_pr" ? (
          <p className="text-sm text-muted-foreground">
            Pipeline thực thi nằm trong từng task của story.
          </p>
        ) : (
          <Pipeline nodes={detail.pipeline} />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {task.status === "running" && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => command("pause")}
          >
            Tạm dừng
          </Button>
        )}
        {["paused", "interrupted", "blocked"].includes(task.status) && (
          <Button
            variant="secondary"
            disabled={busy || task.reason === "runtime_state_unknown"}
            onClick={() => command("resume")}
          >
            Tiếp tục
          </Button>
        )}
        {!terminal && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => command("cancel")}
          >
            Hủy task
          </Button>
        )}
        <span className="text-xs text-muted-foreground sm:ml-auto">
          Repair {task.repairCount} · Plan v{task.planVersion ?? "—"}
        </span>
      </div>
      {error && <FeedbackMessage tone="error">{error}</FeedbackMessage>}
      {task.reason && (
        <FeedbackMessage tone="error">
          <strong>{task.reason}</strong>
          <p>{taskReasonHelp(task.reason)}</p>
          {task.stage === "deliver" && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => command("configure", { deliveryMode: "local" })}
            >
              Chuyển bàn giao local
            </Button>
          )}
        </FeedbackMessage>
      )}
      <Card>
        <CardContent>
          <FormField id="task-execution-mode" label="Chế độ thực thi">
            <SelectField
              id="task-execution-mode"
              label="Chế độ thực thi"
              value={task.executionMode ?? "manual"}
              disabled={busy || terminal || task.status === "running"}
              onValueChange={(value) =>
                void command("configure", { executionMode: value })
              }
              options={[
                { value: "manual", label: "Duyệt quyền khi cần" },
                { value: "auto", label: "Auto sau khi duyệt Plan" },
              ]}
            />
          </FormField>
        </CardContent>
      </Card>
      <TaskStories detail={detail} />
      {task.featureId && (
        <Link
          className="text-sm text-primary underline"
          href={`/tasks/${task.featureId}`}
        >
          Mở feature chứa story này
        </Link>
      )}
      <TaskRequests
        task={task}
        analysis={analysis}
        approvals={detail.approvals}
        busy={busy}
        command={command}
      />
      <TaskDetailLayout
        primary={<TaskEvidence detail={detail} busy={busy} command={command} />}
        timeline={
          <TaskTimeline events={events} executionMode={task.executionMode} />
        }
      />
    </>
  );
}
