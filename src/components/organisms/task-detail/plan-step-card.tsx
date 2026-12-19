import { ChevronDown } from "lucide-react";
import type { Plan } from "@/presentation/dto";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from "@/components/ui/collapsible";

function planSentences(text: string) {
  return Array.from(
    new Intl.Segmenter("vi", { granularity: "sentence" }).segment(text),
    ({ segment }) => segment.trim(),
  ).filter(Boolean);
}

// The first sentence of a step is its goal; the rest are actions in the details.
export function PlanStepCard({ step }: { step: Plan["steps"][number] }) {
  const [title, ...actions] = planSentences(step.description);

  return (
    <li className="min-w-0 rounded-lg border p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="shrink-0 rounded-md bg-primary/10 px-2 py-1 font-semibold text-primary">
          {step.id}
        </span>
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Mục tiêu</p>
          <h4 className="text-base font-semibold leading-relaxed">{title}</h4>
          {step.dependsOn.length > 0 && (
            <p className="text-sm text-muted-foreground">
              Sau bước: {step.dependsOn.join(", ")}
            </p>
          )}
        </div>
      </div>
      {step.files.length > 0 && (
        <div className="mt-4 space-y-2">
          <h5 className="text-sm font-semibold">File liên quan</h5>
          <div className="flex flex-wrap gap-2">
            {step.files.map((file) => (
              <code
                key={file}
                className="min-w-0 max-w-full rounded-md bg-background px-2 py-1 text-xs leading-relaxed"
              >
                {file}
              </code>
            ))}
          </div>
        </div>
      )}
      <Collapsible className="mt-4 border-t pt-3">
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            className="group h-auto w-full justify-between whitespace-normal text-left"
          >
            Chi tiết bước {step.id}
            <ChevronDown
              aria-hidden="true"
              className="shrink-0 transition-transform group-data-[state=open]:rotate-180"
            />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-4 space-y-5">
          {(
            [
              ["Việc cần làm", actions],
              ["Đầu vào", planSentences(step.inputs)],
              ["Kết quả", planSentences(step.outputs)],
              ["Cách kiểm tra", planSentences(step.verification)],
            ] as const
          ).map(
            ([label, items]) =>
              items.length > 0 && (
                <section key={label} className="space-y-2">
                  <h5 className="text-sm font-semibold">{label}</h5>
                  <ul className="list-disc space-y-2 pl-5 text-sm leading-7">
                    {items.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                </section>
              ),
          )}
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}
