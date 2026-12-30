// Run each check on a freshly loaded app in an isolated Playwright context.
import assert from "node:assert/strict";

export const checks = {
  async U09(page) {
    const guarded = () => page.evaluate(() => !dispatchEvent(new Event("beforeunload", {cancelable:true})));
    assert.equal(await guarded(), false);
    await page.selectOption("#gateType", "XOR");
    assert.equal(await guarded(), true);
    await page.click("#saveLocal");
    await page.getByText("이 과제의 회로를 기기에 저장했습니다.").waitFor();
    assert.equal(await guarded(), false);
    await page.selectOption("#gateType", "NAND");
    await page.selectOption("#mission", "adder");
    assert.equal(await guarded(), true);
    await page.selectOption("#mission", "difference");
    await page.click("#undo");
    assert.equal(await guarded(), false);
  },
  async U03(page) {
    const other = await page.context().newPage();
    try {
      await other.goto(page.url());
      const tabs = [page, other];
      await page.selectOption("#gateType", "XOR");
      await other.selectOption("#mission", "adder");
      await other.selectOption("#gateType", "NAND");
      for (const tab of tabs) await tab.focus("#saveLocal");
      await Promise.all(tabs.map(tab => tab.keyboard.press("Enter")));
      await Promise.all(tabs.map(tab => tab.getByText("이 과제의 회로를 기기에 저장했습니다.").waitFor()));
      await page.reload();
      for (const [mission, gate] of [["difference","XOR"],["adder","NAND"]]) {
        await page.selectOption("#mission", mission);
        await page.click("#loadLocal");
        assert.equal(await page.inputValue("#gateType"), gate);
      }
    } finally { await other.close(); }
  },
  async R09(page) {
    await page.selectOption("#gateType","XOR");
    await page.click("#saveLocal");
    await page.locator("#eraseLocal:enabled").waitFor();
    const trigger = page.locator("#eraseLocal");
    for (const escape of [true,false]) {
      // Touch activation on WebKit can leave focus on the previous control.
      await trigger.evaluate(el => { document.activeElement.blur(); el.click(); });
      const dialog = page.locator("dialog[open]");
      await dialog.waitFor();
      if (escape) await page.keyboard.press("Escape");
      else await dialog.getByRole("button",{name:"취소",exact:true}).click();
      await dialog.waitFor({state:"detached"});
      assert.equal(await trigger.evaluate(el => document.activeElement === el), true);
      assert.equal(await page.isEnabled("#loadLocal"),true);
    }
  },
  async K03(page) {
    const gate = page.locator("#gateType");
    const save = page.locator("#saveLocal");
    const key = "logic-foundry-state-v1";
    const read = () => page.evaluate(k => localStorage.getItem(k), key);
    await gate.selectOption("NAND");
    await save.click();
    await page.getByText("이 과제의 회로를 기기에 저장했습니다.").waitFor();
    const newest = await read();
    await gate.selectOption("OR");
    await save.click();
    await page.getByText("이 과제의 회로를 기기에 저장했습니다.").waitFor();
    const first = await read();
    await page.evaluate(k => localStorage.removeItem(k),key);
    await page.reload();
    await page.evaluate(([k,old,latest]) => {
      localStorage.setItem(k,old);
      // A pending cross-tab update may be visible only on the next task.
      window.confirm = () => {
        setTimeout(() => localStorage.setItem(k,latest),0);
        return true;
      };
    },[key,first,newest]);
    await gate.selectOption("XOR");
    await save.click();
    await page.waitForFunction(() => /저장했습니다|확인하는 동안/.test(document.querySelector("#status").textContent));
    assert.match(await page.innerText("#status"), /확인하는 동안/);
    assert.equal(await read(),newest);
    assert.equal(await gate.inputValue(),"XOR");
    await page.evaluate(() => { window.confirm = () => true; });
    await save.click();
    await page.waitForFunction(() => document.querySelector("#status").textContent.includes("저장했습니다"));
    await page.reload();
    await page.click("#loadLocal");
    assert.equal(await gate.inputValue(),"XOR");
  },
  async H10(page) {
    // Sample the rendered control: native mobile backgrounds may override computed CSS.
    for (const id of ["#mission","#gateType"]) {
      const field = page.locator(id);
      const png = await field.screenshot({scale:"css", animations:"disabled"});
      const contrast = await field.evaluate(async (el, data) => {
        const img = new Image();
        img.src = "data:image/png;base64," + data;
        await img.decode();
        const ctx = document.createElement("canvas").getContext("2d");
        ctx.drawImage(img, 0, 0);
        // Use the most frequent interior color, excluding the arrow and border.
        const pixels = ctx.getImageData(6, 5, Math.min(256, img.width - 34), img.height - 10).data;
        const counts = new Map();
        for (let i = 0; i < pixels.length; i += 4) {
          const key = pixels.subarray(i,i+3).join(",");
          counts.set(key, (counts.get(key) || 0) + 1);
        }
        const bg = [...counts].sort((a,b) => b[1] - a[1])[0][0].split(",");
        const light = rgb => Array.from(rgb).slice(0,3).reduce((sum, n, i) => {
          const x = n / 255;
          return sum + (x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4) * [.2126,.7152,.0722][i];
        }, 0);
        const ink = light(getComputedStyle(el).color.match(/\d+/g));
        const paper = light(bg);
        return (Math.max(ink, paper) + .05) / (Math.min(ink, paper) + .05);
      }, png.toString("base64"));
      assert(contrast >= 4.5, id + " contrast " + contrast.toFixed(2));
    }
  },
  async I12(page) {
    const examples = page.locator("#vectorList button");
    await examples.nth(1).press("Enter");
    assert(await examples.nth(1).evaluate(el => el === document.activeElement));
    await page.keyboard.press("Shift+Tab");
    assert(await examples.nth(0).evaluate(el => el === document.activeElement));
    await page.keyboard.press("Tab");
    assert(await examples.nth(1).evaluate(el => el === document.activeElement));
  },
};
