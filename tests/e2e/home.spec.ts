import { expect, test } from "@playwright/test";

test("landing page loads in Spanish", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/ValenciaSmash/);
  await expect(page.getByRole("heading", { name: "El escenario es nuestro." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Próximos torneos" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Resultados recientes" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ranking semestral" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
});
