import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { extractMatching, parseMatching } from '@matwa/shared';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../src/config';
import { Client, createSurvey, createTestContext, json, openSurvey, ORIGIN, resultsClient, studentClient, studentSubmit, surveyBody, type TestCtx } from './helpers';

let ctx: TestCtx;
beforeEach(() => {
  ctx = createTestContext();
});
afterEach(() => ctx.close());

async function adminState(admin: Client, slug: string) {
  return json(await admin.get(`/api/admin/${slug}`));
}

describe('health & config', () => {
  it('reports health and public config', async () => {
    const c = new Client(ctx);
    expect((await json(await c.get('/api/health'))).ok).toBe(true);
    const cfg = await json(await c.get('/api/config'));
    expect(cfg.creationKeyRequired).toBe(true);
    expect(cfg.limits.fileMaxBytes).toBe(95 * 1024 * 1024);
  });
  it('sets security headers', async () => {
    const res = await new Client(ctx).get('/api/health');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('content-security-policy')).toContain("connect-src 'self' https://matws.optimalmatching.com");
    expect(res.headers.get('content-security-policy')).toContain("img-src 'self' data: blob: https:");
    // WebAssembly for the fallback solver, but no JavaScript eval.
    expect(res.headers.get('content-security-policy')).toMatch(/script-src 'self' 'wasm-unsafe-eval' /);
    expect(res.headers.get('content-security-policy')).not.toContain("'unsafe-eval'");
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });
});

