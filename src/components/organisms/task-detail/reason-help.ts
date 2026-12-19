// Guidance shown under a blocked/paused task's reason. First match wins.
const reasonHelp: { matches: (reason: string) => boolean; text: string }[] = [
  {
    matches: (reason) => reason === "story_checkpoint",
    text: "Checkpoint đã lưu. Bấm Tiếp tục để chạy story tiếp theo hoặc kiểm tra toàn feature.",
  },
  {
    matches: (reason) => reason === "story_running",
    text: "Story đang chạy trong task con. Mở task của story để xem tiến độ và duyệt quyền khi cần.",
  },
  {
    matches: (reason) => reason.startsWith("story_dependency_not_integrated"),
    text: "Tích hợp commit của story phụ thuộc vào nhánh đích, rồi bấm Tiếp tục.",
  },
  {
    matches: (reason) => reason.startsWith("story_child_attention"),
    text: "Task con cần xử lý. Mở task của story, giải quyết nguyên nhân và tiếp tục feature.",
  },
  {
    matches: (reason) => reason === "runtime_state_unknown",
    text: "Runtime cũ chưa được xác nhận đã dừng. Cần đối chiếu process trước khi resume.",
  },
  {
    matches: (reason) => reason.includes("skill_"),
    text: "Bộ skill đi kèm ứng dụng đang thiếu. Khôi phục thư mục skills từ repository rồi tiếp tục.",
  },
  {
    matches: (reason) => reason === "provider_unavailable",
    text: "Provider chưa đăng nhập hoặc không khả dụng. Chạy `claude` hoặc `codex login` trong terminal rồi bấm Tiếp tục.",
  },
  {
    matches: (reason) => reason === "model_unavailable",
    text: "Model do router chọn cho stage này không khả dụng trên tài khoản hiện tại. Đăng nhập tài khoản có quyền dùng model đó (`claude` hoặc `codex login`) rồi bấm Tiếp tục.",
  },
  {
    matches: (reason) => reason.includes("model_"),
    text: "Kiểm tra cấu hình model và evidence trước khi tiếp tục.",
  },
];

export function taskReasonHelp(reason: string) {
  return (
    reasonHelp.find((entry) => entry.matches(reason))?.text ??
    "Xem evidence và cấu hình; giải quyết nguyên nhân trước khi tiếp tục."
  );
}
