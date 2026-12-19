import Link from "next/link";
import { storyRunStateLabel } from "@/lib/labels";
import { Card, CardContent } from "@/components/ui/card";
import type { TaskDetail } from "@/presentation/dto";

export function TaskStories({ detail }: { detail: TaskDetail }) {
  const data = detail.stories;
  if (!data?.execution || !detail.plan?.stories) return null;

  return (
    <Card className="min-w-0">
      <CardContent className="space-y-4">
        <h2>Tiến độ stories</h2>
        <p className="text-sm text-muted-foreground">
          {data.execution.selection.mode === "shared_pr"
            ? "Một PR cho toàn feature · checkpoint từng story"
            : "PR riêng từng story"}
        </p>
        {data.execution.selection.mode === "shared_pr" &&
          detail.task.status !== "completed" && (
            <p className="text-xs">
              Story hoàn thành là checkpoint cục bộ. Feature chưa được bàn giao.
            </p>
          )}
        {detail.plan.stories.map((story) => {
          const run = data.runs.find(
              (candidate) => candidate.storyId === story.id,
            ),
            selected = data.execution!.selection.storyIds.includes(story.id);

          return (
            <div
              key={story.id}
              className="min-w-0 space-y-2 border-t pt-3 [overflow-wrap:anywhere]"
            >
              <h3>
                Story {story.id} ·{" "}
                {selected
                  ? storyRunStateLabel[run?.state ?? "pending"]
                  : "Chưa chọn"}
              </h3>
              <p className="text-sm">
                {story.title} · {story.points} point
              </p>
              {run?.commit && (
                <p className="text-xs text-muted-foreground">
                  Checkpoint commit: {run.commit.slice(0, 12)}
                </p>
              )}
              {run?.childTaskId && (
                <Link
                  className="block text-sm text-primary underline"
                  href={`/tasks/${run.childTaskId}`}
                >
                  Mở task của story {story.id}
                </Link>
              )}
              {run?.prUrl && (
                <a
                  className="block text-sm text-primary underline"
                  href={run.prUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Mở PR của story {story.id}
                </a>
              )}
              {run?.checkpointPath &&
                data.execution!.selection.mode === "shared_pr" && (
                  <a
                    className="block text-sm text-primary underline"
                    href={`/api/artifacts/${encodeURIComponent(run.checkpointArtifactId ?? `${detail.task.id}:story:${run.planVersion}:${run.storyId}`)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Mở checkpoint story {story.id}
                  </a>
                )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