describe('survey creation', () => {
  it('requires the creation key', async () => {
    const c = new Client(ctx);
    const res = await c.post('/api/surveys', surveyBody(ctx, { creationKey: 'wrong' }));
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('CREATION_KEY_INVALID');
  });
  it('allows anyone to create surveys when ALLOW_OPEN_CREATION is set', async () => {
    ctx.close();
    ctx = createTestContext({ env: { CREATION_KEY: '', ALLOW_OPEN_CREATION: 'true' } });
    const c = new Client(ctx);
    expect((await json(await c.get('/api/config'))).creationKeyRequired).toBe(false);
    expect((await c.post('/api/surveys', surveyBody(ctx, { creationKey: '' }))).status).toBe(201);
  });
  it('refuses a config with both CREATION_KEY and ALLOW_OPEN_CREATION', () => {
    expect(() => loadConfig({ PUBLIC_ORIGIN: ORIGIN, CREATION_KEY: 'test-creation-key-123', ALLOW_OPEN_CREATION: 'true' })).toThrow(/not both/);
  });
  it('rejects cross-origin requests', async () => {
    const c = new Client(ctx);
    const res = await c.req('POST', '/api/surveys', surveyBody(ctx), { origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('BAD_ORIGIN');
  });
  it('rate limits creation per IP (5/hour)', async () => {
    const c = new Client(ctx, '192.0.2.9');
    for (let i = 0; i < 5; i++) expect((await c.post('/api/surveys', surveyBody(ctx))).status).toBe(201);
    const res = await c.post('/api/surveys', surveyBody(ctx));
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBeTruthy();
  });
  it('validates expiry window and deadline', async () => {
    const c = new Client(ctx);
    expect((await c.post('/api/surveys', surveyBody(ctx, { expiresAt: ctx.clock.t + 400 * 86_400_000 }))).status).toBe(422);
    expect((await c.post('/api/surveys', surveyBody(ctx, { closesAt: ctx.clock.t - 1000 }))).status).toBe(422);
    expect((await c.post('/api/surveys', surveyBody(ctx, { closesAt: ctx.clock.t + 100 * 86_400_000 }))).status).toBe(422);
  });
  it('enforces Turnstile when configured', async () => {
    ctx.close();
    ctx = createTestContext({ turnstile: async (token) => token === 'good' });
    const c = new Client(ctx);
    expect((await c.post('/api/surveys', surveyBody(ctx, { turnstileToken: 'bad' }))).status).toBe(403);
    expect((await c.post('/api/surveys', surveyBody(ctx, { turnstileToken: 'good' }))).status).toBe(201);
  });
  it('creates a draft and logs the creator in', async () => {
    const { admin, slug, pin, adminToken } = await createSurvey(ctx);
    expect(pin).toMatch(/^\d{6}$/);
    expect(adminToken.length).toBeGreaterThan(30);
    const s = await adminState(admin, slug);
    expect(s.status).toBe('draft');
    expect(s.projects.map((p: any) => p.title)).toEqual(['Alpha', 'Beta', 'Gamma']);
    const cookie = [...admin.cookies.keys()][0]!;
    expect(cookie).toBe(`adm-${slug}`);
  });
});

describe('admin login & PIN lockout', () => {
  it('logs in with token + PIN and locks after 5 wrong PINs (persisted)', async () => {
    const { slug, adminToken, pin } = await createSurvey(ctx);
    const c = new Client(ctx, '192.0.2.77');
    expect((await c.get(`/api/admin/${slug}`)).status).toBe(401);
    // wrong token never counts towards the lock
    for (let i = 0; i < 3; i++) expect((await c.post(`/api/admin/${slug}/session`, { token: 'x'.repeat(43), pin })).status).toBe(401);
    for (let i = 0; i < 4; i++) {
      const r = await c.post(`/api/admin/${slug}/session`, { token: adminToken, pin: '000000' === pin ? '111111' : '000000' });
      expect(r.status).toBe(401);
    }
    const fifth = await c.post(`/api/admin/${slug}/session`, { token: adminToken, pin: pin === '999999' ? '888888' : '999999' });
    expect(fifth.status).toBe(401);
    const locked = await c.post(`/api/admin/${slug}/session`, { token: adminToken, pin });
    expect(locked.status).toBe(429);
    expect((await json(locked)).error.code).toBe('LOCKED');
    const row = ctx.deps.db.prepare('SELECT pin_locked_until FROM surveys WHERE slug = ?').get(slug) as any;
    expect(row.pin_locked_until).toBeGreaterThan(ctx.clock.t);
    ctx.clock.t += 16 * 60_000;
    expect((await c.post(`/api/admin/${slug}/session`, { token: adminToken, pin })).status).toBe(204);
    expect((await c.get(`/api/admin/${slug}`)).status).toBe(200);
  });
  it('rotating credentials invalidates other sessions', async () => {
    const { admin, slug, adminToken, pin } = await createSurvey(ctx);
    const other = new Client(ctx);
    expect((await other.post(`/api/admin/${slug}/session`, { token: adminToken, pin })).status).toBe(204);
    const rot = await json(await admin.post(`/api/admin/${slug}/credentials/rotate`));
    expect(rot.pin).toMatch(/^\d{6}$/);
    expect((await other.get(`/api/admin/${slug}`)).status).toBe(401);
    expect((await admin.get(`/api/admin/${slug}`)).status).toBe(200);
    expect((await other.post(`/api/admin/${slug}/session`, { token: adminToken, pin })).status).toBe(401);
    expect((await other.post(`/api/admin/${slug}/session`, { token: rot.adminToken, pin: rot.pin })).status).toBe(204);
  });
});

describe('student flow', () => {
  it('requires access code, enforces state, min/max, name locking and unlock', async () => {
    const { admin, slug } = await createSurvey(ctx);
    const st = await adminState(admin, slug);
    const [a, b, g] = st.projects.map((p: any) => p.id);
    const s = studentClient(ctx, slug);
    const info = await json(await s.get(`/api/s/${slug}`));
    expect(info.effectiveState).toBe('draft');
    expect((await s.get(`/api/s/${slug}/survey`)).status).toBe(401);
    expect((await s.post(`/api/s/${slug}/unlock`, { code: 'wrong!' })).status).toBe(401);
    expect((await s.post(`/api/s/${slug}/unlock`, { code: ' STUDENT1 ' })).status).toBe(204);
    // draft: no submissions
    expect((await s.post(`/api/s/${slug}/submissions`, { name: 'Max Müller', ranking: [a, b] })).status).toBe(403);
    await openSurvey(admin, slug);
    const survey = await json(await s.get(`/api/s/${slug}/survey`));
    expect(survey.projects).toHaveLength(3);
    expect(survey.minRank).toBe(2);
    expect((await s.post(`/api/s/${slug}/submissions`, { name: 'Max Müller', ranking: [a] })).status).toBe(422);
    expect((await s.post(`/api/s/${slug}/submissions`, { name: 'Max Müller', ranking: [a, b, g, 999] })).status).toBe(422);
    const ok = await s.post(`/api/s/${slug}/submissions`, { name: 'Max   Müller', ranking: [b, a], comment: 'x' });
    expect(ok.status).toBe(201);
    const receipt = await json(ok);
    expect(receipt.name).toBe('Max Müller');
    expect(receipt.ranking.map((r: any) => r.title)).toEqual(['Beta', 'Alpha']);
    const dup = await s.post(`/api/s/${slug}/submissions`, { name: 'max müller', ranking: [a, b] });
    expect(dup.status).toBe(409);
    expect((await json(dup)).error.code).toBe('NAME_TAKEN');
    // admin unlocks -> student may resubmit, which overwrites and re-locks
    const subs = await json(await admin.get(`/api/admin/${slug}/submissions`));
    expect(subs).toHaveLength(1);
    expect(subs[0].ranking).toEqual([b, a]);
    expect((await admin.patch(`/api/admin/${slug}/submissions/${subs[0].id}`, { locked: false })).status).toBe(200);
    expect((await s.post(`/api/s/${slug}/submissions`, { name: 'MAX MÜLLER', ranking: [g, a, b] })).status).toBe(201);
    const subs2 = await json(await admin.get(`/api/admin/${slug}/submissions`));
    expect(subs2).toHaveLength(1);
    expect(subs2[0]).toMatchObject({ id: subs[0].id, ranking: [g, a, b], locked: true });
  });

  it('changing the access code ends student sessions', async () => {
    const { admin, slug } = await createSurvey(ctx);
    await openSurvey(admin, slug);
    const s = studentClient(ctx, slug);
    await s.post(`/api/s/${slug}/unlock`, { code: 'STUDENT1' });
    expect((await s.get(`/api/s/${slug}/survey`)).status).toBe(200);
    const st = await adminState(admin, slug);
    expect((await admin.patch(`/api/admin/${slug}`, { rev: st.rev, accessCode: 'NEWCODE9' })).status).toBe(200);
    expect((await s.get(`/api/s/${slug}/survey`)).status).toBe(401);
    // stale revision
    expect((await admin.patch(`/api/admin/${slug}`, { rev: st.rev, title: 'x' })).status).toBe(409);
  });

  it('rejects submissions after the deadline (server clock)', async () => {
    const { admin, slug } = await createSurvey(ctx);
    await openSurvey(admin, slug);
    const st = await adminState(admin, slug);
    const [a, b] = st.projects.map((p: any) => p.id);
    ctx.clock.t = st.closesAt;
    const res = await studentSubmit(ctx, slug, 'Late Larry', [a, b]);
    expect(res.status).toBe(403);
    expect((await json(await studentClient(ctx, slug).get(`/api/s/${slug}`))).effectiveState).toBe('deadline_passed');
  });

  it('only counts failed code attempts for rate limiting (lecture hall NAT)', async () => {
    const { admin, slug } = await createSurvey(ctx);
    await openSurvey(admin, slug);
    for (let i = 0; i < 60; i++) {
      const s = studentClient(ctx, slug, '203.0.113.99');
      expect((await s.post(`/api/s/${slug}/unlock`, { code: 'STUDENT1' })).status).toBe(204);
    }
    const bad = studentClient(ctx, slug, '203.0.113.98');
    for (let i = 0; i < 30; i++) expect((await bad.post(`/api/s/${slug}/unlock`, { code: 'nope00' })).status).toBe(401);
    expect((await bad.post(`/api/s/${slug}/unlock`, { code: 'STUDENT1' })).status).toBe(429);
  });
});

describe('projects', () => {
  it('cannot hard-delete referenced projects; withdraw hides them', async () => {
    const { admin, slug } = await createSurvey(ctx);
    await openSurvey(admin, slug);
    const st = await adminState(admin, slug);
    const [a, b, g] = st.projects.map((p: any) => p.id);
    expect((await studentSubmit(ctx, slug, 'Anna', [a, b])).status).toBe(201);
    const del = await admin.del(`/api/admin/${slug}/projects/${a}`);
    expect(del.status).toBe(409);
    expect((await json(del)).error.code).toBe('PROJECT_REFERENCED');
    expect((await admin.del(`/api/admin/${slug}/projects/${g}`)).status).toBe(204);
    expect((await admin.patch(`/api/admin/${slug}/projects/${a}`, { withdrawn: true })).status).toBe(204);
    const s = studentClient(ctx, slug);
    await s.post(`/api/s/${slug}/unlock`, { code: 'STUDENT1' });
    const sv = await json(await s.get(`/api/s/${slug}/survey`));
    expect(sv.projects.map((p: any) => p.title)).toEqual(['Beta']);
    expect(sv.minRank).toBe(1);
    const inst = await json(await admin.post(`/api/admin/${slug}/instance`, { seed: 's1' }));
    expect(inst.text.split('\n')[0]).toBe('1 1 1');
    expect((await admin.patch(`/api/admin/${slug}/projects/${a}`, { withdrawn: false })).status).toBe(204);
    const order = await admin.put(`/api/admin/${slug}/projects/order`, { ids: [b, a] });
    expect(order.status).toBe(204);
    expect((await adminState(admin, slug)).projects.map((p: any) => p.title)).toEqual(['Beta', 'Alpha']);
  });
});

describe('matching, publishing and results', () => {
  async function setup() {
    const { admin, slug } = await createSurvey(ctx);
    await openSurvey(admin, slug);
    const st = await adminState(admin, slug);
    const [a, b, g] = st.projects.map((p: any) => p.id) as number[];
    await studentSubmit(ctx, slug, 'Anna', [a!, b!]);
    await studentSubmit(ctx, slug, 'Ben', [a!, g!]);
    await studentSubmit(ctx, slug, 'Cem', [b!, a!]);
    await studentSubmit(ctx, slug, 'Dana', [g!, b!]);
    return { admin, slug, a: a!, b: b!, g: g! };
  }

  it('keeps the rank of the other choices when the admin empties one', async () => {
    const { admin, slug, a, b } = await setup();
    const save = async () => {
      const inst = await json(await admin.post(`/api/admin/${slug}/instance`, { seed: 's' }));
      // Everybody without a place, except Anna in Beta.
      const assignments = (Object.values(inst.studentMap) as number[]).map((sid) => ({ submissionId: sid, projectId: sid === anna.id ? b : null }));
      const res = await admin.post(`/api/admin/${slug}/allocations`, { instanceHash: inst.instanceHash, seed: 's', algorithm: 'x', source: 'manual', assignments });
      expect(res.status).toBe(201);
      return { inst, alloc: await json(res) };
    };
    const anna = (await json(await admin.get(`/api/admin/${slug}/submissions`))).find((s: any) => s.name === 'Anna');
    const url = `/api/admin/${slug}/submissions/${anna.id}`;
    const before = await save();
    expect(before.inst.placeholders).toBe(0);

    for (const ranking of [[null], [null, null], [null, b, b], [null, 99999]]) expect((await admin.patch(url, { ranking })).status).toBe(422);
    expect((await json(await admin.patch(url, { ranking: [null, b, null] }))).ranking).toEqual([null, b]);
    // Removed projects are remembered until they are ranked again, whatever else is edited.
    expect((await json(await admin.patch(url, { removed: [a, b] }))).removed).toEqual([a]);
    expect((await json(await admin.patch(url, { comment: 'x' }))).removed).toEqual([a]);
    expect((await json(await admin.patch(url, { ranking: [a, b] }))).removed).toEqual([]);
    expect((await json(await admin.patch(url, { ranking: [null, b], removed: [a], comment: 'hi' }))).removed).toEqual([a]);

    const allocs = await json(await admin.get(`/api/admin/${slug}/allocations`));
    expect(allocs.find((x: any) => x.id === before.alloc.id).stale).toBe(true);
    const after = await save();
    expect(after.inst).toMatchObject({ placeholders: 1, totalCapacity: before.inst.totalCapacity });
    expect(Object.keys(after.inst.studentMap)).toHaveLength(4);
    expect(after.alloc.stats).toMatchObject({ matched: 1, unmatched: 3, profile: [0, 1], averageRank: 2 });

    const csv = await (await admin.get(`/api/admin/${slug}/export.csv?lang=en`)).text();
    expect(csv).toContain('Anna;hi;;Beta;');
    // Students cannot leave a rank empty.
    expect((await studentSubmit(ctx, slug, 'Eve', [null, a, b] as number[])).status).toBe(422);
  });

  it('builds an instance, stores allocations, detects staleness, publishes snapshot, enforces results modes', async () => {
    const { admin, slug, a, b, g } = await setup();
    const inst = await json(await admin.post(`/api/admin/${slug}/instance`, {}));
    expect(inst.text.split('\n')[0]).toBe('4 3 1');
    expect(inst.text).toContain('1: 4: 1 2 3 4');
    expect(inst.instanceHash).toMatch(/^[0-9a-f]{64}$/);

    // emulate MATWA result: everyone gets first choice except one
    const subIds = Object.values(inst.studentMap) as number[];
    const subs = await json(await admin.get(`/api/admin/${slug}/submissions`));
    const byId = new Map(subs.map((s: any) => [s.id, s]));
    const matwaToProject = Object.fromEntries(Object.entries(inst.projectMap).map(([k, v]) => [v, Number(k)]));
    const lines = Object.entries(inst.studentMap).map(([sm, sid]) => {
      const first = (byId.get(sid) as any).ranking[0];
      return `Student ${sm} matched with project ${matwaToProject[first]}, supervised by Lecturer 1`;
    });
    const parsed = parseMatching(lines.join('\n'), inst.studentMap, inst.projectMap);
    const assignments = subIds.map((sid) => ({ submissionId: sid, projectId: parsed.assigned.get(sid) ?? null }));

    const alloc = await admin.post(`/api/admin/${slug}/allocations`, {
      instanceHash: inst.instanceHash,
      seed: inst.seed,
      algorithm: 'Greedy (1-sided preferences)',
      source: 'paste',
      assignments,
      matwaStats: { Size: '4' },
    });
    expect(alloc.status).toBe(201);
    const allocDto = await json(alloc);
    expect(allocDto.stats).toMatchObject({ v: 1, matched: 4, unmatched: 0, profile: [4] });
    expect(allocDto.stale).toBe(false);

    // capacity violation
    const over = await admin.post(`/api/admin/${slug}/allocations`, {
      instanceHash: inst.instanceHash,
      seed: inst.seed,
      algorithm: 'manual',
      source: 'manual',
      parentId: allocDto.id,
      assignments: subIds.map((sid) => ({ submissionId: sid, projectId: b })),
    });
    expect(over.status).toBe(422);
    expect((await json(over)).error.code).toBe('CAPACITY_EXCEEDED');

    // publish requires closed survey
    expect((await admin.post(`/api/admin/${slug}/publish`, { allocationId: allocDto.id })).status).toBe(409);
    expect((await admin.post(`/api/admin/${slug}/transition`, { to: 'closed' })).status).toBe(200);
    const pub = await admin.post(`/api/admin/${slug}/publish`, { allocationId: allocDto.id });
    expect(pub.status).toBe(200);
    expect((await json(pub)).status).toBe('published');

    // results with code
    const r = resultsClient(ctx, slug, '203.0.113.200');
    expect((await json(await r.get(`/api/r/${slug}`))).needsCode).toBe(true);
    expect((await r.get(`/api/r/${slug}/results`)).status).toBe(401);
    expect((await r.post(`/api/r/${slug}/unlock`, { code: 'RESULTS1' })).status).toBe(204);
    const results = await json(await r.get(`/api/r/${slug}/results`));
    const alpha = results.projects.find((p: any) => p.title === 'Alpha');
    expect(alpha.students).toEqual(['Anna', 'Ben']);
    expect(results.unmatched).toEqual([]);

    // snapshot is frozen: renaming a project does not change published results
    await admin.patch(`/api/admin/${slug}/projects/${a}`, { title: 'Alpha (renamed)' });
    const again = await json(await r.get(`/api/r/${slug}/results`));
    expect(again.projects.map((p: any) => p.title)).toContain('Alpha');

    // data change makes allocation stale + publishedStale
    const subsNow = await json(await admin.get(`/api/admin/${slug}/submissions`));
    await admin.patch(`/api/admin/${slug}/submissions/${subsNow[0].id}`, { ranking: [g, b] });
    const st = await adminState(admin, slug);
    expect(st.publishedStale).toBe(true);
    const allocs = await json(await admin.get(`/api/admin/${slug}/allocations`));
    expect(allocs[0].stale).toBe(true);
    const stale = await admin.post(`/api/admin/${slug}/allocations`, {
      instanceHash: inst.instanceHash,
      seed: inst.seed,
      algorithm: 'x',
      source: 'manual',
      assignments,
    });
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.code).toBe('STALE_INSTANCE');

    // cannot delete published allocation; unpublish hides results
    expect((await admin.del(`/api/admin/${slug}/allocations/${allocDto.id}`)).status).toBe(409);
    expect((await admin.post(`/api/admin/${slug}/unpublish`)).status).toBe(200);
    expect((await r.get(`/api/r/${slug}/results`)).status).toBe(404);
    expect((await admin.del(`/api/admin/${slug}/allocations/${allocDto.id}`)).status).toBe(204);
  });

  it('works with the real MATWS response fixture shape', async () => {
    const { admin, slug } = await setup();
    const inst = await json(await admin.post(`/api/admin/${slug}/instance`, { seed: 'fixture' }));
    const fixture = JSON.parse(readFileSync(new URL('../../packages/shared/test/fixtures/matws-greedy.json', import.meta.url), 'utf8'));
    const { text } = extractMatching(fixture);
    // fixture instance has 4 students & 3 projects like ours; capacities differ, so just check parse+store path
    const parsed = parseMatching(text, inst.studentMap, inst.projectMap);
    expect(parsed.matchedLines).toBe(4);
  });

  it('public and private results modes', async () => {
    const { admin, slug } = await setup();
    const st = await adminState(admin, slug);
    await admin.patch(`/api/admin/${slug}`, { rev: st.rev, resultsMode: 'private', resultsCode: null });
    const inst = await json(await admin.post(`/api/admin/${slug}/instance`, {}));
    const assignments = (Object.values(inst.studentMap) as number[]).map((sid) => ({ submissionId: sid, projectId: null }));
    const alloc = await json(
      await admin.post(`/api/admin/${slug}/allocations`, { instanceHash: inst.instanceHash, seed: inst.seed, algorithm: 'none', source: 'manual', assignments }),
    );
    expect(alloc.stats.unmatched).toBe(4);
    await admin.post(`/api/admin/${slug}/transition`, { to: 'closed' });
    await admin.post(`/api/admin/${slug}/publish`, { allocationId: alloc.id });
    const anon = resultsClient(ctx, slug);
    expect((await anon.get(`/api/r/${slug}/results`)).status).toBe(404);
    expect((await admin.get(`/api/r/${slug}/results`)).status).toBe(200);
    const st2 = await adminState(admin, slug);
    await admin.patch(`/api/admin/${slug}`, { rev: st2.rev, resultsMode: 'public' });
    // public results still need the results link key; the page unlocks with it automatically
    expect((await anon.get(`/api/r/${slug}/results`)).status).toBe(401);
    expect((await new Client(ctx).post(`/api/r/${slug}/unlock`, {})).status).toBe(401);
    expect((await anon.post(`/api/r/${slug}/unlock`, {})).status).toBe(204);
    const res = await json(await anon.get(`/api/r/${slug}/results`));
    expect(res.unmatched).toEqual(['Anna', 'Ben', 'Cem', 'Dana']);
  });

  it('CSV export neutralises formulas and uses BOM + semicolons', async () => {
    const { admin, slug } = await createSurvey(ctx);
    await openSurvey(admin, slug);
    const st = await adminState(admin, slug);
    const [a, b] = st.projects.map((p: any) => p.id);
    await studentSubmit(ctx, slug, '=cmd|calc', [a, b]);
    const res = await admin.get(`/api/admin/${slug}/export.csv`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("'=cmd|calc;hi;Alpha;Beta;");
    expect(res.headers.get('content-type')).toContain('text/csv');
  });
});

describe('survey lifecycle', () => {
  it('deletes a fully populated survey including files (FK cascade order)', async () => {
    const { admin, slug } = await createSurvey(ctx);
    await openSurvey(admin, slug);
    const st = await adminState(admin, slug);
    const [a, b] = st.projects.map((p: any) => p.id);
    await studentSubmit(ctx, slug, 'Anna', [a, b]);
    const up = await admin.req('PUT', `/api/admin/${slug}/files`, new TextEncoder().encode('# hi'), {
      'x-filename': 'readme.md',
      'content-type': 'text/markdown',
    });
    expect(up.status).toBe(201);
    const inst = await json(await admin.post(`/api/admin/${slug}/instance`, {}));
    const alloc = await json(
      await admin.post(`/api/admin/${slug}/allocations`, {
        instanceHash: inst.instanceHash,
        seed: inst.seed,
        algorithm: 'x',
        source: 'manual',
        assignments: (Object.values(inst.studentMap) as number[]).map((sid) => ({ submissionId: sid, projectId: a })),
      }),
    );
    await admin.post(`/api/admin/${slug}/transition`, { to: 'closed' });
    expect((await admin.post(`/api/admin/${slug}/publish`, { allocationId: alloc.id })).status).toBe(200);
    expect((await admin.del(`/api/admin/${slug}`, { confirmSlug: 'nope' })).status).toBe(422);
    expect((await admin.del(`/api/admin/${slug}`, { confirmSlug: slug })).status).toBe(204);
    for (const t of ['surveys', 'projects', 'submissions', 'allocations', 'allocation_assignments', 'files']) {
      expect((ctx.deps.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as any).n).toBe(0);
    }
  });

  it('invalid transitions are rejected', async () => {
    const { admin, slug } = await createSurvey(ctx, { projects: [] });
    const r = await admin.post(`/api/admin/${slug}/transition`, { to: 'open' });
    expect(r.status).toBe(409);
    expect((await json(r)).error.details.reason).toBe('no_projects');
    // A draft may be closed directly (answers imported, never opened); closing twice is refused.
    expect((await admin.post(`/api/admin/${slug}/transition`, { to: 'closed' })).status).toBe(200);
    const again = await admin.post(`/api/admin/${slug}/transition`, { to: 'closed' });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details.reason).toBe('not_open');
  });

  it('SPA fallback is not served for unknown API routes', async () => {
    const res = await new Client(ctx).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect((await json(res)).error.code).toBe('NOT_FOUND');
  });

  it('origin constant used by tests matches config', () => {
    expect(ctx.deps.config.publicOrigin).toBe(ORIGIN);
  });
});

describe('bulk submission import', () => {
  async function setup(env?: Record<string, string>) {
    if (env) {
      ctx.close();
      ctx = createTestContext({ env });
    }
    const { admin, slug } = await createSurvey(ctx);
    const st = await adminState(admin, slug);
    const [a, b, g] = st.projects.map((p: { id: number }) => p.id) as [number, number, number];
    return { admin, slug, a, b, g };
  }

  it('creates submissions, skips duplicates and existing names, or overwrites them', async () => {
    const { admin, slug, a, b, g } = await setup();
    const res = await admin.post(`/api/admin/${slug}/submissions/bulk`, {
      items: [
        { name: 'Anna A', ranking: [a, b], comment: 'c1' },
        { name: 'Ben B', ranking: [b, g] },
        { name: '  anna   a ', ranking: [g] },
      ],
    });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ created: 2, updated: 0, skipped: [{ index: 2, code: 'DUPLICATE' }] });
    let subs = await json(await admin.get(`/api/admin/${slug}/submissions`));
    expect(subs.map((s: { name: string }) => s.name).sort()).toEqual(['Anna A', 'Ben B']);
    expect(subs.every((s: { source: string; locked: boolean }) => s.source === 'admin' && s.locked)).toBe(true);

    const skip = await json(await admin.post(`/api/admin/${slug}/submissions/bulk`, { items: [{ name: 'ben b', ranking: [a] }, { name: 'Cara', ranking: [a] }] }));
    expect(skip).toEqual({ created: 1, updated: 0, skipped: [{ index: 0, code: 'NAME_TAKEN' }] });

    const over = await json(
      await admin.post(`/api/admin/${slug}/submissions/bulk`, { items: [{ name: 'Ben B', ranking: [g, a, b] }], onConflict: 'overwrite' }),
    );
    expect(over).toEqual({ created: 0, updated: 1, skipped: [] });
    subs = await json(await admin.get(`/api/admin/${slug}/submissions`));
    expect(subs.find((s: { name: string }) => s.name === 'Ben B').ranking).toEqual([g, a, b]);
    expect((await adminState(admin, slug)).counts.submissions).toBe(3);
  });

  it('locks and re-attributes a student answer it overwrites', async () => {
    const { admin, slug, a, b, g } = await setup();
    await openSurvey(admin, slug);
    expect((await studentSubmit(ctx, slug, 'Dora D', [a, b])).status).toBe(201);
    let dora = (await json(await admin.get(`/api/admin/${slug}/submissions`))).find((s: { name: string }) => s.name === 'Dora D');
    expect((await admin.patch(`/api/admin/${slug}/submissions/${dora.id}`, { locked: false })).status).toBe(200);
    const res = await json(await admin.post(`/api/admin/${slug}/submissions/bulk`, { items: [{ name: 'dora d', ranking: [g, b] }], onConflict: 'overwrite' }));
    expect(res).toEqual({ created: 0, updated: 1, skipped: [] });
    dora = (await json(await admin.get(`/api/admin/${slug}/submissions`))).find((s: { id: number }) => s.id === dora.id);
    expect(dora).toMatchObject({ source: 'admin', locked: true, ranking: [g, b] });
  });

  it('rejects unknown projects atomically and enforces the quota', async () => {
    const { admin, slug, a } = await setup({ MAX_SUBMISSIONS: '2' });
    const bad = await admin.post(`/api/admin/${slug}/submissions/bulk`, { items: [{ name: 'X', ranking: [a] }, { name: 'Y', ranking: [99999] }] });
    expect(bad.status).toBe(422);
    expect((await json(await admin.get(`/api/admin/${slug}/submissions`))).length).toBe(0);
    const quota = await admin.post(`/api/admin/${slug}/submissions/bulk`, {
      items: [{ name: 'X', ranking: [a] }, { name: 'Y', ranking: [a] }, { name: 'Z', ranking: [a] }],
    });
    expect(quota.status).toBe(429);
    expect((await json(await admin.get(`/api/admin/${slug}/submissions`))).length).toBe(0);
  });

  it('requires an admin session', async () => {
    const { slug, a } = await setup();
    const res = await new Client(ctx).post(`/api/admin/${slug}/submissions/bulk`, { items: [{ name: 'X', ranking: [a] }] });
    expect(res.status).toBe(401);
  });
});

