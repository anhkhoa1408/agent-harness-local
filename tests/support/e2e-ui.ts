import { expect, type Page } from "@playwright/test";

export async function createTask(
  page: Page,
  {
    title,
    requirement,
    splitIntoStories = false,
  }: { title: string; requirement: string; splitIntoStories?: boolean },
) {
  await page.goto("/");
  await expect(page.getByText("Worker sẵn sàng")).toBeVisible();
  await page.getByRole("button", { name: "Tạo task mới", exact: true }).click();
  await page.getByLabel("Tên task").fill(title);
  await page.getByLabel("Yêu cầu", { exact: true }).fill(requirement);
  if (splitIntoStories)
    await page.getByLabel("Chia thành stories để chọn").check();
  await page.getByRole("button", { name: "Tạo task", exact: true }).click();
}

// The app shell can show other live status messages (e.g. notification
// permission), so match the save confirmation by its text.
export async function saveSettings(page: Page) {
  await page.getByRole("button", { name: "Lưu cấu hình" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Đã lưu cấu hình" }),
  ).toBeVisible();
}
