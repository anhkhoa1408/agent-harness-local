import type { Plan, PlanComment } from "@/presentation/dto";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FormField } from "@/components/molecules/form-field";
import { SelectField } from "@/components/molecules/select-field";
import type { TaskCommand } from "./types";

// "step:S1" -> "Bước S1"; "general" -> "Góp ý chung".
function commentTargetLabel(target: string) {
  if (target === "general") return "Góp ý chung";

  return target
    .replace("step:", "Bước ")
    .replace("criterion:", "Tiêu chí ")
    .replace("check:", "Kiểm tra ");
}

export function PlanCommentList({ comments }: { comments: PlanComment[] }) {
  return comments.map((comment) => (
    <div className="space-y-2 border-b py-3" key={comment.id}>
      <small>
        Plan v{comment.version} · {commentTargetLabel(comment.target)}
      </small>
      <p>{comment.text}</p>
    </div>
  ));
}

export function PlanCommentForm({
  plan,
  busy,
  command,
}: {
  plan: Plan;
  busy: boolean;
  command: TaskCommand;
}) {
  return (
    <form
      key={plan.version}
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        void command("comment", {
          version: plan.version,
          target: data.get("target"),
          text: data.get("text"),
        });
      }}
    >
      <FormField id="plan-comment-target" label="Mục góp ý">
        <SelectField
          id="plan-comment-target"
          name="target"
          label="Mục góp ý"
          defaultValue="general"
          disabled={busy}
          options={[
            { value: "general", label: "Góp ý chung" },
            ...plan.steps.map((step) => ({
              value: `step:${step.id}`,
              label: `Bước ${step.id}: ${step.description}`,
            })),
            ...plan.criteria.map((criterion) => ({
              value: `criterion:${criterion.id}`,
              label: `Tiêu chí ${criterion.id}: ${criterion.description}`,
            })),
            ...plan.checks.map((check) => ({
              value: `check:${check.id}`,
              label: `Kiểm tra ${check.id}`,
            })),
          ]}
        />
      </FormField>
      <FormField id="plan-comment-text" label="Nội dung góp ý">
        <Textarea
          id="plan-comment-text"
          name="text"
          required
          maxLength={10000}
          rows={3}
        />
      </FormField>
      <Button disabled={busy}>Gửi comment</Button>
    </form>
  );
}
