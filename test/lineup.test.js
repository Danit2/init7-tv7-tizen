'use strict';

const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const { loadApp, createStorage } = require('./helpers/load-app');

const plain = (v) => JSON.parse(JSON.stringify(v));
const app = (storage) => loadApp(['util.js', 'settings.js', 'channels.js'], storage).TV;

const M3U = `#EXTM3U
#EXTINF:0 tvg-logo="https://logos/srf1.png" tvg-name="SRF1.ch" group-title="de", SRF 1
udp://@233.50.230.80:5000
#EXTINF:0 tvg-logo="https://logos/neo.png" tvg-name="ZDFneo" group-title="de", ZDFneo
udp://@233.50.230.26:5000
#EXTINF:0 tvg-logo="" tvg-name="x" group-title="fr", Télé, avec virgule
udp://@233.50.230.108:5000
#EXTINF:0 tvg-logo="" tvg-name="dup" group-title="de", SRF 1 duplicate
udp://@233.50.230.80:5000
#EXTINF:0 tvg-logo="" tvg-name="TV4E" group-title="gr", TV4E
udp://@233.50.230.195:5000
`;

// As Init7 publishes them, including the stray quote before tvg-name.
const FHD = {
  mc: `#EXTM3U
#EXTINF:0 tvg-logo="https://logos/fhd.png" "tvg-name="SRF1.ch" tvg-chno="1108" group-title="Deutsch", SRF 1 FHD
udp://@233.50.230.1:5000
#EXTINF:0 tvg-logo="" "tvg-name="Unknown.ch" group-title="Deutsch", Not in the lineup
udp://@233.50.230.2:5000
`,
  hls: `#EXTM3U
#EXTINF:0 tvg-logo="https://logos/fhd.png" "tvg-name="SRF1.ch" tvg-chno="1108" group-title="Deutsch", SRF 1 FHD
https://vtvapi03.sys.init7.net/api/live/?channel=srf1fhd
`,
};

const api = (src, extra) =>
  Object.assign(
    {
      src: src,
      name: 'API ' + src,
      logo: 'https://logos/api.png',
      language: 'de',
      hls_src: 'https://api.tv.init7.net/api/live/?channel=' + src,
      has_hls: true,
      hd: true,
      visible: true,
      langordernum: 1,
      ordernum: 1,
    },
    extra || {},
  );

test('the lineup follows the M3U order and numbers channels from 1', () => {
  const TV = app();
  const list = TV.channels.buildLineup(M3U, []);
  assert.deepEqual(
    plain(list.map((c) => [c.num, c.id, c.name, c.group])),
    [
      [1, '233.50.230.80:5000', 'SRF 1', 'de'],
      [2, '233.50.230.26:5000', 'ZDFneo', 'de'],
      [3, '233.50.230.108:5000', 'Télé, avec virgule', 'fr'],
      [4, '233.50.230.195:5000', 'TV4E', 'gr'],
    ],
  );
});

test('HLS URLs come from the API, joined by multicast address', () => {
  const TV = app();
  const list = TV.channels.buildLineup(M3U, [api('udp://@233.50.230.80:5000'), api('udp://@233.50.230.99:5000', { name: 'Only API' })]);
  assert.equal(list[0].hls, 'https://api.tv.init7.net/api/live/?channel=udp://@233.50.230.80:5000');
  assert.equal(list[0].hd, true);
  assert.equal(list[1].hls, null);
  // An API channel missing from the M3U is appended, not lost.
  assert.deepEqual(plain([list[4].num, list[4].name]), [5, 'Only API']);
});

test('Full HD streams are stored next to the regular ones; the setting picks which one plays', () => {
  const TV = app();
  const list = TV.channels.buildLineup(M3U, [api('udp://@233.50.230.80:5000')], FHD);
  TV.channels.set(list);
  const srf1 = list[0];
  assert.equal(srf1.fhdStream, '233.50.230.1:5000');
  assert.equal(srf1.fhdHls, 'https://vtvapi03.sys.init7.net/api/live/?channel=srf1fhd');
  assert.equal(srf1.num, 1, 'same number as the regular channel');
  assert.equal(srf1.id, '233.50.230.80:5000', 'EPG and favourites stay on the regular id');

  assert.equal(TV.settings.get('fhd'), true, 'Full HD is on by default');
  assert.equal(TV.channels.streamId(srf1), '233.50.230.1:5000');
  assert.equal(TV.channels.hlsUrl(srf1), srf1.fhdHls);
  assert.equal(TV.channels.isFhd(srf1), true);

  TV.settings.set('fhd', false);
  assert.equal(TV.channels.streamId(srf1), '233.50.230.80:5000');
  assert.equal(TV.channels.hlsUrl(srf1), srf1.hls);
  assert.equal(TV.channels.isFhd(srf1), false);

  // Other channels are untouched.
  assert.equal(list[1].fhdStream, undefined);
  assert.equal(TV.channels.streamId(list[1]), '233.50.230.26:5000');
});

