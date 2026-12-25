import { expect, test } from '@playwright/test';

const API = 'http://localhost:4000/api';
const PASSWORD = 'e2e-only-password-1';

test('log in, publish a campaign, and see its email sent', async ({ page }) => {
  const email = `e2e-${Date.now()}@example.com`;
  const recipient = `lead-${Date.now()}@example.com`;

  await page.goto('/signup');
  await page.getByPlaceholder('Full Name').fill('E2E Person');
  await page.getByPlaceholder('Email').fill(email);
  await page.getByPlaceholder('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign Up', exact: true }).click();
  await page.waitForURL('**/home');

  await page.context().clearCookies();
  await page.goto('/signin');
  await page.getByPlaceholder('Email').fill(email);
  await page.getByPlaceholder('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  await page.waitForURL('**/home');

  // The draft is filled through the API: the builder has its own screens, and this test is
  // about the whole path working, from a session in the browser to a delivered email.
  const call = async (method: string, path: string, data?: unknown) => {
    const response = await page.request.fetch(`${API}${path}`, {
      method,
      data,
      headers: { origin: 'http://localhost:3000' },
    });
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
    return response.json();
  };
  const sender = await call('POST', '/senders', { email, displayName: 'E2E Person' });
  const campaign = await call('POST', '/campaigns', { name: 'Browser test' });
  await call('PUT', `/campaigns/${campaign.id}/steps`, {
    steps: [{ waitDays: 0, variants: [{ subject: 'Hello from the test', body: '<p>Hi</p>' }] }],
  });
  await call('PATCH', `/campaigns/${campaign.id}`, {
    senderIds: [sender.id],
    schedule: { timezone: 'UTC', days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '23:59' },
  });
  await call('POST', `/campaigns/${campaign.id}/leads`, { rows: [{ email: recipient }] });

  await page.goto(`/campaign/${campaign.id}#review`);
  await page.getByRole('button', { name: 'Publish campaign' }).click();
  await page.waitForURL('**/campaigns');

  await expect(async () => {
    await page.goto('/sent');
    await expect(page.getByText(recipient)).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 60_000 });
  await expect(page.getByText('Sent (test)').first()).toBeVisible();
});
