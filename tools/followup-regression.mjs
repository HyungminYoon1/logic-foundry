// Run each check from the app root in a fresh Playwright browser context.
import assert from "node:assert/strict";

export const checks = {
  async N07(page) {
    const peer = await page.context().newPage();
    await peer.goto(page.url());
    await page.locator("#gateType").selectOption("XOR");
    await page.locator("#verify").click();
    await page.locator("#saveLocal").click();
    await peer.bringToFront();
    await peer.locator("#loadLocal").click();
    assert.equal(await peer.locator("#gateType").inputValue(), "XOR");
    assert.match(await peer.locator("#progress").textContent(), /1 \/ 13/);
    assert.ok(await peer.locator("#eraseLocal").isEnabled());
  },
};
