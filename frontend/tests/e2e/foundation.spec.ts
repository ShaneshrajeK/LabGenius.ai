import { expect, test } from "@playwright/test";

test.describe("LABGENIUS frontend shell & health check", () => {
  test("renders the 11-screen workspace navigation and backend health probe", async ({ page }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "LABGENIUS Scientific Research & Optimization Workbench" })
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Check /api/v1/health" })).toBeVisible();
    await expect(page.getByTestId("nav-screen-dashboard")).toBeVisible();
    await expect(page.getByTestId("nav-screen-settings")).toBeVisible();
  });

  test("exposes healthy /api/health endpoint", async ({ request }) => {
    const response = await request.get("/api/health");
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.status).toBe("ok");
    expect(body.service).toBe("labgenius-frontend");
  });
});
