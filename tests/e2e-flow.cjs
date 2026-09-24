const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const localLib = path.join(process.env.HOME || '', '.local/lib');
if (fs.existsSync(localLib)) {
  process.env.LD_LIBRARY_PATH = [localLib, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
}

(async () => {
  console.log('Launching browser...');
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  
  try {
    console.log('Navigating to http://localhost:3000/login ...');
    await page.goto('http://localhost:3000/login');
    
    // Login
    console.log('Logging in...');
    await page.fill('input[name="email"]', 'e2ebot@example.com');
    await page.fill('input[name="password"]', 'BowqIgukfx3SEr_Z1SEDdUmFAbu_GYP6Aa1!');
    await page.click('button:has-text("登录我的小说工坊")');
    
    console.log('Waiting for login to complete (redirect to /stories)...');
    // Wait until URL contains /stories (ignoring locale prefix)
    await page.waitForURL(/.*\/stories/, { timeout: 15000 });
    console.log('Logged in successfully! URL: ' + page.url());
    
    // Navigate to new story
    console.log('Going to /stories/new ...');
    await page.goto('http://localhost:3000/stories/new');
    await page.waitForLoadState('networkidle');
    
    // Select the default character and opening (they should be auto-selected)
    // Check terms
    console.log('Checking adult terms...');
    await page.check('input[name="adult_terms"]', { force: true });

    // Click Generate button
    console.log('Clicking generate story...');
    await page.click('button:has-text("开启创作之旅")');
    
    console.log('Waiting for generation to finish and redirect to reader...');
    await page.waitForURL(/.*\/stories\/[0-9a-fA-F-]+/, { timeout: 60000 });
    console.log('Redirected to reader page: ' + page.url());
    
    // In Reader page, wait for "本章已保存" or "抽卡续写" button
    console.log('Waiting for content to save...');
    await page.waitForSelector('text=本章已保存，可以继续创作', { timeout: 45000 });
    
    // Click Gacha
    console.log('Clicking Gacha button (抽卡续写)...');
    await page.click('button:has-text("抽卡续写")');
    
    // Wait for the Gacha modal to appear
    console.log('Waiting for Gacha modal...');
    await page.waitForSelector('text=系统正为您生成 3 个不同侧重点的结果', { timeout: 10000 });
    
    // Wait for at least one branch to have the "就选这个" button enabled (not disabled)
    // It might take a moment to stream, so let's just wait until it's enabled
    console.log('Waiting for at least one branch to be selectable...');
    const selectButton = page.locator('button:has-text("就选这个")').first();
    await selectButton.waitFor({ state: 'visible', timeout: 60000 });
    
    // wait until the button is enabled (not loading)
    await page.waitForFunction(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      return btns.some(b => b.textContent.includes('就选这个') && !b.disabled);
    }, { timeout: 45000 });

    console.log('Accepting one of the Gacha results...');
    // Click the first enabled "就选这个"
    const enabledButtons = page.locator('button:has-text("就选这个"):not([disabled])');
    await enabledButtons.first().click();
    
    console.log('Gacha accepted, waiting for it to be saved to document...');
    await page.waitForSelector('text=本章已保存，可以继续创作', { timeout: 20000 });
    
    console.log('Testing Cloud Draft / saving mechanism was successful.');
    console.log('Full E2E flow test passed! 🎉');

  } catch (err) {
    console.error('Test failed:', err);
    await page.screenshot({ path: '/tmp/playwright-error.png' });
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
