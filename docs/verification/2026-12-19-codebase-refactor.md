# Kiểm chứng refactor toàn codebase — 19/12/2026

## Phạm vi

- Branch `claude/refactor`, tách từ `main` tại `dc944b0`; Node `24.18.0`.
- 20 commit, mỗi bước một commit để revert độc lập. Không migration dữ liệu.
- Giữ nguyên HTTP API/DTO, SQLite schema, record keys, serialized strings, artifact/packet format, thứ tự ghi trong transaction, lease fencing và vòng đời Codex.
- Ngoài phạm vi: tách `src/infrastructure/codex/`, trang Settings và màn đăng nhập Codex, vì [provider router](../superpowers/specs/2026-12-12-provider-router-design.md) sẽ thay các phần này.

## Kết quả trước và sau

| Kiểm tra            | Baseline (`main`)                                          | Sau refactor                          |
| ------------------- | ---------------------------------------------------------- | ------------------------------------- |
| `npm test` (Vitest) | 256 pass, 4 Docker skip                                    | 259 pass, 4 Docker skip               |
| `npm run typecheck` | Pass                                                       | Pass                                  |
| `npm run lint`      | Fail: 4 warning ở `.github/modernize/**` (file gitignored) | Pass (thư mục này được ESLint bỏ qua) |
| `npm run build`     | Không chạy ở baseline                                      | Pass                                  |
| `npm run test:e2e`  | 54 pass, 5 fail                                            | 58 pass                               |

Số Vitest thay đổi: thêm 2 test lease fencing và 2 test worker TTL, bỏ 1 test chỉ phục vụ `decideRecovery` đã xóa. E2E: bỏ 1 test kiểm tra help text đã bị xóa có chủ đích ở `5c8e205`; 4 test còn lại được sửa assertion lỗi thời.

## Thay đổi hành vi

Chỉ một thay đổi hành vi, có regression test (`tests/unit/dashboard-worker-health.test.ts`): khi heartbeat của worker cũ đúng bằng lease TTL, command trước đây vẫn được nhận dù `health()` báo worker offline. Giờ cả hai dùng chung `workerOnline()` (`now - at < TTL`), khớp quy tắc `expires_at > now` của lease.

## Bằng chứng bổ sung

- Thêm giá trị lạ vào một Zod enum làm typecheck fail nhờ `satisfies`; đã hoàn tác.
- Bỏ `putRecord` khỏi danh sách fence làm `lease-fencing.test.ts` fail; đã hoàn tác.
- Prompt agent trong prepare handler và thông điệp `taskReasonHelp` được so với bản cũ: nội dung giống nhau.
- Đổi tên 404 biến/tham số bằng TypeScript language service (rename theo scope), sau đó chạy lại typecheck, lint, Vitest và toàn bộ E2E.

## Môi trường và giới hạn

- E2E dùng Chromium tải vào thư mục tạm qua `PLAYWRIGHT_BROWSERS_PATH`; cache Playwright của máy không đủ phiên bản.
- `.next` từng chứa 233 bản sao tên `* 2.*` do công cụ đồng bộ file tạo ra, làm typecheck lỗi. Đã xóa các bản sao này; chúng là build cache sinh lại được.
- Docker compose/sandbox/SSH: 4 test skip như baseline.
- Native Codex smoke (`scripts/parent-subagents-smoke.ts`): không chạy, vì không thay đổi vòng đời hay protocol Codex.

## Ghi nhận, chưa sửa

- `DashboardService.detail()` tính git diff ở mỗi lần poll (1 giây) nhưng UI không đọc field `diff`. Bỏ field này là thay đổi public DTO, cần quyết định riêng.
- Context artifact ID không thống nhất: `bundle.hash` ở `ContextPreparation.freeze` và `${taskId}-${hash}` ở chỗ khác. Đây là stored key nên giữ nguyên.
- Chính sách lỗi RPC khác nhau giữa direct turn, delegated attempt và parent session.
- `sourceDocuments` (`repositories/inspect.ts`) gọi `git` trực tiếp, không qua timeout và `GIT_TERMINAL_PROMPT=0` của `gitText`.
- `DashboardService.acceptCommand` vẫn ép kiểu `raw as object`; bỏ ép kiểu sẽ đổi cách xử lý request không phải object.
- Thông báo lỗi giao diện vẫn hiển thị `String(error)` (có tiền tố `Error:`), giữ nguyên để không đổi text người dùng thấy.

## Rollback

Revert theo từng commit, theo thứ tự ngược. Không cần migration dữ liệu; không chạy hai phiên bản worker trên cùng dữ liệu.
