"use client";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Repository, TaskWithProgress } from "@/presentation/dto";
import { FeedbackMessage } from "@/components/molecules/feedback-message";
import { api } from "@/lib/api";
import { usePolling } from "@/lib/use-polling";
import { NewTaskForm } from "@/components/organisms/workspace/new-task-form";
import { RepositoryForm } from "@/components/organisms/workspace/repository-form";
import { RepositoryManager } from "@/components/organisms/workspace/repository-manager";
import { TaskList } from "@/components/organisms/workspace/task-list";
import { WorkspaceOverview } from "@/components/organisms/workspace/workspace-overview";
import { WorkspaceDialog } from "@/components/organisms/workspace/workspace-dialog";
import { Button } from "@/components/ui/button";

const workspacePollIntervalMs = 3000;

export function WorkspacePage() {
  const router = useRouter();
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [tasks, setTasks] = useState<TaskWithProgress[]>([]);
  const [health, setHealth] = useState("offline");
  // One error for the page and both dialogs: it shows in whichever is open.
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [repositoryId, setRepositoryId] = useState("");
  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  const [repositoryDialogOpen, setRepositoryDialogOpen] = useState(false);
  const [repositoryDraft, setRepositoryDraft] = useState({
    path: "",
    base: "main",
    remote: "",
  });

  function load() {
    return Promise.all([
      api<Repository[]>("repositories"),
      api<TaskWithProgress[]>("tasks"),
      api<{ worker: string }>("health"),
      api<{ models?: unknown }>("settings"),
    ])
      .then(([nextRepositories, nextTasks, nextHealth, settings]) => {
        setRepositories(nextRepositories);
        setTasks(nextTasks);
        setHealth(nextHealth.worker);
        setConfigured(!!settings.models);
        setRepositoryId((previous) =>
          nextRepositories.some((repository) => repository.id === previous)
            ? previous
            : nextRepositories[0]?.id || "",
        );
      })
      .catch((loadError: unknown) => {
        setError(String(loadError));
      });
  }

  usePolling(load, workspacePollIntervalMs);

  async function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);

    try {
      const task = await api<TaskWithProgress>("tasks", "POST", {
        repositoryId,
        title: form.get("title"),
        requirement: form.get("requirement"),
        deliveryMode: form.get("deliveryMode"),
        splitIntoStories: form.get("splitIntoStories") === "on",
      });
      router.push(`/tasks/${task.id}`);
    } catch (submitError) {
      setError(String(submitError));
    } finally {
      setBusy(false);
    }
  }

  async function registerRepository(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const form = new FormData(event.currentTarget);

    try {
      const repository = await api<Repository>("repositories", "POST", {
        path: form.get("path"),
        baseBranch: form.get("base"),
        remote: form.get("remote") || null,
      });
      await load();
      setRepositoryId(repository.id);
      setError("");
      setRepositoryDialogOpen(false);
    } catch (registerError) {
      setError(String(registerError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <WorkspaceOverview tasks={tasks} health={health} />
      {error && !taskDialogOpen && !repositoryDialogOpen && (
        <FeedbackMessage tone="error">{error}</FeedbackMessage>
      )}
      {!configured && (
        <FeedbackMessage tone="info">
          Kiểm tra Model & skills trước khi bắt đầu.{" "}
          <Link href="/settings">Mở Model & skills →</Link>
        </FeedbackMessage>
      )}
      <div className="flex flex-wrap gap-3">
        <WorkspaceDialog
          open={taskDialogOpen}
          onOpenChange={setTaskDialogOpen}
          trigger={<Button>Tạo task mới</Button>}
          title="Tạo task mới"
          description="Giao yêu cầu cho agent trên repository đã đăng ký."
          error={error}
        >
          <NewTaskForm
            repos={repositories}
            repoId={repositoryId}
            onRepoChange={setRepositoryId}
            onSubmit={submitTask}
            busy={busy}
            configured={configured}
          />
        </WorkspaceDialog>
        <WorkspaceDialog
          open={repositoryDialogOpen}
          onOpenChange={setRepositoryDialogOpen}
          trigger={<Button variant="outline">Đăng ký repository</Button>}
          title="Đăng ký repository"
          description="Chọn repository Git local và nhánh nguồn để tạo task."
          error={error}
        >
          <RepositoryForm
            onSubmit={registerRepository}
            busy={busy}
            draft={repositoryDraft}
            onDraftChange={(field, value) =>
              setRepositoryDraft((previous) => ({
                ...previous,
                [field]: value,
              }))
            }
          />
        </WorkspaceDialog>
        <RepositoryManager
          repos={repositories}
          tasks={tasks}
          onRemove={async (repository) => {
            await api(
              `repositories/${encodeURIComponent(repository.id)}`,
              "DELETE",
            );
            await load();
          }}
        />
      </div>
      <TaskList tasks={tasks} repos={repositories} />
    </>
  );
}
