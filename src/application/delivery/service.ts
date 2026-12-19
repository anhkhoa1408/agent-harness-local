import {
  commitEffectKey,
  planKey,
  pullRequestEffectKey,
  pushEffectKey,
} from "../../domain/utils/record-key";
import {
  ApplicationErrorCode,
  EffectState,
  EventType,
} from "../constants/index";
import type { Task, Plan, Repository, Review } from "../../domain/contracts";
import type { CheckResult } from "../../domain/evidence";
import { evidenceExclusions } from "../../domain/evidence";
import { acceptanceErrors } from "../../domain/acceptance";
import type { ApplicationStore } from "../ports";
import type { ValidationPort } from "../validation";
import type { DeliveryDependencies, Delivery, GitHubPort } from "./types";
import { renderReport } from "./report";

type DeliveryOptions = {
  github?: GitHubPort;
  repositoryName?: (url: string) => string;
  plan?: Plan;
  effectPrefix?: string;
  reportName?: string;
  commitMessage?: string;
  reportAppendix?: string;
};

// Each Git/GitHub effect writes an intent record before I/O and a confirmed
// record after it, so a retry after a crash never commits, pushes or opens a
// pull request twice.
export function createDelivery(
  store: ApplicationStore,
  io: DeliveryDependencies,
  validation: ValidationPort,
  options: DeliveryOptions = {},
) {
  function hasSelfReview(task: Task) {
    if (task.providers?.selfReview) return true;
    let after = 0;

    for (;;) {
      const page = store.events.list(task.id, after);

      if (!page.length) return false;

      if (page.some((event) => event.type === EventType.SELF_REVIEW))
        return true;
      after = page[page.length - 1].seq;
    }
  }

  // Checks acceptance, image evidence, branch and scope; returns the files to commit.
  async function verifyDeliverable(
    task: Task,
    path: string,
    plan: Plan,
    review: Review,
    checks: CheckResult[],
    exclusions: string[],
    fingerprint: string,
  ) {
    const errors = acceptanceErrors(task, plan, checks, review, fingerprint);

    if (errors.length) throw new Error(`acceptance_failed:${errors.join(",")}`);
    await io.artifacts.verifyImages(checks);

    if ((await io.git.branch(path)) !== task.branch)
      throw new Error(ApplicationErrorCode.BRANCH_COLLISION);
    const changed = [
      ...(await io.git.changedFiles(path, task.sourceCommit)).split("\n"),
      ...(await io.git.untrackedFiles(path)).split("\n"),
    ]
      .filter(Boolean)
      .filter((file) => !exclusions.includes(file));
    const allowed = plan.steps.flatMap((step) => step.files);

    if (
      changed.some(
        (file) =>
          !allowed.some(
            (allowedPath) =>
              file === allowedPath ||
              (allowedPath.endsWith("/") && file.startsWith(allowedPath)),
          ),
      )
    )
      throw new Error(ApplicationErrorCode.SCOPE_CHANGED_REQUIRES_PLAN);

    return changed;
  }

  // Returns the commit that holds the delivered changes.
  async function commitChanges(
    task: Task,
    path: string,
    changed: string[],
    fingerprintBefore: string,
    currentFingerprint: () => Promise<string>,
  ) {
    const commitMessage =
      options.commitMessage ??
      `feat: ${task.title}\n\nHarness-Task: ${task.id}`;
    const commitKey = commitEffectKey(
      options.effectPrefix ?? task.id,
      fingerprintBefore,
    );
    const commitEffect = store.effects.get(commitKey);
    let head = await io.git.head(path);

    if (commitEffect?.state === EffectState.CONFIRMED) {
      if (head !== commitEffect.commit)
        throw new Error(ApplicationErrorCode.LOCAL_HEAD_CHANGED);

      return head;
    }

    const parent = commitEffect?.parent ?? head;

    if (!commitEffect)
      store.effects.put(commitKey, { state: EffectState.INTENT, parent });

    if (head !== parent) {
      if ((await io.git.headMessage(path)) !== commitMessage)
        throw new Error(ApplicationErrorCode.LOCAL_HEAD_CHANGED);
    } else if ((await io.git.status(path)) && changed.length) {
      await io.git.stageFiles(path, changed);
      await io.git.commit(path, commitMessage);
      head = await io.git.head(path);
    }

    if ((await currentFingerprint()) !== fingerprintBefore)
      throw new Error(ApplicationErrorCode.SOURCE_CHANGED_DURING_COMMIT);
    store.effects.put(commitKey, {
      state: EffectState.CONFIRMED,
      parent,
      commit: head,
    });

    return head;
  }

  async function pushBranch(
    task: Task,
    path: string,
    remote: string,
    head: string,
    signal: AbortSignal,
  ) {
    const remoteHead = () => io.git.remoteHead(path, remote, task.branch);
    const pushKey = pushEffectKey(task.id, head, task.branch);
    const pushEffect = store.effects.get(pushKey);
    const actual = await remoteHead();

    if (actual && actual !== head)
      throw new Error(ApplicationErrorCode.REMOTE_HEAD_CHANGED);

    if (!actual) {
      if (pushEffect?.state === EffectState.CONFIRMED)
        throw new Error(ApplicationErrorCode.REMOTE_HEAD_CHANGED);
      store.effects.put(pushKey, {
        state: EffectState.INTENT,
        commit: head,
        head: task.branch,
      });
      signal.throwIfAborted();
      await io.git.push(path, remote, task.branch);
    }

    if ((await remoteHead()) !== head)
      throw new Error(ApplicationErrorCode.REMOTE_HEAD_CHANGED);
    store.effects.put(pushKey, { state: EffectState.CONFIRMED, commit: head });
  }

  // Returns the pull request URL for the pushed head.
  async function openPullRequest(
    task: Task,
    repositoryFullName: string,
    head: string,
    reportPath: string,
    signal: AbortSignal,
  ) {
    const github = options.github ?? io.github;
    const prKey = pullRequestEffectKey(
      task.id,
      head,
      task.branch,
      task.targetBranch,
    );
    let existing = await github.findPullRequest(
      repositoryFullName,
      task.branch,
      task.targetBranch,
    );

    if (existing && existing.headCommit !== head)
      throw new Error(ApplicationErrorCode.PULL_REQUEST_HEAD_CHANGED);

    if (!existing) {
      store.effects.put(prKey, {
        state: EffectState.INTENT,
        commit: head,
        head: task.branch,
        base: task.targetBranch,
      });
      signal.throwIfAborted();
      await github.createPullRequest({
        repo: repositoryFullName,
        head: task.branch,
        base: task.targetBranch,
        title: task.title,
        bodyFile: reportPath,
      });
      existing = await github.findPullRequest(
        repositoryFullName,
        task.branch,
        task.targetBranch,
      );

      if (!existing || existing.headCommit !== head)
        throw new Error(ApplicationErrorCode.PULL_REQUEST_UNCONFIRMED);
    }

    store.effects.put(prKey, {
      state: EffectState.CONFIRMED,
      url: existing.url,
      commit: head,
    });

    return existing.url;
  }

  return async function deliver(
    task: Task,
    signal: AbortSignal,
  ): Promise<Delivery> {
    signal.throwIfAborted();

    if (!task.worktree) throw new Error(ApplicationErrorCode.WORKTREE_MISSING);
    const path = task.worktree;
    const repository: Repository = validation.repository(
      store.repositories.get(task.repositoryId),
    );
    const plan =
      options.plan ??
      validation.plan(store.plans.get(planKey(task.id, task.planVersion)));
    const review = validation.outputs.review.parse(store.reviews.get(task.id));
    const checks = store.checks.get(task.id) as CheckResult[];
    const exclusions = evidenceExclusions(plan);
    const currentFingerprint = () =>
      io.git.fingerprint(path, exclusions, task.sourceCommit);
    const fingerprintBefore = await currentFingerprint();
    const changed = await verifyDeliverable(
      task,
      path,
      plan,
      review,
      checks,
      exclusions,
      fingerprintBefore,
    );
    const head = await commitChanges(
      task,
      path,
      changed,
      fingerprintBefore,
      currentFingerprint,
    );
    const reportPath = await io.artifacts.report(
      task,
      options.reportName ?? `delivery-v${plan.version}.md`,
      `${io.branchMarker(task.branch)}\n\n${renderReport(plan, checks, review, hasSelfReview(task))}${options.reportAppendix ?? ""}\n\nTarget: ${task.targetBranch}; branch: ${task.branch}; commit: ${head}.\n`,
    );
    store.artifacts.put(`${options.effectPrefix ?? task.id}-delivery`, {
      id: `${options.effectPrefix ?? task.id}-delivery`,
      taskId: task.id,
      path: reportPath,
      type: "report",
    });

    if (task.deliveryMode === "local" || !repository.remote)
      return { mode: "local", commit: head, reportPath, prUrl: null };
    const remote = repository.remote;
    const url = await io.git.remoteUrl(path, remote);
    const repositoryFullName = (options.repositoryName ?? io.repositoryName)(
      url,
    );
    await pushBranch(task, path, remote, head, signal);
    const prUrl = await openPullRequest(
      task,
      repositoryFullName,
      head,
      reportPath,
      signal,
    );

    return { mode: "github", commit: head, reportPath, prUrl };
  };
}
