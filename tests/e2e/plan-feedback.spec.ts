import { test, expect } from "@playwright/test";
import { selectOption } from "../support/select";
import { createTask } from "../support/e2e-ui";

test("comment on a step, request a new version and approve it in auto mode", async ({
  page,
}) => {
  await createTask(page, {
    title: "Feedback auto feature",
    requirement: "feedback auto",
  });
  await expect(page.getByRole("button", { name: "Duyệt plan" })).toBeVisible();
  await selectOption(page, "Chế độ thực thi", "Auto sau khi duyệt Plan");
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(`/api/tasks/${page.url().split("/").at(-1)}`)
          ).json()
        ).task.executionMode,
    )
    .toBe("auto");
  await selectOption(page, "Mục góp ý", /^Bước one:/);
  await page
    .getByLabel("Nội dung góp ý", { exact: true })
    .fill("Giữ nguyên repository hiện có");
  await page.getByRole("button", { name: "Gửi comment", exact: true }).click();
  await expect(
    page.getByText("Giữ nguyên repository hiện có", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Duyệt plan" })).toBeDisabled();
  await page
    .getByRole("button", { name: "Yêu cầu sửa plan", exact: true })
    .click();
  await expect(
    page.getByText("Repair 0 · Plan v2", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Duyệt plan" })).toBeEnabled();
  await page.reload();
  await expect(
    page.getByText("Giữ nguyên repository hiện có", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Chế độ thực thi", { exact: true }),
  ).toContainText("Auto sau khi duyệt Plan");
  await page.getByRole("button", { name: "Duyệt plan" }).click();
  await expect(
    page.getByRole("heading", { name: "Đã bàn giao local" }),
  ).toBeVisible({ timeout: 30000 });
});

test("execution mode chosen on the task form is applied to the new task", async ({
  page,
}) => {
  await createTask(page, {
    title: "Form auto",
    requirement: "auto from form",
    executionMode: "auto",
  });
  await expect(
    page.getByLabel("Chế độ thực thi", { exact: true }),
  ).toContainText("Auto sau khi duyệt Plan");
  await page.getByRole("button", { name: "Hủy task" }).click();
});
