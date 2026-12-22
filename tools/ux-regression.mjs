// Playwright checks. Supply a fresh page at the app root for each case.
import assert from "node:assert/strict";

export const checks = {
  async W18(page) {
    const second = await page.context().newPage();
    await second.goto(page.url());
    await page.locator('#gateType').selectOption('XOR');
    await page.locator('#verify').click();
    await page.locator('#saveLocal').click();
    let confirmations = 0;
    second.on('dialog',async dialog=>{confirmations++;await dialog.dismiss()});
    await second.locator('#gateType').selectOption('OR');
    await second.locator('#saveLocal').click();
    assert.equal(confirmations,1);
    await page.reload();
    await page.locator('#loadLocal').click();
    assert.equal(await page.locator('#gateType').inputValue(),'XOR');
    assert.match(await page.locator('body').innerText(),/저장된 직접 해결 1 \/ 13/);
    await second.close();
  }
};
