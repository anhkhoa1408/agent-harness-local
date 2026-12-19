import { TaskReason } from "../../domain/constants/task-reason";
import { TaskStatus } from "../../domain/constants/task-status";
import { AttemptStatus } from "../../domain/constants/attempt-status";
import { RecordKind } from "./constants/record-kind";
import { ApplicationErrorCode } from "../../application/constants/index";
import type { DatabaseSync } from "node:sqlite";
import { transaction } from "./database";

export function createRepositoryRegistry(db: DatabaseSync) {
  return {
    removeRepository(repositoryId: string): string[] {
      return transaction(db, () => {
        if (
          !db
            .prepare("SELECT 1 FROM records WHERE kind=? AND id=?")
            .get(RecordKind.REPOSITORY, repositoryId)
        )
          throw new Error(ApplicationErrorCode.REPOSITORY_NOT_FOUND);
        const tasks = db
          .prepare(
            "SELECT id,body FROM tasks WHERE json_extract(body,'$.repositoryId')=?",
          )
          .all(repositoryId) as { id: string; body: string }[];

        for (const task of tasks) {
          const state = JSON.parse(task.body);
          const latestAttempt = db
            .prepare(
              "SELECT json_extract(body,'$.status') AS status FROM records WHERE kind=? AND json_extract(body,'$.taskId')=? ORDER BY rowid DESC LIMIT 1",
            )
            .get(RecordKind.ATTEMPT, task.id) as { status: string } | undefined;
          const exclusion = db
            .prepare("SELECT 1 FROM records WHERE kind=? AND id=?")
            .get(RecordKind.EXCLUSION, task.id);
          const activeCommand = db
            .prepare(
              "SELECT 1 FROM commands WHERE task_id=? AND state='running'",
            )
            .get(task.id);
          if (
            state.status === TaskStatus.RUNNING ||
            exclusion ||
            activeCommand ||
            (latestAttempt?.status === AttemptStatus.RUNNING &&
              state.reason !== TaskReason.HOST_RESTART_CONFIRMED)
          )
            throw new Error(ApplicationErrorCode.REPOSITORY_BUSY);
        }

        for (const { id } of tasks) {
          db.prepare("DELETE FROM events WHERE task_id=?").run(id);
          db.prepare("DELETE FROM commands WHERE task_id=?").run(id);
          db.prepare(
            `DELETE FROM records WHERE id=? OR substr(id,1,length(?)+1)=? || ':'
            OR json_extract(body,'$.taskId')=? OR json_extract(body,'$.featureId')=?`,
          ).run(id, id, id, id, id);
          db.prepare("DELETE FROM tasks WHERE id=?").run(id);
        }

        db.prepare(
          "DELETE FROM records WHERE kind=? AND (json_extract(body,'$.repositoryId')=? OR substr(id,1,length(?)+1)=? || ':')",
        ).run(RecordKind.PROFILE, repositoryId, repositoryId, repositoryId);
        db.prepare("DELETE FROM records WHERE kind=? AND id=?").run(
          RecordKind.REPOSITORY,
          repositoryId,
        );

        return tasks.map((task) => task.id);
      });
    },
  };
}
