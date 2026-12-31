import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURE_IDS, startHarnessServer } from './mock-harness.mjs';

let harness;

before(async () => {
  harness = await startHarnessServer();
});

after(async () => {
  if (harness) {
    await harness.close();
  }
});

async function apiJson(pathname, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${harness.baseUrl}${pathname}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json();
  return { status: res.status, data };
}

describe('LMS Essential Backend APIs', () => {
  it('GET /api/v1/course returns published course catalog', async () => {
    const { status, data } = await apiJson('/api/v1/course');
    assert.equal(status, 200);
    assert.equal(data.success, true);
    assert.ok(Array.isArray(data.courses));
    assert.ok(data.courses.length >= 2);
  });

  it('GET /api/v1/course/:id enforces authentication and subscription/enrollment', async () => {
    const unauth = await apiJson(`/api/v1/course/${FIXTURE_IDS.courseId}`);
    assert.equal(unauth.status, 401);

    const free = await apiJson(`/api/v1/course/${FIXTURE_IDS.courseId}`, {
      token: harness.tokens.freeUserToken,
    });
    assert.equal(free.status, 403);

    const sub = await apiJson(`/api/v1/course/${FIXTURE_IDS.courseId}`, {
      token: harness.tokens.subscriberToken,
    });
    assert.equal(sub.status, 200);
    assert.equal(sub.data.success, true);
    assert.ok(Array.isArray(sub.data.lectures));
    assert.equal(sub.data.lectures.length, 2);
  });

  it('GET /api/v1/user/me returns authenticated user profile', async () => {
    const unauth = await apiJson('/api/v1/user/me');
    assert.equal(unauth.status, 401);

    const { status, data } = await apiJson('/api/v1/user/me', {
      token: harness.tokens.subscriberToken,
    });
    assert.equal(status, 200);
    assert.equal(data.success, true);
    assert.equal(data.user.email, 'subscriber@lms-bench.local');
  });

  it('GET /api/v1/admin/stats/users enforces ADMIN role and returns counts', async () => {
    const forbidden = await apiJson('/api/v1/admin/stats/users', {
      token: harness.tokens.subscriberToken,
    });
    assert.equal(forbidden.status, 403);

    const { status, data } = await apiJson('/api/v1/admin/stats/users', {
      token: harness.tokens.adminToken,
    });
    assert.equal(status, 200);
    assert.equal(data.success, true);
    assert.equal(typeof data.allUsersCount, 'number');
    assert.equal(typeof data.instructorsCount, 'number');
    assert.equal(typeof data.subscribedUsersCount, 'number');
  });

  it('GET /api/v1/payments enforces ADMIN role and returns monthly sales records', async () => {
    const forbidden = await apiJson('/api/v1/payments', {
      token: harness.tokens.subscriberToken,
    });
    assert.equal(forbidden.status, 403);

    const { status, data } = await apiJson('/api/v1/payments', {
      token: harness.tokens.adminToken,
    });
    assert.equal(status, 200);
    assert.equal(data.success, true);
    assert.equal(data.allPayments.count, 2);
    assert.equal(data.monthlySalesRecords.length, 12);
  });

  it('GET /api/v1/payments/admin/payouts returns instructor payout records for ADMIN', async () => {
    const { status, data } = await apiJson('/api/v1/payments/admin/payouts', {
      token: harness.tokens.adminToken,
    });
    assert.equal(status, 200);
    assert.equal(data.success, true);
    assert.ok(Array.isArray(data.payouts));
    assert.equal(data.payouts.length, 1);
  });

  it('POST /api/v1/payments/course-order/:courseId creates a Razorpay order for authenticated user', async () => {
    const { status, data } = await apiJson(`/api/v1/payments/course-order/${FIXTURE_IDS.courseId}`, {
      method: 'POST',
      token: harness.tokens.subscriberToken,
    });
    assert.equal(status, 200);
    assert.equal(data.success, true);
    assert.equal(data.order.amount, 149900);
    assert.equal(data.order.currency, 'INR');
  });

  it('POST /api/v1/cloudinary/sign returns signed upload params for ADMIN/INSTRUCTOR', async () => {
    const forbidden = await apiJson('/api/v1/cloudinary/sign', {
      method: 'POST',
      token: harness.tokens.subscriberToken,
      body: { folder: 'lms-bench' },
    });
    assert.equal(forbidden.status, 403);

    const { status, data } = await apiJson('/api/v1/cloudinary/sign', {
      method: 'POST',
      token: harness.tokens.adminToken,
      body: { folder: 'lms-bench' },
    });
    assert.equal(status, 200);
    assert.equal(data.success, true);
    assert.ok(typeof data.signature === 'string' && data.signature.length > 0);
    assert.ok(typeof data.timestamp === 'number');
  });
});
