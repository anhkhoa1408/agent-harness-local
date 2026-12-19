# Effort router và đa provider (Claude + Codex)

Ngày: 2026-12-12
Trạng thái: **đã duyệt ngày 2026-12-12**. Bản này sửa đổi [spec MVP](2026-09-23-agent-harness-design.md). Các mục MVP chưa được nhắc lại ở đây vẫn giữ hiệu lực.

## 1. Mục tiêu

- Router chọn effort theo stage và độ lớn task, thay cho effort cố định trong `src/core/model-policy.ts`.
- Harness chạy hai provider qua CLI chính thức. Mỗi CLI dùng phiên đăng nhập sẵn có, kể cả SSO:
  - Claude: Claude Code CLI (`claude -p`).
  - Codex: Codex CLI/app-server hiện tại.
- Phân vai mặc định (chốt ngày 2026-12-12): Claude chạy discover, analyze, plan, implement và repair; Codex chạy review, lượt đọc ảnh ở verify và lượt resolve conflict ở prepare. Chạy test (verify) và commit/push/tạo PR (deliver) vẫn do worker/runner thực hiện, không gọi model. Reviewer khác provider với người viết code.
- Nếu một provider không khả dụng, chọn provider fallback **một lần lúc bắt đầu run**.

Ngoài phạm vi: tự xây OAuth, dùng token subscription ngoài CLI, fallback giữa phase và dùng LLM để chọn effort.

## 2. Các điểm thay thế spec MVP

| Spec MVP                                                        | Đề xuất                                                                                           |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| §1, §6: effort cố định trong code (plan high, còn lại medium)   | Effort do router chọn theo rule; UI hiển thị effort đã chọn và lý do                              |
| §1, §6: "Không fallback khi model/effort không khả dụng"        | Fallback provider lúc start run theo policy ở §4; vẫn không fallback giữa phase                   |
| §1: Codex là coding agent duy nhất                              | Hai provider; Claude mặc định cho implement/repair, Codex chỉ review                              |
| Bổ sung 2026-10-05: một parent Codex thread và các native child | Stage của Claude chạy phiên `claude -p` riêng; parent/child chỉ áp dụng cho stage chạy bằng Codex |
| §1, §6: người dùng chọn model theo stage                        | Router chọn model cho mọi stage AI của cả hai provider; bỏ trang Settings                         |
| §6.3, §11: attempt lưu phiên Codex                              | Attempt lưu thêm `provider` và session id của provider đó                                         |

## 3. Effort router

- Là hàm thuần trong core: `route(input) -> { model, effort, reason }`. Router chọn model và effort cho mọi stage AI, với provider đã resolve ở §4.
- Model theo tier:
  - Tier `strong`: plan/replan, implement khi effort `high`, repair từ round 3, review khi diff lớn hoặc liên quan bảo mật.
  - Tier `standard`: các trường hợp còn lại.
  - Mỗi provider có bảng tier → model ID trong một hằng số ở core. Đề xuất: Claude `strong` = Opus, `standard` = Sonnet; Codex `strong` = gpt-6-astra, `standard` = gpt-6-luna.
  - Model ID được kiểm tra với catalog của CLI trước khi chạy. Model không khả dụng thì task `blocked` với reason `model_unavailable`, không tự hạ tier.
- Input: stage, số file/khu vực dự kiến trong plan, số acceptance criteria, có E2E hay UI verify không, repair round, replan hay chưa.
- Rule khởi đầu:
  - plan/replan: mặc định `high`. Plan nhỏ (1 khu vực, không có dependency mới) dùng `medium`.
  - implement: mặc định `medium`. Plan nhiều khu vực hoặc có migration thì dùng `high`.
  - review: `medium`. Diff lớn hoặc liên quan bảo mật thì dùng `high`.
  - repair: `medium`, tăng lên `high` từ repair round 3. Bộ đếm repair vẫn không giới hạn.
  - discover/analyze: `medium`.
- Effort logic dùng chung thang `low | medium | high`. Mỗi adapter map thang này sang flag của CLI tương ứng. Effort thực dùng được ghi vào attempt.
- Snapshot effort đã chọn khi bắt đầu attempt. Đổi rule không ảnh hưởng attempt đang chạy.

## 4. Provider adapter và fallback

Port chung:

```ts
type ProviderId = "claude" | "codex";
type Availability =
  "ready" | "unauthenticated" | "not_installed" | "unavailable";

interface AgentProvider {
  id: ProviderId;
  checkAvailability(signal?: AbortSignal): Promise<Availability>;
  run(request: StageRunRequest, signal?: AbortSignal): Promise<StageRunResult>;
}
```

