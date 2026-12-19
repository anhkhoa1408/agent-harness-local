"use client";
import { useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FormField } from "@/components/molecules/form-field";
import { FeedbackMessage } from "@/components/molecules/feedback-message";
import type { TaskCommand } from "@/components/organisms/task-detail/types";
import type { TaskDetail } from "@/presentation/dto";

export function TaskRequests({
  task,
  analysis,
  approvals,
  busy,
  command,
}: Pick<TaskDetail, "task" | "analysis" | "approvals"> & {
  busy: boolean;
  command: TaskCommand;
}) {
  const [requestedApproval, setRequestedApproval] = useState<string | null>(
    null,
  );
  const focusedApproval = useRef<string | null>(null);
  useEffect(() => {
    const read = () =>
      setRequestedApproval(
        new URLSearchParams(window.location.hash.slice(1)).get("approval"),
      );
    read();
    window.addEventListener("hashchange", read);

    return () => window.removeEventListener("hashchange", read);
  }, []);
  useEffect(() => {
    if (!requestedApproval || focusedApproval.current === requestedApproval)
      return;
    const target = document.getElementById(`approval-${requestedApproval}`);

    if (target) {
      target.scrollIntoView({ block: "center" });
      target.focus({ preventScroll: true });
      focusedApproval.current = requestedApproval;
    }
  }, [requestedApproval, approvals]);

  return (
    <>
      {requestedApproval &&
        !approvals.some((approval) => approval.id === requestedApproval) && (
          <FeedbackMessage tone="info">
            Yêu cầu quyền này đã được xử lý hoặc hết hiệu lực.
          </FeedbackMessage>
        )}
      {task.status === "waiting_input" && (
        <Card>
          <CardContent className="space-y-4">
            <h2>Làm rõ yêu cầu</h2>
            {analysis?.questions?.map((currentQuestion) => (
              <div key={currentQuestion.id}>
                <p>
                  <strong>{currentQuestion.question}</strong>
                </p>
                <p className="text-muted-foreground">
                  Đề xuất: {currentQuestion.recommendation}
                </p>
              </div>
            ))}
            <form
              className="space-y-4"
              onSubmit={(currentEvent) => {
                currentEvent.preventDefault();
                void command("answer", {
                  answer: new FormData(currentEvent.currentTarget).get(
                    "answer",
                  ),
                });
              }}
            >
              <FormField id="task-answer" label="Câu trả lời">
                <Textarea id="task-answer" name="answer" required rows={3} />
              </FormField>
              <Button variant="default" disabled={busy}>
                Gửi câu trả lời
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
      {approvals.map((approval) => (
        <Card
          key={approval.id}
          id={`approval-${approval.id}`}
          tabIndex={-1}
          className="scroll-mt-5 focus:outline-2 focus:outline-primary"
        >
          <CardContent className="space-y-4">
            <h2>Agent cần quyền thực thi</h2>
            <pre>{JSON.stringify(approval.params, null, 2)}</pre>
            <Button
              disabled={busy}
              onClick={() =>
                command("grant", { id: approval.id, decision: "accept" })
              }
            >
              Cho phép
            </Button>{" "}
            <Button
              disabled={busy}
              onClick={() =>
                command("grant", { id: approval.id, decision: "decline" })
              }
            >
              Từ chối
            </Button>
          </CardContent>
        </Card>
      ))}
    </>
  );
}
