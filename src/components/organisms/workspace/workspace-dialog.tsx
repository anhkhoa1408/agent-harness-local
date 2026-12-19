import type { ReactNode } from "react";
import { FeedbackMessage } from "@/components/molecules/feedback-message";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

// Workspace action dialog: trigger button, title, description, error and form.
export function WorkspaceDialog({
  open,
  onOpenChange,
  trigger,
  title,
  description,
  error,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactNode;
  title: string;
  description: string;
  error: string;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <div className="space-y-2 pr-7">
          <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {description}
          </DialogDescription>
        </div>
        {error && <FeedbackMessage tone="error">{error}</FeedbackMessage>}
        {children}
      </DialogContent>
    </Dialog>
  );
}