test('a Full HD list that fails to load keeps the previously known FHD streams', () => {
  const TV = app();
  const prev = TV.channels.buildLineup(M3U, [api('udp://@233.50.230.80:5000')], FHD);
  const refreshed = TV.channels.buildLineup(M3U, [api('udp://@233.50.230.80:5000')], { mc: '', hls: '' }, prev);
  assert.equal(refreshed[0].fhdStream, '233.50.230.1:5000');
  assert.equal(refreshed[0].fhdHls, prev[0].fhdHls);
});

test('filters: favourites, language groups and the rest of the world', () => {
  const TV = app();
  TV.channels.set(TV.channels.buildLineup(M3U, []));
  assert.equal(TV.channels.filter('all').length, 4);
  assert.deepEqual(plain(TV.channels.filter('fr').map((c) => c.name)), ['Télé, avec virgule']);
  assert.deepEqual(plain(TV.channels.filter('world').map((c) => c.name)), ['TV4E']);
  assert.equal(TV.channels.toggleFav('233.50.230.26:5000'), true);
  assert.deepEqual(plain(TV.channels.filter('fav').map((c) => c.name)), ['ZDFneo']);
  assert.equal(TV.channels.toggleFav('233.50.230.26:5000'), false);
  assert.equal(TV.channels.filter('fav').length, 0);
});

test('the bundled fallback lineup starts with SRF 1 and keeps Init7 order', () => {
  const file = path.resolve(__dirname, '..', 'tizen', 'data', 'lineup-fallback.json');
  const entries = JSON.parse(fs.readFileSync(file, 'utf8')).channels;
  const TV = app();
  const list = TV.channels.fromBundled(entries);
  assert.equal(list.length, 242);
  assert.deepEqual(plain(list.slice(0, 3).map((c) => c.name)), ['SRF 1', 'SRF zwei', 'SRF info']);
  assert.notEqual(list[0].name, 'TV4E');
  assert.equal(list.filter((c) => c.hls).length, 102);
  assert.equal(new Set(list.map((c) => c.id)).size, 242, 'unique multicast addresses');
});

test('favourites and the last channel of app version 1 are taken over', () => {
  const storage = createStorage({
    init7_favorites: JSON.stringify(['b87abb69-d5ed-44c5-8cab-0f7be4ef51b1', 'mcast-215', 'gone']),
    init7_last_channel_pk: 'b87abb69-d5ed-44c5-8cab-0f7be4ef51b1',
    init7_udpxy_enabled: 'true',
    init7_udpxy_host: '127.0.0.1:40223',
  });
  const TV = app(storage);
  const file = path.resolve(__dirname, '..', 'tizen', 'data', 'lineup-fallback.json');
  const entries = JSON.parse(fs.readFileSync(file, 'utf8')).channels;
  TV.channels.migrateLegacyIds(entries);
  TV.channels.set(TV.channels.fromBundled(entries));
  assert.deepEqual(plain(TV.channels.favourites().map((c) => c.name)), ['SRF 1', 'TV4E']);
  assert.equal(TV.settings.get('lastChannel'), '233.50.230.80:5000');
  assert.equal(TV.settings.get('delivery'), 'multicast');
  assert.equal(TV.settings.get('source'), 'tv');
  assert.equal(storage.getItem('init7_favorites'), null, 'old keys are removed');
});

test('version 1 with an external udpxy and HLS only keeps those choices', () => {
  const storage = createStorage({ init7_udpxy_enabled: 'false', init7_udpxy_host: '192.168.1.20:4022' });
  const TV = app(storage);
  assert.equal(TV.settings.get('delivery'), 'hls');
  assert.equal(TV.settings.get('source'), 'udpxy');
  assert.equal(TV.settings.get('udpxyHost'), '192.168.1.20:4022');
});
