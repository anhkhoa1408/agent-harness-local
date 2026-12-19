export type * from "../domain/contracts";
export type { ModelInfo } from "../domain/model-policy";
export type { CheckResult } from "../domain/evidence";
export type { LoginState } from "../application/system";
export type { Delivery } from "../application/delivery";
export type { ProgressAttempt, StageNode } from "../domain/pipeline-progress";
export type { TaskWithProgress } from "../domain/pipeline-progress";
import type { DashboardService } from "../application/dashboard";
// HTTP response shapes, derived from the services that build them.
export type TaskDetail = Awaited<ReturnType<DashboardService["detail"]>>;
export type PendingApproval = ReturnType<DashboardService["approvals"]>[number];
