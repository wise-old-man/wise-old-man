import axios from 'axios';
import MockAdapter from 'axios-mock-adapter';
import supertest from 'supertest';
import APIInstance from '../../../src/api';
import { eventEmitter } from '../../../src/api/events';
import * as CompetitionCreatedEvent from '../../../src/api/events/handlers/competition-created.event';
import * as ParticipantsJoinedEvent from '../../../src/api/events/handlers/competition-participants-joined.event';
import prisma from '../../../src/prisma';
import { redisClient } from '../../../src/services/redis.service';
import { PlayerAnnotationType, PlayerType } from '../../../src/types';
import { modifyRawHiscoresData, readFile, registerHiscoresMock, resetDatabase, sleep } from '../../utils';

const api = supertest(new APIInstance().init().express);
const axiosMock = new MockAdapter(axios, { onNoMatch: 'passthrough' });

const participantsJoinedEvent = jest.spyOn(ParticipantsJoinedEvent, 'handler');
const competitionCreatedEvent = jest.spyOn(CompetitionCreatedEvent, 'handler');

const EMPTY_DATA = { id: -1, verificationCode: '' };

const globalData = {
  hiscoresRawData: '',
  testGroup: EMPTY_DATA,
  testCompetitionStarting: EMPTY_DATA,
  testCompetitionStarted: EMPTY_DATA,
  testCompetitionStartedTeam: EMPTY_DATA,
  testCompetitionOngoing: EMPTY_DATA,
  testCompetitionEnding: EMPTY_DATA,
  testCompetitionEnded: EMPTY_DATA,
  testCompetitionWithGroup: EMPTY_DATA
};

beforeEach(() => {
  jest.resetAllMocks();

  // re-init the event emitter to re-attach the mocked event handlers
  eventEmitter.init();
});

beforeAll(async () => {
  eventEmitter.init();
  await resetDatabase();
  await redisClient.flushall();

  globalData.hiscoresRawData = await readFile(`${__dirname}/../../data/hiscores/psikoi_hiscores.json`);

  // Mock regular hiscores data, and block any ironman requests
  registerHiscoresMock(axiosMock, {
    [PlayerType.REGULAR]: { statusCode: 200, rawData: globalData.hiscoresRawData },
    [PlayerType.IRONMAN]: { statusCode: 404 }
  });
});

afterAll(() => {
  jest.useRealTimers();
  axiosMock.reset();
  redisClient.quit();
});

