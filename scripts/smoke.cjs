const path = require('path');
const { _electron: electron } = require('playwright-core');

async function main() {
  const root = path.resolve(__dirname, '..');
  const app = await electron.launch({ args: ['.'], cwd: root, env: { ...process.env } });
  try {
    const win = await app.firstWindow();
    await win.waitForSelector('.titlebar', { timeout: 20000 });
    const title = await win.title();
    if (!title.includes('声段')) throw new Error(`窗口标题异常：${title}`);

    await win.getByRole('tab', { name: /演示模式/ }).click();
    await win.waitForSelector('.workspace .segment-hero', { timeout: 10000 });
    const first = (await win.locator('.hero-zh').innerText()).trim();
    await win.getByRole('button', { name: '跳到下一段' }).click();
    await win.waitForTimeout(800);
    const second = (await win.locator('.hero-zh').innerText()).trim();
    if (!first || !second || first === second) {
      throw new Error(`演示模式段落切换未生效：${first} → ${second}`);
    }

    await win.getByRole('button', { name: '设置' }).click();
    await win.waitForSelector('.settings-modal', { timeout: 5000 });
    await win.getByRole('button', { name: '取消' }).click();
    await win.waitForFunction(() => !document.querySelector('.settings-modal'), null, { timeout: 5000 });

    console.log(`[smoke] PASS · ${title} · 演示段落切换 ${first} → ${second} · 设置面板可正常开合`);
  } finally {
    await app.close().catch(() => {});
  }
}

main().catch((error) => {
  console.error('[smoke] FAIL ·', error.message);
  process.exit(1);
});
