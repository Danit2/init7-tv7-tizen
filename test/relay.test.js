'use strict';

const assert = require('node:assert/strict');
const dgram = require('dgram');
const http = require('http');
const { test, after } = require('node:test');
const sample = require('./helpers/ts-sample');

process.env.INIT7_RELAY_PORT = String(40000 + Math.floor(Math.random() * 2000));
const relay = require('../tizen/service/relay-service.js')._test;
const PORT = Number(process.env.INIT7_RELAY_PORT);

function get(path, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: path }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs || 3000, () => req.destroy(new Error('timeout')));
  });
}

const json = (r) => JSON.parse(r.body.toString('utf8'));

// Reads a never-ending stream for `ms` and resolves with what arrived.
function readFor(path, ms) {
  return new Promise((resolve) => {
    let bytes = 0;
    const req = http.get({ host: '127.0.0.1', port: PORT, path: path }, (res) => {
      res.on('data', (c) => {
        bytes += c.length;
      });
    });
    req.on('error', () => {});
    setTimeout(() => {
      req.destroy();
      resolve(bytes);
    }, ms);
  });
}

test('PMT parsing: codecs, languages, purpose and layout as sent', () => {
  const pmt = relay.createPmtScanner()(sample.build());
  assert.ok(pmt, 'PMT found');
  assert.deepEqual(pmt.video, { pid: 0x101, codec: 'H.264' });
  assert.deepEqual(
    pmt.audio.map((a) => [a.codec, a.lang, a.purpose, a.channels]),
    [
      ['MP2', 'deu', null, null],
      ['AC-3', 'eng', null, '5.1'],
      // The supplementary audio descriptor wins over the ISO 639 code "nar".
      ['MP2', 'deu', 'description', null],
    ],
  );
  assert.deepEqual(pmt.subtitles, [{ kind: 'dvb', lang: 'deu', hearingImpaired: false }]);
});

test('a broken CRC is rejected', () => {
  const ts = sample.build();
  ts[188 + 20] ^= 0xff; // inside the PMT section
  assert.equal(relay.createPmtScanner()(ts), null);
});

test('RTP headers are stripped, raw TS passes as is', () => {
  const ts = sample.build();
  const rtp = Buffer.concat([Buffer.from([0x80, 33, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]), ts]);
  assert.equal(relay.payload(rtp)[0], 0x47);
  assert.equal(relay.payload(rtp).length, ts.length);
  assert.equal(relay.payload(ts), ts);
});

test('only IPv4 multicast addresses are accepted', () => {
  assert.deepEqual(relay.parseAddr('/udp/233.50.230.80:5000', 'udp'), { group: '233.50.230.80', port: 5000 });
  assert.equal(relay.parseAddr('/udp/192.168.1.1:5000', 'udp'), null);
  assert.equal(relay.parseAddr('/udp/233.50.230.80:0', 'udp'), null);
  assert.equal(relay.parseAddr('/udp/233.50.230.300:5000', 'udp'), null);
});

test('HTTP: status, stats, info of a channel that is not playing, 404', async () => {
  relay.start();
  await new Promise((r) => setTimeout(r, 200));
  const status = json(await get('/status'));
  assert.equal(status.status, 'ok');
  const stats = json(await get('/stats'));
  assert.deepEqual(stats.feeds, []);
  const info = json(await get('/info/233.50.230.80:5000'));
  assert.equal(info.error, 'not playing');
  assert.equal((await get('/nothing')).status, 404);
  assert.equal((await get('/udp/10.0.0.1:5000')).status, 404);
});

// Needs multicast on the loopback path of the test machine; skipped where it isn't delivered.
test('HTTP: a multicast channel is relayed and its PMT described', async (t) => {
  relay.start();
  const group = '239.255.77.' + (1 + Math.floor(Math.random() * 200));
  const sender = dgram.createSocket('udp4');
  await new Promise((r) => sender.bind(r));
  try {
    sender.setMulticastLoopback(true);
  } catch (e) {
    // default
  }
  const data = sample.build();
  const timer = setInterval(() => sender.send(data, 5000, group, () => {}), 40);
  try {
    const stream = readFor('/udp/' + group + ':5000', 1500);
    await new Promise((r) => setTimeout(r, 600));
    const info = json(await get('/info/' + group + ':5000', 5000));
    const stats = json(await get('/stats'));
    const feed = stats.feeds.filter((f) => f.channel === group + ':5000')[0];
    if (!feed || !feed.packets) {
      t.skip('no multicast delivered on this machine');
      return;
    }
    assert.equal(info.video.codec, 'H.264');
    assert.equal(info.audio.length, 3);
    assert.ok((await stream) >= data.length, 'the stream carried the multicast data');
  } finally {
    clearInterval(timer);
    sender.close();
  }
});

after(() => relay.stop());
