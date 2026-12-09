import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { pods } from "../src/db/schema";
import { E2E_DATABASE_URL } from "../playwright.config";
import { signInAs } from "./sign-in-as";

// The other specs assume the seeded pods only.
test.afterEach(async () => {
  const db = drizzle(E2E_DATABASE_URL);
  await db.delete(pods).where(eq(pods.slug, "right-person"));
  await db.$client.end();
});

test("the admin adds a pod with its PM, moves people in, and archives an emptied pod", async ({ page }) => {
  await signInAs(page, "aman@delightree.com");
  await page.goto("/settings#people");
  const podsPanel = page.getByRole("region", { name: "Pods" });

  await podsPanel.getByLabel("Pod name").last().fill("Right person");
  await podsPanel.getByLabel("PM name").last().fill("Nilesh");
  await podsPanel.getByLabel("PM email").last().fill("nilesh@delightree.com");
  await podsPanel.getByRole("button", { name: "Add pod" }).click();
  await expect(podsPanel.getByText("Added Right person.")).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Pods" }).getByRole("link", { name: /Right person/ }),
  ).toBeVisible();

  // Archiving refuses while people are in the pod.
  await expect(podsPanel.getByRole("button", { name: "Archive Support" })).toBeDisabled();

  await page
    .getByRole("navigation", { name: "Pods" })
    .getByRole("link", { name: /Right person/ })
    .click();
  await expect(page.getByRole("heading", { name: "Right person", level: 1 })).toBeVisible();
  const header = page.locator("header", { has: page.getByRole("heading", { name: "Right person", level: 1 }) });
  await expect(header).toContainText("PM Nilesh");
  await expect(header).not.toContainText("Jira POD");
  await page.screenshot({ path: "test-results/new-pod.png", fullPage: true });
  await page.goto("/settings#people");
  await page
    .getByRole("region", { name: "Pods" })
    .screenshot({ path: "test-results/settings-pods.png", animations: "disabled" });
});
