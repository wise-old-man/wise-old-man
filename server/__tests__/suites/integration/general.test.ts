import cuid from '@paralleldrive/cuid2';
import supertest from 'supertest';
import APIInstance from '../../../src/api';
import { eventEmitter } from '../../../src/api/events';
import prisma from '../../../src/prisma';
import { buildCompoundRedisKey, redisClient } from '../../../src/services/redis.service';
import { resetDatabase, sleep } from '../../utils';

const server = new APIInstance().init().express.listen(0);
const api = supertest(server);

beforeAll(async () => {
  eventEmitter.init();
  await redisClient.flushall();
  await resetDatabase();
});

afterAll(() => {
  jest.useRealTimers();
  redisClient.quit();
  server.close();
});

describe('General API', () => {
  describe('Health checks', () => {
    test('API is alive', async () => {
      const response = await api.get('/');
      expect(response.status).toBe(200);
      expect(response.body).toBe(process.env.npm_package_version);
    });

    test('Invalid route redirects to 404', async () => {
      const response = await api.get('/invalid');
      expect(response.status).toBe(404);
    });
  });

  describe('Fetch global stats', () => {
    it('should create API key', async () => {
      const player = await prisma.player.create({
        data: {
          username: 'test9876',
          displayName: 'test9876'
        }
      });

      await prisma.snapshot.createMany({
        data: Array.from(Array(100).keys()).map(i => ({
          playerId: player.id,
          createdAt: new Date(Date.now() - i * 1000 * 60),
          overallExperience: i
        }))
      });

      await prisma.player.createMany({
        data: Array.from(Array(50).keys()).map(i => ({ username: String(i), displayName: String(i) }))
      });

      await prisma.group.createMany({
        data: Array.from(Array(15).keys()).map(i => ({ name: String(i), verificationHash: String(i) }))
      });

      await prisma.competition.createMany({
        data: Array.from(Array(30).keys()).map(i => ({
          title: String(i),
          verificationHash: String(i),
          startsAt: new Date(),
          endsAt: new Date()
        }))
      });

      // Run postgres analyze to update table statistics
      await prisma.$queryRaw`ANALYZE`;

      const response = await api.get(`/stats`);

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        players: 51,
        snapshots: 100,
        groups: 15,
        competitions: 30
      });
    });
  });

  describe('Create API key', () => {
    it('should not create API key (invalid admin password)', async () => {
      const response = await api.post('/api-keys/123456789012345678').send({});

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'MISSING_ADMIN_PASSWORD' });
    });

    it('should not create API key (incorrect admin password)', async () => {
      const response = await api.post('/api-keys/123456789012345678').send({ adminPassword: 'abc' });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'INCORRECT_ADMIN_PASSWORD' });
    });

    it('should not create API key (undefined application name)', async () => {
      const response = await api
        .post('/api-keys/123456789012345678')
        .send({ adminPassword: process.env.SHARED_ADMIN_PASSWORD });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Parameter 'application' is undefined.");
    });

    it('should not create API key (undefined Discord username)', async () => {
      const response = await api
        .post('/api-keys/123456789012345678')
        .send({ application: 'Some Website', adminPassword: process.env.SHARED_ADMIN_PASSWORD });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Parameter 'discordUsername' is undefined.");
    });

    it('should create API key', async () => {
      const response = await api.post('/api-keys/123456789012345678').send({
        application: 'Some Website',
        discordUsername: 'aluminoti',
        adminPassword: process.env.SHARED_ADMIN_PASSWORD
      });

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        application: 'Some Website',
        developer: 'aluminoti',
        discordId: '123456789012345678',
        master: false
      });
      expect(cuid.isCuid(response.body.id)).toBe(true);

      await sleep(100);

      // Make sure it's been stored in redis memory, with an expiration
      expect(await redisClient.get(buildCompoundRedisKey('api_key', response.body.id))).toBe('false');
      expect(await redisClient.ttl(buildCompoundRedisKey('api_key', response.body.id))).toBeGreaterThan(0);
    });
  });

  describe('API key suffixes', () => {
    const adminPassword = process.env.SHARED_ADMIN_PASSWORD;
    const body = { application: 'Suffix test', discordUsername: 'alice', adminPassword };
    const metadata = { application: 'Suffix test', developer: 'alice' };

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('reserves active and revoked suffixes only for the same Discord user', async () => {
      await prisma.apiKey.createMany({
        data: [
          { ...metadata, discordId: '101', id: 'activeaaaa' },
          { ...metadata, discordId: '101', id: 'revokedbbbb', active: false },
          { ...metadata, discordId: '102', id: 'othercccc' }
        ]
      });
      jest
        .spyOn(cuid, 'createId')
        .mockReturnValueOnce('firstaaaa')
        .mockReturnValueOnce('secondbbbb')
        .mockReturnValueOnce('thirdcccc');

      const response = await api.post('/api-keys/101').send(body).expect(201);
      expect(response.body.id).toBe('thirdcccc');
    });

    it('allocates different suffixes when simultaneous requests generate the same suffix', async () => {
      jest
        .spyOn(cuid, 'createId')
        .mockReturnValueOnce('firstdddd')
        .mockReturnValueOnce('seconddddd')
        .mockReturnValueOnce('thirdeeee');
      const responses = await Promise.all([1, 2].map(() => api.post('/api-keys/103').send(body).expect(201)));
      expect(responses.map(r => r.body.id.slice(-4)).sort()).toEqual(['dddd', 'eeee']);
    });

    it('returns 409 without revoking either active key when legacy suffixes collide', async () => {
      const discordId = '104';
      await prisma.apiKey.createMany({
        data: ['firstffff', 'secondffff'].map(id => ({ ...metadata, discordId, id }))
      });
      const response = await api.delete('/api-keys/104/ffff').send({ adminPassword }).expect(409);
      expect(response.body.code).toBe('API_KEY_AMBIGUOUS');
      expect(await prisma.apiKey.count({ where: { discordId, active: true } })).toBe(2);
    });

    it('ignores revoked keys and keys belonging to other users when matching a suffix', async () => {
      await prisma.apiKey.createMany({
        data: [
          { ...metadata, discordId: '105', id: 'firstgggg' },
          { ...metadata, discordId: '105', id: 'secondgggg', active: false },
          { ...metadata, discordId: '106', id: 'thirdgggg' }
        ]
      });
      await api.delete('/api-keys/105/gggg').send({ adminPassword }).expect(200);
      expect(await prisma.apiKey.count({ where: { discordId: '105', active: true } })).toBe(0);
      expect(await prisma.apiKey.count({ where: { discordId: '106', active: true } })).toBe(1);
    });

    it.each(['abc', 'a-bc'])('rejects invalid suffix %s', async suffix => {
      await api.delete(`/api-keys/105/${suffix}`).send({ adminPassword }).expect(400);
    });

    it('rejects malformed Discord IDs on all three routes', async () => {
      await api.post('/api-keys/bad').send(body).expect(400);
      await api.get('/api-keys/bad').set('x-admin-password', adminPassword).expect(400);
      await api.delete('/api-keys/bad/abcd').send({ adminPassword }).expect(400);
    });
  });

  describe('List API keys', () => {
    const adminPassword = process.env.SHARED_ADMIN_PASSWORD;
    const endpoint = '/api-keys/201';

    it('requires the admin password header', async () => {
      await api.get(endpoint).expect(400);
      await api.get(endpoint).set('x-admin-password', 'wrong').expect(403);
    });

    it('returns an empty array when no keys match', async () => {
      await api.get('/api-keys/202').set('x-admin-password', adminPassword).expect(200, []);
    });

    it('lists active and revoked keys for one user without exposing full keys', async () => {
      const data = { developer: 'bob', application: 'Listing', discordId: '201', master: false };
      const createdAt = new Date('2026-01-01T00:00:00Z');
      await prisma.apiKey.createMany({
        data: [
          { ...data, id: 'secretabcd', createdAt },
          { ...data, id: 'oldsecret1234', active: false, createdAt: null },
          { ...data, id: 'othersecret1234', discordId: '203' },
          { ...data, id: 'unlinked1234', discordId: null }
        ]
      });
      const response = await api.get(endpoint).set('x-admin-password', adminPassword).expect(200);
      expect(response.body).toEqual([
        { ...data, active: true, keySuffix: 'abcd', createdAt: createdAt.toISOString() },
        { ...data, active: false, keySuffix: '1234', createdAt: null }
      ]);
    });
  });

  describe('Revoke API key', () => {
    it('should not revoke API key (invalid admin password)', async () => {
      const response = await api.delete('/api-keys/456/abcd').send({});

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'MISSING_ADMIN_PASSWORD' });
    });

    it('should not revoke API key (incorrect admin password)', async () => {
      const response = await api.delete('/api-keys/456/abcd').send({ adminPassword: 'abc' });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'INCORRECT_ADMIN_PASSWORD' });
    });

    it('should not revoke API key (key not found)', async () => {
      const response = await api
        .delete('/api-keys/456/abcd')
        .send({ adminPassword: process.env.SHARED_ADMIN_PASSWORD });

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'API_KEY_NOT_FOUND' });
    });

    it('should revoke API key', async () => {
      const createResponse = await api.post('/api-keys/456').send({
        application: 'Abusive App',
        discordUsername: 'someone',
        adminPassword: process.env.SHARED_ADMIN_PASSWORD
      });

      expect(createResponse.status).toBe(201);

      const keyId = createResponse.body.id;

      await sleep(100);
      expect(await redisClient.get(buildCompoundRedisKey('api_key', keyId))).toBe('false');

      const response = await api
        .delete(`/api-keys/456/${keyId.slice(-4)}`)
        .send({ adminPassword: process.env.SHARED_ADMIN_PASSWORD });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        keySuffix: keyId.slice(-4),
        application: 'Abusive App',
        developer: 'someone',
        active: false
      });

      await sleep(100);

      expect(response.text).not.toContain(keyId);
      expect(await prisma.apiKey.findUnique({ where: { id: keyId } })).toMatchObject({ active: false });
      await api
        .delete(`/api-keys/456/${keyId.slice(-4)}`)
        .send({ adminPassword: process.env.SHARED_ADMIN_PASSWORD })
        .expect(404);

      // Removed from redis, so requests with it are rejected
      expect(await redisClient.get(buildCompoundRedisKey('api_key', keyId))).toBeNull();

      process.env.NODE_ENV = 'production';
      const rejectedResponse = await api.get('/').set({ 'x-api-key': keyId });
      process.env.NODE_ENV = 'test';

      expect(rejectedResponse.status).toBe(403);
      expect(rejectedResponse.body.message).toMatch('Invalid API Key.');
    });
  });

  describe('API Rate Limits', () => {
    it('should not allow an invalid API key', async () => {
      // Rate limits are disabled in testing mode, so simulate production mode for a sec
      process.env.NODE_ENV = 'production';

      const response = await api.get('/').set({ 'x-api-key': 'abcdef' });
      expect(response.status).toBe(403);
      expect(response.body.message).toMatch('Invalid API Key.');

      process.env.NODE_ENV = 'test';
    });

    it('should not allow more than 20 requests per minute (no API key)', async () => {
      // Flush redis to reset rate limits
      await redisClient.flushall();

      let successCount = 0;
      let rateLimitedCount = 0;

      // Rate limits are disabled in testing mode, so simulate production mode for a sec
      process.env.NODE_ENV = 'production';

      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      for (const i of Array.from(Array(100).keys())) {
        const response = await api.get('/');
        if (response.status === 200) successCount++;
        else if (response.status === 429) rateLimitedCount++;
      }

      process.env.NODE_ENV = 'test';

      expect(successCount).toBe(20);
      expect(rateLimitedCount).toBe(80);
    });

    it('should not allow more than 100 requests per minute (with API key)', async () => {
      // Flush redis to reset rate limits
      await redisClient.flushall();

      // Create new API key
      const apiKeyResponse = await api.post('/api-keys/123456789012345678').send({
        application: '123456',
        discordUsername: 'psikoi',
        adminPassword: process.env.SHARED_ADMIN_PASSWORD
      });
      expect(apiKeyResponse.status).toBe(201);

      await sleep(100);

      let successCount = 0;
      let rateLimitedCount = 0;

      // Rate limits are disabled in testing mode, so simulate production mode for a sec
      process.env.NODE_ENV = 'production';

      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      for (const i of Array.from(Array(300).keys())) {
        const response = await api.get('/').set({ 'x-api-key': apiKeyResponse.body.id });

        if (response.status === 200) successCount++;
        else if (response.status === 429) rateLimitedCount++;
      }

      process.env.NODE_ENV = 'test';

      expect(successCount).toBe(100);
      expect(rateLimitedCount).toBe(200);
    });

    it('should report the minute window in rate limit headers (no API key)', async () => {
      // Flush redis to reset rate limits
      await redisClient.flushall();

      // Rate limits are disabled in testing mode, so simulate production mode for a sec
      process.env.NODE_ENV = 'production';

      const response = await api.get('/');

      process.env.NODE_ENV = 'test';

      expect(response.status).toBe(200);
      expect(response.headers['ratelimit-limit']).toBe('20');
      expect(response.headers['ratelimit-remaining']).toBe('19');
      expect(Number(response.headers['ratelimit-reset'])).toBeLessThanOrEqual(60);
    });

    it('should not allow more than 500 requests per hour (no API key)', async () => {
      // Flush redis to reset rate limits
      await redisClient.flushall();

      const ip = '1.2.3.4';

      let successCount = 0;
      let rateLimitedCount = 0;
      let lastResponse: supertest.Response | undefined;

      // Rate limits are disabled in testing mode, so simulate production mode for a sec
      process.env.NODE_ENV = 'production';

      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      for (const i of Array.from(Array(26).keys())) {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        for (const j of Array.from(Array(20).keys())) {
          lastResponse = await api.get('/').set({ 'cf-connecting-ip': ip });

          if (lastResponse.status === 200) successCount++;
          else if (lastResponse.status === 429) rateLimitedCount++;
        }

        // Reset the minute window, so that only the hourly window can be exhausted
        await redisClient.del(buildCompoundRedisKey('rl', 'default', 'minute', ip));
      }

      process.env.NODE_ENV = 'test';

      expect(successCount).toBe(500);
      expect(rateLimitedCount).toBe(20);

      expect(lastResponse?.headers['ratelimit-limit']).toBe('500');
      expect(lastResponse?.headers['ratelimit-remaining']).toBe('0');
      expect(Number(lastResponse?.headers['retry-after'])).toBeGreaterThan(60);
    });

    it('should not allow more than 20000 requests per day (with API key)', async () => {
      // Flush redis to reset rate limits
      await redisClient.flushall();

      // Create new API key
      const apiKeyResponse = await api.post('/api-keys/123456789012345678').send({
        application: 'daily-limit',
        discordUsername: 'psikoi',
        adminPassword: process.env.SHARED_ADMIN_PASSWORD
      });
      expect(apiKeyResponse.status).toBe(201);

      await sleep(100);

      // Simulate 19999 requests already made today
      await redisClient.set(
        buildCompoundRedisKey('rl', 'trusted', 'day', apiKeyResponse.body.id),
        19_999,
        'EX',
        24 * 60 * 60
      );

      // Rate limits are disabled in testing mode, so simulate production mode for a sec
      process.env.NODE_ENV = 'production';

      const lastAllowedResponse = await api.get('/').set({ 'x-api-key': apiKeyResponse.body.id });
      const rateLimitedResponse = await api.get('/').set({ 'x-api-key': apiKeyResponse.body.id });

      process.env.NODE_ENV = 'test';

      expect(lastAllowedResponse.status).toBe(200);
      expect(lastAllowedResponse.headers['ratelimit-limit']).toBe('20000');
      expect(lastAllowedResponse.headers['ratelimit-remaining']).toBe('0');

      expect(rateLimitedResponse.status).toBe(429);
      expect(rateLimitedResponse.headers['ratelimit-limit']).toBe('20000');
      expect(Number(rateLimitedResponse.headers['retry-after'])).toBeGreaterThan(60 * 60);
    });

    it('should allow more than 100 requests per minute (with master API key)', async () => {
      // Flush redis to reset rate limits
      await redisClient.flushall();

      // Create new API key
      const apiKeyResponse = await api.post('/api-keys/123456789012345678').send({
        application: 'xyzxyz',
        discordUsername: 'Rorro',
        adminPassword: process.env.SHARED_ADMIN_PASSWORD
      });
      expect(apiKeyResponse.status).toBe(201);

      await sleep(100);

      // Manually set this to a master key
      const updatedKey = await prisma.apiKey.update({
        where: { id: apiKeyResponse.body.id },
        data: { master: true }
      });

      await redisClient.set(buildCompoundRedisKey('api_key', updatedKey.id), String(updatedKey.master));

      let successCount = 0;
      let rateLimitedCount = 0;

      // Rate limits are disabled in testing mode, so simulate production mode for a sec
      process.env.NODE_ENV = 'production';

      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      for (const i of Array.from(Array(500).keys())) {
        const response = await api.get('/').set({ 'x-api-key': apiKeyResponse.body.id });

        if (response.status === 200) successCount++;
        else if (response.status === 429) rateLimitedCount++;
      }

      process.env.NODE_ENV = 'test';

      expect(successCount).toBe(500);
      expect(rateLimitedCount).toBe(0);
    });
  });
});
