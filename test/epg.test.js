'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadApp } = require('./helpers/load-app');

const plain = (v) => JSON.parse(JSON.stringify(v));
const app = () => loadApp(['util.js', 'settings.js', 'channels.js', 'details.js', 'epg.js', 'relay.js', 'tracks.js']).TV;

const H = 3600000;
const T0 = Date.UTC(2026, 11, 14, 18, 0, 0);

function item(pk, src, startMs, mins, extra) {
  return Object.assign(
    {
      pk: pk,
      channel: { src: 'udp://@' + src },
      timeslot: { lower: new Date(startMs).toISOString(), upper: new Date(startMs + mins * 60000).toISOString() },
      title: 'Programm ' + pk,
    },
    extra || {},
  );
}

test('the EPG store loads 6-hour blocks and answers now/next', async () => {
  const TV = app();
  let now = T0 + 10 * 60000;
  const calls = [];
  const store = TV.createEpgStore(
    (from, to) => {
      calls.push([from, to]);
      return Promise.resolve([
        item('a', '233.50.230.80:5000', T0, 30),
        item('b', '233.50.230.80:5000', T0 + 30 * 60000, 60, { sub_title: 'Folge 2', episode_num: '1.4/10.' }),
      ]);
    },
    () => now,
  );
  assert.equal(store.loading(), false);
  const p = store.ensure(now, now + 1);
  assert.equal(store.loading(now), true);
  await p;
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1] - calls[0][0], 6 * H);
  const nn = store.nowNext('233.50.230.80:5000', now);
  assert.equal(nn.now.title, 'Programm a');
  assert.equal(nn.next.sub, 'Folge 2');
  assert.deepEqual(plain(nn.next.episode), { season: 2, episode: 5, total: 10 });
  // A loaded block is not loaded again while it is fresh.
  await store.ensure(now, now + 1);
  assert.equal(calls.length, 1);
  now += 4 * H;
  await store.ensure(T0 + 10 * 60000, T0 + 10 * 60000 + 1);
  assert.equal(calls.length, 2, 'reloaded after 3 h');
});

test('programme details in German', () => {
  const TV = app();
  const p = {
    start: T0,
    stop: T0 + 45 * 60000,
    cats: ['Series', 'House'],
    episode: { season: 3, episode: 2, total: 0 },
    country: 'Schweiz',
    age: 12,
    subtitles: true,
  };
  assert.deepEqual(plain(TV.details.metaParts(p)), ['45 Min.', 'Serie, Wohnen', 'S3 E2', 'Schweiz', 'ab 12', 'Untertitel']);
  assert.equal(
    TV.details.creditsText([
      { position: 'host', name: 'Jan Fitze' },
      { position: 'host', name: 'Viola Tami' },
      { position: 'director', name: 'X' },
    ]),
    'Moderation: Jan Fitze, Viola Tami · Regie: X',
  );
  assert.equal(TV.details.parseEpisode('2025..'), null, 'a year is no season');
});

test('audio labels: PMT purpose and codec, language from either source', () => {
  const TV = app();
  const t = TV.tracks;
  assert.deepEqual(plain(t.trackLabel({ lang: 'deu', codec: 'MP2' }, { lang: 'deu', codec: 'MP2', purpose: 'description' })), {
    name: 'Deutsch',
    purpose: 'Audiodeskription',
    codec: 'MP2',
  });
  assert.deepEqual(plain(t.trackLabel({ lang: 'eng', codec: 'AC-3' }, { lang: 'eng', codec: 'AC-3', channels: '5.1' })), {
    name: 'Englisch',
    purpose: '',
    codec: 'Dolby Digital 5.1',
  });
  assert.equal(t.trackLabel({ lang: 'nar', codec: 'MP2' }, null).name, 'Audiodeskription');
  assert.equal(t.audioCodecName('AC3'), 'AC-3');
  assert.equal(t.matchesPlayer([{ lang: 'deu' }, { lang: 'mis' }], ['deu', 'deu']), true);
  assert.equal(t.matchesPlayer([{ lang: 'deu' }], ['deu', 'eng']), false);
});
