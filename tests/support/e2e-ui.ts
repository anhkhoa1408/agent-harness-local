import { expect, type Page } from "@playwright/test";

export async function createTask(
  page: Page,
  {
    title,
    requirement,
    splitIntoStories = false,
    executionMode = "manual",
  }: {
    title: string;
    requirement: string;
    splitIntoStories?: boolean;
    executionMode?: "manual" | "auto";
  },
) {
  await page.goto("/");
  await expect(page.getByText("Worker sẵn sàng")).toBeVisible();
  await page.getByRole("button", { name: "Tạo task mới", exact: true }).click();
  await page.getByLabel("Tên task").fill(title);
  await page.getByLabel("Yêu cầu", { exact: true }).fill(requirement);
  if (executionMode === "auto")
    await page.getByLabel("Tự động · Auto sau khi duyệt Plan").check();
  if (splitIntoStories)
    await page.getByLabel("Chia thành stories để chọn").check();
  await page.getByRole("button", { name: "Tạo task", exact: true }).click();
}