- `checkAvailability` chỉ kiểm tra CLI đã cài và đã đăng nhập, không đọc hay lưu token.
- Đăng nhập Claude do người dùng tự chạy `claude` hoặc `claude login`. Dashboard chỉ báo trạng thái và lệnh cần chạy.
- Output của cả hai adapter được chuẩn hóa về schema hiện có trước khi worker dùng (§6.2 spec MVP).

Resolve khi bắt đầu run:

1. Kiểm tra cả hai provider.
2. Cả hai `ready`: dùng phân vai mặc định.
3. Chỉ Claude `ready`: Claude chạy mọi stage AI, kể cả review.
4. Chỉ Codex `ready`: Codex chạy mọi stage AI.
   Ở bước 3 và 4, review chạy trên cùng provider với người viết code. Task vẫn chạy tiếp, không chờ duyệt. Harness ghi event `self_review` và hiển thị cảnh báo trong review và báo cáo bàn giao. Reviewer vẫn là phiên riêng, chỉ đọc (chốt ngày 2026-12-12).
5. Không provider nào `ready`: task `blocked`, reason `provider_unavailable`, kèm lệnh đăng nhập cần chạy.
6. Lưu kết quả resolve vào task snapshot và ghi event `provider_resolved`.

Provider lỗi auth hoặc quota giữa run: task `blocked` như hiện tại, không đổi provider. Người dùng bấm Tiếp tục thì resolve lại từ bước 1, tại stage boundary.

Ghi chú triển khai (2026-12-19): mỗi lần Tiếp tục đều resolve lại, kể cả task bị tạm dừng giữa stage. Resume luôn mở attempt mới cho stage đang dở (attempt cũ đã dừng và được đối chiếu), nên provider chỉ đổi giữa hai attempt, không đổi trong một attempt. Resolve lại bắt buộc khi task `blocked` vì `provider_unavailable`, vì người dùng vừa đăng nhập lại. Lỗi khi kiểm tra một provider được tính là `unavailable` cho provider đó, không làm dừng worker.

Ghi chú triển khai (2026-12-19, sửa sau review): task mới tạo ở trạng thái `queued` và không qua lệnh start, nên worker resolve provider khi claim task mới lần đầu (task chưa có `providers` và chưa có attempt nào). Việc kiểm tra availability chạy trước transaction claim; nếu không provider nào `ready` thì task `blocked` với reason `provider_unavailable` và không được claim. Start/Tiếp tục chỉ resolve lại task đã có `providers`. Task cũ đang chạy dở (đã có attempt, chưa có `providers`) giữ đường Codex, kể cả khi Tiếp tục. Task con của story (separate PR) chép `providers` của feature. `claude auth status` có timeout 10 giây; quá hạn thì Claude được tính là `unavailable`.

## 5. Quyết định đã chốt ngày 2026-12-12

1. Không cho override provider theo stage. Phân vai do harness quyết định theo §1 và §4.
2. Router chỉ chọn model và effort cho mọi stage AI của cả Claude và Codex. Router không chọn provider. UI chỉ hiển thị provider, model, effort và lý do. Task cũ giữ snapshot model đã lưu.
3. Bỏ trang Settings. Ngoài chọn model, trang này còn giữ chế độ Manual/Auto mặc định cho task mới (bổ sung 2026-10-04 của spec MVP); chế độ này chuyển sang form tạo task, mặc định Manual; task vẫn đổi chế độ được tại stage boundary như hiện tại.

4. Quyền của stage chạy bằng Claude: dùng danh sách quyền cố định (đọc, sửa, chạy lệnh trong worktree). Yêu cầu quyền khác bị từ chối và ghi `approval.auto_declined`, giống Auto. Manual chỉ áp dụng cho stage chạy bằng Codex; dashboard hiển thị ghi chú về điểm này.

## 6. Kiểm chứng

- Unit: rule của router theo từng stage và input; map effort sang flag cho từng adapter.
- Unit: resolve fallback với 4 tổ hợp availability.
- Integration: adapter chạy với fake CLI binary, mô phỏng exit code, stderr chưa đăng nhập và output hợp lệ hoặc sai schema.
- Live smoke: một lượt read-only cho mỗi CLI với tài khoản thật trước khi nối vào pipeline.

## 7. Ước lượng

Khoảng 1–1.5 tuần: router 1–2 ngày, Claude adapter và chuẩn hóa output 2–3 ngày, resolver và wiring vào worker 1 ngày, test 1–2 ngày. Rủi ro chính là parse trạng thái auth và output của CLI, vì định dạng có thể đổi giữa các version.