describe('random entries', () => {
  const setup = async (overrides: Record<string, unknown> = {}) => {
    const { admin, slug } = await createSurvey(ctx, overrides);
    await openSurvey(admin, slug);
    const [a, b, g] = (await adminState(admin, slug)).projects.map((p: any) => p.id) as number[];
    return { admin, slug, base: `/api/admin/${slug}`, a: a!, b: b!, g: g! };
  };
  const code = async (r: Response) => (await json(r)).error.code;

  it('students may send an empty ranking only if the teacher allows it, and only while the survey is open', async () => {
    const { admin, slug, base, a, b } = await setup();
    expect((await adminState(admin, slug)).randomEnabled).toBe(false);
    const refused = await studentSubmit(ctx, slug, 'Anna', []);
    expect(refused.status).toBe(422);
    expect(await code(refused)).toBe('VALIDATION');

    const patched = await admin.patch(base, { rev: (await adminState(admin, slug)).rev, randomEnabled: true });
    expect((await json(patched)).randomEnabled).toBe(true);
    // Other settings leave it alone.
    expect((await json(await admin.patch(base, { rev: (await adminState(admin, slug)).rev, title: 'Neu' }))).randomEnabled).toBe(true);
    const ok = await studentSubmit(ctx, slug, 'Anna', []);
    expect(ok.status).toBe(201);
    expect(await json(ok)).toMatchObject({ name: 'Anna', ranking: [] });
    expect((await studentSubmit(ctx, slug, 'anna', [a, b])).status).toBe(409);
    expect((await studentSubmit(ctx, slug, 'Ben', [a])).status).toBe(422); // minRank 2 still applies to rankings
    const s = studentClient(ctx, slug);
    await s.post(`/api/s/${slug}/unlock`, { code: 'STUDENT1' });
    expect((await json(await s.get(`/api/s/${slug}/survey`))).randomEnabled).toBe(true);

    ctx.clock.t += 8 * 86_400_000;
    expect(await code(await studentSubmit(ctx, slug, 'Cem', []))).toBe('CLOSED');
  });

  it('an empty ranking stays refused when every option is withdrawn', async () => {
    const { admin, slug, base } = await setup();
    for (const p of (await adminState(admin, slug)).projects) expect((await admin.patch(`${base}/projects/${p.id}`, { withdrawn: true })).status).toBe(204);
    expect((await studentSubmit(ctx, slug, 'Anna', [])).status).toBe(422);
  });

  it('an unlocked entry added in bulk is replaced by the student\'s own answer; imports stay locked', async () => {
    const { admin, slug, base, a, b } = await setup();
    await admin.post(`${base}/submissions/bulk`, { items: [{ name: 'Anna', ranking: [] }], locked: false });
    await admin.post(`${base}/submissions/bulk`, { items: [{ name: 'Ben', ranking: [a, b] }] });
    expect((await studentSubmit(ctx, slug, 'Anna', [b, a])).status).toBe(201);
    expect((await studentSubmit(ctx, slug, 'Anna', [a, b])).status).toBe(409);
    expect((await studentSubmit(ctx, slug, 'Ben', [b, a])).status).toBe(409);
    const subs = await json(await admin.get(`${base}/submissions`));
    expect(subs.find((s: any) => s.name === 'Anna')).toMatchObject({ ranking: [b, a], source: 'student', locked: true });
  });

  it('can be set when creating the survey', async () => {
    const { admin, slug } = await setup({ randomEnabled: true });
    expect((await adminState(admin, slug)).randomEnabled).toBe(true);
  });

  it('teachers add them after the deadline; they are placed, published and survive re-encryption', async () => {
    const { admin, slug, base, a, b, g } = await setup({ closesAt: ctx.clock.t + 3_600_000 });
    await studentSubmit(ctx, slug, 'Anna', [b, a]);
    await studentSubmit(ctx, slug, 'Ben', [b, g]);
    ctx.clock.t += 2 * 3_600_000;
    const before = await json(await admin.post(`${base}/instance`, { seed: 'x' }));

    const bulk = await admin.post(`${base}/submissions/bulk`, { items: [{ name: 'Cem', ranking: [] }, { name: 'anna', ranking: [] }], onConflict: 'skip' });
    expect(await json(bulk)).toEqual({ created: 1, updated: 0, skipped: [{ index: 1, code: 'NAME_TAKEN' }] });
    const dana = await json(await admin.post(`${base}/submissions`, { name: 'Dana', ranking: [] }));
    expect(dana).toMatchObject({ ranking: [], source: 'admin', locked: true });

    // Adding random entries outdates what was calculated before, but not the text for MATWA.
    const inst = await json(await admin.post(`${base}/instance`, { seed: 'x' }));
    expect(inst.text).toBe(before.text);
    expect(inst.instanceHash).not.toBe(before.instanceHash);
    expect(inst.excluded.map((e: any) => e.reason)).toEqual(['random', 'random']);

    const subs = await json(await admin.get(`${base}/submissions`));
    const id = (n: string) => subs.find((s: any) => s.name === n).id as number;
    const post = (assignments: { submissionId: number; projectId: number | null }[]) =>
      admin.post(`${base}/allocations`, { instanceHash: inst.instanceHash, seed: inst.seed, algorithm: 'Greedy', source: 'matws', assignments });
    const ranked = [
      { submissionId: id('Anna'), projectId: b },
      { submissionId: id('Ben'), projectId: g },
    ];
    expect(await code(await post([...ranked, { submissionId: id('Cem'), projectId: b }]))).toBe('CAPACITY_EXCEEDED');
    expect((await post([...ranked, { submissionId: id('Cem'), projectId: a }, { submissionId: id('Cem'), projectId: a }])).status).toBe(422);
    expect((await post([{ submissionId: id('Cem'), projectId: a }, ranked[0]!])).status).toBe(422); // Ben is missing
    expect((await post([...ranked, { submissionId: 999_999, projectId: a }])).status).toBe(422);
    // An entry for them is optional.
    expect((await json(await post(ranked))).stats).toMatchObject({ matched: 2, unmatched: 2 });

    const alloc = await json(await post([...ranked, { submissionId: id('Cem'), projectId: a }, { submissionId: id('Dana'), projectId: a }]));
    expect(alloc.stats).toMatchObject({ profile: [1, 1], matched: 4, unmatched: 0, unranked: 2 });
    expect(alloc.stale).toBe(false);
    expect((await admin.post(`${base}/publish`, { allocationId: alloc.id })).status).toBe(200);
    const results = await json(await admin.get(`/api/r/${slug}/results`));
    expect(results.projects.find((p: any) => p.title === 'Alpha').students).toEqual(['Cem', 'Dana']);

    expect((await admin.post(`${base}/rekey`)).status).toBe(200);
    const after = await adminState(admin, slug);
    expect(after.publishedStale).toBe(false);
    expect((await json(await admin.get(`${base}/submissions`))).find((s: any) => s.name === 'Cem').ranking).toEqual([]);

    // Renaming does not outdate the result, but an answer or a removal does.
    expect((await admin.patch(`${base}/submissions/${id('Cem')}`, { name: 'Cem Yilmaz' })).status).toBe(200);
    expect((await adminState(admin, slug)).publishedStale).toBe(false);
    expect((await admin.del(`${base}/submissions/${id('Dana')}`)).status).toBe(204);
    expect((await adminState(admin, slug)).publishedStale).toBe(true);

    const csv = await (await admin.get(`${base}/export.csv?lang=de`)).text();
    expect(csv).toContain('Cem Yilmaz;;Zufallsplatz;');
  });
});
