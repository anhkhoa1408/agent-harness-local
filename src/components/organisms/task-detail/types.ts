import type { ControlCommand } from "@/presentation/dto";

export type TaskCommand = (
  kind: ControlCommand["kind"],
  payload?: unknown,
) => Promise<void>;