describe('Competition API', () => {
  describe('1 - Create', () => {
    const VALID_START_DATE = new Date(Date.now() + 1_200_000);
    const VALID_END_DATE = new Date(Date.now() + 1_200_000 + 604_800_000);

    const VALID_CREATE_BASE = {
      title: 'SOTW',
      metric: 'smithing',
      startsAt: VALID_START_DATE,
      endsAt: VALID_END_DATE
    };

    it('should not create (invalid title)', async () => {
      const response = await api.post('/competitions').send({
        metric: 'zulrah'
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'title' is undefined.");

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (empty title)', async () => {
      const response = await api.post('/competitions').send({ title: '', metric: 'obor' });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'title' must have a minimum of 1 character(s).");

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (undefined metric)', async () => {
      const response = await api.post('/competitions').send({
        title: 'hello',
        startsAt: VALID_START_DATE,
        endsAt: VALID_END_DATE
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'metric' is undefined.");

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (undefined start date)', async () => {
      const response = await api.post('/competitions').send({ title: 'hello', metric: 'smithing' });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'startsAt' is not a valid date.");

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (invalid start date)', async () => {
      const response = await api
        .post('/competitions')
        .send({ title: 'hello', metric: 'smithing', startsAt: 123, endsAt: VALID_END_DATE });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'startsAt' is not a valid date.");

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (undefined end date)', async () => {
      const response = await api
        .post('/competitions')
        .send({ title: 'hello', metric: 'smithing', startsAt: VALID_START_DATE });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'endsAt' is not a valid date.");

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (invalid end date)', async () => {
      const response = await api
        .post('/competitions')
        .send({ title: 'hello', metric: 'smithing', endsAt: 123, startsAt: VALID_START_DATE });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'endsAt' is not a valid date.");

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (end date before start date)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        startsAt: VALID_END_DATE,
        endsAt: VALID_START_DATE
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'COMPETITION_START_DATE_AFTER_END_DATE' });

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (past dates)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        startsAt: new Date(Date.now() - 2_000_000),
        endsAt: new Date(Date.now() - 1_000_000)
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'COMPETITION_DATES_IN_THE_PAST' });

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (invalid metric)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        metric: 'dungeoneering'
      });

      expect(response.status).toBe(400);

      expect(response.body).toMatchObject({
        code: 'VALIDATION_ERROR',
        message: "Invalid enum value for 'metric'."
      });

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (title too long)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        title: 'jklasjhfklsdhnfkjsdnfkdjsnfkdjsnfkjsdnfksdjnfksdjnjklasjhfklsdhnfkjsdnfkdjsnfkdjsnfkjsdnfksd'
      });

      expect(response.status).toBe(400);

      expect(response.body).toMatchObject({
        code: 'VALIDATION_ERROR',
        message: "Parameter 'title' must have a maximum of 50 character(s)."
      });

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (invalid participants list)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        participants: 123
      });

      expect(response.status).toBe(400);

      expect(response.body).toMatchObject({
        code: 'VALIDATION_ERROR',
        message: "Parameter 'participants' is not a valid array."
      });

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (invalid player name)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        participants: ['psikoi', 'areallylongusername']
      });

      expect(response.status).toBe(400);

      expect(response.body).toMatchObject({
        code: 'INVALID_USERNAMES_FOUND',
        data: ['areallylongusername']
      });

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (included participants and teams)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        participants: ['psikoi', 'zezima'],
        teams: [{ name: 'Warriors', participants: ['hydrox6', 'jakesterwars'] }]
      });

      expect(response.status).toBe(400);

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (invalid teams list type)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        teams: 123
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'teams' is not a valid array.");

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (invalid team shape)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        teams: [{ hey: 'bye' }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(
        'Invalid teams list. Must be an array of { name: string; participants: string[]; }.'
      );

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (invalid team players list)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        teams: [{ name: '?', participants: 123 }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(
        'Invalid teams list. Must be an array of { name: string; participants: string[]; }.'
      );

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (undefined team players list)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        teams: [{ name: '?' }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(
        'Invalid teams list. Must be an array of { name: string; participants: string[]; }.'
      );

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (empty team players list)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        teams: [{ name: '?', participants: [] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch('All teams must have a valid non-empty participants array.');

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (undefined team name)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        teams: [{ participants: ['zezima', 'psikoi'] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(
        'Invalid teams list. Must be an array of { name: string; participants: string[]; }.'
      );

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (empty team name)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        teams: [{ name: '', participants: ['zezima', 'psikoi'] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch('Team names must have at least one character.');

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (team name too long)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        teams: [{ name: 'hjsdfhfiwsehflskdhfsdkljfhsdljkfhdsljkfh', participants: ['zezima', 'psikoi'] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch('Team names cannot be longer than 30 characters.');

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (duplicated team name)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        teams: [
          { name: 'WARRIORS ', participants: ['zezima', 'psikoi'] },
          { name: ' warriors', participants: ['hydrox6', 'jakesterwars'] }
        ]
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'DUPLICATE_TEAM_NAMES_FOUND' });

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (duplicated team players)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        teams: [
          { name: 'warriors', participants: ['zezima', 'psikoi'] },
          { name: 'soldiers', participants: ['hydrox6', ' ZEZIMA__'] }
        ]
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'DUPLICATE_USERNAMES_FOUND' });

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (group not found)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        groupId: 1000,
        groupVerificationCode: 'xxx-xxx-xxx'
      });

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'GROUP_NOT_FOUND' });

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (invalid group verification code)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        groupId: 1000
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'MISSING_GROUP_VERIFICATION_CODE' });

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (incorrect group verification code)', async () => {
      const createGroupResponse = await api.post('/groups').send({
        name: 'Test Group',
        members: [{ username: 'Psikoi' }, { username: 'Zezima' }]
      });

      expect(createGroupResponse.status).toBe(201);

      globalData.testGroup = {
        id: createGroupResponse.body.group.id,
        verificationCode: createGroupResponse.body.verificationCode
      };

      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        groupId: globalData.testGroup.id,
        groupVerificationCode: '111-111-111'
      });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'INCORRECT_GROUP_VERIFICATION_CODE' });

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (included participants and groupId)', async () => {
      const response = await api.post('/competitions').send({
        ...VALID_CREATE_BASE,
        groupId: globalData.testGroup.id,
        groupVerificationCode: globalData.testGroup.verificationCode,
        participants: ['Psikoi', 'Hydrox6', 'Rorro']
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'PARTICIPANTS_AND_GROUP_MUTUALLY_EXCLUSIVE' });

      expect(competitionCreatedEvent).not.toHaveBeenCalled();
      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not create (a player has opted out)', async () => {
      await prisma.player.create({
        data: {
          username: 'carmen',
          displayName: 'Carmen',
          annotations: {
            create: [{ type: PlayerAnnotationType.OPT_OUT }]
          }
        }
      });

      await prisma.player.create({
        data: {
          username: 'richie',
          displayName: 'Richie',
          annotations: {
            create: [{ type: PlayerAnnotationType.OPT_OUT_COMPETITIONS }]
          }
        }
      });

      const createCompetitionResponse = await api.post(`/competitions`).send({
        title: 'Test Competition',
        metric: 'smithing',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        participants: ['sydney', 'carmen', 'richie', 'fak']
      });

      expect(createCompetitionResponse.status).toBe(403);
      expect(createCompetitionResponse.body).toMatchObject({ code: 'OPTED_OUT_PARTICIPANTS_FOUND' });
      expect(createCompetitionResponse.body.data.includes('Carmen')).toBe(true);
      expect(createCompetitionResponse.body.data.includes('Richie')).toBe(true);
    });

    it('should create (no participants)', async () => {
      // Starting in 20mins, ending in a week (upcoming)
      const response = await api.post('/competitions').send({
        title: ' Wise Old-Man    ',
        metric: 'smithing',
        startsAt: VALID_START_DATE,
        endsAt: VALID_END_DATE
      });

      expect(response.status).toBe(201);
      expect(response.body.competition).toMatchObject({
        title: 'Wise Old-Man',
        metric: 'smithing',
        metrics: [expect.objectContaining({ metric: 'smithing' })],
        startsAt: VALID_START_DATE.toISOString(),
        endsAt: VALID_END_DATE.toISOString()
      });

      expect(response.body.competition.groupId).toBeNull();
      expect(response.body.competition.group).not.toBeDefined();
      expect(response.body.competition.verificationHash).not.toBeDefined();
      expect(response.body.competition.participations.length).toBe(0);

      expect(competitionCreatedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: response.body.competition.id
        })
      );

      expect(participantsJoinedEvent).not.toHaveBeenCalled();

      globalData.testCompetitionStarting = {
        id: response.body.competition.id,
        verificationCode: response.body.verificationCode
      };
    });

    it('should create (w/ participants)', async () => {
      // Fake the current date to be 20 minutes ago
      jest.useFakeTimers().setSystemTime(new Date(Date.now() - 1_200_000));

      const startDate = new Date(Date.now() + 10_000);
      const endDate = new Date(Date.now() + 10_000 + 604_800_000);

      // Started 20mins ago, ending in a week
      const response = await api.post('/competitions').send({
        title: ' BOTW Zulrah #3 ',
        metric: 'zulrah',
        startsAt: startDate,
        endsAt: endDate,
        participants: ['psikoi', 'zezima', 'rorro', 'usbc']
      });

      expect(response.status).toBe(201);
      expect(response.body.competition).toMatchObject({
        title: 'BOTW Zulrah #3',
        metric: 'zulrah',
        metrics: [expect.objectContaining({ metric: 'zulrah' })],
        startsAt: startDate.toISOString(),
        endsAt: endDate.toISOString(),
        participantCount: 4
      });

      expect(response.body.competition.groupId).toBeNull();
      expect(response.body.competition.group).not.toBeDefined();
      expect(response.body.competition.verificationHash).not.toBeDefined();
      expect(response.body.competition.participations.length).toBe(4);

      expect(competitionCreatedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: response.body.competition.id
        })
      );

      expect(participantsJoinedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: response.body.competition.id,
          participants: expect.objectContaining({ length: 4 })
        })
      );

      // Create this competition here, as it'll be used in future tests
      // as a team-type competition mirror for the one above
      const secondResponse = await api.post('/competitions').send({
        title: 'Team Comp Test 123',
        metric: 'zulrah',
        startsAt: startDate,
        endsAt: new Date(endDate.getTime() + 30_000), // ends 30sec later than the other one
        teams: [
          { name: 'Team 1', participants: ['psikoi', 'rorro'] },
          { name: 'Team 2', participants: ['zezima', 'usbc'] }
        ]
      });
      expect(secondResponse.status).toBe(201);

      // Reset the timers to the current (REAL) time
      jest.useRealTimers();

      globalData.testCompetitionStarted = {
        id: response.body.competition.id,
        verificationCode: response.body.verificationCode
      };

      globalData.testCompetitionStartedTeam = {
        id: secondResponse.body.competition.id,
        verificationCode: secondResponse.body.verificationCode
      };
    });

    it('should create (w/ participants)', async () => {
      // Fake the current date to be 2 days ago
      jest.useFakeTimers().setSystemTime(new Date(Date.now() - 172_800_000));

      const startDate = new Date(Date.now() + 10_000);
      const endDate = new Date(Date.now() + 10_000 + 432_000_000);

      // Started 2 days ago, ending in 5 days
      const response = await api.post('/competitions').send({
        title: ' SOTW Thieving 💰 #5 ',
        metric: 'thieving',
        startsAt: startDate,
        endsAt: endDate,
        participants: ['PSIKOI  ', '_Zezima ', 'rorro', 'usbc ']
      });

      expect(response.status).toBe(201);
      expect(response.body.competition).toMatchObject({
        title: 'SOTW Thieving 💰 #5', // test emoji support
        metric: 'thieving',
        metrics: [expect.objectContaining({ metric: 'thieving' })],
        startsAt: startDate.toISOString(),
        endsAt: endDate.toISOString(),
        participantCount: 4
      });

      expect(response.body.competition.groupId).toBeNull();
      expect(response.body.competition.group).not.toBeDefined();
      expect(response.body.competition.verificationHash).not.toBeDefined();
      expect(response.body.competition.participations.length).toBe(4);
      expect(response.body.competition.participations.map(p => p.player.username)).toContain('psikoi');
      expect(response.body.competition.participations.map(p => p.player.username)).toContain('zezima');
      expect(response.body.competition.participations.map(p => p.player.username)).toContain('rorro');
      expect(response.body.competition.participations.map(p => p.player.username)).toContain('usbc');

      expect(competitionCreatedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: response.body.competition.id
        })
      );

      expect(participantsJoinedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: response.body.competition.id,
          participants: expect.objectContaining({ length: 4 })
        })
      );

      // Reset the timers to the current (REAL) time
      jest.useRealTimers();

      globalData.testCompetitionOngoing = {
        id: response.body.competition.id,
        verificationCode: response.body.verificationCode
      };
    });

    it('should create (w/ teams)', async () => {
      // Fake the current date to be 2 days ago
      jest.useFakeTimers().setSystemTime(new Date(Date.now() - 172_800_000));

      const startDate = new Date(Date.now() + 10_000);
      const endDate = new Date(Date.now() + 10_000 + 174_000_000);

      // Started 2 days ago, ending in 20 mins
      const response = await api.post('/competitions').send({
        title: '_Soul Wars Competition ',
        metric: 'soul_wars_zeal',
        startsAt: startDate,
        endsAt: endDate,
        teams: [
          { name: ' Warriors ', participants: [' PSIKOI', '__Zezima '] },
          { name: 'Scouts ', participants: ['hydrox6', 'usbc'] }
        ]
      });

      expect(response.status).toBe(201);
      expect(response.body.competition).toMatchObject({
        title: '_Soul Wars Competition',
        metric: 'soul_wars_zeal',
        metrics: [expect.objectContaining({ metric: 'soul_wars_zeal' })],
        startsAt: startDate.toISOString(),
        endsAt: endDate.toISOString(),
        participantCount: 4
      });
      expect(response.body.competition.groupId).toBeNull();
      expect(response.body.competition.group).not.toBeDefined();
      expect(response.body.competition.verificationHash).not.toBeDefined();
      expect(response.body.competition.participations.length).toBe(4);

      const sortedParticipants = response.body.competition.participations.sort(
        (a, b) => a.player.id - b.player.id
      );

      expect(sortedParticipants[0]).toMatchObject({
        player: { username: 'psikoi' },
        teamName: 'Warriors'
      });

      expect(sortedParticipants[1]).toMatchObject({
        player: { username: 'zezima' },
        teamName: 'Warriors'
      });

      expect(sortedParticipants[2]).toMatchObject({
        player: { username: 'usbc' },
        teamName: 'Scouts'
      });

      expect(sortedParticipants[3]).toMatchObject({
        player: { username: 'hydrox6' },
        teamName: 'Scouts'
      });

      // Reset the timers to the current (REAL) time
      jest.useRealTimers();

      expect(competitionCreatedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: response.body.competition.id
        })
      );

      expect(participantsJoinedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: response.body.competition.id,
          participants: expect.objectContaining({ length: 4 })
        })
      );

      globalData.testCompetitionEnding = {
        id: response.body.competition.id,
        verificationCode: response.body.verificationCode
      };
    });

    it('should create (no teams)', async () => {
      // Fake the current date to be 2 days ago
      jest.useFakeTimers().setSystemTime(new Date(Date.now() - 172_800_000));

      const startDate = new Date(Date.now() + 10_000);
      const endDate = new Date(Date.now() + 100_000);

      // Started 2 days ago, ended 2 days (and 90 seconds) ago
      const response = await api.post('/competitions').send({
        title: 'OVERALL Competition ',
        metric: 'overall',
        startsAt: startDate,
        endsAt: endDate,
        groupId: globalData.testGroup.id,
        groupVerificationCode: globalData.testGroup.verificationCode,
        teams: []
      });

      expect(response.status).toBe(201);
      expect(response.body.competition).toMatchObject({
        title: 'OVERALL Competition',
        metric: 'overall',
        metrics: [expect.objectContaining({ metric: 'overall' })],
        startsAt: startDate.toISOString(),
        endsAt: endDate.toISOString(),
        participantCount: 2
      });
      expect(response.body.competition.groupId).toBe(globalData.testGroup.id);
      expect(response.body.competition.group.id).toBe(globalData.testGroup.id);
      expect(response.body.competition.group.verificationHash).not.toBeDefined();
      expect(response.body.competition.verificationHash).not.toBeDefined();
      expect(response.body.competition.participations.length).toBe(2);

      // Reset the timers to the current (REAL) time
      jest.useRealTimers();

      expect(competitionCreatedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: response.body.competition.id
        })
      );

      expect(participantsJoinedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: response.body.competition.id,
          participants: expect.objectContaining({ length: 2 })
        })
      );

      globalData.testCompetitionEnded = {
        id: response.body.competition.id,
        verificationCode: response.body.verificationCode
      };
    });

    it('should create (w/ teams and group)', async () => {
      // Fake the current date to be 2 days ago
      jest.useFakeTimers().setSystemTime(new Date(Date.now() - 172_800_000));

      const startDate = new Date(Date.now() + 10_000);
      const endDate = new Date(Date.now() + 30_000 + 174_000_000);

      // Started 2 days ago, ending in 20 mins
      const response = await api.post('/competitions').send({
        title: 'Fishing Competition ',
        metric: 'fishing',
        startsAt: startDate,
        endsAt: endDate,
        teams: [
          { name: '_Warriors ', participants: [' PSIKOI', '__Zezima '] },
          { name: 'Scouts ', participants: ['hydrox6', 'usbc'] }
        ],
        groupId: globalData.testGroup.id,
        groupVerificationCode: globalData.testGroup.verificationCode
      });

      expect(response.status).toBe(201);
      expect(response.body.competition).toMatchObject({
        title: 'Fishing Competition',
        metric: 'fishing',
        metrics: [expect.objectContaining({ metric: 'fishing' })],
        startsAt: startDate.toISOString(),
        endsAt: endDate.toISOString(),
        groupId: globalData.testGroup.id,
        participantCount: 4
      });

      expect(response.body.competition.groupId).toBe(globalData.testGroup.id);
      expect(response.body.competition.verificationHash).not.toBeDefined();
      expect(response.body.competition.group).toMatchObject({
        id: globalData.testGroup.id
      });

      expect(competitionCreatedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: response.body.competition.id
        })
      );

      expect(participantsJoinedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: response.body.competition.id,
          participants: expect.objectContaining({ length: 4 })
        })
      );

      globalData.testCompetitionWithGroup = {
        id: response.body.competition.id,
        verificationCode: response.body.verificationCode
      };

      // Reset the timers to the current (REAL) time
      jest.useRealTimers();
    });

    it('should NOT create with empty metrics array', async () => {
      const response = await api.post('/competitions').send({
        title: 'Test',
        metrics: [],
        startsAt: VALID_START_DATE,
        endsAt: VALID_END_DATE
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'metrics' must have a minimum of 1 element(s).");
    });

    it('should create with mixed metric types', async () => {
      const response = await api.post('/competitions').send({
        title: 'Test',
        metrics: [
          { metric: 'hunter', weight: 1 },
          { metric: 'zulrah', weight: 1 }
        ],
        startsAt: VALID_START_DATE,
        endsAt: VALID_END_DATE
      });

      expect(response.status).toBe(201);
      expect(response.body.competition).toMatchObject({
        metric: 'hunter',
        metrics: [
          expect.objectContaining({ metric: 'hunter' }),
          expect.objectContaining({ metric: 'zulrah' })
        ]
      });

      await prisma.competition.delete({
        where: { id: response.body.competition.id }
      });
    });

    it('should create with multiple metrics', async () => {
      const response = await api.post('/competitions').send({
        title: 'Test',
        metrics: [
          { metric: 'hunter', weight: 1 },
          { metric: 'fishing', weight: 1 }
        ],
        startsAt: VALID_START_DATE,
        endsAt: VALID_END_DATE
      });

      expect(response.status).toBe(201);
      expect(response.body.competition).toMatchObject({
        metric: 'hunter',
        metrics: [
          expect.objectContaining({ metric: 'hunter' }),
          expect.objectContaining({ metric: 'fishing' })
        ]
      });

      await prisma.competition.delete({
        where: { id: response.body.competition.id }
      });
    });

    it('should create group competition (member with opt-out after joining group is grandfathered)', async () => {
      const createGroupResponse = await api.post('/groups').send({
        name: 'Test Group Grandfathered',
        members: [{ username: 'lucy' }, { username: 'ghoul' }]
      });

      expect(createGroupResponse.status).toBe(201);

      const groupId = createGroupResponse.body.group.id;
      const groupVerificationCode = createGroupResponse.body.verificationCode;

      const lateOpter = await prisma.player.findFirstOrThrow({
        where: {
          username: 'ghoul'
        }
      });

      const membership = await prisma.membership.findFirstOrThrow({
        where: {
          groupId,
          playerId: lateOpter.id
        }
      });

      // Opt-out was created AFTER joining the group, so the player is grandfathered in
      await prisma.playerAnnotation.create({
        data: {
          playerId: lateOpter.id,
          type: PlayerAnnotationType.OPT_OUT_COMPETITIONS,
          createdAt: new Date(membership.createdAt.getTime() + 1_000)
        }
      });

      const createCompetitionResponse = await api.post('/competitions').send({
        title: 'Grandfathered Test Competition',
        metric: 'smithing',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        groupId,
        groupVerificationCode
      });

      expect(createCompetitionResponse.status).toBe(201);
      expect(createCompetitionResponse.body.competition.participantCount).toBe(2);
      expect(createCompetitionResponse.body.competition.participations.map(p => p.player.username)).toContain(
        'ghoul'
      );

      await api.delete(`/competitions/${createCompetitionResponse.body.competition.id}`).send({
        verificationCode: createCompetitionResponse.body.verificationCode
      });

      await api.delete(`/groups/${groupId}`).send({
        verificationCode: groupVerificationCode
      });
    });

    it('should not create group competition (member with opt-out before joining group is blocked)', async () => {
      const earlyOpter = await prisma.player.create({
        data: { username: 'maclean', displayName: 'MacLean' }
      });

      // Opt-out was created BEFORE joining the group, so the player is blocked
      await prisma.playerAnnotation.create({
        data: {
          playerId: earlyOpter.id,
          type: PlayerAnnotationType.OPT_OUT_COMPETITIONS,
          createdAt: new Date('2020-01-01')
        }
      });

      const createGroupResponse = await api.post('/groups').send({
        name: 'Test Group Blocked',
        members: [{ username: 'ghoul' }, { username: 'maclean' }]
      });

      expect(createGroupResponse.status).toBe(201);

      const groupId = createGroupResponse.body.group.id;
      const groupVerificationCode = createGroupResponse.body.verificationCode;

      const createCompetitionResponse = await api.post('/competitions').send({
        title: 'Blocked Test Competition',
        metric: 'smithing',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        groupId,
        groupVerificationCode
      });

      expect(createCompetitionResponse.status).toBe(403);
      expect(createCompetitionResponse.body).toMatchObject({ code: 'OPTED_OUT_PARTICIPANTS_FOUND' });
      expect(createCompetitionResponse.body.data).toContain('MacLean');

      await api.delete(`/groups/${groupId}`).send({
        verificationCode: groupVerificationCode
      });
    });
  });

  describe('2 - Edit', () => {
    it('should not edit (competition not found)', async () => {
      const response = await api.put(`/competitions/100000`).send({
        title: 'Some New Title',
        verificationCode: 'xxx-xxx-xxx'
      });

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'COMPETITION_NOT_FOUND' });

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (empty title)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionStarting.id}`).send({
        title: '',
        verificationCode: globalData.testCompetitionStarting.verificationCode
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Parameter 'title' must have a minimum of 1 character(s).");

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (title too long)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionStarting.id}`).send({
        title: 'jklasjhfklsdhnfkjsdnfkdjsnfkdjsnfkjsdnfksdjnfksdjnjklasjhfklsdhnfkjsdnfkdjsnfkdjsnfkjsdnfksd',
        verificationCode: globalData.testCompetitionStarting.verificationCode
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Parameter 'title' must have a maximum of 50 character(s).");

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (nothing to update)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionStarting.id}`).send({
        verificationCode: globalData.testCompetitionStarting.verificationCode
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'NOTHING_TO_UPDATE' });

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (invalid metric)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionStarting.id}`).send({
        metric: 'dungeoneering',
        verificationCode: globalData.testCompetitionStarting.verificationCode
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Invalid enum value for 'metric'.");

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (end date before start date)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionStarting.id}`).send({
        startsAt: new Date(Date.now() + 3_600_000),
        endsAt: new Date(Date.now() + 1_200_000),
        verificationCode: globalData.testCompetitionStarting.verificationCode
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'COMPETITION_START_DATE_AFTER_END_DATE' });

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (invalid participants list)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionStarting.id}`).send({
        verificationCode: globalData.testCompetitionStarting.verificationCode,
        participants: 123
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Parameter 'participants' is not a valid array.");

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (invalid player name)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionStarting.id}`).send({
        verificationCode: globalData.testCompetitionStarting.verificationCode,
        participants: ['psikoi', 'areallylongusername']
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'INVALID_USERNAMES_FOUND', data: ['areallylongusername'] });

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (invalid teams list type)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: 123
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'teams' is not a valid array.");

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (invalid team shape)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ hey: 'bye' }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(
        'Invalid teams list. Must be an array of { name: string; participants: string[]; }.'
      );

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (invalid team players list)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ name: '?', participants: 123 }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(
        'Invalid teams list. Must be an array of { name: string; participants: string[]; }.'
      );

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (undefined team players list)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ name: '?' }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(
        'Invalid teams list. Must be an array of { name: string; participants: string[]; }.'
      );

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (empty team players list)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ name: '?', participants: [] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch('All teams must have a valid non-empty participants array.');

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (undefined team name)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ participants: ['zezima', 'psikoi'] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(
        'Invalid teams list. Must be an array of { name: string; participants: string[]; }.'
      );

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (empty team name)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ name: '', participants: ['zezima', 'psikoi'] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch('Team names must have at least one character.');

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (team name too long)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ name: 'hjsdfhfiwsehflskdhfsdkljfhsdljkfhdsljkfh', participants: ['zezima', 'psikoi'] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch('Team names cannot be longer than 30 characters.');

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (duplicated team name)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [
          { name: 'warriors ', participants: ['zezima', 'psikoi'] },
          { name: ' WARRIORS', participants: ['hydrox6', 'jakesterwars'] }
        ]
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'DUPLICATE_TEAM_NAMES_FOUND', data: ['warriors'] });

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (duplicated team players)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [
          { name: 'warriors', participants: ['zezima', 'psikoi'] },
          { name: 'soldiers', participants: ['hydrox6', '_ZEZIMA'] }
        ]
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'DUPLICATE_USERNAMES_FOUND', data: ['zezima'] });

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (undefined verification code)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        title: 'Something'
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'MISSING_VERIFICATION_CODE' });

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit (incorrect verification code)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        title: 'Something',
        verificationCode: 'xxx-xxx-xxx'
      });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'INCORRECT_VERIFICATION_CODE' });

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit teams (cannot change to classic competition)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        participants: ['zezima', 'sethmare'],
        verificationCode: globalData.testCompetitionEnding.verificationCode
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'COMPETITION_TYPE_CANNOT_BE_CHANGED' });

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit teams (cannot change to team competition)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionStarting.id}`).send({
        teams: [{ name: 'Mods', participants: ['sethmare', 'boom'] }],
        verificationCode: globalData.testCompetitionStarting.verificationCode
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'COMPETITION_TYPE_CANNOT_BE_CHANGED' });

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not edit teams (team competition, undefined teams, defined participants)', async () => {
      const getResponse = await api.get(`/competitions/${globalData.testCompetitionEnding.id}`);
      expect(getResponse.status).toBe(200);

      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        title: getResponse.body.title,
        teams: undefined, // make sure this doesn't override the existing teams
        participants: [] // make sure this doesn't override the existing teams
      });

      expect(response.status).toBe(200);
      expect(response.body.participations.length).toBeGreaterThan(0);
      expect(getResponse.body.participations.length).toEqual(response.body.participations.length);
    });

    it('should not edit teams (team competition, undefined teams, undefined participants)', async () => {
      const getResponse = await api.get(`/competitions/${globalData.testCompetitionEnding.id}`);
      expect(getResponse.status).toBe(200);

      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        title: getResponse.body.title,
        teams: undefined, // make sure this doesn't override the existing teams
        participants: undefined // make sure this doesn't override the existing teams
      });

      expect(response.status).toBe(200);
      expect(response.body.participations.length).toBeGreaterThan(0);
      expect(getResponse.body.participations.length).toEqual(response.body.participations.length);
    });

    it('should not edit participants (classic competition, undefined participants, defined teams)', async () => {
      const getResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(getResponse.status).toBe(200);

      const response = await api.put(`/competitions/${globalData.testCompetitionStarted.id}`).send({
        verificationCode: globalData.testCompetitionStarted.verificationCode,
        title: getResponse.body.title,
        participants: undefined, // make sure this doesn't override the existing participants
        teams: [] // make sure this doesn't override the existing participants
      });

      expect(response.status).toBe(200);
      expect(response.body.participations.length).toBeGreaterThan(0);
      expect(getResponse.body.participations.length).toEqual(response.body.participations.length);
    });

    it('should not edit participants (classic competition, undefined participants, undefined teams)', async () => {
      const getResponse = await api.get(`/competitions/${globalData.testCompetitionEnding.id}`);
      expect(getResponse.status).toBe(200);

      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        title: getResponse.body.title,
        teams: undefined, // make sure this doesn't override the existing participants
        participants: undefined // make sure this doesn't override the existing participants
      });

      expect(response.status).toBe(200);
      expect(response.body.participations.length).toBeGreaterThan(0);
      expect(getResponse.body.participations.length).toEqual(response.body.participations.length);
    });

    it('should not edit participants list (a player has opted out)', async () => {
      const player = await prisma.player.create({
        data: {
          username: 'tanno',
          displayName: 'Tanno'
        }
      });

      const createCompetitionResponse = await api.post(`/competitions`).send({
        title: 'Test Competition',
        metric: 'smithing',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        participants: ['tanno']
      });

      expect(createCompetitionResponse.status).toBe(201);

      await prisma.playerAnnotation.create({
        data: {
          playerId: player.id,
          type: PlayerAnnotationType.OPT_OUT
        }
      });

      await prisma.player.create({
        data: {
          username: 'noah',
          displayName: 'Noah',
          annotations: {
            create: [{ type: PlayerAnnotationType.OPT_OUT }]
          }
        }
      });

      await prisma.player.create({
        data: {
          username: 'adam',
          displayName: 'Adam',
          annotations: {
            create: [{ type: PlayerAnnotationType.OPT_OUT_COMPETITIONS }]
          }
        }
      });

      const editResponse = await api
        .put(`/competitions/${createCompetitionResponse.body.competition.id}`)
        .send({
          verificationCode: createCompetitionResponse.body.verificationCode,
          participants: ['Martha', 'Noah', 'Bartosz', 'adam', 'tanno']
        });

      expect(editResponse.status).toBe(403);
      expect(editResponse.body).toMatchObject({ code: 'OPTED_OUT_PARTICIPANTS_FOUND' });
      expect(editResponse.body.data).toEqual(['Noah', 'Adam']);

      const deleteResponse = await api
        .delete(`/competitions/${createCompetitionResponse.body.competition.id}`)
        .send({
          verificationCode: createCompetitionResponse.body.verificationCode
        });

      expect(deleteResponse.status).toBe(200);
    });

    it('should edit (own fields)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionStarting.id}`).send({
        verificationCode: globalData.testCompetitionStarting.verificationCode,
        title: ' Worked! 👍 ',
        metrics: [{ metric: 'agility', weight: 1 }]
      });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        title: 'Worked! 👍',
        metrics: [{ metric: 'agility', weight: 1 }]
      });
      expect(response.body.participantCount).toBe(0);
      expect(response.body.participations.length).toBe(0);
      expect(response.body.groupId).toBe(null);
      expect(response.body.group).not.toBeDefined();
      expect(response.body.verificationHash).not.toBeDefined();

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should edit participants', async () => {
      const detailsBeforeResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(detailsBeforeResponse.status).toBe(200);
      expect(detailsBeforeResponse.body.participations.length).toBe(4);
      expect(detailsBeforeResponse.body.participantCount).toBe(4);

      const response = await api.put(`/competitions/${globalData.testCompetitionStarted.id}`).send({
        // should ignore these dates because they are the same as the current ones
        // even though startsAt is in the past
        startsAt: detailsBeforeResponse.body.startsAt,
        endsAt: detailsBeforeResponse.body.endsAt,
        verificationCode: globalData.testCompetitionStarted.verificationCode,
        participants: ['psikoi', ' RORRO', '_usbc ', 'hydrox6'],
        teams: [] // make sure this doesn't override the new participants
      });

      expect(response.status).toBe(200);
      expect(response.body.participantCount).toBe(4);
      expect(response.body.participations.length).toBe(4);
      expect(response.body.groupId).toBe(null);
      expect(response.body.group).not.toBeDefined();
      expect(response.body.verificationHash).not.toBeDefined();

      // Only hydrox6 was added, the other 3 were already participants
      expect(participantsJoinedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: globalData.testCompetitionStarted.id,
          participants: expect.objectContaining({ length: 1 })
        })
      );

      const participantUsernames = response.body.participations.map(p => p.player.username);

      expect(participantUsernames).toContain('psikoi');
      expect(participantUsernames).toContain('rorro');
      expect(participantUsernames).toContain('usbc');
      expect(participantUsernames).toContain('hydrox6');

      const detailsResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(detailsResponse.status).toBe(200);
      expect(detailsResponse.body.participations.length).toBe(4);
      expect(detailsResponse.body.participantCount).toBe(4);

      // ensure competition.updatedAt has been updated
      expect(new Date(detailsResponse.body.updatedAt).getTime()).toBeGreaterThan(
        new Date(detailsBeforeResponse.body.updatedAt).getTime()
      );
    });

    it('should edit teams', async () => {
      const createResponse = await api.post('/competitions').send({
        title: 'Test Test',
        metric: 'mimic',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 1_200_000 + 604_800_000),
        teams: [
          { name: 'Team A', participants: ['johnny123', 'MIKE01'] },
          { name: 'Team B', participants: ['ruben_', ' seth   _'] },
          { name: 'Team C', participants: ['jake0011011', 'alexcantfly'] },
          { name: 'Team D', participants: ['alice', 'MARIA   '] }
        ],
        participants: [] // make sure this doesn't override the new teams
      });

      expect(createResponse.status).toBe(201);

      expect(participantsJoinedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: createResponse.body.competition.id,
          participants: expect.objectContaining({ length: 8 })
        })
      );

      jest.resetAllMocks();

      const response = await api.put(`/competitions/${createResponse.body.competition.id}`).send({
        verificationCode: createResponse.body.verificationCode,
        teams: [
          { name: 'Team A', participants: ['emanuel', 'gerard'] },
          { name: ' Team B', participants: ['ruben_', ' seth   _'] },
          { name: 'Team C ', participants: ['jake0011011', ' ALICE '] },
          { name: 'Team D', participants: ['MARIA   ', 'alexcantfly'] },
          { name: 'Team_E', participants: ['alanturing', 'luigi'] }
        ],
        participants: undefined // make sure this doesn't override the new teams
      });

      expect(response.status).toBe(200);
      expect(response.body.participations.length).toBe(10);
      expect(response.body.groupId).toBe(null);
      expect(response.body.group).not.toBeDefined();
      expect(response.body.verificationHash).not.toBeDefined();

      // Only 4 players were added (the other 6 were already participants)
      expect(participantsJoinedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: createResponse.body.competition.id,
          participants: expect.objectContaining({ length: 4 })
        })
      );

      const usernameTeamMap: { [username: string]: string } = {};

      response.body.participations.forEach(p => {
        usernameTeamMap[p.player.username] = p.teamName;
      });

      // these two players were removed
      expect(usernameTeamMap['johnny123']).not.toBeDefined();
      expect(usernameTeamMap['mike01']).not.toBeDefined();

      // Added two new players to Team A
      expect(usernameTeamMap['emanuel']).toBe('Team A');
      expect(usernameTeamMap['gerard']).toBe('Team A');

      // Team B has had no changes
      expect(usernameTeamMap['ruben']).toBe('Team B');
      expect(usernameTeamMap['seth']).toBe('Team B');

      // alexcantfly has left Team C, alice has joined
      expect(usernameTeamMap['jake0011011']).toBe('Team C');
      expect(usernameTeamMap['alice']).toBe('Team C');

      // alice has left Team D, alexcantfly has joined
      expect(usernameTeamMap['alexcantfly']).toBe('Team D');
      expect(usernameTeamMap['maria']).toBe('Team D');

      // brand new team was added
      expect(usernameTeamMap['alanturing']).toBe('Team_E');
      expect(usernameTeamMap['luigi']).toBe('Team_E');

      const detailsResponse = await api.get(`/competitions/${createResponse.body.competition.id}`);
      expect(detailsResponse.status).toBe(200);
      expect(detailsResponse.body.participantCount).toBe(10);
      expect(detailsResponse.body.participations.length).toBe(10);

      // ensure competition.updatedAt has been updated
      expect(new Date(detailsResponse.body.updatedAt).getTime()).toBeGreaterThan(
        new Date(createResponse.body.competition.updatedAt).getTime()
      );

      // Test if it's possible to empty all teams for an existing competition
      const emptyGroupResponse = await api.put(`/competitions/${createResponse.body.competition.id}`).send({
        verificationCode: createResponse.body.verificationCode,
        teams: []
      });

      expect(emptyGroupResponse.status).toBe(200);
      expect(emptyGroupResponse.body.participations.length).toBe(0);

      // Remove this competition as to not mess any previously created tests (ran after this)
      const deleteResponse = await api
        .delete(`/competitions/${createResponse.body.competition.id}`)
        .send({ verificationCode: createResponse.body.verificationCode });

      expect(deleteResponse.status).toBe(200);
    });

    it('should edit teams (and own fields)', async () => {
      const response = await api.put(`/competitions/${globalData.testCompetitionEnding.id}`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        title: ' SoulWars Competition',
        teams: [
          { name: 'Mods', participants: [' SETHMARE', 'boom__'] },
          { name: 'Contributors', participants: [' psikoi', 'RORRO', 'JAKEsterwars', '__USBC'] },
          { name: 'Cool Guys', participants: [' hydrox6', '_alexsuperfly'] }
        ],
        participants: undefined // make sure this doesn't override the new teams
      });

      expect(response.status).toBe(200);
      expect(response.body.participations.length).toBe(8);
      expect(response.body.participations.map(p => p.player.username)).not.toContain('zezima'); // player got removed
      expect(response.body.title).toBe('SoulWars Competition');

      // psikoi, hydrox6 and usbc were already in the competition, only 5 new players joined
      expect(participantsJoinedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: globalData.testCompetitionEnding.id,
          participants: expect.objectContaining({ length: 5 })
        })
      );
    });

    // Questionable test with the change in how the metrics is sent in.
    it('should edit a single metric', async () => {
      const createResponse = await api.post('/competitions').send({
        title: 'Test Metrics',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        metrics: [{ metric: 'agility', weight: 1 }]
      });

      expect(createResponse.status).toBe(201);
      expect(createResponse.body.competition.metric).toBe('agility');
      expect(createResponse.body.competition.metrics).toMatchObject([
        expect.objectContaining({ metric: 'agility' })
      ]);

      const firstUpdateResponse = await api.put(`/competitions/${createResponse.body.competition.id}`).send({
        verificationCode: createResponse.body.verificationCode,
        metrics: [{ metric: 'hunter', weight: 1 }]
      });

      expect(firstUpdateResponse.status).toBe(200);
      expect(firstUpdateResponse.body.metric).toBe('hunter');
      expect(firstUpdateResponse.body.metrics).toMatchObject([expect.objectContaining({ metric: 'hunter' })]);

      const secondUpdateResponse = await api.put(`/competitions/${createResponse.body.competition.id}`).send({
        verificationCode: createResponse.body.verificationCode,
        metrics: [{ metric: 'zulrah', weight: 1 }]
      });

      expect(secondUpdateResponse.status).toBe(200);
      expect(secondUpdateResponse.body.metric).toBe('zulrah');
      expect(secondUpdateResponse.body.metrics).toMatchObject([
        expect.objectContaining({ metric: 'zulrah' })
      ]);

      const thirdUpdateResponse = await api.put(`/competitions/${createResponse.body.competition.id}`).send({
        verificationCode: createResponse.body.verificationCode,
        metrics: [{ metric: 'agility', weight: 1 }]
      });

      expect(thirdUpdateResponse.status).toBe(200);
      expect(thirdUpdateResponse.body.metric).toBe('agility');
      expect(thirdUpdateResponse.body.metrics).toMatchObject([
        expect.objectContaining({ metric: 'agility' })
      ]);

      const metrics = await prisma.competitionMetric.findMany({
        where: {
          competitionId: createResponse.body.competition.id
        },
        orderBy: {
          createdAt: 'asc'
        }
      });

      expect(metrics.length).toBe(3);

      expect(metrics[0]).toMatchObject({
        competitionId: createResponse.body.competition.id,
        metric: 'agility',
        deletedAt: null
      });

      expect(metrics[1]).toMatchObject({
        competitionId: createResponse.body.competition.id,
        metric: 'hunter',
        deletedAt: expect.any(Date)
      });

      expect(metrics[2]).toMatchObject({
        competitionId: createResponse.body.competition.id,
        metric: 'zulrah',
        deletedAt: expect.any(Date)
      });

      const deleteResponse = await api
        .delete(`/competitions/${createResponse.body.competition.id}`)
        .send({ verificationCode: createResponse.body.verificationCode });

      expect(deleteResponse.status).toBe(200);
    });

    it('should edit multiple metrics', async () => {
      const createResponse = await api.post('/competitions').send({
        title: 'Test Metrics',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        metric: 'agility'
      });

      expect(createResponse.status).toBe(201);
      expect(createResponse.body.competition.metric).toBe('agility');
      expect(createResponse.body.competition.metrics).toMatchObject([
        expect.objectContaining({ metric: 'agility' })
      ]);

      const firstUpdateResponse = await api.put(`/competitions/${createResponse.body.competition.id}`).send({
        verificationCode: createResponse.body.verificationCode,
        metrics: [
          { metric: 'hunter', weight: 1 },
          { metric: 'firemaking', weight: 1 }
        ]
      });

      expect(firstUpdateResponse.status).toBe(200);
      expect(firstUpdateResponse.body.metric).toBe('hunter');
      expect(firstUpdateResponse.body.metrics).toMatchObject([
        expect.objectContaining({ metric: 'hunter' }),
        expect.objectContaining({ metric: 'firemaking' })
      ]);

      const secondUpdateResponse = await api.put(`/competitions/${createResponse.body.competition.id}`).send({
        verificationCode: createResponse.body.verificationCode,
        metrics: [
          { metric: 'zulrah', weight: 1 },
          { metric: 'wintertodt', weight: 1 }
        ]
      });

      expect(secondUpdateResponse.status).toBe(200);
      expect(secondUpdateResponse.body.metric).toBe('zulrah');
      expect(secondUpdateResponse.body.metrics).toMatchObject([
        expect.objectContaining({ metric: 'zulrah' }),
        expect.objectContaining({ metric: 'wintertodt' })
      ]);

      const thirdUpdateResponse = await api.put(`/competitions/${createResponse.body.competition.id}`).send({
        verificationCode: createResponse.body.verificationCode,
        metrics: [
          { metric: 'cooking', weight: 1 },
          { metric: 'agility', weight: 1 }
        ]
      });

      expect(thirdUpdateResponse.status).toBe(200);
      expect(thirdUpdateResponse.body.metric).toBe('agility');
      expect(thirdUpdateResponse.body.metrics).toMatchObject([
        expect.objectContaining({ metric: 'agility' }),
        expect.objectContaining({ metric: 'cooking' })
      ]);

      const metrics = await prisma.competitionMetric.findMany({
        where: {
          competitionId: createResponse.body.competition.id
        },
        orderBy: {
          createdAt: 'asc'
        }
      });

      expect(metrics.length).toBe(6);

      expect(metrics[0]).toMatchObject({
        competitionId: createResponse.body.competition.id,
        metric: 'agility',
        deletedAt: null
      });

      expect(metrics[1]).toMatchObject({
        competitionId: createResponse.body.competition.id,
        metric: 'hunter',
        deletedAt: expect.any(Date)
      });

      expect(metrics[2]).toMatchObject({
        competitionId: createResponse.body.competition.id,
        metric: 'firemaking',
        deletedAt: expect.any(Date)
      });

      expect(metrics[3]).toMatchObject({
        competitionId: createResponse.body.competition.id,
        metric: 'zulrah',
        deletedAt: expect.any(Date)
      });

      expect(metrics[4]).toMatchObject({
        competitionId: createResponse.body.competition.id,
        metric: 'wintertodt',
        deletedAt: expect.any(Date)
      });

      expect(metrics[5]).toMatchObject({
        competitionId: createResponse.body.competition.id,
        metric: 'cooking',
        deletedAt: null
      });

      const deleteResponse = await api
        .delete(`/competitions/${createResponse.body.competition.id}`)
        .send({ verificationCode: createResponse.body.verificationCode });

      expect(deleteResponse.status).toBe(200);
    });

    it('should NOT edit an empty metrics array', async () => {
      const createResponse = await api.post('/competitions').send({
        title: 'Test Metrics',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        metrics: [{ metric: 'agility', weight: 1 }]
      });
      expect(createResponse.status).toBe(201);
      expect(createResponse.body.competition.metric).toBe('agility');

      const editResponse = await api.put(`/competitions/${createResponse.body.competition.id}`).send({
        verificationCode: createResponse.body.verificationCode,
        metrics: []
      });
      expect(editResponse.status).toBe(400);
      expect(editResponse.body.message).toBe("Parameter 'metrics' must have a minimum of 1 element(s).");

      const deleteResponse = await api
        .delete(`/competitions/${createResponse.body.competition.id}`)
        .send({ verificationCode: createResponse.body.verificationCode });

      expect(deleteResponse.status).toBe(200);
    });

    it('should edit with mixed metric types', async () => {
      const createResponse = await api.post('/competitions').send({
        title: 'Test Metrics',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        metrics: [{ metric: 'agility', weight: 1 }]
      });
      expect(createResponse.status).toBe(201);
      expect(createResponse.body.competition.metric).toBe('agility');

      const editResponse = await api.put(`/competitions/${createResponse.body.competition.id}`).send({
        verificationCode: createResponse.body.verificationCode,
        metrics: [
          { metric: 'agility', weight: 1 },
          { metric: 'zulrah', weight: 1 }
        ]
      });
      expect(editResponse.status).toBe(200);
      expect(editResponse.body.metrics).toEqual([
        expect.objectContaining({ metric: 'agility' }),
        expect.objectContaining({ metric: 'zulrah' })
      ]);

      const deleteResponse = await api
        .delete(`/competitions/${createResponse.body.competition.id}`)
        .send({ verificationCode: createResponse.body.verificationCode });

      expect(deleteResponse.status).toBe(200);
    });

    it('should edit group competition (member with opt-out after joining group is grandfathered)', async () => {
      const createGroupResponse = await api.post('/groups').send({
        name: 'Test Group Grandfathered Edit',
        members: [{ username: 'betty' }, { username: 'maximus' }]
      });

      expect(createGroupResponse.status).toBe(201);

      const groupId = createGroupResponse.body.group.id;
      const groupVerificationCode = createGroupResponse.body.verificationCode;

      const maximus = await prisma.player.findFirstOrThrow({
        where: { username: 'maximus' }
      });

      const membership = await prisma.membership.findFirstOrThrow({
        where: { groupId, playerId: maximus.id }
      });

      const createCompetitionResponse = await api.post('/competitions').send({
        title: 'Grandfathered Edit Competition',
        metric: 'smithing',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        groupId,
        groupVerificationCode
      });

      expect(createCompetitionResponse.status).toBe(201);
      expect(createCompetitionResponse.body.competition.participantCount).toBe(2);

      const competitionId = createCompetitionResponse.body.competition.id;

      // Remove maximus from the competition so the edit can re-add them
      await api.delete(`/competitions/${competitionId}/participants`).send({
        verificationCode: groupVerificationCode,
        participants: ['maximus']
      });

      // Opt-out was created AFTER joining the group, so the player is grandfathered in
      await prisma.playerAnnotation.create({
        data: {
          playerId: maximus.id,
          type: PlayerAnnotationType.OPT_OUT_COMPETITIONS,
          createdAt: new Date(membership.createdAt.getTime() + 1_000)
        }
      });

      const editResponse = await api.put(`/competitions/${competitionId}`).send({
        verificationCode: groupVerificationCode,
        participants: ['betty', 'maximus']
      });

      expect(editResponse.status).toBe(200);
      expect(editResponse.body.participantCount).toBe(2);
      expect(editResponse.body.participations.map(p => p.player.username)).toContain('maximus');

      await api.delete(`/competitions/${competitionId}`).send({
        verificationCode: groupVerificationCode
      });

      await api.delete(`/groups/${groupId}`).send({
        verificationCode: groupVerificationCode
      });
    });

    it('should not edit group competition (member with opt-out before joining group is blocked)', async () => {
      const moldaver = await prisma.player.create({
        data: { username: 'moldaver', displayName: 'Moldaver' }
      });

      // Opt-out was created BEFORE joining the group, so the player is blocked
      await prisma.playerAnnotation.create({
        data: {
          playerId: moldaver.id,
          type: PlayerAnnotationType.OPT_OUT_COMPETITIONS,
          createdAt: new Date('2020-01-01')
        }
      });

      const createGroupResponse = await api.post('/groups').send({
        name: 'Test Group Blocked Edit',
        members: [{ username: 'betty' }]
      });

      expect(createGroupResponse.status).toBe(201);

      const groupId = createGroupResponse.body.group.id;
      const groupVerificationCode = createGroupResponse.body.verificationCode;

      const createCompetitionResponse = await api.post('/competitions').send({
        title: 'Blocked Edit Competition',
        metric: 'smithing',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        groupId,
        groupVerificationCode
      });

      expect(createCompetitionResponse.status).toBe(201);

      const competitionId = createCompetitionResponse.body.competition.id;

      // Add moldaver to the group (membership created NOW, after the 2020 opt-out)
      await api.post(`/groups/${groupId}/members`).send({
        verificationCode: groupVerificationCode,
        members: [{ username: 'moldaver' }]
      });

      const editResponse = await api.put(`/competitions/${competitionId}`).send({
        verificationCode: groupVerificationCode,
        participants: ['betty', 'moldaver']
      });

      expect(editResponse.status).toBe(403);
      expect(editResponse.body).toMatchObject({ code: 'OPTED_OUT_PARTICIPANTS_FOUND' });
      expect(editResponse.body.data).toContain('Moldaver');

      await api.delete(`/competitions/${competitionId}`).send({
        verificationCode: groupVerificationCode
      });

      await api.delete(`/groups/${groupId}`).send({
        verificationCode: groupVerificationCode
      });
    });
  });

  describe('3 - Search', () => {
    it('should not search competitions (invalid status)', async () => {
      const response = await api.get('/competitions').query({ status: 'invalid' });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe(
        "Invalid enum value for 'status'. Expected upcoming | ongoing | finished"
      );
    });

    it('should not search competitions (invalid metric)', async () => {
      const response = await api.get('/competitions').query({
        metric: 'dungeoneering'
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Invalid enum value for 'metric'.");
    });

    it('should not search competitions (invalid type)', async () => {
      const response = await api.get('/competitions').query({ type: 'invalid' });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Invalid enum value for 'type'. Expected classic | team");
    });

    it('should search competitions', async () => {
      await prisma.competition.update({
        where: { id: globalData.testCompetitionStarting.id },
        data: { score: 100 }
      });

      await prisma.competition.update({
        where: { id: globalData.testCompetitionEnding.id },
        data: { score: 30 }
      });

      const response = await api.get('/competitions');

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(7);

      // Hashes shouldn't be exposed to the API consumer
      expect(response.body.filter(c => !!c.verificationHash).length).toBe(0);

      // These should be ordered by score, then id
      expect(response.body[0]).toMatchObject({
        id: globalData.testCompetitionStarting.id,
        title: 'Worked! 👍',
        type: 'classic',
        metric: 'agility',
        participantCount: 0
      });

      expect(response.body[1]).toMatchObject({
        id: globalData.testCompetitionEnding.id,
        title: 'SoulWars Competition',
        type: 'team',
        metric: 'soul_wars_zeal',
        participantCount: 8
      });

      expect(response.body[2]).toMatchObject({
        id: globalData.testCompetitionWithGroup.id,
        title: 'Fishing Competition',
        type: 'team',
        metric: 'fishing',
        participantCount: 4
      });

      expect(response.body[3]).toMatchObject({
        id: globalData.testCompetitionEnded.id,
        title: 'OVERALL Competition',
        type: 'classic',
        metric: 'overall',
        groupId: globalData.testGroup.id,
        group: {
          id: globalData.testGroup.id,
          memberCount: 2
        },
        participantCount: 2
      });

      expect(response.body[4]).toMatchObject({
        id: globalData.testCompetitionOngoing.id,
        title: 'SOTW Thieving 💰 #5',
        type: 'classic',
        metric: 'thieving',
        participantCount: 4
      });

      expect(response.body[5]).toMatchObject({
        id: globalData.testCompetitionStartedTeam.id,
        title: 'Team Comp Test 123',
        type: 'team',
        metric: 'zulrah',
        participantCount: 4
      });

      expect(response.body[6]).toMatchObject({
        id: globalData.testCompetitionStarted.id,
        title: 'BOTW Zulrah #3',
        type: 'classic',
        metric: 'zulrah',
        participantCount: 4
      });
    });

    it('should search competitions (w/ title filter)', async () => {
      const response = await api.get('/competitions').query({ title: 'competition' });

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(3);

      // Hashes shouldn't be exposed to the API consumer
      expect(response.body.filter(c => !!c.verificationHash).length).toBe(0);
    });

    it('should search competitions (w/ title filter, leading/trailing whitespace)', async () => {
      const response = await api.get('/competitions').query({ title: '  competition  ' });

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(3);

      // Hashes shouldn't be exposed to the API consumer
      expect(response.body.filter(c => !!c.verificationHash).length).toBe(0);
    });

    it('should search competitions (w/ title & status filter)', async () => {
      const response = await api.get('/competitions').query({ title: 'competition', status: 'ongoing' });

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(2);

      // Hashes shouldn't be exposed to the API consumer
      expect(response.body.filter(c => !!c.verificationHash).length).toBe(0);
    });

    it('should search competitions (w/ metric filter)', async () => {
      const response = await api.get('/competitions').query({ metric: 'zulrah' });

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(2);

      // Hashes shouldn't be exposed to the API consumer
      expect(response.body.filter(c => !!c.verificationHash).length).toBe(0);
    });

    it('should search competitions (w/ multiple metrics filter)', async () => {
      const comp123 = await prisma.competition.create({
        data: {
          title: 'Test123',
          startsAt: new Date(),
          endsAt: new Date(),
          verificationHash: '123',
          metrics: {
            createMany: {
              data: [{ metric: 'abyssal_sire' }, { metric: 'zulrah' }, { metric: 'kalphite_queen' }]
            }
          }
        }
      });

      const comp456 = await prisma.competition.create({
        data: {
          title: 'Test456',
          startsAt: new Date(),
          endsAt: new Date(),
          verificationHash: '456',
          metrics: {
            createMany: {
              data: [{ metric: 'kalphite_queen' }, { metric: 'king_black_dragon' }]
            }
          }
        }
      });

      const firstResponse = await api.get('/competitions').query({
        metric: 'kalphite_queen'
      });

      expect(firstResponse.status).toBe(200);
      expect(firstResponse.body.length).toBe(2);

      const secondResponse = await api.get('/competitions').query({
        metrics: ['kalphite_queen', 'abyssal_sire']
      });

      expect(secondResponse.status).toBe(200);
      expect(secondResponse.body.length).toBe(1);

      await prisma.competition.deleteMany({
        where: {
          id: { in: [comp123.id, comp456.id] }
        }
      });
    });

    it('should search competitions (w/ metrics filter, ignoring soft-deleted metrics)', async () => {
      const comp = await prisma.competition.create({
        data: {
          title: 'Test789',
          startsAt: new Date(),
          endsAt: new Date(),
          verificationHash: '789',
          metrics: {
            createMany: {
              data: [{ metric: 'abyssal_sire' }, { metric: 'king_black_dragon', deletedAt: new Date() }]
            }
          }
        }
      });

      const firstResponse = await api.get('/competitions').query({ metrics: ['abyssal_sire'] });

      expect(firstResponse.status).toBe(200);
      expect(firstResponse.body.map(c => c.id)).toContain(comp.id);

      const secondResponse = await api.get('/competitions').query({ metrics: ['king_black_dragon'] });

      expect(secondResponse.status).toBe(200);
      expect(secondResponse.body.map(c => c.id)).not.toContain(comp.id);

      await prisma.competition.delete({ where: { id: comp.id } });
    });

    it('should search competitions (w/ type filter)', async () => {
      const response = await api.get('/competitions').query({ type: 'team' });

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(3);
      expect(response.body[0].id).toBe(globalData.testCompetitionEnding.id);
      expect(response.body[1].id).toBe(globalData.testCompetitionWithGroup.id);
      expect(response.body[2].id).toBe(globalData.testCompetitionStartedTeam.id);

      // Hashes shouldn't be exposed to the API consumer
      expect(response.body.filter(c => !!c.verificationHash).length).toBe(0);
    });

    it('should search competitions (w/ limit)', async () => {
      const response = await api.get('/competitions').query({ type: 'classic', limit: 2 });

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(2); // 4 results, limited to 2

      expect(response.body[0]).toMatchObject({
        id: globalData.testCompetitionStarting.id,
        title: 'Worked! 👍',
        type: 'classic',
        metric: 'agility',
        participantCount: 0
      });

      expect(response.body[1]).toMatchObject({
        id: globalData.testCompetitionEnded.id,
        title: 'OVERALL Competition',
        type: 'classic',
        metric: 'overall',
        groupId: globalData.testGroup.id,
        group: {
          id: globalData.testGroup.id,
          memberCount: 2
        },
        participantCount: 2
      });

      // Hashes shouldn't be exposed to the API consumer
      expect(response.body.filter(c => !!c.verificationHash).length).toBe(0);
    });

    it('should search competitions (w/ limit & offset)', async () => {
      const response = await api.get('/competitions').query({ type: 'classic', limit: 2, offset: 1 });

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(2); // 4 results, limited to 2

      expect(response.body[0]).toMatchObject({
        id: globalData.testCompetitionEnded.id,
        title: 'OVERALL Competition',
        type: 'classic',
        metric: 'overall',
        groupId: globalData.testGroup.id,
        group: {
          id: globalData.testGroup.id,
          memberCount: 2
        },
        participantCount: 2
      });

      expect(response.body[1]).toMatchObject({
        id: globalData.testCompetitionOngoing.id,
        title: 'SOTW Thieving 💰 #5',
        type: 'classic',
        metric: 'thieving',
        participantCount: 4
      });

      // Hashes shouldn't be exposed to the API consumer
      expect(response.body.filter(c => !!c.verificationHash).length).toBe(0);
    });

    it('should not search competitions (negative offset)', async () => {
      const response = await api.get(`/competitions`).query({ offset: -5 });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'offset' must be >= 0.");
    });

    it('should not search competitions (negative limit)', async () => {
      const response = await api.get(`/competitions`).query({ limit: -5 });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'limit' must be > 0.");
    });

    it('should not search competitions (limit > 50)', async () => {
      const response = await api.get(`/competitions`).query({ limit: 1000 });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch('The maximum results limit is 50');
    });
  });

  describe('4 - Add Participants', () => {
    it('should not add participants (invalid verification code)', async () => {
      const response = await api.post('/competitions/1000/participants').send({ participants: ['psikoi'] });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'MISSING_VERIFICATION_CODE' });

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not add participants (competition not found)', async () => {
      const response = await api.post('/competitions/1000/participants').send({
        verificationCode: 'XYZ',
        participants: ['psikoi']
      });

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'COMPETITION_NOT_FOUND' });

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not add participants (incorrect verification code)', async () => {
      const response = await api
        .post(`/competitions/${globalData.testCompetitionStarting.id}/participants`)
        .send({
          verificationCode: 'XYZ',
          participants: ['psikoi']
        });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'INCORRECT_VERIFICATION_CODE' });

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not add participants (undefined participant list)', async () => {
      const response = await api
        .post(`/competitions/${globalData.testCompetitionStarting.id}/participants`)
        .send({
          verificationCode: globalData.testCompetitionStarting.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'participants' is undefined.");

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not add participants (invalid participant list)', async () => {
      const response = await api
        .post(`/competitions/${globalData.testCompetitionStarting.id}/participants`)
        .send({
          participants: 123,
          verificationCode: globalData.testCompetitionStarting.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'participants' is not a valid array.");

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not add participants (empty participant list)', async () => {
      const response = await api
        .post(`/competitions/${globalData.testCompetitionStarting.id}/participants`)
        .send({
          participants: [],
          verificationCode: globalData.testCompetitionStarting.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'participants' must have a minimum of 1 element(s).");

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not add participants (invalid participant username type)', async () => {
      const response = await api
        .post(`/competitions/${globalData.testCompetitionStarting.id}/participants`)
        .send({
          participants: [123, {}],
          verificationCode: globalData.testCompetitionStarting.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('INVALID_USERNAMES_FOUND');

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not add participants (invalid participant username)', async () => {
      const response = await api
        .post(`/competitions/${globalData.testCompetitionStarting.id}/participants`)
        .send({
          participants: ['hello$@', '$$@__$'],
          verificationCode: globalData.testCompetitionStarting.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('INVALID_USERNAMES_FOUND');

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not add participants (repeated participant username)', async () => {
      const response = await api
        .post(`/competitions/${globalData.testCompetitionStarting.id}/participants`)
        .send({
          participants: ['zezima', 'psikoi', 'rorro', '_ZEZIMA', 'sethmare', ' ROrro__'],
          verificationCode: globalData.testCompetitionStarting.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('DUPLICATE_USERNAMES_FOUND');

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not add participants (already participants)', async () => {
      const response = await api
        .post(`/competitions/${globalData.testCompetitionStarted.id}/participants`)
        .send({
          participants: ['rorro', 'psikoi'],
          verificationCode: globalData.testCompetitionStarted.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('ALL_PLAYERS_ALREADY_COMPETING');

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not add participants (team competition)', async () => {
      const response = await api
        .post(`/competitions/${globalData.testCompetitionEnding.id}/participants`)
        .send({
          participants: ['rorro', 'psikoi'],
          verificationCode: globalData.testCompetitionEnding.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('CANNOT_ADD_PARTICIPANTS_TO_TEAM_COMPETITION');

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not add participants (a player has opted out)', async () => {
      const createCompetitionResponse = await api.post(`/competitions`).send({
        title: 'Test Competition',
        metric: 'smithing',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000)
      });

      expect(createCompetitionResponse.status).toBe(201);

      await prisma.player.create({
        data: {
          username: 'katharina',
          displayName: 'Katharina',
          annotations: {
            create: [{ type: PlayerAnnotationType.OPT_OUT }]
          }
        }
      });

      await prisma.player.create({
        data: {
          username: 'franziska',
          displayName: 'Franziska',
          annotations: {
            create: [{ type: PlayerAnnotationType.OPT_OUT_COMPETITIONS }]
          }
        }
      });

      const addParticipantsResponse = await api
        .post(`/competitions/${createCompetitionResponse.body.competition.id}/participants`)
        .send({
          verificationCode: createCompetitionResponse.body.verificationCode,
          participants: ['Helge', 'Katharina', 'franziska']
        });

      expect(addParticipantsResponse.status).toBe(403);
      expect(addParticipantsResponse.body.code).toBe('OPTED_OUT_PARTICIPANTS_FOUND');
      expect(addParticipantsResponse.body.data).toEqual(['Katharina', 'Franziska']);

      const deleteResponse = await api
        .delete(`/competitions/${createCompetitionResponse.body.competition.id}`)
        .send({
          verificationCode: createCompetitionResponse.body.verificationCode
        });

      expect(deleteResponse.status).toBe(200);
    });

    it('should add participants', async () => {
      const before = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(before.status).toBe(200);
      expect(before.body.participantCount).toBe(4);
      expect(before.body.participations.length).toBe(4);

      const response = await api
        .post(`/competitions/${globalData.testCompetitionStarted.id}/participants`)
        .send({
          participants: [' LYNX TITAN_', '__ZULU '],
          verificationCode: globalData.testCompetitionStarted.verificationCode
        });

      expect(response.status).toBe(200);
      expect(response.body.count).toBe(2);

      expect(participantsJoinedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: globalData.testCompetitionStarted.id,
          participants: expect.objectContaining({ length: 2 })
        })
      );

      const after = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(after.status).toBe(200);
      expect(after.body.participantCount).toBe(6); // had 4 previously
      expect(after.body.participations.length).toBe(6); // had 4 previously

      // ensure group.updatedAt has been updated
      expect(new Date(after.body.updatedAt).getTime()).toBeGreaterThan(
        new Date(before.body.updatedAt).getTime()
      );
    });

    it('should add participants to group competition (member with opt-out after joining group is grandfathered)', async () => {
      const createGroupResponse = await api.post('/groups').send({
        name: 'Test Group Grandfathered Add',
        members: [{ username: 'mailer' }, { username: 'mclaren' }]
      });

      expect(createGroupResponse.status).toBe(201);

      const groupId = createGroupResponse.body.group.id;
      const groupVerificationCode = createGroupResponse.body.verificationCode;

      const mclaren = await prisma.player.findFirstOrThrow({ where: { username: 'mclaren' } });

      const membership = await prisma.membership.findFirstOrThrow({
        where: { groupId, playerId: mclaren.id }
      });

      const createCompetitionResponse = await api.post('/competitions').send({
        title: 'Grandfathered Add Participants',
        metric: 'smithing',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        groupId,
        groupVerificationCode
      });

      expect(createCompetitionResponse.status).toBe(201);
      expect(createCompetitionResponse.body.competition.participantCount).toBe(2);

      const competitionId = createCompetitionResponse.body.competition.id;

      // Remove mclaren from the competition so we can re-add them
      await api.delete(`/competitions/${competitionId}/participants`).send({
        verificationCode: groupVerificationCode,
        participants: ['mclaren']
      });

      // Opt-out was created AFTER joining the group, so the player is grandfathered in
      await prisma.playerAnnotation.create({
        data: {
          playerId: mclaren.id,
          type: PlayerAnnotationType.OPT_OUT_COMPETITIONS,
          createdAt: new Date(membership.createdAt.getTime() + 1_000)
        }
      });

      const addResponse = await api.post(`/competitions/${competitionId}/participants`).send({
        verificationCode: groupVerificationCode,
        participants: ['mclaren']
      });

      expect(addResponse.status).toBe(200);
      expect(addResponse.body.count).toBe(1);

      await api.delete(`/competitions/${competitionId}`).send({
        verificationCode: groupVerificationCode
      });

      await api.delete(`/groups/${groupId}`).send({
        verificationCode: groupVerificationCode
      });
    });

    it('should not add participants to group competition (member with opt-out before joining group is blocked)', async () => {
      const marcy = await prisma.player.create({
        data: { username: 'marcy', displayName: 'marcy' }
      });

      // Opt-out was created BEFORE joining the group, so the player is blocked
      await prisma.playerAnnotation.create({
        data: {
          playerId: marcy.id,
          type: PlayerAnnotationType.OPT_OUT_COMPETITIONS,
          createdAt: new Date('2020-01-01')
        }
      });

      const createGroupResponse = await api.post('/groups').send({
        name: 'Test Group Blocked Add',
        members: [{ username: 'mailer' }]
      });

      expect(createGroupResponse.status).toBe(201);

      const groupId = createGroupResponse.body.group.id;
      const groupVerificationCode = createGroupResponse.body.verificationCode;

      const createCompetitionResponse = await api.post('/competitions').send({
        title: 'Blocked Add Participants',
        metric: 'smithing',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        groupId,
        groupVerificationCode
      });

      expect(createCompetitionResponse.status).toBe(201);

      const competitionId = createCompetitionResponse.body.competition.id;

      // Add marcy to the group (membership created NOW, after the 2020 opt-out)
      await api.post(`/groups/${groupId}/members`).send({
        verificationCode: groupVerificationCode,
        members: [{ username: 'marcy' }]
      });

      const addResponse = await api.post(`/competitions/${competitionId}/participants`).send({
        verificationCode: groupVerificationCode,
        participants: ['marcy']
      });

      expect(addResponse.status).toBe(403);
      expect(addResponse.body.code).toBe('OPTED_OUT_PARTICIPANTS_FOUND');
      expect(addResponse.body.data).toContain('marcy');

      await api.delete(`/competitions/${competitionId}`).send({
        verificationCode: groupVerificationCode
      });

      await api.delete(`/groups/${groupId}`).send({
        verificationCode: groupVerificationCode
      });
    });
  });

  describe('5 - Remove Participants', () => {
    it('should not remove participants (invalid verification code)', async () => {
      const response = await api.delete('/competitions/1000/participants').send({ participants: ['psikoi'] });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'MISSING_VERIFICATION_CODE' });
    });

    it('should not remove participants (competition not found)', async () => {
      const response = await api.delete('/competitions/1000/participants').send({
        verificationCode: 'XYZ',
        participants: ['psikoi']
      });

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'COMPETITION_NOT_FOUND' });
    });

    it('should not remove participants (incorrect verification code)', async () => {
      const response = await api
        .delete(`/competitions/${globalData.testCompetitionStarting.id}/participants`)
        .send({
          verificationCode: 'XYZ',
          participants: ['psikoi']
        });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'INCORRECT_VERIFICATION_CODE' });
    });

    it('should not remove participants, incorrect admin override (invalid verification code)', async () => {
      const response = await api
        .delete(`/competitions/${globalData.testCompetitionStarting.id}/participants`)
        .send({ adminPassword: 'xxx-xxx-xxx', participants: ['psikoi'] });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'MISSING_VERIFICATION_CODE' });
    });

    it('should not remove participants, incorrect admin override (incorrect verification code)', async () => {
      const response = await api
        .delete(`/competitions/${globalData.testCompetitionStarting.id}/participants`)
        .send({ adminPassword: 'xxx-xxx-xxx', verificationCode: 'xxx-xxx-xxx', members: ['psikoi'] });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'INCORRECT_VERIFICATION_CODE' });
    });

    it('should not remove participants (undefined participant list)', async () => {
      const response = await api
        .delete(`/competitions/${globalData.testCompetitionStarting.id}/participants`)
        .send({
          verificationCode: globalData.testCompetitionStarting.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'participants' is undefined.");
    });

    it('should not remove participants (invalid participant list)', async () => {
      const response = await api
        .delete(`/competitions/${globalData.testCompetitionStarting.id}/participants`)
        .send({
          participants: 123,
          verificationCode: globalData.testCompetitionStarting.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'participants' is not a valid array.");
    });

    it('should not remove participants (empty participant list)', async () => {
      const response = await api
        .delete(`/competitions/${globalData.testCompetitionStarting.id}/participants`)
        .send({
          participants: [],
          verificationCode: globalData.testCompetitionStarting.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'participants' must have a minimum of 1 element(s).");
    });

    it('should not remove participants (no valid players found)', async () => {
      const response = await api
        .delete(`/competitions/${globalData.testCompetitionOngoing.id}/participants`)
        .send({
          participants: ['random', 'aleatório'],
          verificationCode: globalData.testCompetitionOngoing.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('NO_VALID_PARTICIPANTS');
    });

    it('should not remove participants (no participants found)', async () => {
      const response = await api
        .delete(`/competitions/${globalData.testCompetitionOngoing.id}/participants`)
        .send({
          participants: ['random', 'aleatório', '  lynx TITAN_'],
          verificationCode: globalData.testCompetitionOngoing.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('NO_VALID_PARTICIPANTS');
    });

    it('should remove participants (team competition)', async () => {
      const createCompetitionResponse = await api.post('/competitions').send({
        title: 'Testing Remove Participants',
        metric: 'zulrah',
        startsAt: new Date('2030-01-01T00:00:00.000Z'),
        endsAt: new Date('2030-01-08T00:00:00.000Z'),
        teams: [
          {
            name: "Nandor's Team",
            participants: ['nandor', 'guillermo']
          },
          {
            name: "Laszlo's Squad",
            participants: ['laszlo', 'nadja']
          },
          {
            name: "Colin's Bunch",
            participants: ['colin', 'the guide']
          }
        ]
      });

      expect(createCompetitionResponse.status).toBe(201);
      expect(createCompetitionResponse.body.competition.participantCount).toBe(6);

      const response = await api
        .delete(`/competitions/${createCompetitionResponse.body.competition.id}/participants`)
        .send({
          participants: ['nandor', 'nadja', 'colin', 'the guide'],
          verificationCode: createCompetitionResponse.body.verificationCode
        });

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Successfully removed 4 participants.');

      const teamCheckResponse = await api.get(
        `/competitions/${createCompetitionResponse.body.competition.id}`
      );

      expect(teamCheckResponse.status).toBe(200);
      expect(teamCheckResponse.body.participantCount).toBe(2);

      const uniqueTeamNames = new Set(teamCheckResponse.body.participations.map(p => p.teamName));

      // 1 team was emptied out, it should be removed
      expect(uniqueTeamNames.size).toBe(2);
      expect(uniqueTeamNames.has("Nandor's Team")).toBe(true);
      expect(uniqueTeamNames.has("Laszlo's Squad")).toBe(true);
    });

    it('should remove participants', async () => {
      const before = await api.get(`/competitions/${globalData.testCompetitionOngoing.id}`);
      expect(before.status).toBe(200);
      expect(before.body.participantCount).toBe(4);
      expect(before.body.participations.length).toBe(4);

      const response = await api
        .delete(`/competitions/${globalData.testCompetitionOngoing.id}/participants`)
        .send({
          participants: ['rorro', 'psikoi', 'zulu'], // zulu isn't on this group, should be ignored
          verificationCode: globalData.testCompetitionOngoing.verificationCode
        });

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Successfully removed 2 participants.');

      const after = await api.get(`/competitions/${globalData.testCompetitionOngoing.id}`);
      expect(after.status).toBe(200);
      expect(after.body.participantCount).toBe(2); // had 4 previously
      expect(after.body.participations.length).toBe(2); // had 4 previously

      // ensure group.updatedAt has been updated
      expect(new Date(after.body.updatedAt).getTime()).toBeGreaterThan(
        new Date(before.body.updatedAt).getTime()
      );
    });

    it('should remove participants (admin override)', async () => {
      const createResponse = await api.post('/competitions').send({
        title: 'Delete soon',
        metric: 'smithing',
        startsAt: new Date(Date.now() + 1000 * 60 * 60 * 24),
        endsAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7),
        participants: ['harry', 'potter']
      });
      expect(createResponse.status).toBe(201);

      const before = await api.get(`/competitions/${createResponse.body.competition.id}`);
      expect(before.status).toBe(200);

      const removeResponse = await api
        .delete(`/competitions/${createResponse.body.competition.id}/participants`)
        .send({ adminPassword: process.env.SHARED_ADMIN_PASSWORD, participants: ['harry'] });

      expect(removeResponse.status).toBe(200);
      expect(removeResponse.body).toMatchObject({
        count: 1,
        message: 'Successfully removed 1 participants.'
      });

      const after = await api.get(`/competitions/${createResponse.body.competition.id}`);
      expect(after.status).toBe(200);
      expect(after.body.participantCount).toBe(1); // had 2 previously

      // ensure competition.updatedAt has been updated
      expect(new Date(after.body.updatedAt).getTime()).toBeGreaterThan(
        new Date(before.body.updatedAt).getTime()
      );

      const deleteResponse = await api.delete(`/competitions/${createResponse.body.competition.id}`).send({
        verificationCode: createResponse.body.verificationCode
      });
      expect(deleteResponse.status).toBe(200);
    });
  });

  describe('6 - Add Teams', () => {
    it('should not add teams (invalid verification code)', async () => {
      const response = await api.post(`/competitions/100000/teams`);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'MISSING_VERIFICATION_CODE' });
    });

    it('should not add teams (competition not found)', async () => {
      const response = await api.post(`/competitions/100000/teams`).send({ verificationCode: 'xxx-xxx-xxx' });

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'COMPETITION_NOT_FOUND' });
    });

    it('should not add teams (incorrect verification code)', async () => {
      const response = await api
        .post(`/competitions/${globalData.testCompetitionEnding.id}/teams`)
        .send({ verificationCode: 'xxx-xxx-xxx' });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'INCORRECT_VERIFICATION_CODE' });
    });

    it('should not add teams (undefined teams list)', async () => {
      const response = await api
        .post(`/competitions/${globalData.testCompetitionEnding.id}/teams`)
        .send({ verificationCode: globalData.testCompetitionEnding.verificationCode });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Parameter 'teams' is undefined.");
    });

    it('should not add teams (invalid teams list)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        teams: 123,
        verificationCode: globalData.testCompetitionEnding.verificationCode
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Parameter 'teams' is not a valid array.");
    });

    it('should not add teams (empty teams list)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        teams: [],
        verificationCode: globalData.testCompetitionEnding.verificationCode
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Parameter 'teams' must have a minimum of 1 element(s).");
    });

    it('should not add teams (invalid team shape)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ hey: 'bye' }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(
        'Invalid teams list. Must be an array of { name: string; participants: string[]; }.'
      );
    });

    it('should not add teams (invalid team players list)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ name: '?', participants: 123 }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(
        'Invalid teams list. Must be an array of { name: string; participants: string[]; }.'
      );
    });

    it('should not add teams (undefined team players list)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ name: '?' }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(
        'Invalid teams list. Must be an array of { name: string; participants: string[]; }.'
      );
    });

    it('should not add teams (empty team players list)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ name: '?', participants: [] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch('All teams must have a valid non-empty participants array.');
    });

    it('should not add teams (invalid team player username)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ name: 'Gang', participants: ['reallylongusername', 'zezima'] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('INVALID_USERNAMES_FOUND');
      expect(response.body.data).toContain('reallylongusername');
    });

    it('should not add teams (undefined team name)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ participants: ['psikoi'] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(
        'Invalid teams list. Must be an array of { name: string; participants: string[]; }.'
      );
    });

    it('should not add teams (invalid team name)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ name: 123, participants: ['psikoi'] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(
        'Invalid teams list. Must be an array of { name: string; participants: string[]; }.'
      );
    });

    it('should not add teams (empty team name)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ name: '', participants: ['psikoi'] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch('Team names must have at least one character.');
    });

    it('should not add teams (team name too long)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ name: 'hjsdfhfiwsehflskdhfsdkljfhsdljkfhdsljkfh', participants: ['psikoi'] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch('Team names cannot be longer than 30 characters.');
    });

    it('should not add teams (duplicate team names in response)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [
          { name: 'WARRIORS', participants: ['psikoi'] },
          { name: ' warriors', participants: ['zezima'] }
        ]
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('DUPLICATE_TEAM_NAMES_FOUND');
    });

    it('should not add teams (duplicate team names in database)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [
          { name: '  MODS', participants: ['zezima'] },
          { name: 'Soldiers', participants: ['boom', 'usbc'] }
        ]
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('DUPLICATE_TEAM_NAMES_FOUND');
    });

    it('should not add teams (duplicate team players in response)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [
          { name: 'Warriors', participants: ['someguy', '__RORRO'] },
          { name: 'Soldiers', participants: ['sokka', 'rorro', 'toph'] }
        ]
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('DUPLICATE_USERNAMES_FOUND');
    });

    it('should not add teams (duplicate team players in database)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [{ name: 'Duplicates', participants: ['psikoi', 'hydrox6'] }]
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('DUPLICATE_USERNAMES_FOUND');

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not add teams (classic competition)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionOngoing.id}/teams`).send({
        verificationCode: globalData.testCompetitionOngoing.verificationCode,
        teams: [
          { name: 'Warriors', participants: ['psikoi', 'rorro'] },
          { name: 'Soldiers', participants: ['boom', 'usbc'] }
        ]
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('CANNOT_ADD_TEAMS_TO_CLASSIC_COMPETITION');

      expect(participantsJoinedEvent).not.toHaveBeenCalled();
    });

    it('should not add teams (a player has opted out)', async () => {
      const createCompetitionResponse = await api.post(`/competitions`).send({
        title: 'Test Competition',
        metric: 'smithing',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        teams: [{ name: 'Dark', participants: ['Martha', 'Bartosz'] }]
      });

      expect(createCompetitionResponse.status).toBe(201);

      await prisma.player.create({
        data: {
          username: 'magnus',
          displayName: 'Magnus',
          annotations: {
            create: [{ type: PlayerAnnotationType.OPT_OUT }]
          }
        }
      });

      await prisma.player.create({
        data: {
          username: 'egon',
          displayName: 'Egon',
          annotations: {
            create: [{ type: PlayerAnnotationType.OPT_OUT_COMPETITIONS }]
          }
        }
      });

      const addTeamsResponse = await api
        .post(`/competitions/${createCompetitionResponse.body.competition.id}/teams`)
        .send({
          verificationCode: createCompetitionResponse.body.verificationCode,
          teams: [{ name: 'Winden', participants: ['Jonas', 'Magnus', 'egon'] }]
        });

      expect(addTeamsResponse.status).toBe(403);
      expect(addTeamsResponse.body.code).toBe('OPTED_OUT_PARTICIPANTS_FOUND');
      expect(addTeamsResponse.body.data).toEqual(['Magnus', 'Egon']);

      const deleteResponse = await api
        .delete(`/competitions/${createCompetitionResponse.body.competition.id}`)
        .send({
          verificationCode: createCompetitionResponse.body.verificationCode
        });

      expect(deleteResponse.status).toBe(200);
    });

    it('should add teams', async () => {
      const before = await api.get(`/competitions/${globalData.testCompetitionEnding.id}`);
      expect(before.status).toBe(200);
      expect(before.body.participantCount).toBe(8);
      expect(before.body.participations.length).toBe(8);

      const response = await api.post(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teams: [
          { name: 'Fire Nation', participants: ['IROH__', '   Zuko'] },
          { name: 'Earth Kingdom', participants: ['bumi', 'TOPH', ' The Boulder'] },
          { name: 'Water Tribe', participants: ['katara', 'sokka'] }
        ]
      });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ count: 7, message: 'Successfully added 7 participants.' });

      const after = await api.get(`/competitions/${globalData.testCompetitionEnding.id}`);
      expect(after.status).toBe(200);
      expect(after.body.participantCount).toBe(15); // had 8 previously
      expect(after.body.participations.length).toBe(15); // had 8 previously

      // ensure group.updatedAt has been updated
      expect(new Date(after.body.updatedAt).getTime()).toBeGreaterThan(
        new Date(before.body.updatedAt).getTime()
      );

      expect(participantsJoinedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: globalData.testCompetitionEnding.id,
          participants: expect.objectContaining({ length: 7 })
        })
      );
    });

    it('should add teams to group competition (member with opt-out after joining group is grandfathered)', async () => {
      const createGroupResponse = await api.post('/groups').send({
        name: 'Test Group Grandfathered Teams',
        members: [{ username: 'jane' }, { username: 'lisbon' }]
      });

      expect(createGroupResponse.status).toBe(201);

      const groupId = createGroupResponse.body.group.id;
      const groupVerificationCode = createGroupResponse.body.verificationCode;

      const lisbon = await prisma.player.findFirstOrThrow({
        where: { username: 'lisbon' }
      });

      const membership = await prisma.membership.findFirstOrThrow({
        where: { groupId, playerId: lisbon.id }
      });

      const createCompetitionResponse = await api.post('/competitions').send({
        title: 'Grandfathered Add Teams',
        metric: 'smithing',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        groupId,
        groupVerificationCode,
        teams: [{ name: 'Team A', participants: ['jane'] }]
      });

      expect(createCompetitionResponse.status).toBe(201);
      expect(createCompetitionResponse.body.competition.participantCount).toBe(1);

      const competitionId = createCompetitionResponse.body.competition.id;

      // Opt-out was created AFTER joining the group, so the player is grandfathered in
      await prisma.playerAnnotation.create({
        data: {
          playerId: lisbon.id,
          type: PlayerAnnotationType.OPT_OUT_COMPETITIONS,
          createdAt: new Date(membership.createdAt.getTime() + 1_000)
        }
      });

      const addTeamsResponse = await api.post(`/competitions/${competitionId}/teams`).send({
        verificationCode: groupVerificationCode,
        teams: [{ name: 'Team B', participants: ['lisbon'] }]
      });

      expect(addTeamsResponse.status).toBe(200);
      expect(addTeamsResponse.body.count).toBe(1);

      await api.delete(`/competitions/${competitionId}`).send({
        verificationCode: groupVerificationCode
      });

      await api.delete(`/groups/${groupId}`).send({
        verificationCode: groupVerificationCode
      });
    });

    it('should not add teams to group competition (member with opt-out before joining group is blocked)', async () => {
      const cho = await prisma.player.create({
        data: { username: 'cho', displayName: 'Cho' }
      });

      // Opt-out was created BEFORE joining the group, so the player is blocked
      await prisma.playerAnnotation.create({
        data: {
          playerId: cho.id,
          type: PlayerAnnotationType.OPT_OUT_COMPETITIONS,
          createdAt: new Date('2020-01-01')
        }
      });

      const createGroupResponse = await api.post('/groups').send({
        name: 'Test Group Blocked Teams',
        members: [{ username: 'jane' }]
      });

      expect(createGroupResponse.status).toBe(201);

      const groupId = createGroupResponse.body.group.id;
      const groupVerificationCode = createGroupResponse.body.verificationCode;

      const createCompetitionResponse = await api.post('/competitions').send({
        title: 'Blocked Add Teams',
        metric: 'smithing',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 2_400_000),
        groupId,
        groupVerificationCode,
        teams: [{ name: 'Team A', participants: ['jane'] }]
      });

      expect(createCompetitionResponse.status).toBe(201);

      const competitionId = createCompetitionResponse.body.competition.id;

      // Add cho to the group (membership created NOW, after the 2020 opt-out)
      await api.post(`/groups/${groupId}/members`).send({
        verificationCode: groupVerificationCode,
        members: [{ username: 'cho' }]
      });

      const addTeamsResponse = await api.post(`/competitions/${competitionId}/teams`).send({
        verificationCode: groupVerificationCode,
        teams: [{ name: 'Team B', participants: ['cho'] }]
      });

      expect(addTeamsResponse.status).toBe(403);
      expect(addTeamsResponse.body.code).toBe('OPTED_OUT_PARTICIPANTS_FOUND');
      expect(addTeamsResponse.body.data).toContain('Cho');

      await api.delete(`/competitions/${competitionId}`).send({
        verificationCode: groupVerificationCode
      });

      await api.delete(`/groups/${groupId}`).send({
        verificationCode: groupVerificationCode
      });
    });
  });

  describe('7 - Remove Teams', () => {
    it('should not remove teams (invalid verification code)', async () => {
      const response = await api.delete(`/competitions/100000/teams`);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'MISSING_VERIFICATION_CODE' });
    });

    it('should not remove teams (competition not found)', async () => {
      const response = await api
        .delete(`/competitions/100000/teams`)
        .send({ verificationCode: 'xxx-xxx-xxx', teamNames: [] });

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'COMPETITION_NOT_FOUND' });
    });

    it('should not remove teams (incorrect verification code)', async () => {
      const response = await api
        .delete(`/competitions/${globalData.testCompetitionEnding.id}/teams`)
        .send({ verificationCode: 'xxx-xxx-xxx', teamNames: [] });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'INCORRECT_VERIFICATION_CODE' });
    });

    it('should not remove teams (undefined teams list)', async () => {
      const response = await api
        .delete(`/competitions/${globalData.testCompetitionEnding.id}/teams`)
        .send({ verificationCode: globalData.testCompetitionEnding.verificationCode });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Parameter 'teamNames' is undefined.");
    });

    it('should not remove teams (invalid teams list)', async () => {
      const response = await api
        .delete(`/competitions/${globalData.testCompetitionEnding.id}/teams`)
        .send({ verificationCode: globalData.testCompetitionEnding.verificationCode, teamNames: 123 });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Parameter 'teamNames' is not a valid array.");
    });

    it('should not remove teams (empty teams list)', async () => {
      const response = await api
        .delete(`/competitions/${globalData.testCompetitionEnding.id}/teams`)
        .send({ verificationCode: globalData.testCompetitionEnding.verificationCode, teamNames: [] });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Parameter 'teamNames' must have a minimum of 1 element(s).");
    });

    it('should not remove teams (classic competition)', async () => {
      const response = await api.delete(`/competitions/${globalData.testCompetitionOngoing.id}/teams`).send({
        verificationCode: globalData.testCompetitionOngoing.verificationCode,
        teamNames: ['SomeName']
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('CANNOT_REMOVE_TEAMS_FROM_CLASSIC_COMPETITION');
    });

    it('should not remove teams (no teams found)', async () => {
      const response = await api.delete(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teamNames: ['SomeName', 'Random']
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('NO_VALID_PARTICIPANTS');
    });

    it('should remove teams', async () => {
      const before = await api.get(`/competitions/${globalData.testCompetitionEnding.id}`);
      expect(before.status).toBe(200);
      expect(before.body.participantCount).toBe(15);
      expect(before.body.participations.length).toBe(15);

      const response = await api.delete(`/competitions/${globalData.testCompetitionEnding.id}/teams`).send({
        verificationCode: globalData.testCompetitionEnding.verificationCode,
        teamNames: ['Fire Nation', 'Water Tribe']
      });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ count: 4, message: 'Successfully removed 4 participants.' });

      const after = await api.get(`/competitions/${globalData.testCompetitionEnding.id}`);
      expect(after.status).toBe(200);
      expect(after.body.participantCount).toBe(11); // had 15 previously
      expect(after.body.participations.length).toBe(11); // had 15 previously

      // ensure group.updatedAt has been updated
      expect(new Date(after.body.updatedAt).getTime()).toBeGreaterThan(
        new Date(before.body.updatedAt).getTime()
      );
    });
  });

  describe('8 - View Details', () => {
    it('should not view details (competition not found)', async () => {
      const response = await api.get(`/competitions/100000`);

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('COMPETITION_NOT_FOUND');
    });

    it('should not view details (invalid metric)', async () => {
      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        metric: 'dungeoneering'
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Invalid enum value for 'metric'.");
    });

    it('should view details', async () => {
      // This player was added to the test code after all the other tests were written
      // let's remove them instead of changing all the others tests to include them
      const removeParticipantResponse = await api
        .delete(`/competitions/${globalData.testCompetitionStarted.id}/participants`)
        .send({
          participants: ['hydrox6'],
          verificationCode: globalData.testCompetitionStarted.verificationCode
        });

      expect(removeParticipantResponse.status).toBe(200);

      // Competition started 20 (and 10s) minutes ago
      // Fake the current date to be 15 minutes ago
      jest.useFakeTimers().setSystemTime(new Date(Date.now() - 900_000));

      // Track Lynx Titan once, this player won't be tracked again  (only 1 snapshot during competition)
      const trackResponse1 = await api.post('/players/lynx titan');
      expect(trackResponse1.status).toBe(200);

      // Change the mock hiscores data to return unranked (-1) zulrah kc
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Zulrah', value: -1 },
            { hiscoresMetricName: 'Hunter', value: 50_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });

      // Track USBC once at -1 zulrah kc, will be tracked again later at > 50
      const trackResponse2 = await api.post('/players/usbc');
      expect(trackResponse2.status).toBe(200);

      // Change the mock hiscores data to return 500 zulrah kc
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Zulrah', value: 500 },
            { hiscoresMetricName: 'Hunter', value: 100_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });

      // Track Rorro once at 500 zulrah kc, will be tracked again later at > 500
      const trackResponse3 = await api.post('/players/rorro');
      expect(trackResponse3.status).toBe(200);

      // Change the mock hiscores data to return 1000 zulrah kc
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Zulrah', value: 1000 },
            { hiscoresMetricName: 'Hunter', value: 500_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });

      // Track Rorro once at 1000 zulrah kc, will be tracked again later at 1000 (no progress)
      const trackResponse4 = await api.post('/players/psikoi');
      expect(trackResponse4.status).toBe(200);

      // Reset the timers to the current (REAL) time
      jest.useRealTimers();

      // Wait a bit to allow the players' participations to be synced
      await sleep(100);

      // Change the mock hiscores data to return 60 zulrah kc
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Zulrah', value: 60 },
            { hiscoresMetricName: 'Hunter', value: 50_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });

      // Track USBC again at 60 kc (previously -1)
      const trackResponse2b = await api.post('/players/usbc');
      expect(trackResponse2b.status).toBe(200);

      // Change the mock hiscores data to return 557 zulrah kc
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Zulrah', value: 557 },
            { hiscoresMetricName: 'Hunter', value: 110_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });

      // Track Rorro again at 557 kc (previously 500)
      const trackResponse3b = await api.post('/players/rorro');
      expect(trackResponse3b.status).toBe(200);

      // Change the mock hiscores data to return 1000 zulrah kc
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Zulrah', value: 1000 },
            { hiscoresMetricName: 'Hunter', value: 750_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });

      // Track Psikoi again at 1000 kc (previously 1000)
      const trackResponse4b = await api.post('/players/psikoi');
      expect(trackResponse4b.status).toBe(200);

      // Wait a bit to allow the players' participations to be synced
      await sleep(100);

      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);

      expect(response.status).toBe(200);

      expect(response.body).toMatchObject({
        id: globalData.testCompetitionStarted.id,
        title: 'BOTW Zulrah #3',
        type: 'classic',
        metric: 'zulrah',
        groupId: null
      });

      expect(response.body.participations.length).toBe(5);

      expect(response.body.participations[0]).toMatchObject({
        player: { username: 'usbc' },
        progress: { start: -1, end: 60, gained: 60 }
      });
      expect(response.body.participations[0].levels).toMatchObject({ start: -1, end: -1, gained: 0 }); // should be the default for non-skill competitions

      expect(response.body.participations[1]).toMatchObject({
        player: { username: 'rorro' },
        progress: { start: 500, end: 557, gained: 57 }
      });
      expect(response.body.participations[1].levels).toMatchObject({ start: -1, end: -1, gained: 0 }); // should be the default for non-skill competitions

      expect(response.body.participations[2]).toMatchObject({
        player: { username: 'lynx titan' },
        progress: { start: 1646, end: 1646, gained: 0 }
      });
      expect(response.body.participations[2].levels).toMatchObject({ start: -1, end: -1, gained: 0 }); // should be the default for non-skill competitions

      expect(response.body.participations[3]).toMatchObject({
        player: { username: 'psikoi' },
        progress: { start: 1000, end: 1000, gained: 0 }
      });
      expect(response.body.participations[3].levels).toMatchObject({ start: -1, end: -1, gained: 0 }); // should be the default for non-skill competitions

      expect(response.body.participations[4]).toMatchObject({
        player: { username: 'zulu' },
        progress: { start: -1, end: -1, gained: 0 }
      });
      expect(response.body.participations[4].levels).toMatchObject({ start: -1, end: -1, gained: 0 }); // should be the default for non-skill competitions
    });

    it('should calculate deltas when cached snapshots are missing', async () => {
      const competitionId = globalData.testCompetitionStarted.id;
      const rorro = await prisma.player.findFirstOrThrow({
        where: { username: 'rorro' },
        select: { id: true }
      });
      const participation = await prisma.participation.findUniqueOrThrow({
        where: {
          playerId_competitionId: {
            playerId: rorro.id,
            competitionId
          }
        },
        select: {
          startSnapshotDate: true,
          endSnapshotDate: true
        }
      });

      try {
        await prisma.participation.update({
          where: {
            playerId_competitionId: {
              playerId: rorro.id,
              competitionId
            }
          },
          data: {
            startSnapshotDate: null,
            endSnapshotDate: null
          }
        });

        const response = await api.get(`/competitions/${competitionId}`).query({
          usernames: ['rorro']
        });

        expect(response.status).toBe(200);
        expect(response.body.participations[0]).toMatchObject({
          player: { username: 'rorro' },
          progress: { start: 500, end: 557, gained: 57 }
        });
      } finally {
        await prisma.participation.update({
          where: {
            playerId_competitionId: {
              playerId: rorro.id,
              competitionId
            }
          },
          data: participation
        });
      }
    });

    it('should apply the stored metric weight to gains', async () => {
      const competitionId = globalData.testCompetitionStarted.id;
      const metric = await prisma.competitionMetric.findUniqueOrThrow({
        where: {
          competitionId_metric: {
            competitionId,
            metric: 'zulrah'
          }
        }
      });

      try {
        const updateResponse = await api.put(`/competitions/${competitionId}`).send({
          verificationCode: globalData.testCompetitionStarted.verificationCode,
          metrics: [{ metric: 'zulrah', weight: 1.5 }]
        });

        expect(updateResponse.status).toBe(200);
        expect(updateResponse.body.metrics).toMatchObject([{ metric: 'zulrah', weight: 1.5 }]);

        const response = await api.get(`/competitions/${competitionId}`);

        expect(response.status).toBe(200);
        expect(response.body.metrics).toMatchObject([{ metric: 'zulrah', weight: 1.5 }]);
        expect(response.body.participations.find(p => p.player.username === 'rorro')).toMatchObject({
          progress: { start: 500, end: 557, gained: 85.5 },
          deltas: [{ metric: 'zulrah', values: { start: 500, end: 557, gained: 85.5 } }]
        });
      } finally {
        await prisma.competitionMetric.update({
          where: {
            competitionId_metric: {
              competitionId,
              metric: 'zulrah'
            }
          },
          data: { weight: metric.weight }
        });
      }
    });

    it('should view details (other metric)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}`)
        .query({ metric: 'hunter' });

      expect(response.status).toBe(200);

      expect(response.body).toMatchObject({
        id: globalData.testCompetitionStarted.id,
        title: 'BOTW Zulrah #3',
        type: 'classic',
        metric: 'zulrah',
        groupId: null
      });

      expect(response.body.participations.length).toBe(5);

      expect(response.body.participations[0]).toMatchObject({
        player: { username: 'psikoi' },
        progress: { start: 500_000, end: 750_000, gained: 250_000 },
        levels: { start: 66, end: 70, gained: 4 }
      });

      expect(response.body.participations[1]).toMatchObject({
        player: { username: 'rorro' },
        progress: { start: 100_000, end: 110_000, gained: 10_000 },
        levels: { start: 49, end: 50, gained: 1 }
      });

      expect(response.body.participations[2]).toMatchObject({
        player: { username: 'lynx titan' },
        progress: { start: 5346679, end: 5346679, gained: 0 },
        levels: { start: 90, end: 90, gained: 0 }
      });

      expect(response.body.participations[3]).toMatchObject({
        player: { username: 'usbc' },
        progress: { start: 50_000, end: 50_000, gained: 0 },
        levels: { start: 42, end: 42, gained: 0 }
      });

      expect(response.body.participations[4]).toMatchObject({
        player: { username: 'zulu' },
        progress: { start: -1, end: -1, gained: 0 }
      });
    });

    it('should view details (legacy metric param, own metric)', async () => {
      const noMetricResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(noMetricResponse.status).toBe(200);

      const ownMetricResponse = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}`)
        .query({ metric: 'zulrah' });

      expect(ownMetricResponse.status).toBe(200);

      // Selecting a single-metric competition's own metric should be
      // the same as viewing the competition without selecting any metrics
      expect(ownMetricResponse.body.participations).toEqual(noMetricResponse.body.participations);

      // No "total" delta, since there's only one metric
      expect(ownMetricResponse.body.participations[0].deltas.map(d => d.metric)).toEqual(['zulrah']);
    });

    it('should view details (own metric)', async () => {
      const noMetricResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(noMetricResponse.status).toBe(200);

      const ownMetricResponse = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}`)
        .query({ metrics: 'zulrah' });

      expect(ownMetricResponse.status).toBe(200);

      // Selecting a single-metric competition's own metric should be
      // the same as viewing the competition without selecting any metrics
      expect(ownMetricResponse.body.participations).toEqual(noMetricResponse.body.participations);

      // No "total" delta, since there's only one metric
      expect(ownMetricResponse.body.participations[0].deltas.map(d => d.metric)).toEqual(['zulrah']);
    });

    it('should not view details (invalid metrics)', async () => {
      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        metrics: 'dungeoneering'
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch('Invalid enum value');
    });

    it('should view details (metrics replace the competition metrics)', async () => {
      // "metrics" replaces the competition's own metrics, it doesn't add to them
      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        metrics: 'hunter'
      });

      expect(response.status).toBe(200);

      // The selected metrics are not added to the competition itself
      expect(response.body.metrics).toMatchObject([expect.objectContaining({ metric: 'zulrah' })]);

      // Only "hunter" was selected, so there's no "zulrah" delta, and no "total" delta
      expect(response.body.participations[0].deltas.map(d => d.metric)).toEqual(['hunter']);

      expect(response.body.participations.map(p => p.player.username)).toEqual([
        'psikoi',
        'rorro',
        'lynx titan',
        'usbc',
        'zulu'
      ]);

      expect(response.body.participations[0]).toMatchObject({
        progress: { start: 500_000, end: 750_000, gained: 250_000 },
        levels: { start: 66, end: 70, gained: 4 }
      });
    });

    it('should view details (own metric + extra metric)', async () => {
      // "hunter" is not one of this competition's metrics, but it can be selected alongside
      // "zulrah", which adds it to "deltas" and to the "total" delta (and to the standings)
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}`)
        .query('metrics=zulrah&metrics=hunter');

      expect(response.status).toBe(200);

      // The selected metrics are not added to the competition itself
      expect(response.body.metrics).toMatchObject([expect.objectContaining({ metric: 'zulrah' })]);

      expect(response.body.participations.length).toBe(5);

      expect(response.body.participations.map(p => p.player.username)).toEqual([
        'psikoi',
        'rorro',
        'usbc',
        'lynx titan',
        'zulu'
      ]);

      expect(response.body.participations[0].deltas.map(d => d.metric)).toEqual([
        'total',
        'zulrah',
        'hunter'
      ]);

      // psikoi: 1000 zulrah (unchanged), 500k -> 750k hunter
      expect(response.body.participations[0]).toMatchObject({
        progress: { start: 501_000, end: 751_000, gained: 250_000 },
        levels: { start: 66, end: 70, gained: 4 } // only "hunter" has levels, "zulrah" is a boss
      });

      expect(response.body.participations[0].deltas[1]).toMatchObject({
        metric: 'zulrah',
        values: { start: 1000, end: 1000, gained: 0 }
      });

      expect(response.body.participations[0].deltas[2]).toMatchObject({
        metric: 'hunter',
        values: { start: 500_000, end: 750_000, gained: 250_000 }
      });

      // rorro: 500 -> 557 zulrah, 100k -> 110k hunter
      expect(response.body.participations[1]).toMatchObject({
        progress: { start: 100_500, end: 110_557, gained: 10_057 }
      });

      // usbc: unranked -> 60 zulrah, 50k hunter (unchanged)
      expect(response.body.participations[2]).toMatchObject({
        progress: { start: 50_000, end: 50_060, gained: 60 }
      });

      // lynx titan: 1646 zulrah (unchanged), 5.34m hunter (unchanged)
      expect(response.body.participations[3]).toMatchObject({
        progress: { start: 5_348_325, end: 5_348_325, gained: 0 }
      });

      // zulu: unranked in both metrics
      expect(response.body.participations[4]).toMatchObject({
        progress: { start: -1, end: -1, gained: 0 }
      });
    });

    it('should view details (own metric + multiple extra metrics)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}`)
        .query('metrics=zulrah&metrics=hunter&metrics=fishing');

      expect(response.status).toBe(200);
      expect(response.body.participations.length).toBe(5);

      const [psikoi] = response.body.participations;

      expect(psikoi.deltas.map(d => d.metric)).toEqual(['total', 'zulrah', 'hunter', 'fishing']);

      expect(psikoi.deltas[2]).toMatchObject({
        metric: 'hunter',
        values: { start: 500_000, end: 750_000, gained: 250_000 }
      });

      // fishing was never modified during the competition
      expect(psikoi.deltas[3]).toMatchObject({ metric: 'fishing', values: { gained: 0 } });

      // the "total" delta must add up every selected metric
      const [total, ...metricDeltas] = psikoi.deltas;

      expect(total.values.gained).toBe(
        metricDeltas.map(d => Math.max(0, d.values.gained)).reduce((a, c) => a + c, 0)
      );

      expect(total.values.end).toBe(
        metricDeltas.map(d => Math.max(0, d.values.end)).reduce((a, c) => a + c, 0)
      );
    });

    it('should view details (legacy metric param takes priority over metrics)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}`)
        .query('metric=hunter&metrics=fishing');

      expect(response.status).toBe(200);

      // The legacy "metric" param replaces the metric list, so "metrics" is ignored
      expect(response.body.participations[0].deltas.map(d => d.metric)).toEqual(['hunter']);

      expect(response.body.participations[0]).toMatchObject({
        player: { username: 'psikoi' },
        progress: { start: 500_000, end: 750_000, gained: 250_000 }
      });
    });

    it('should view details for multiple metrics', async () => {
      /**
       * sue starts at 100k hunter, 2.4m fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 100_000 },
            { hiscoresMetricName: 'Fishing', value: 2_400_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/sue`);

      /**
       * reed starts at 14.5m hunter, 12.2m fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 14_500_000 },
            { hiscoresMetricName: 'Fishing', value: 12_200_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/reed`);

      /**
       * johnny starts at -1 hunter, -1 fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: -1 },
            { hiscoresMetricName: 'Fishing', value: -1 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/johnny`);

      /**
       * ben starts at -1 hunter, -1 fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: -1 },
            { hiscoresMetricName: 'Fishing', value: -1 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/ben`);

      // Fake the current date to be 20 minutes ago
      jest.useFakeTimers().setSystemTime(new Date(Date.now() - 1_200_000));

      const startDate = new Date(Date.now() + 10_000);
      const endDate = new Date(Date.now() + 10_000 + 604_800_000);

      const createResponse = await api.post('/competitions').send({
        title: 'Test',
        metrics: [
          { metric: 'hunter', weight: 1 },
          { metric: 'fishing', weight: 1 }
        ],
        startsAt: startDate,
        endsAt: endDate,
        participants: ['sue', 'reed', 'johnny', 'ben']
      });

      expect(createResponse.status).toBe(201);
      expect(createResponse.body.competition).toMatchObject({
        metric: 'hunter',
        metrics: [
          expect.objectContaining({ metric: 'hunter' }),
          expect.objectContaining({ metric: 'fishing' })
        ]
      });

      // Reset the timers to the current (REAL) time
      jest.useRealTimers();

      /**
       * sue ends at 900k hunter, 3.1m fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 900_000 },
            { hiscoresMetricName: 'Fishing', value: 3_100_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/sue`);

      /**
       * reed ends at 14.7m hunter, 13.2m fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 14_700_000 },
            { hiscoresMetricName: 'Fishing', value: 13_200_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/reed`);

      /**
       * johnny ends at 50k hunter, -1 fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 50_000 },
            { hiscoresMetricName: 'Fishing', value: -1 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/johnny`);

      /**
       * ben ends at -1 hunter, -1 fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: -1 },
            { hiscoresMetricName: 'Fishing', value: -1 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/ben`);

      const totalDetailsResponse = await api.get(`/competitions/${createResponse.body.competition.id}`);
      expect(totalDetailsResponse.status).toBe(200);
      expect(totalDetailsResponse.body.participations.length).toBe(4);

      expect(totalDetailsResponse.body.participations[0]).toMatchObject({
        player: {
          username: 'sue'
        },
        progress: {
          start: 2_500_000, // 100k hunter, 2.4m fishing
          end: 4_000_000, // 900k hunter, 3.1m fishing
          gained: 1_500_000
        },
        levels: {
          start: 130,
          end: 156,
          gained: 26
        }
      });

      expect(totalDetailsResponse.body.participations[1]).toMatchObject({
        player: {
          username: 'reed'
        },
        progress: {
          start: 26_700_000, // 14.5m hunter, 12.2m fishing
          end: 27_900_000, // 14.7m hunter, 13.2m fishing
          gained: 1_200_000
        },
        levels: {
          start: 197,
          end: 198,
          gained: 1
        }
      });

      expect(totalDetailsResponse.body.participations[2]).toMatchObject({
        player: {
          username: 'johnny'
        },
        progress: {
          start: -1, // unranked hunter, unranked fishing
          end: 50_000, // 50k hunter, -1 fishing
          gained: 50_000
        },
        levels: {
          start: 2,
          end: 43,
          gained: 41
        }
      });

      expect(totalDetailsResponse.body.participations[3]).toMatchObject({
        player: {
          username: 'ben'
        },
        progress: {
          start: -1, // unranked hunter, unranked fishing
          end: -1, // unranked hunter, unranked fishing
          gained: 0
        },
        levels: {
          start: 2,
          end: 2,
          gained: 0
        }
      });

      const fishingDetailsResponse = await api
        .get(`/competitions/${createResponse.body.competition.id}`)
        .query({ metric: 'fishing' });

      expect(fishingDetailsResponse.status).toBe(200);
      expect(fishingDetailsResponse.body.participations.length).toBe(4);

      expect(fishingDetailsResponse.body.participations[0]).toMatchObject({
        player: {
          username: 'reed'
        },
        progress: {
          end: 13_200_000,
          gained: 1_000_000,
          start: 12_200_000
        },
        levels: {
          start: 98,
          end: 99,
          gained: 1
        }
      });

      expect(fishingDetailsResponse.body.participations[1]).toMatchObject({
        player: {
          username: 'sue'
        },
        progress: {
          start: 2_400_000, // 2.4m fishing
          end: 3_100_000, // 3.1m fishing
          gained: 700_000
        },
        levels: {
          start: 81,
          end: 84,
          gained: 3
        }
      });

      expect(fishingDetailsResponse.body.participations[2]).toMatchObject({
        player: {
          username: 'johnny'
        },
        progress: {
          start: -1, //  unranked fishing
          end: -1, // unranked fishing
          gained: 0
        },
        levels: {
          start: 1,
          end: 1,
          gained: 0
        }
      });

      expect(fishingDetailsResponse.body.participations[3]).toMatchObject({
        player: {
          username: 'ben'
        },
        progress: {
          start: -1, //  unranked fishing
          end: -1, // unranked fishing
          gained: 0
        },
        levels: {
          start: 1,
          end: 1,
          gained: 0
        }
      });

      // "metrics" can select a sub-set of the competition's own metrics
      const fishingOnlyResponse = await api
        .get(`/competitions/${createResponse.body.competition.id}`)
        .query({ metrics: 'fishing' });

      expect(fishingOnlyResponse.status).toBe(200);

      // Only "fishing" was selected, so there's no "hunter" delta, and no "total" delta
      expect(fishingOnlyResponse.body.participations[0].deltas.map(d => d.metric)).toEqual(['fishing']);

      // Selecting only "fishing" must match the legacy "metric=fishing" request
      expect(fishingOnlyResponse.body.participations).toEqual(fishingDetailsResponse.body.participations);

      // Selecting this competition's own metrics should be the same as selecting none
      const ownMetricsDetailsResponse = await api
        .get(`/competitions/${createResponse.body.competition.id}`)
        .query('metrics=hunter&metrics=fishing');

      expect(ownMetricsDetailsResponse.status).toBe(200);
      expect(ownMetricsDetailsResponse.body.participations.length).toBe(4);

      expect(ownMetricsDetailsResponse.body.participations[0].deltas.map(d => d.metric)).toEqual([
        'total',
        'hunter',
        'fishing'
      ]);

      expect(ownMetricsDetailsResponse.body.participations[0]).toMatchObject({
        player: {
          username: 'sue'
        }
      });

      expect(ownMetricsDetailsResponse.body.participations[0].deltas[0]).toMatchObject({
        metric: 'total',
        values: {
          start: 2_500_000, // 100k hunter, 2.4m fishing
          end: 4_000_000, // 900k hunter, 3.1m fishing
          gained: 1_500_000
        }
      });

      // testing the legacy "metric" query param, which should replace the competition's only metric
      const hunterLegacyDetailsResponse = await api
        .get(`/competitions/${createResponse.body.competition.id}`)
        .query({ metric: 'hunter' });

      expect(hunterLegacyDetailsResponse.status).toBe(200);
      expect(hunterLegacyDetailsResponse.body.participations.length).toBe(4);

      expect(hunterLegacyDetailsResponse.body.participations[0].deltas.map(d => d.metric)).toEqual([
        'hunter'
      ]);

      expect(hunterLegacyDetailsResponse.body.participations[0]).toMatchObject({
        player: {
          username: 'sue'
        },
        progress: {
          start: 100_000,
          end: 900_000,
          gained: 800_000
        }
      });

      expect(hunterLegacyDetailsResponse.body.participations[0].deltas[0]).toMatchObject({
        metric: 'hunter',
        values: {
          start: 100_000,
          end: 900_000,
          gained: 800_000
        }
      });

      await prisma.competition.delete({
        where: { id: createResponse.body.competition.id }
      });
    });

    it('should not view details (invalid date range)', async () => {
      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        usernames: ['rorro'],
        minDate: new Date(Date.now() + 10_000).toISOString(),
        maxDate: new Date(Date.now() - 10_000).toISOString()
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('INVALID_DATE_RANGE');
    });

    it('should view details filtered by usernames and date range (ignores usernames not competing)', async () => {
      const unfilteredResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(unfilteredResponse.status).toBe(200);

      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        usernames: ['rorro', 'not_a_real_player', 'zulu'],
        minDate: unfilteredResponse.body.startsAt,
        maxDate: unfilteredResponse.body.endsAt
      });

      expect(response.status).toBe(200);
      expect(response.body.participations.length).toBe(2);
      expect(response.body.participations.map(p => p.player.username).sort()).toEqual(['rorro', 'zulu']);
    });

    it('should view details filtered by usernames and date range (no matches)', async () => {
      const unfilteredResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(unfilteredResponse.status).toBe(200);

      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        usernames: ['not_a_real_player', 'also_not_real'],
        minDate: unfilteredResponse.body.startsAt,
        maxDate: unfilteredResponse.body.endsAt
      });

      expect(response.status).toBe(200);
      expect(response.body.participations.length).toBe(0);
    });

    it('should view details filtered by usernames and date range (narrows the deltas)', async () => {
      // Reuse rorro's two existing snapshots from the "should view details" test above
      // (500 -> 557 zulrah kc), and insert a third one (520) chronologically between them,
      // so we end up with three ordered snapshots: 500, 520, 557.
      const rorro = await prisma.player.findFirstOrThrow({
        where: { username: 'rorro' }
      });

      const existingSnapshots = await prisma.snapshot.findMany({
        where: { playerId: rorro.id },
        orderBy: { createdAt: 'asc' }
      });

      expect(existingSnapshots.length).toBe(2);

      const [snapshot500, snapshot557] = existingSnapshots;
      const midpoint = new Date((snapshot500.createdAt.getTime() + snapshot557.createdAt.getTime()) / 2);

      // Insert the 520 snapshot at the midpoint between the existing two.
      await prisma.snapshot.create({
        data: {
          ...snapshot557,
          createdAt: midpoint,
          zulrahKills: 520,
          hunterExperience: 105_000
        }
      });

      const unfilteredResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(unfilteredResponse.status).toBe(200);

      // Unfiltered still resolves to the overall first (500) and last (557) snapshots
      expect(unfilteredResponse.body.participations.find(p => p.player.username === 'rorro')).toMatchObject({
        progress: { start: 500, end: 557, gained: 57 }
      });

      // minDate sits before the 500 snapshot, maxDate sits right after the 520 snapshot,
      // so the range picks 500 (closest at-or-after minDate) and 520 (closest at-or-before maxDate)
      const firstAndSecondSnapshot = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}`)
        .query({
          usernames: ['rorro'],
          minDate: unfilteredResponse.body.startsAt,
          maxDate: new Date(midpoint.getTime() + 1).toISOString()
        });

      expect(firstAndSecondSnapshot.status).toBe(200);
      expect(firstAndSecondSnapshot.body.participations[0]).toMatchObject({
        player: { username: 'rorro' },
        progress: { start: 500, end: 520, gained: 20 }
      });

      // minDate sits right after the 500 snapshot, maxDate sits after the 557 snapshot,
      // so the range picks 520 (closest at-or-after minDate) and 557 (closest at-or-before maxDate)
      const secondAndThirdSnapshot = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}`)
        .query({
          usernames: ['rorro'],
          minDate: new Date(snapshot500.createdAt.getTime() + 1).toISOString(),
          maxDate: unfilteredResponse.body.endsAt
        });

      expect(secondAndThirdSnapshot.status).toBe(200);
      expect(secondAndThirdSnapshot.body.participations[0]).toMatchObject({
        player: { username: 'rorro' },
        progress: { start: 520, end: 557, gained: 37 }
      });
    });

    it('should view details filtered by usernames only (no date range)', async () => {
      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        usernames: ['rorro']
      });

      expect(response.status).toBe(200);
      expect(response.body.participations.length).toBe(1);

      // Without any date range, the deltas should still span the competition's full period
      expect(response.body.participations[0]).toMatchObject({
        player: { username: 'rorro' },
        progress: { start: 500, end: 557, gained: 57 }
      });
    });

    it('should view details filtered by minDate only', async () => {
      const rorro = await prisma.player.findFirstOrThrow({
        where: { username: 'rorro' }
      });

      // Three ordered snapshots (500, 520, 557), inserted by the test above
      const [snapshot500] = await prisma.snapshot.findMany({
        where: { playerId: rorro.id },
        orderBy: { createdAt: 'asc' }
      });

      // minDate sits right after the 500 snapshot, and there's no maxDate, so the range picks
      // 520 (closest at-or-after minDate) and the competition's own end snapshot (557)
      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        usernames: ['rorro'],
        minDate: new Date(snapshot500.createdAt.getTime() + 1).toISOString()
      });

      expect(response.status).toBe(200);
      expect(response.body.participations[0]).toMatchObject({
        player: { username: 'rorro' },
        progress: { start: 520, end: 557, gained: 37 }
      });
    });

    it('should view details filtered by maxDate only', async () => {
      const rorro = await prisma.player.findFirstOrThrow({
        where: { username: 'rorro' }
      });

      const [, snapshot520] = await prisma.snapshot.findMany({
        where: { playerId: rorro.id },
        orderBy: { createdAt: 'asc' }
      });

      // maxDate sits right after the 520 snapshot, and there's no minDate, so the range picks
      // the competition's own start snapshot (500) and 520 (closest at-or-before maxDate)
      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        usernames: ['rorro'],
        maxDate: new Date(snapshot520.createdAt.getTime() + 1).toISOString()
      });

      expect(response.status).toBe(200);
      expect(response.body.participations[0]).toMatchObject({
        player: { username: 'rorro' },
        progress: { start: 500, end: 520, gained: 20 }
      });
    });

    it('should view details filtered by date range only (no usernames)', async () => {
      const rorro = await prisma.player.findFirstOrThrow({
        where: { username: 'rorro' }
      });

      const [snapshot500] = await prisma.snapshot.findMany({
        where: { playerId: rorro.id },
        orderBy: { createdAt: 'asc' }
      });

      const unfilteredResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(unfilteredResponse.status).toBe(200);

      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        minDate: new Date(snapshot500.createdAt.getTime() + 1).toISOString()
      });

      expect(response.status).toBe(200);

      // Without usernames, every participant should still be included
      expect(response.body.participations.length).toBe(unfilteredResponse.body.participations.length);

      expect(response.body.participations.find(p => p.player.username === 'rorro')).toMatchObject({
        progress: { start: 520, end: 557, gained: 37 }
      });
    });

    it('should view details filtered by a date range wider than the competition', async () => {
      const unfilteredResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(unfilteredResponse.status).toBe(200);

      // Both dates fall outside the competition's own period, so this should resolve
      // to the same deltas as an unfiltered request
      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        minDate: new Date(new Date(unfilteredResponse.body.startsAt).getTime() - 10_000).toISOString(),
        maxDate: new Date(new Date(unfilteredResponse.body.endsAt).getTime() + 10_000).toISOString()
      });

      expect(response.status).toBe(200);
      expect(response.body.participations).toEqual(unfilteredResponse.body.participations);
    });

    it('should not view details (date range sits entirely after the competition)', async () => {
      const unfilteredResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(unfilteredResponse.status).toBe(200);

      const endsAt = new Date(unfilteredResponse.body.endsAt);

      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        minDate: new Date(endsAt.getTime() + 3_600_000).toISOString(),
        maxDate: new Date(endsAt.getTime() + 7_200_000).toISOString()
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('INVALID_DATE_RANGE');
    });

    it('should not view details (date range sits entirely before the competition)', async () => {
      const unfilteredResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(unfilteredResponse.status).toBe(200);

      const startsAt = new Date(unfilteredResponse.body.startsAt);

      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        minDate: new Date(startsAt.getTime() - 7_200_000).toISOString(),
        maxDate: new Date(startsAt.getTime() - 3_600_000).toISOString()
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('INVALID_DATE_RANGE');
    });

    it('should not view details (minDate sits on the competition end)', async () => {
      const unfilteredResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(unfilteredResponse.status).toBe(200);

      // A minDate of exactly endsAt would clamp into a zero-length range, so it's rejected too
      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        minDate: unfilteredResponse.body.endsAt
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('INVALID_DATE_RANGE');
    });

    it('should view details filtered by a maxDate that goes past the competition end', async () => {
      const rorro = await prisma.player.findFirstOrThrow({
        where: { username: 'rorro' }
      });

      const unfilteredResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(unfilteredResponse.status).toBe(200);

      const endsAt = new Date(unfilteredResponse.body.endsAt);

      const snapshots = await prisma.snapshot.findMany({
        where: { playerId: rorro.id },
        orderBy: { createdAt: 'asc' }
      });

      const lastSnapshot = snapshots[snapshots.length - 1];

      // Insert a snapshot from after the competition has ended
      const outOfRangeSnapshot = await prisma.snapshot.create({
        data: {
          ...lastSnapshot,
          createdAt: new Date(endsAt.getTime() + 60_000),
          zulrahKills: 900
        }
      });

      // maxDate reaches past the competition's end, so it gets clamped back down to it.
      // minDate sits after the last in-period snapshot, so there's nothing left to pick
      // as a start snapshot, and the out-of-period 900 snapshot must not be used instead.
      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        usernames: ['rorro'],
        minDate: new Date(lastSnapshot.createdAt.getTime() + 1).toISOString(),
        maxDate: new Date(endsAt.getTime() + 3_600_000).toISOString()
      });

      expect(response.status).toBe(200);
      expect(response.body.participations[0]).toMatchObject({
        player: { username: 'rorro' },
        progress: { start: -1, end: -1, gained: 0 }
      });

      await prisma.snapshot.delete({
        where: {
          playerId_createdAt: {
            playerId: rorro.id,
            createdAt: outOfRangeSnapshot.createdAt
          }
        }
      });
    });

    it('should view details filtered by a minDate that goes before the competition start', async () => {
      const rorro = await prisma.player.findFirstOrThrow({
        where: { username: 'rorro' }
      });

      const unfilteredResponse = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`);
      expect(unfilteredResponse.status).toBe(200);

      const startsAt = new Date(unfilteredResponse.body.startsAt);

      const [firstSnapshot] = await prisma.snapshot.findMany({
        where: { playerId: rorro.id },
        orderBy: { createdAt: 'asc' }
      });

      // Insert a snapshot from before the competition started
      const outOfRangeSnapshot = await prisma.snapshot.create({
        data: {
          ...firstSnapshot,
          createdAt: new Date(startsAt.getTime() - 60_000),
          zulrahKills: 100
        }
      });

      // minDate goes before the competition's start, so it gets clamped back up to it.
      // maxDate sits before the first in-period snapshot, so there's nothing left to pick
      // as an end snapshot, and the out-of-period 100 snapshot must not be used instead.
      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}`).query({
        usernames: ['rorro'],
        minDate: new Date(startsAt.getTime() - 3_600_000).toISOString(),
        maxDate: new Date(firstSnapshot.createdAt.getTime() - 1).toISOString()
      });

      expect(response.status).toBe(200);
      expect(response.body.participations[0]).toMatchObject({
        player: { username: 'rorro' },
        progress: { start: -1, end: -1, gained: 0 }
      });

      await prisma.snapshot.delete({
        where: {
          playerId_createdAt: {
            playerId: rorro.id,
            createdAt: outOfRangeSnapshot.createdAt
          }
        }
      });
    });
  });

  describe('9 - View Top 5 Snapshots', () => {
    it('should not view top 5 snapshots (competition not found)', async () => {
      const response = await api.get(`/competitions/100000/top-history`);

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('COMPETITION_NOT_FOUND');
    });

    it('should not view top 5 snapshots (invalid metric)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}/top-history`)
        .query({ metric: 'dungeoneering' });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Invalid enum value for 'metric'.");
    });

    it('should not view top 5 snapshots (invalid metrics)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}/top-history`)
        .query({ metrics: 'dungeoneering' });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch('Invalid enum value');
    });

    it('should view top 5 snapshots', async () => {
      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}/top-history`);

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(5);

      expect(response.body[0].player.username).toBe('usbc');
      expect(response.body[0].history.length).toBe(2);
      expect(response.body[0].history[0].value).toBe(60);
      expect(response.body[0].history[1].value).toBe(-1);

      expect(response.body[1].player.username).toBe('rorro');
      expect(response.body[1].history.length).toBe(3);
      expect(response.body[1].history[0].value).toBe(557);
      expect(response.body[1].history[1].value).toBe(520);
      expect(response.body[1].history[2].value).toBe(500);

      expect(response.body[2].player.username).toBe('lynx titan');
      expect(response.body[2].history.length).toBe(1);
      expect(response.body[2].history[0].value).toBe(1646);

      expect(response.body[3].player.username).toBe('psikoi');
      expect(response.body[3].history.length).toBe(2);
      expect(response.body[3].history[0].value).toBe(1000);
      expect(response.body[3].history[1].value).toBe(1000);

      expect(response.body[4].player.username).toBe('zulu');
      expect(response.body[4].history.length).toBe(0);
    });

    it('should view top 5 snapshots (other metric)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}/top-history`)
        .query({ metric: 'hunter' });

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(5);

      expect(response.body[0].player.username).toBe('psikoi');
      expect(response.body[0].history.length).toBe(2);
      expect(response.body[0].history[0].value).toBe(750_000);
      expect(response.body[0].history[1].value).toBe(500_000);

      expect(response.body[1].player.username).toBe('rorro');
      expect(response.body[1].history.length).toBe(3);
      expect(response.body[1].history[0].value).toBe(110_000);
      expect(response.body[1].history[1].value).toBe(105_000);
      expect(response.body[1].history[2].value).toBe(100_000);

      expect(response.body[2].player.username).toBe('lynx titan');
      expect(response.body[2].history.length).toBe(1);
      expect(response.body[2].history[0].value).toBe(5_346_679);

      expect(response.body[3].player.username).toBe('usbc');
      expect(response.body[3].history.length).toBe(2);
      expect(response.body[3].history[0].value).toBe(50_000);
      expect(response.body[3].history[1].value).toBe(50_000);

      expect(response.body[4].player.username).toBe('zulu');
      expect(response.body[4].history.length).toBe(0);
    });

    it('should view top 5 snapshots (metrics param)', async () => {
      const legacyResponse = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}/top-history`)
        .query({ metric: 'hunter' });

      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}/top-history`)
        .query({ metrics: 'hunter' });

      expect(response.status).toBe(200);

      // "metrics=hunter" selects the same metric list as the legacy "metric=hunter"
      expect(response.body).toEqual(legacyResponse.body);
    });

    it('should view top 5 snapshots (own metric + extra metric)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}/top-history`)
        .query('metrics=zulrah&metrics=hunter');

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(5);

      // The players are ranked by the "total" of zulrah + hunter, and the history
      // values must be the sum of those same two metrics
      expect(response.body.map(r => r.player.username)).toEqual([
        'psikoi',
        'rorro',
        'usbc',
        'lynx titan',
        'zulu'
      ]);

      expect(response.body[0].history.map(h => h.value)).toEqual([
        751_000, // 1000 zulrah + 750k hunter
        501_000 // 1000 zulrah + 500k hunter
      ]);

      expect(response.body[1].history.map(h => h.value)).toEqual([
        110_557, // 557 zulrah + 110k hunter
        105_520, // 520 zulrah + 105k hunter
        100_500 // 500 zulrah + 100k hunter
      ]);

      expect(response.body[2].history.map(h => h.value)).toEqual([
        50_060, // 60 zulrah + 50k hunter
        50_000 // unranked zulrah + 50k hunter
      ]);

      expect(response.body[3].history.map(h => h.value)).toEqual([
        5_348_325 // 1646 zulrah + 5.34m hunter
      ]);

      expect(response.body[4].history.length).toBe(0);
    });

    it('should view top 5 snapshots for multiple metrics', async () => {
      /**
       * toblink starts at 100k hunter, 2.4m fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 100_000 },
            { hiscoresMetricName: 'Fishing', value: 2_400_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/toblink`);

      /**
       * tobilical starts at 14.5m hunter, 12.2m fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 14_500_000 },
            { hiscoresMetricName: 'Fishing', value: 12_200_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/tobilical`);

      /**
       * tobicula starts at -1 hunter, -1 fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: -1 },
            { hiscoresMetricName: 'Fishing', value: -1 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/tobicula`);

      /**
       * tobinky starts at -1 hunter, -1 fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: -1 },
            { hiscoresMetricName: 'Fishing', value: -1 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/tobinky`);

      // Fake the current date to be 20 minutes ago
      jest.useFakeTimers().setSystemTime(new Date(Date.now() - 1_200_000));

      const startDate = new Date(Date.now() + 10_000);
      const endDate = new Date(Date.now() + 10_000 + 604_800_000);

      const createResponse = await api.post('/competitions').send({
        title: 'Test',
        metrics: [
          { metric: 'hunter', weight: 1 },
          { metric: 'fishing', weight: 1 }
        ],
        startsAt: startDate,
        endsAt: endDate,
        participants: ['toblink', 'tobilical', 'tobicula', 'tobinky']
      });

      expect(createResponse.status).toBe(201);
      expect(createResponse.body.competition).toMatchObject({
        metric: 'hunter',
        metrics: [
          expect.objectContaining({ metric: 'hunter' }),
          expect.objectContaining({ metric: 'fishing' })
        ]
      });

      // Reset the timers to the current (REAL) time
      jest.useRealTimers();

      /**
       * toblink ends at 900k hunter, 3.1m fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 900_000 },
            { hiscoresMetricName: 'Fishing', value: 3_100_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/toblink`);

      /**
       * tobilical ends at 14.7m hunter, 13.2m fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 14_700_000 },
            { hiscoresMetricName: 'Fishing', value: 13_200_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/tobilical`);

      /**
       * tobicula ends at 50k hunter, -1 fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 50_000 },
            { hiscoresMetricName: 'Fishing', value: -1 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/tobicula`);

      /**
       * tobinky ends at -1 hunter, -1 fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: -1 },
            { hiscoresMetricName: 'Fishing', value: -1 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/tobinky`);

      const totalHistoryResponse = await api.get(
        `/competitions/${createResponse.body.competition.id}/top-history`
      );
      expect(totalHistoryResponse.status).toBe(200);
      expect(totalHistoryResponse.body.length).toBe(4);

      expect(totalHistoryResponse.body[0].player.username).toBe('toblink');
      expect(totalHistoryResponse.body[0].history.length).toBe(2);
      expect(totalHistoryResponse.body[0].history[0].value).toBe(4_000_000);
      expect(totalHistoryResponse.body[0].history[1].value).toBe(2_500_000);

      expect(totalHistoryResponse.body[1].player.username).toBe('tobilical');
      expect(totalHistoryResponse.body[1].history.length).toBe(2);
      expect(totalHistoryResponse.body[1].history[0].value).toBe(27_900_000);
      expect(totalHistoryResponse.body[1].history[1].value).toBe(26_700_000);

      expect(totalHistoryResponse.body[2].player.username).toBe('tobicula');
      expect(totalHistoryResponse.body[2].history.length).toBe(2);
      expect(totalHistoryResponse.body[2].history[0].value).toBe(50_000);
      expect(totalHistoryResponse.body[2].history[1].value).toBe(-1);

      expect(totalHistoryResponse.body[3].player.username).toBe('tobinky');
      expect(totalHistoryResponse.body[3].history.length).toBe(2);
      expect(totalHistoryResponse.body[3].history[0].value).toBe(-1);
      expect(totalHistoryResponse.body[3].history[1].value).toBe(-1);

      const fishingHistoryResponse = await api
        .get(`/competitions/${createResponse.body.competition.id}/top-history`)
        .query({ metric: 'fishing' });

      expect(fishingHistoryResponse.status).toBe(200);
      expect(fishingHistoryResponse.body.length).toBe(4);

      expect(fishingHistoryResponse.body[0].player.username).toBe('tobilical');
      expect(fishingHistoryResponse.body[0].history.length).toBe(2);
      expect(fishingHistoryResponse.body[0].history[0].value).toBe(13_200_000);
      expect(fishingHistoryResponse.body[0].history[1].value).toBe(12_200_000);

      expect(fishingHistoryResponse.body[1].player.username).toBe('toblink');
      expect(fishingHistoryResponse.body[1].history.length).toBe(2);
      expect(fishingHistoryResponse.body[1].history[0].value).toBe(3_100_000);
      expect(fishingHistoryResponse.body[1].history[1].value).toBe(2_400_000);

      expect(fishingHistoryResponse.body[2].player.username).toBe('tobicula');
      expect(fishingHistoryResponse.body[2].history.length).toBe(2);
      expect(fishingHistoryResponse.body[2].history[0].value).toBe(-1);
      expect(fishingHistoryResponse.body[2].history[1].value).toBe(-1);

      expect(fishingHistoryResponse.body[3].player.username).toBe('tobinky');
      expect(fishingHistoryResponse.body[3].history.length).toBe(2);
      expect(fishingHistoryResponse.body[3].history[0].value).toBe(-1);
      expect(fishingHistoryResponse.body[3].history[1].value).toBe(-1);

      await prisma.competition.delete({
        where: { id: createResponse.body.competition.id }
      });
    });
  });

  describe('10 - View CSV Export', () => {
    it('should not view CSV export (competition not found)', async () => {
      const response = await api.get(`/competitions/100000/csv`);

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('COMPETITION_NOT_FOUND');
    });

    it('should not view CSV export (invalid metric)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}/csv`)
        .query({ metric: 'dungeoneering' });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Invalid enum value for 'metric'.");
    });

    it('should not view CSV export (invalid metrics)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}/csv`)
        .query({ metrics: 'dungeoneering' });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch('Invalid enum value');
    });

    it('should not view CSV export (invalid table)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}/csv`)
        .query({ table: 'wrong' });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Invalid enum value for 'table'.");
    });

    it('should not view CSV export (no teamName)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}/csv`)
        .query({ table: 'team' });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('TEAM_NAME_IS_REQUIRED');
    });

    it('should not view CSV export (team/teams table on a classic competition)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}/csv`)
        .query({ table: 'teams' });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('CANNOT_VIEW_TEAM_TABLES_FOR_CLASSIC_COMPETITION');
    });

    it('should view CSV export (participants)', async () => {
      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}/csv`);
      expect(response.status).toBe(200);

      const rows = response.text.split('\n');

      expect(rows.length).toBe(6);

      // Check the table header
      expect(rows[0]).toBe('Rank,Username,Start,End,Gained,Last Updated');

      expect(rows[0].split(',').length).toBe(6);

      // Check the table body
      expect(rows[1]).toMatch('1,usbc,-1,60,60,');
      expect(rows[2]).toMatch('2,rorro,500,557,57,');
      expect(rows[3]).toMatch('3,LYNX TITAN_,1646,1646,0,');
      expect(rows[4]).toMatch('4,Psikoi,1000,1000,0,');
      expect(rows[5]).toMatch('5,__ZULU,-1,-1,0,');
    });

    it('should view CSV export (participants & other metric)', async () => {
      const response = await api.get(`/competitions/${globalData.testCompetitionStarted.id}/csv`).query({
        metric: 'hunter'
      });

      expect(response.status).toBe(200);

      const rows = response.text.split('\n');

      expect(rows.length).toBe(6);

      // Check the table header
      expect(rows[0]).toBe('Rank,Username,Start,End,Gained,Last Updated');

      // Check the table body
      expect(rows[1]).toMatch('1,Psikoi,500000,750000,250000,');
      expect(rows[2]).toMatch('2,rorro,100000,110000,10000,');
      expect(rows[3]).toMatch('3,LYNX TITAN_,5346679,5346679,');
      expect(rows[4]).toMatch('4,usbc,50000,50000,0,');
      expect(rows[5]).toMatch('5,__ZULU,-1,-1,0,');
    });

    it('should view CSV export (participants & metrics param)', async () => {
      const legacyResponse = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}/csv`)
        .query({ metric: 'hunter' });

      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}/csv`)
        .query({ metrics: 'hunter' });

      expect(response.status).toBe(200);

      // "metrics=hunter" selects the same metric list as the legacy "metric=hunter"
      expect(response.text).toBe(legacyResponse.text);
    });

    it('should view CSV export (participants & own metric + extra metric)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStarted.id}/csv`)
        .query('metrics=zulrah&metrics=hunter');

      expect(response.status).toBe(200);

      const rows = response.text.split('\n');

      expect(rows.length).toBe(6);

      // Check the table header
      expect(rows[0]).toBe('Rank,Username,Start,End,Gained,Last Updated');

      // Check the table body, the values should be the "total" of zulrah + hunter
      expect(rows[1]).toMatch('1,Psikoi,501000,751000,250000,');
      expect(rows[2]).toMatch('2,rorro,100500,110557,10057,');
      expect(rows[3]).toMatch('3,usbc,50000,50060,60,');
      expect(rows[4]).toMatch('4,LYNX TITAN_,5348325,5348325,0,');
      expect(rows[5]).toMatch('5,__ZULU,-1,-1,0,');
    });

    it('should view CSV export (participants on team comp)', async () => {
      const response = await api.get(`/competitions/${globalData.testCompetitionStartedTeam.id}/csv`);
      expect(response.status).toBe(200);

      const rows = response.text.split('\n');

      expect(rows.length).toBe(5);

      // Check the table header, ensure it has a "Team" column
      expect(rows[0]).toBe('Rank,Username,Team,Start,End,Gained,Last Updated');

      // Check the table body, ensure it has a "Team" column
      expect(rows[1]).toMatch('1,usbc,Team 2,-1,60,60,');
      expect(rows[2]).toMatch('2,rorro,Team 1,500,557,57,');
      expect(rows[3]).toMatch('3,Psikoi,Team 1,1000,1000,0,');
      expect(rows[4]).toMatch('4,Zezima,Team 2,-1,-1,0,');
    });

    it('should view CSV export (teams)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStartedTeam.id}/csv`)
        .query({ table: 'teams' });

      expect(response.status).toBe(200);

      const rows = response.text.split('\n');

      expect(rows.length).toBe(3);

      // Check the table header
      expect(rows[0]).toBe('Rank,Name,Players,Total Gained,Average Gained,MVP');

      // Check the table body
      expect(rows[1]).toMatch('1,Team 2,2,60,30,usbc');
      expect(rows[2]).toMatch('2,Team 1,2,57,28.5,rorro');
    });

    it('should view CSV export (team)', async () => {
      const response = await api
        .get(`/competitions/${globalData.testCompetitionStartedTeam.id}/csv`)
        .query({ table: 'team', teamName: 'Team 1' });

      expect(response.status).toBe(200);

      const rows = response.text.split('\n');

      expect(rows.length).toBe(3);

      // Check the table header
      expect(rows[0]).toBe('Rank,Username,Start,End,Gained,Last Updated');

      // Check the table body
      expect(rows[1]).toMatch('1,rorro,500,557,57,');
      expect(rows[2]).toMatch('2,Psikoi,1000,1000,0,');
    });
  });

  describe('11 - List Player Competitions', () => {
    it('should not list player competitions (player not found)', async () => {
      const usernameResponse = await api.get(`/players/raaandooom/competitions`);

      expect(usernameResponse.status).toBe(404);
      expect(usernameResponse.body.code).toBe('PLAYER_NOT_FOUND');
    });

    it('should list player competitions', async () => {
      const response = await api.get(`/players/psikoi/competitions`);

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(5);

      // Hashes shouldn't be exposed to the API consumer
      expect(response.body.filter(p => !!p.competition.verificationHash).length).toBe(0);

      expect(response.body[0]).toMatchObject({
        teamName: 'Contributors',
        competitionId: globalData.testCompetitionEnding.id,
        competition: {
          id: globalData.testCompetitionEnding.id,
          metric: 'soul_wars_zeal',
          participantCount: 11
        }
      });

      expect(response.body[1]).toMatchObject({
        teamName: '_Warriors',
        competitionId: globalData.testCompetitionWithGroup.id,
        competition: {
          id: globalData.testCompetitionWithGroup.id,
          metric: 'fishing',
          participantCount: 4
        }
      });

      expect(response.body[2]).toMatchObject({
        teamName: null,
        competitionId: globalData.testCompetitionStarted.id,
        competition: {
          id: globalData.testCompetitionStarted.id,
          metric: 'zulrah',
          participantCount: 5
        }
      });

      expect(response.body[3]).toMatchObject({
        teamName: 'Team 1',
        competitionId: globalData.testCompetitionStartedTeam.id,
        competition: {
          id: globalData.testCompetitionStartedTeam.id,
          metric: 'zulrah',
          participantCount: 4
        }
      });

      expect(response.body[4]).toMatchObject({
        teamName: null,
        competitionId: globalData.testCompetitionEnded.id,
        competition: {
          id: globalData.testCompetitionEnded.id,
          metric: 'overall',
          groupId: globalData.testGroup.id,
          group: {
            id: globalData.testGroup.id,
            memberCount: 2
          },
          participantCount: 2
        }
      });
    });

    it('should list player competitions (w/ ongoing status filter)', async () => {
      const response = await api.get(`/players/psikoi/competitions`).query({ status: 'ongoing' });

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(4);

      // Hashes shouldn't be exposed to the API consumer
      expect(response.body.filter(p => !!p.competition.verificationHash).length).toBe(0);

      expect(response.body[0]).toMatchObject({
        teamName: 'Contributors',
        competitionId: globalData.testCompetitionEnding.id,
        competition: {
          id: globalData.testCompetitionEnding.id,
          metric: 'soul_wars_zeal',
          participantCount: 11
        }
      });

      expect(response.body[1]).toMatchObject({
        teamName: '_Warriors',
        competitionId: globalData.testCompetitionWithGroup.id,
        competition: {
          id: globalData.testCompetitionWithGroup.id,
          metric: 'fishing',
          participantCount: 4
        }
      });

      expect(response.body[2]).toMatchObject({
        teamName: null,
        competitionId: globalData.testCompetitionStarted.id,
        competition: {
          id: globalData.testCompetitionStarted.id,
          metric: 'zulrah',
          participantCount: 5
        }
      });

      expect(response.body[3]).toMatchObject({
        teamName: 'Team 1',
        competitionId: globalData.testCompetitionStartedTeam.id,
        competition: {
          id: globalData.testCompetitionStartedTeam.id,
          metric: 'zulrah',
          participantCount: 4
        }
      });
    });

    it('should list player competitions (w/ finished status filter)', async () => {
      const response = await api.get(`/players/psikoi/competitions`).query({ status: 'finished' });

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(1);

      // Hashes shouldn't be exposed to the API consumer
      expect(response.body.filter(p => !!p.competition.verificationHash).length).toBe(0);

      expect(response.body[0]).toMatchObject({
        teamName: null,
        competitionId: globalData.testCompetitionEnded.id,
        competition: {
          id: globalData.testCompetitionEnded.id,
          metric: 'overall',
          groupId: globalData.testGroup.id,
          group: {
            id: globalData.testGroup.id,
            memberCount: 2
          },
          participantCount: 2
        }
      });
    });

    it('should list player competitions (w/ upcoming status filter)', async () => {
      const createGroupResponse = await api.post('/groups').send({
        name: 'Soon hidden group!',
        members: [{ username: 'Psikoi' }]
      });
      expect(createGroupResponse.status).toBe(201);

      const createCompetitionResponse = await api.post('/competitions').send({
        title: 'Idk',
        metric: 'agility',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 1_200_000 + 604_800_000),
        groupId: createGroupResponse.body.group.id,
        groupVerificationCode: createGroupResponse.body.verificationCode
      });
      expect(createCompetitionResponse.status).toBe(201);

      const firstResponse = await api.get(`/players/psikoi/competitions`).query({
        status: 'upcoming'
      });

      expect(firstResponse.status).toBe(200);
      expect(firstResponse.body.length).toBe(1);

      await prisma.group.update({
        where: {
          id: createGroupResponse.body.group.id
        },
        data: {
          visible: false
        }
      });

      // The hidden group's competition should no longer be listed
      const secondResponse = await api.get(`/players/psikoi/competitions`).query({
        status: 'upcoming'
      });

      expect(secondResponse.status).toBe(200);
      expect(secondResponse.body.length).toBe(0);
    });
  });

  describe('12 - List Player Competition Standings', () => {
    it('should not list player competition standings (player not found)', async () => {
      const usernameResponse = await api
        .get(`/players/raaandooom/competitions/standings`)
        .query({ status: 'ongoing' });

      expect(usernameResponse.status).toBe(404);
      expect(usernameResponse.body.code).toBe('PLAYER_NOT_FOUND');
    });

    it('should not list player competition standings (undefined competition status)', async () => {
      const response = await api.get(`/players/psikoi/competitions/standings`);

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Parameter 'status' is undefined.");
    });

    it('should not list player competition standings (invalid competition status)', async () => {
      const response = await api.get(`/players/psikoi/competitions/standings`).query({ status: 'something' });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Invalid enum value for 'status'");
    });

    it('should not list player competition standings (upcoming competition status)', async () => {
      const response = await api.get(`/players/psikoi/competitions/standings`).query({ status: 'upcoming' });

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch("Invalid enum value for 'status'");
    });

    it('should list player competitions standings (ongoing competitions)', async () => {
      const response = await api.get(`/players/psikoi/competitions/standings`).query({ status: 'ongoing' });

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(4);

      // Hashes shouldn't be exposed to the API consumer
      expect(response.body.filter(p => !!p.competition.verificationHash).length).toBe(0);

      expect(response.body[0]).toMatchObject({
        teamName: 'Contributors',
        competitionId: globalData.testCompetitionEnding.id,
        competition: {
          id: globalData.testCompetitionEnding.id,
          participantCount: 11
        },
        rank: 1,
        progress: { end: -1, gained: 0, start: -1 }
      });

      expect(response.body[1]).toMatchObject({
        teamName: '_Warriors',
        competitionId: globalData.testCompetitionWithGroup.id,
        competition: {
          id: globalData.testCompetitionWithGroup.id,
          participantCount: 4
        },
        rank: 1,
        progress: { end: 6350129, gained: 0, start: 6350129 }
      });

      expect(response.body[2]).toMatchObject({
        teamName: null,
        competitionId: globalData.testCompetitionStarted.id,
        competition: {
          id: globalData.testCompetitionStarted.id,
          participantCount: 5
        },
        rank: 4,
        progress: { end: 1000, gained: 0, start: 1000 }
      });

      expect(response.body[3]).toMatchObject({
        teamName: 'Team 1',
        competitionId: globalData.testCompetitionStartedTeam.id,
        competition: {
          id: globalData.testCompetitionStartedTeam.id,
          participantCount: 4
        },
        rank: 3,
        progress: { end: 1000, gained: 0, start: 1000 }
      });
    });

    it('should list player competitions standings (finished competitions)', async () => {
      const createGroupResponse = await api.post('/groups').send({
        name: 'Soon hidden group!!!!!',
        members: [{ username: 'Psikoi' }]
      });
      expect(createGroupResponse.status).toBe(201);

      const createCompetitionResponse = await api.post('/competitions').send({
        title: 'Idk',
        metric: 'agility',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 1_200_000 + 604_800_000),
        groupId: createGroupResponse.body.group.id,
        groupVerificationCode: createGroupResponse.body.verificationCode
      });
      expect(createCompetitionResponse.status).toBe(201);

      // Force the competition to be finished
      await prisma.competition.update({
        where: {
          id: createCompetitionResponse.body.competition.id
        },
        data: {
          startsAt: new Date(Date.now() - 604_800_000),
          endsAt: new Date(Date.now() - 1_200_000)
        }
      });

      const firstResponse = await api.get(`/players/psikoi/competitions/standings`).query({
        status: 'finished'
      });

      expect(firstResponse.status).toBe(200);
      expect(firstResponse.body.length).toBe(2);

      await prisma.group.update({
        where: {
          id: createGroupResponse.body.group.id
        },
        data: {
          visible: false
        }
      });

      const secondResponse = await api.get(`/players/psikoi/competitions/standings`).query({
        status: 'finished'
      });

      expect(secondResponse.status).toBe(200);

      // The hidden group's competition should no longer be listed
      expect(secondResponse.body.length).toBe(1);

      // Hashes shouldn't be exposed to the API consumer
      expect(secondResponse.body.filter(p => !!p.competition.verificationHash).length).toBe(0);

      expect(secondResponse.body[0]).toMatchObject({
        teamName: null,
        competitionId: globalData.testCompetitionEnded.id,
        competition: {
          id: globalData.testCompetitionEnded.id,
          groupId: globalData.testGroup.id,
          group: {
            id: globalData.testGroup.id,
            memberCount: 2
          },
          participantCount: 2
        },
        rank: 1,
        progress: { end: -1, gained: 0, start: -1 }
      });
    });

    it('should list player competition standings (multiple metrics)', async () => {
      /**
       * morticia starts at 100k hunter, 2.4m fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 100_000 },
            { hiscoresMetricName: 'Fishing', value: 2_400_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/morticia`);

      /**
       * gomez starts at 14.5m hunter, 12.2m fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 14_500_000 },
            { hiscoresMetricName: 'Fishing', value: 12_200_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/gomez`);

      /**
       * thing starts at -1 hunter, -1 fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: -1 },
            { hiscoresMetricName: 'Fishing', value: -1 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/thing`);

      /**
       * fester starts at -1 hunter, -1 fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: -1 },
            { hiscoresMetricName: 'Fishing', value: -1 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/fester`);

      // Fake the current date to be 20 minutes ago
      jest.useFakeTimers().setSystemTime(new Date(Date.now() - 1_200_000));

      const startDate = new Date(Date.now() + 10_000);
      const endDate = new Date(Date.now() + 10_000 + 604_800_000);

      const createResponse = await api.post('/competitions').send({
        title: 'Test',
        metrics: [
          { metric: 'hunter', weight: 1 },
          { metric: 'fishing', weight: 1 }
        ],
        startsAt: startDate,
        endsAt: endDate,
        participants: ['morticia', 'gomez', 'thing', 'fester']
      });

      expect(createResponse.status).toBe(201);
      expect(createResponse.body.competition).toMatchObject({
        metric: 'hunter',
        metrics: [
          expect.objectContaining({ metric: 'hunter' }),
          expect.objectContaining({ metric: 'fishing' })
        ]
      });

      // Reset the timers to the current (REAL) time
      jest.useRealTimers();

      /**
       * morticia ends at 900k hunter, 3.1m fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 900_000 },
            { hiscoresMetricName: 'Fishing', value: 3_100_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/morticia`);

      /**
       * gomez ends at 14.7m hunter, 13.2m fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 14_700_000 },
            { hiscoresMetricName: 'Fishing', value: 13_200_000 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/gomez`);

      /**
       * thing ends at 50k hunter, -1 fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: 50_000 },
            { hiscoresMetricName: 'Fishing', value: -1 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/thing`);

      /**
       * fester ends at -1 hunter, -1 fishing
       */
      registerHiscoresMock(axiosMock, {
        [PlayerType.REGULAR]: {
          statusCode: 200,
          rawData: modifyRawHiscoresData(globalData.hiscoresRawData, [
            { hiscoresMetricName: 'Hunter', value: -1 },
            { hiscoresMetricName: 'Fishing', value: -1 }
          ])
        },
        [PlayerType.IRONMAN]: { statusCode: 404 }
      });
      await api.post(`/players/fester`);

      const morticiaStandingsResponse = await api
        .get(`/players/morticia/competitions/standings`)
        .query({ status: 'ongoing' });

      expect(morticiaStandingsResponse.status).toBe(200);
      expect(morticiaStandingsResponse.body).toMatchObject([
        {
          levels: {
            start: 130,
            end: 156,
            gained: 26
          },
          progress: {
            start: 2_500_000,
            end: 4_000_000,
            gained: 1_500_000
          },
          rank: 1
        }
      ]);

      const gomezStandingsResponse = await api
        .get(`/players/gomez/competitions/standings`)
        .query({ status: 'ongoing' });

      expect(gomezStandingsResponse.status).toBe(200);
      expect(gomezStandingsResponse.body).toMatchObject([
        {
          levels: {
            start: 197,
            end: 198,
            gained: 1
          },
          progress: {
            start: 26_700_000,
            end: 27_900_000,
            gained: 1_200_000
          },
          rank: 2
        }
      ]);

      const thingStandingsResponse = await api
        .get(`/players/thing/competitions/standings`)
        .query({ status: 'ongoing' });

      expect(thingStandingsResponse.status).toBe(200);
      expect(thingStandingsResponse.body).toMatchObject([
        {
          levels: {
            start: 2,
            end: 43,
            gained: 41
          },
          progress: {
            start: -1,
            end: 50_000,
            gained: 50_000
          },
          rank: 3
        }
      ]);

      const festerStandingsResponse = await api
        .get(`/players/fester/competitions/standings`)
        .query({ status: 'ongoing' });

      expect(festerStandingsResponse.status).toBe(200);
      expect(festerStandingsResponse.body).toMatchObject([
        {
          levels: {
            start: 2,
            end: 2,
            gained: 0
          },
          progress: {
            start: -1,
            end: -1,
            gained: 0
          },
          rank: 4
        }
      ]);

      await prisma.competition.delete({
        where: { id: createResponse.body.competition.id }
      });
    });
  });

  describe('13 - List Group Competitions', () => {
    it('should not list group competitions (group not found)', async () => {
      const usernameResponse = await api.get(`/groups/1000000/competitions`);

      expect(usernameResponse.status).toBe(404);
      expect(usernameResponse.body.code).toBe('GROUP_NOT_FOUND');
    });

    it('should list group competitions', async () => {
      // Add a second competition to this group
      const createSecondCompetitionResponse = await api.post('/competitions').send({
        title: 'Test Group Competition',
        metric: 'agility',
        startsAt: new Date(Date.now() + 1_200_000 + 1000), // 1 second later
        endsAt: new Date(Date.now() + 1_200_000 + 604_800_000),
        groupId: globalData.testGroup.id,
        groupVerificationCode: globalData.testGroup.verificationCode
      });

      expect(createSecondCompetitionResponse.status).toBe(201);

      // Add a second competition to this group
      const createThirdCompetitionResponse = await api.post('/competitions').send({
        title: 'Test Group Competition (again)',
        metric: 'mimic',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 1_200_000 + 604_800_000 + 1000),
        groupId: globalData.testGroup.id,
        groupVerificationCode: globalData.testGroup.verificationCode
      });

      expect(createThirdCompetitionResponse.status).toBe(201);

      const response = await api.get(`/groups/${globalData.testGroup.id}/competitions`);

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(4);

      // Hashes shouldn't be exposed to the API consumer
      expect(response.body.filter(c => !!c.verificationHash).length).toBe(0);

      expect(response.body[0]).toMatchObject({
        id: globalData.testCompetitionWithGroup.id,
        participantCount: 4 // these 4 participants were explicitly added to the competition
      });

      expect(response.body[1]).toMatchObject({
        id: createThirdCompetitionResponse.body.competition.id,
        participantCount: 2 // inherits all members of the group as participants
      });

      expect(response.body[2]).toMatchObject({
        id: createSecondCompetitionResponse.body.competition.id,
        participantCount: 2 // inherits all members of the group as participants
      });
    });
  });

  describe('14 - Update All', () => {
    it('should not update all (invalid verification code)', async () => {
      const response = await api.post(`/competitions/123456789/update-all`);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'MISSING_VERIFICATION_CODE' });
    });

    it('should not update all (competition not found)', async () => {
      const response = await api.post(`/competitions/123456789/update-all`).send({
        verificationCode: 'xxx-xxx-xxx'
      });

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'COMPETITION_NOT_FOUND' });
    });

    it('should not update all (incorrect verification code)', async () => {
      const response = await api
        .post(`/competitions/${globalData.testCompetitionStarted.id}/update-all`)
        .send({ verificationCode: 'xxx-xxx-xxx' });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'INCORRECT_VERIFICATION_CODE' });
    });

    it('should not update all (no outdated participants)', async () => {
      // Force this player's last update timestamp to be recent
      await prisma.player.update({
        where: { username: 'zezima' },
        data: { updatedAt: new Date() }
      });

      const response = await api
        .post(`/competitions/${globalData.testCompetitionOngoing.id}/update-all`)
        .send({
          verificationCode: globalData.testCompetitionOngoing.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('NO_OUTDATED_PARTICIPANTS');
      expect(response.body.data).toMatchObject({ cooldownDuration: 24 });
    });

    it('should not update all (no outdated participants, near start)', async () => {
      // Force this player's last update timestamp to be recent
      await prisma.player.update({
        where: { username: 'zulu' },
        data: { updatedAt: new Date() }
      });

      const response = await api
        .post(`/competitions/${globalData.testCompetitionStarted.id}/update-all`)
        .send({
          verificationCode: globalData.testCompetitionStarted.verificationCode
        });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('NO_OUTDATED_PARTICIPANTS');
      expect(response.body.data).toMatchObject({ cooldownDuration: 1 });
    });

    it('should not update all (competition has ended)', async () => {
      const response = await api.post(`/competitions/${globalData.testCompetitionEnded.id}/update-all`).send({
        verificationCode: globalData.testGroup.verificationCode
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('COMPETITION_ENDED');
    });

    it('should update all', async () => {
      const tenHourOldDate = new Date(Date.now() - 1000 - 10 * 60 * 60 * 1000);
      const dayOldDate = new Date(Date.now() - 1000 - 24 * 60 * 60 * 1000);

      // Force this player's last update timestamp to be a day ago
      await prisma.player.update({
        where: { username: 'zezima' },
        data: { updatedAt: dayOldDate }
      });

      // Force this player's last update timestamp to be 10h ago
      await prisma.player.update({
        where: { username: 'usbc' },
        data: { updatedAt: tenHourOldDate }
      });

      const response = await api
        .post(`/competitions/${globalData.testCompetitionOngoing.id}/update-all`)
        .send({ verificationCode: globalData.testCompetitionOngoing.verificationCode });

      expect(response.status).toBe(200);

      // This competition has been ongoing for 2 days, and is ending in 5 days, so players
      // are only considered outdated after 24h. USBC was updated 10h ago, so they won't count.
      expect(response.body.message).toMatch('1 outdated (updated > 24h ago) players are being updated.');
    });

    it('should update all (near start)', async () => {
      const tenHourOldDate = new Date(Date.now() - 1000 - 10 * 60 * 60 * 1000);
      const dayOldDate = new Date(Date.now() - 1000 - 24 * 60 * 60 * 1000);

      // Force this player's last update timestamp to be a day ago
      await prisma.player.update({
        where: { username: 'psikoi' },
        data: { updatedAt: dayOldDate }
      });

      // Force this player's last update timestamp to be 10h ago
      await prisma.player.update({
        where: { username: 'usbc' },
        data: { updatedAt: tenHourOldDate }
      });

      const response = await api
        .post(`/competitions/${globalData.testCompetitionStarted.id}/update-all`)
        .send({ verificationCode: globalData.testCompetitionStarted.verificationCode });

      expect(response.status).toBe(200);

      // This competition has started recently (20mins ago), so players
      // are considered outdated after 1h. USBC was updated 10h ago, so they will count as outdated.
      expect(response.body.message).toMatch('2 outdated (updated > 1h ago) players are being updated.');

      // Fake the current date to be 12h from now
      jest.useFakeTimers().setSystemTime(new Date(Date.now() + 3_600_000 * 12));

      const secondResponse = await api
        .post(`/competitions/${globalData.testCompetitionStarted.id}/update-all`)
        .send({ verificationCode: globalData.testCompetitionStarted.verificationCode });

      expect(secondResponse.status).toBe(200);

      // This competition has started 12h 20mins ago, and it's no longer "recently started",
      // so players are considered outdated after 24h. USBC was updated 10h ago, so they won't be considered outdated
      expect(secondResponse.body.message).toMatch(
        '1 outdated (updated > 24h ago) players are being updated.'
      );

      // Reset the timers to the current (REAL) time
      jest.useRealTimers();
    });

    it('should update all (near end)', async () => {
      const tenHourOldDate = new Date(Date.now() - 1000 - 10 * 60 * 60 * 1000);
      const dayOldDate = new Date(Date.now() - 1000 - 24 * 60 * 60 * 1000);

      // Force this player's last update timestamp to be a day ago
      await prisma.player.update({
        where: { username: 'psikoi' },
        data: { updatedAt: dayOldDate }
      });

      // Force this player's last update timestamp to be 10h ago
      await prisma.player.update({
        where: { username: 'usbc' },
        data: { updatedAt: tenHourOldDate }
      });

      // Force this player's last update timestamp to be now
      await prisma.player.update({
        where: { username: 'toph' },
        data: { updatedAt: new Date() }
      });

      const response = await api
        .post(`/competitions/${globalData.testCompetitionEnding.id}/update-all`)
        .send({ verificationCode: globalData.testCompetitionEnding.verificationCode });

      expect(response.status).toBe(200);

      // This competition has started 2 days ago and ends soon (in 20mins), so players
      // are considered outdated after 1h. USBC was updated 10h ago, so they will count as outdated.
      // One play (toph) has been updated just now, so they shouldn't be included, every other player (9), should.
      expect(response.body.message).toMatch('9 outdated (updated > 1h ago) players are being updated.');
    });
  });

  describe('15 - Reset Verification Code', () => {
    it('should not reset code (invalid admin password)', async () => {
      const response = await api.put(`/competitions/100000/reset-code`);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'MISSING_ADMIN_PASSWORD' });
    });

    it('should not reset code (incorrect admin password)', async () => {
      const response = await api.put(`/competitions/100000/reset-code`).send({
        adminPassword: 'abcdef'
      });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'INCORRECT_ADMIN_PASSWORD' });
    });

    it('should not reset code (competition not found)', async () => {
      const response = await api.put(`/competitions/100000/reset-code`).send({
        adminPassword: process.env.SHARED_ADMIN_PASSWORD
      });

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('COMPETITION_NOT_FOUND');
    });

    it('should not reset code (group competition)', async () => {
      const response = await api
        .put(`/competitions/${globalData.testCompetitionWithGroup.id}/reset-code`)
        .send({
          adminPassword: process.env.SHARED_ADMIN_PASSWORD
        });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('CANNOT_RESET_GROUP_COMPETITION_CODE');
    });

    it('should reset code', async () => {
      const response = await api
        .put(`/competitions/${globalData.testCompetitionOngoing.id}/reset-code`)
        .send({ adminPassword: process.env.SHARED_ADMIN_PASSWORD });

      expect(response.status).toBe(200);
      expect(response.body.newCode).toBeDefined();

      // try to edit the competition with the old code
      const failEditAttempt = await api.put(`/competitions/${globalData.testCompetitionOngoing.id}`).send({
        title: 'wow',
        verificationCode: globalData.testCompetitionOngoing.verificationCode
      });

      expect(failEditAttempt.status).toBe(403);
      expect(failEditAttempt.body).toMatchObject({ code: 'INCORRECT_VERIFICATION_CODE' });

      // try to edit the competition with the new code
      const editAttempt = await api.put(`/competitions/${globalData.testCompetitionOngoing.id}`).send({
        title: 'worked',
        verificationCode: response.body.newCode
      });

      expect(editAttempt.status).toBe(200);
      expect(editAttempt.body.title).toBe('worked');

      globalData.testCompetitionOngoing.verificationCode = response.body.newCode;
    });
  });

  describe('16 - Delete', () => {
    it('should not delete (competition not found)', async () => {
      const response = await api.delete(`/competitions/123456789`).send({
        verificationCode: 'xxx-xxx-xxx'
      });

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'COMPETITION_NOT_FOUND' });
    });

    it('should not delete (group not found with admin perms)', async () => {
      const response = await api.delete(`/competitions/123456789`).send({
        adminPassword: process.env.SHARED_ADMIN_PASSWORD
      });

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('COMPETITION_NOT_FOUND');
    });

    it('should not delete (invalid verification code)', async () => {
      const response = await api.delete(`/competitions/123456789`);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'MISSING_VERIFICATION_CODE' });
    });

    it('should not delete (incorrect verification code)', async () => {
      const response = await api.delete(`/competitions/${globalData.testCompetitionOngoing.id}`).send({
        verificationCode: 'xxx-xxx-xxx'
      });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'INCORRECT_VERIFICATION_CODE' });
    });

    it('should not delete, incorrect admin override (invalid verification code)', async () => {
      const response = await api.delete(`/competitions/${globalData.testCompetitionOngoing.id}`).send({
        adminPassword: 'xxx-xxx-xxx'
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'MISSING_VERIFICATION_CODE' });
    });

    it('should not delete, incorrect admin override (incorrect verification code)', async () => {
      const response = await api.delete(`/competitions/${globalData.testCompetitionOngoing.id}`).send({
        adminPassword: 'xxx-xxx-xxx',
        verificationCode: 'xxx-xxx-xxx'
      });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'INCORRECT_VERIFICATION_CODE' });
    });

    it('should delete', async () => {
      const response = await api.delete(`/competitions/${globalData.testCompetitionOngoing.id}`).send({
        verificationCode: globalData.testCompetitionOngoing.verificationCode
      });

      expect(response.status).toBe(200);
      expect(response.body.message).toMatch('Successfully deleted competition');

      const fetchConfirmResponse = await api.get(`/competitions/${globalData.testCompetitionOngoing.id}`);
      expect(fetchConfirmResponse.status).toBe(404);
      expect(fetchConfirmResponse.body.code).toBe('COMPETITION_NOT_FOUND');
    });

    it('should delete (with group code)', async () => {
      const response = await api.delete(`/competitions/${globalData.testCompetitionWithGroup.id}`).send({
        verificationCode: globalData.testGroup.verificationCode
      });

      expect(response.status).toBe(200);
      expect(response.body.message).toMatch('Successfully deleted competition');

      const fetchConfirmResponse = await api.get(`/competitions/${globalData.testCompetitionWithGroup.id}`);

      expect(fetchConfirmResponse.status).toBe(404);
      expect(fetchConfirmResponse.body.code).toBe('COMPETITION_NOT_FOUND');
    });

    it('should delete (admin override)', async () => {
      const createResponse = await api.post('/competitions').send({
        title: 'Delete soon',
        metric: 'smithing',
        startsAt: new Date(Date.now() + 1000 * 60 * 60 * 24),
        endsAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7),
        participants: ['harry']
      });
      expect(createResponse.status).toBe(201);

      const before = await api.get(`/competitions/${createResponse.body.competition.id}`);
      expect(before.status).toBe(200);

      const deleteResponse = await api.delete(`/competitions/${createResponse.body.competition.id}`).send({
        adminPassword: process.env.SHARED_ADMIN_PASSWORD
      });

      expect(deleteResponse.status).toBe(200);
      expect(deleteResponse.body).toMatchObject({ message: 'Successfully deleted competition: Delete soon' });

      const after = await api.get(`/competitions/${createResponse.body.competition.id}`);
      expect(after.status).toBe(404);
    });
  });

  describe('17 - Group Event Side Effects', () => {
    it('should remove from group competitions', async () => {
      const createGroupResponse = await api.post('/groups').send({
        name: 'Test 123',
        members: [{ username: 'psikoi' }, { username: 'boom' }, { username: 'sethmare' }]
      });

      expect(createGroupResponse.status).toBe(201);

      const createClassicCompResponse = await api.post('/competitions').send({
        title: 'Thieving SOTW',
        metric: 'thieving',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 1_200_000 + 604_800_000),
        groupId: createGroupResponse.body.group.id,
        groupVerificationCode: createGroupResponse.body.verificationCode
      });

      expect(createClassicCompResponse.status).toBe(201);

      const createTeamCompResponse = await api.post('/competitions').send({
        title: 'Zulrah BOTW',
        metric: 'zulrah',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 1_200_000 + 604_800_000),
        teams: [
          { name: 'Warriors', participants: ['psikoi', 'hydrox6'] },
          { name: 'Soldiers', participants: ['alexsuperfly', 'boom'] }
        ],
        groupId: createGroupResponse.body.group.id,
        groupVerificationCode: createGroupResponse.body.verificationCode
      });

      expect(createTeamCompResponse.status).toBe(201);

      // Wait a bit to let the group events run
      await sleep(100);

      const classicCompDetailsA = await api.get(
        `/competitions/${createClassicCompResponse.body.competition.id}`
      );

      expect(classicCompDetailsA.status).toBe(200);
      expect(classicCompDetailsA.body.participations.length).toBe(3);

      const classicCompParticipantsA = classicCompDetailsA.body.participations.map(p => p.player.username);
      expect(classicCompParticipantsA).toContain('psikoi');
      expect(classicCompParticipantsA).toContain('boom');
      expect(classicCompParticipantsA).toContain('sethmare');

      const teamCompDetailsA = await api.get(`/competitions/${createTeamCompResponse.body.competition.id}`);
      expect(teamCompDetailsA.status).toBe(200);
      expect(teamCompDetailsA.body.participations.length).toBe(4);

      const teamCompParticipantsA = teamCompDetailsA.body.participations.map(p => p.player.username);
      expect(teamCompParticipantsA).toContain('psikoi');
      expect(teamCompParticipantsA).toContain('boom');
      expect(teamCompParticipantsA).toContain('hydrox6');
      expect(teamCompParticipantsA).toContain('alexsuperfly');

      // Delete these two players from the group
      const removeMembersResponse = await api
        .delete(`/groups/${createGroupResponse.body.group.id}/members`)
        .send({
          members: ['psikoi', 'boom'],
          verificationCode: createGroupResponse.body.verificationCode
        });

      expect(removeMembersResponse.status).toBe(200);
      expect(removeMembersResponse.body.count).toBe(2);

      // Wait a bit to let the group events run
      await sleep(100);

      const classicCompDetailsB = await api.get(
        `/competitions/${createClassicCompResponse.body.competition.id}`
      );

      expect(classicCompDetailsB.status).toBe(200);
      expect(classicCompDetailsB.body.participations.length).toBe(1); // previously 3

      const classicCompParticipantsB = classicCompDetailsB.body.participations.map(p => p.player.username);
      expect(classicCompParticipantsB).toContain('sethmare');

      const teamCompDetailsB = await api.get(`/competitions/${createTeamCompResponse.body.competition.id}`);

      expect(teamCompDetailsB.status).toBe(200);
      expect(teamCompDetailsB.body.participations.length).toBe(2); // previously 4

      const teamCompParticipantsB = teamCompDetailsB.body.participations.map(p => p.player.username);
      expect(teamCompParticipantsB).toContain('hydrox6');
      expect(teamCompParticipantsB).toContain('alexsuperfly');
    });

    it('should add to group competitions', async () => {
      const createGroupResponse = await api.post('/groups').send({
        name: 'Test 456',
        members: [{ username: 'psikoi' }, { username: 'boom' }, { username: 'sethmare' }]
      });

      expect(createGroupResponse.status).toBe(201);

      const createClassicCompResponse = await api.post('/competitions').send({
        title: 'Thieving SOTW',
        metric: 'thieving',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 1_200_000 + 604_800_000),
        groupId: createGroupResponse.body.group.id,
        groupVerificationCode: createGroupResponse.body.verificationCode
      });

      expect(createClassicCompResponse.status).toBe(201);

      const createTeamCompResponse = await api.post('/competitions').send({
        title: 'Zulrah BOTW',
        metric: 'zulrah',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 1_200_000 + 604_800_000),
        teams: [
          { name: 'Warriors', participants: ['psikoi', 'hydrox6'] },
          { name: 'Soldiers', participants: ['alexsuperfly', 'boom'] }
        ],
        groupId: createGroupResponse.body.group.id,
        groupVerificationCode: createGroupResponse.body.verificationCode
      });

      expect(createTeamCompResponse.status).toBe(201);

      // Wait a bit to let the group events run
      await sleep(100);

      const classicCompDetailsA = await api.get(
        `/competitions/${createClassicCompResponse.body.competition.id}`
      );

      expect(classicCompDetailsA.status).toBe(200);
      expect(classicCompDetailsA.body.participations.length).toBe(3);

      const classicCompParticipantsA = classicCompDetailsA.body.participations.map(p => p.player.username);
      expect(classicCompParticipantsA).toContain('psikoi');
      expect(classicCompParticipantsA).toContain('boom');
      expect(classicCompParticipantsA).toContain('sethmare');

      const teamCompDetailsA = await api.get(`/competitions/${createTeamCompResponse.body.competition.id}`);

      expect(teamCompDetailsA.status).toBe(200);
      expect(teamCompDetailsA.body.participations.length).toBe(4);

      const teamCompParticipantsA = teamCompDetailsA.body.participations.map(p => p.player.username);
      expect(teamCompParticipantsA).toContain('psikoi');
      expect(teamCompParticipantsA).toContain('boom');
      expect(teamCompParticipantsA).toContain('hydrox6');
      expect(teamCompParticipantsA).toContain('alexsuperfly');

      // Add these two players to the group
      const addMembersResponse = await api.post(`/groups/${createGroupResponse.body.group.id}/members`).send({
        members: [
          { username: 'usbc', role: 'archer' },
          { username: 'jakesterwars', role: 'ruby' }
        ],
        verificationCode: createGroupResponse.body.verificationCode
      });

      expect(addMembersResponse.status).toBe(200);
      expect(addMembersResponse.body.count).toBe(2);

      // Wait a bit to let the group events run
      await sleep(100);

      const classicCompDetailsB = await api.get(
        `/competitions/${createClassicCompResponse.body.competition.id}`
      );

      expect(classicCompDetailsB.status).toBe(200);
      expect(classicCompDetailsB.body.participations.length).toBe(5); // previously 3

      const classicCompParticipantsB = classicCompDetailsB.body.participations.map(p => p.player.username);
      expect(classicCompParticipantsB).toContain('usbc');
      expect(classicCompParticipantsB).toContain('jakesterwars');

      const teamCompDetailsB = await api.get(`/competitions/${createTeamCompResponse.body.competition.id}`);

      expect(teamCompDetailsB.status).toBe(200);
      expect(teamCompDetailsB.body.participations.length).toBe(4); // previously 4 (no change)

      // player shouldn't be auto-added to team comps
      const teamCompParticipantsB = teamCompDetailsB.body.participations.map(p => p.player.username);
      expect(teamCompParticipantsB).not.toContain('usbc');
      expect(teamCompParticipantsB).not.toContain('jakesterwars');
    });

    it('should delete when the group is deleted', async () => {
      const createGroupResponse = await api.post('/groups').send({
        name: 'Test 987',
        members: [{ username: 'psikoi' }, { username: 'boom' }, { username: 'sethmare' }]
      });

      expect(createGroupResponse.status).toBe(201);

      const createClassicCompResponse = await api.post('/competitions').send({
        title: 'Thieving SOTW',
        metric: 'thieving',
        startsAt: new Date(Date.now() + 1_200_000),
        endsAt: new Date(Date.now() + 1_200_000 + 604_800_000),
        groupId: createGroupResponse.body.group.id,
        groupVerificationCode: createGroupResponse.body.verificationCode
      });

      expect(createClassicCompResponse.status).toBe(201);

      // Delete the group
      const response = await api.delete(`/groups/${createGroupResponse.body.group.id}`).send({
        verificationCode: createGroupResponse.body.verificationCode
      });

      expect(response.status).toBe(200);
      expect(response.body.message).toMatch('Successfully deleted group:');

      // Confirm the group was successfully deleted
      const fetchGroupConfirmResponse = await api.get(`/groups/${createGroupResponse.body.group.id}`);
      expect(fetchGroupConfirmResponse.status).toBe(404);
      expect(fetchGroupConfirmResponse.body.code).toBe('GROUP_NOT_FOUND');

      // Confirm the competition was deleted as a side effect
      const fetchCompetitionConfirmResponse = await api.get(
        `/competitions/${createClassicCompResponse.body.competition.id}`
      );

      expect(fetchCompetitionConfirmResponse.status).toBe(404);
      expect(fetchCompetitionConfirmResponse.body.code).toBe('COMPETITION_NOT_FOUND');
    });
  });

  describe('18 - Visibility', () => {
    it('should not change competition visibility (invalid admin password)', async () => {
      const response = await api.put(`/competitions/100000/visibility`).send({});

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'MISSING_ADMIN_PASSWORD' });
    });

    it('should not change competition visibility (incorrect admin password)', async () => {
      const response = await api.put(`/competitions/100000/visibility`).send({
        adminPassword: 'abcdef'
      });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'INCORRECT_ADMIN_PASSWORD' });
    });

    it('should not change competition visibility (competition not found)', async () => {
      const response = await api.put(`/competitions/100000/visibility`).send({
        adminPassword: process.env.SHARED_ADMIN_PASSWORD
      });

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'COMPETITION_NOT_FOUND' });
    });

    it('should hide and unhide competition', async () => {
      const competition = await prisma.competition.create({
        data: {
          title: 'Visibility Test',
          verificationHash: 'hash',
          startsAt: new Date(Date.now() + 1_200_000),
          endsAt: new Date(Date.now() + 1_200_000 + 604_800_000)
        }
      });

      const hideResponse = await api.put(`/competitions/${competition.id}/visibility`).send({
        adminPassword: process.env.SHARED_ADMIN_PASSWORD
      });

      expect(hideResponse.status).toBe(200);
      expect(hideResponse.body.message).toBe('Successfully hid competition: Visibility Test');

      expect(
        (
          await prisma.competition.findFirst({
            where: { id: competition.id }
          })
        )?.visible
      ).toBe(false);

      const unhideResponse = await api.put(`/competitions/${competition.id}/visibility`).send({
        adminPassword: process.env.SHARED_ADMIN_PASSWORD
      });

      expect(unhideResponse.status).toBe(200);
      expect(unhideResponse.body.message).toBe('Successfully unhid competition: Visibility Test');

      expect(
        (
          await prisma.competition.findFirst({
            where: { id: competition.id }
          })
        )?.visible
      ).toBe(true);
    });
  });
});
