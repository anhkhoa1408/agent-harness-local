import { ExecutionMode } from "../../domain/constants/execution-mode";
import { CodexPermissions } from "./constants/codex-permissions";

type ExecutionModeValue = (typeof ExecutionMode.ALL)[number];

export function approvalPolicy(executionMode: ExecutionModeValue | undefined) {
  return executionMode === ExecutionMode.AUTO
    ? CodexPermissions.APPROVAL_NEVER
    : CodexPermissions.APPROVAL_ON_REQUEST;
}

// Value for the `sandbox` field of thread/start and thread/resume.
export function sandboxMode(write: boolean) {
  return write
    ? CodexPermissions.SANDBOX_WORKSPACE_WRITE
    : CodexPermissions.SANDBOX_READ_ONLY;
}

// Value for `sandboxPolicy.type` and the `sandbox.type` Codex reports back.
export function sandboxType(write: boolean) {
  return write
    ? CodexPermissions.SANDBOX_TYPE_WORKSPACE_WRITE
    : CodexPermissions.SANDBOX_TYPE_READ_ONLY;
}
