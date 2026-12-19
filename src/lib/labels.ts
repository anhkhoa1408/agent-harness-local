// Vietnamese display labels for task and story states.
export const statusLabel: Record<string, string> = {
  queued: "Trong hàng đợi",
  running: "Đang chạy",
  waiting_input: "Cần làm rõ",
  waiting_approval: "Chờ duyệt plan",
  blocked: "Bị chặn",
  paused: "Đã tạm dừng",
  interrupted: "Cần khôi phục",
  completed: "Hoàn thành",
  cancelled: "Đã hủy",
  failed: "Thất bại",
};
export const stageLabel: Record<string, string> = {
  discover: "Khám phá repo",
  analyze: "Phân tích yêu cầu",
  plan: "Lập kế hoạch",
  prepare: "Chuẩn bị worktree",
  implement: "Implement",
  verify: "Kiểm thử",
  review: "Review độc lập",
  repair: "Sửa lỗi",
  deliver: "Bàn giao",
};
export const storyRunStateLabel: Record<string, string> = {
  pending: "Chưa chạy",
  running: "Đang chạy",
  completed: "Hoàn thành",
  interrupted: "Gián đoạn",
  blocked: "Cần xử lý",
};
