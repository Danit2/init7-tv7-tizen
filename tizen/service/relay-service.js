/**
 * Multicast -> HTTP relay, running on the TV as the app's Tizen web service (Init7TVApp.UdpxyService).
 *
 * The TV's web engine and AVPlay cannot open udp:// URLs, so the app plays
 * http://127.0.0.1:40223/udp/<group>:<port> instead. The relay joins the Init7 multicast group on the TV's own
 * network interface and serves the MPEG-TS stream over HTTP.
 *
 *   /udp/<group>:<port>    the multicast stream (only one channel is joined at a time)
 *   /info/<group>:<port>   video codec and audio tracks from the playing channel's PMT, as JSON
 *   /stats                 counters and the joined channel, for the app's "no multicast" hint
 *   /status                liveness check
 *
 * Written in ES5: the Node.js runtime of Tizen web services is old on some TVs.
 */
'use strict';

var http = require('http');
var dgram = require('dgram');
var os = require('os');

// The port is fixed on the TV; INIT7_RELAY_PORT exists for the unit tests only.
var LISTEN_PORT = Number((typeof process !== 'undefined' && process.env && process.env.INIT7_RELAY_PORT) || 40223);
var LISTEN_HOST = '127.0.0.1';
// After its last connection closes, a channel stays joined this long, so a retry or reload finds it joined
// (leaving and joining again within ~12 s can delay the first packet by up to ~9 s). Another channel closes it
// at once.
var IDLE_MS = 10000;
// A playing channel whose packets stop is joined again: the network can drop the TV's membership while the
// socket still looks joined (IGMP queries lost on Wi-Fi). Counted in checks, so a clock change doesn't count.
var SILENCE_CHECK_MS = 500;
var SILENT_CHECKS = 4; // 2 s without a packet
var REJOIN_CHECKS = 30; // then again every 15 s while it stays silent
var INFO_WAIT_MS = 4000; // max wait for the PMT on an /info request
// A player that stops reading while keeping the connection open would make the relay buffer without limit.
var MAX_BACKLOG = 32 * 1024 * 1024;
var UDP_RCVBUF_BYTES = 2 * 1024 * 1024;

var server = null;
var feeds = {}; // '<group>:<port>' -> feed
var bindToGroup = true;
var stats = { started: Date.now(), requests: 0, clients: 0, packets: 0, bytes: 0, dropped: 0, lastError: null };

// ---------------------------------------------------------------------------------------------------------
// MPEG-TS helpers (PAT/PMT parsing for /info)
// ---------------------------------------------------------------------------------------------------------

var VIDEO_STREAM_TYPES = { 1: 'MPEG-1', 2: 'MPEG-2', 16: 'MPEG-4', 27: 'H.264', 36: 'HEVC' };
var AUDIO_STREAM_TYPES = { 3: 'MP2', 4: 'MP2', 15: 'AAC', 17: 'AAC', 129: 'AC-3', 135: 'E-AC-3' };
var AC3_CHANNELS = ['mono', 'dual mono', 'stereo', 'stereo', '5.1', '5.1', null, null];
var AC3_SERVICE = [null, 'music-effects', 'description', 'clear', null, null, null, null];
var ISO639_AUDIO_TYPE = [null, null, 'clear', 'description'];
// DVB supplementary_audio_descriptor editorial_classification (EN 300 468); user-defined values are not guessed.
var SUPPLEMENTARY_EDITORIAL = { 1: 'description', 2: 'clear', 3: 'spoken-subtitles' };

function slice(buf, start, end) {
  return buf.slice(start, end);
}

// A copy that does not share memory with `buf` (Buffer.from is missing on very old runtimes).
function copy(buf) {
  return typeof Buffer.from === 'function' && Buffer.from !== Uint8Array.from ? Buffer.from(buf) : new Buffer(buf);
}

function concat(a, b) {
  return Buffer.concat([a, b]);
}

// Init7 sends raw MPEG-TS in UDP; strip an RTP header if a stream ever carries one.
function payload(buf) {
  if (buf[0] === 0x47) return buf;
  if ((buf[0] & 0xc0) === 0x80 && buf.length > 12) {
    var start = 12 + (buf[0] & 0x0f) * 4;
    if (buf[start] === 0x47) return slice(buf, start);
  }
  return buf;
}

// CRC-32/MPEG-2 as used by PSI sections.
function crc32(buf) {
  var crc = 0xffffffff;
  for (var i = 0; i < buf.length; i++) {
    crc ^= buf[i] << 24;
    for (var k = 0; k < 8; k++) crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
  }
  return crc >>> 0;
}

function packetPayload(ts, i) {
  var p = i + 4;
  if (ts[i + 3] & 0x20) p += 1 + ts[p];
  return p < i + 188 ? slice(ts, p, i + 188) : null;
}

function readSection(ts, start, pid) {
  var first = packetPayload(ts, start);
  if (!first) return null;
  var sec = slice(first, 1 + first[0]);
  if (sec.length < 3) return null;
  var need = 3 + (((sec[1] & 0x0f) << 8) | sec[2]);
  for (var i = start + 188; sec.length < need && i + 188 <= ts.length; i += 188) {
    var pidHere = ((ts[i + 1] & 0x1f) << 8) | ts[i + 2];
    if (ts[i] !== 0x47 || pidHere !== pid || ts[i + 1] & 0x40) continue;
    var more = packetPayload(ts, i);
    if (more) sec = concat(sec, more);
  }
  return sec.length >= need ? slice(sec, 0, need) : null;
}

function pmtPidFromPat(pat) {
  if (!pat || pat[0] !== 0x00 || pat.length < 12 || crc32(pat) !== 0) return -1;
  for (var q = 8; q + 4 <= pat.length - 4; q += 4) {
    if (((pat[q] << 8) | pat[q + 1]) !== 0) return ((pat[q + 2] & 0x1f) << 8) | pat[q + 3];
  }
  return -1;
}

function videoStream(pmt) {
  var end = pmt.length - 4;
  var start = 12 + (((pmt[10] & 0x0f) << 8) | pmt[11]);
  for (var q = start; q + 5 <= end; ) {
    var codec = VIDEO_STREAM_TYPES[pmt[q]];
    if (codec) return { pid: ((pmt[q + 1] & 0x1f) << 8) | pmt[q + 2], codec: codec };
    q = Math.min(end, q + 5 + (((pmt[q + 3] & 0x0f) << 8) | pmt[q + 4]));
  }
  return null;
}

// Audio streams in PMT order: [{ pid, codec, lang, purpose, channels }]. A purpose comes only from a
// descriptor, never from a language code ("NAR" stays the language NAR, which the app names).
function audioStreams(pmt) {
  var end = pmt.length - 4;
  var out = [];
  var start = 12 + (((pmt[10] & 0x0f) << 8) | pmt[11]);
  for (var q = start; q + 5 <= end; ) {
    var type = pmt[q];
    var esEnd = Math.min(end, q + 5 + (((pmt[q + 3] & 0x0f) << 8) | pmt[q + 4]));
    var s = {
      pid: ((pmt[q + 1] & 0x1f) << 8) | pmt[q + 2],
      codec: AUDIO_STREAM_TYPES[type] || null,
      lang: '',
      purpose: null,
      channels: null,
    };
    var suppLang = '';
    for (var d = q + 5; d + 2 <= esEnd; ) {
      var tag = pmt[d];
      var len = pmt[d + 1];
      if (d + 2 + len > esEnd) break;
      var b = slice(pmt, d + 2, d + 2 + len);
      d += 2 + len;
      if (tag === 0x0a && b.length >= 4) {
        if (!s.lang) s.lang = b.toString('binary', 0, 3);
        s.purpose = s.purpose || ISO639_AUDIO_TYPE[b[3]] || null;
      } else if ((tag === 0x6a || tag === 0x7a) && b.length >= 2 && b[0] & 0x80) {
        s.codec = tag === 0x6a ? 'AC-3' : 'E-AC-3';
        s.channels = AC3_CHANNELS[b[1] & 0x07];
        s.purpose = s.purpose || AC3_SERVICE[(b[1] >> 3) & 0x07];
      } else if (tag === 0x6a || tag === 0x7a) {
        s.codec = tag === 0x6a ? 'AC-3' : 'E-AC-3';
      } else if (tag === 0x7c) {
        s.codec = 'AAC';
      } else if (tag === 0x7f && b[0] === 0x06 && b.length >= 2) {
        // supplementary_audio_descriptor: its classification and language win over ISO 639 (EN 300 468)
        s.purpose = SUPPLEMENTARY_EDITORIAL[(b[1] >> 2) & 0x1f] || s.purpose;
        if (b[1] & 0x01 && b.length >= 5) suppLang = b.toString('binary', 2, 5);
      }
    }
    if (suppLang) s.lang = suppLang;
    if (s.codec) out.push(s);
    q = esEnd;
  }
  return out;
}

// Teletext and DVB subtitle streams, for the subtitle labels.
function subtitleStreams(pmt) {
  var end = pmt.length - 4;
  var out = [];
  var start = 12 + (((pmt[10] & 0x0f) << 8) | pmt[11]);
  for (var q = start; q + 5 <= end; ) {
    var esEnd = Math.min(end, q + 5 + (((pmt[q + 3] & 0x0f) << 8) | pmt[q + 4]));
    if (pmt[q] === 0x06) {
      for (var d = q + 5; d + 2 <= esEnd; ) {
        var tag = pmt[d];
        var len = pmt[d + 1];
        if (d + 2 + len > esEnd) break;
        var b = slice(pmt, d + 2, d + 2 + len);
        d += 2 + len;
        if (tag === 0x59 && b.length >= 8) {
          for (var k = 0; k + 8 <= b.length; k += 8) {
            var t = b[k + 3];
            out.push({ kind: 'dvb', lang: b.toString('binary', k, k + 3), hearingImpaired: t >= 0x20 && t <= 0x25 });
          }
        }
      }
    }
    q = esEnd;
  }
  return out;
}

// Incremental PAT/PMT scanner for a live stream (one UDP datagram at a time). Returns the description once
// a complete, valid PMT has been seen, else null.
function createPmtScanner() {
  var pmtPid = -1;
  var pmtBuf = null;
  return function (chunk) {
    for (var i = 0; i + 188 <= chunk.length; i += 188) {
      if (chunk[i] !== 0x47) continue;
      var pid = ((chunk[i + 1] & 0x1f) << 8) | chunk[i + 2];
      var pusi = (chunk[i + 1] & 0x40) !== 0;
      if (pid === 0 && pusi && pmtPid < 0) {
        pmtPid = pmtPidFromPat(readSection(chunk, i, 0));
        continue;
      }
      if (pmtPid < 0 || pid !== pmtPid) continue;
      if (pusi) {
        var first = packetPayload(chunk, i);
        if (!first || 1 + first[0] >= first.length) {
          pmtBuf = null;
          continue;
        }
        var sec = copy(slice(first, 1 + first[0]));
        pmtBuf = { sec: sec, need: sec.length >= 3 ? 3 + (((sec[1] & 0x0f) << 8) | sec[2]) : -1 };
      } else {
        if (!pmtBuf) continue;
        var more = packetPayload(chunk, i);
        if (more) pmtBuf.sec = concat(pmtBuf.sec, more);
        if (pmtBuf.need < 0 && pmtBuf.sec.length >= 3) {
          pmtBuf.need = 3 + (((pmtBuf.sec[1] & 0x0f) << 8) | pmtBuf.sec[2]);
        }
      }
      if (pmtBuf.need >= 3 && pmtBuf.sec.length >= pmtBuf.need) {
        var section = slice(pmtBuf.sec, 0, pmtBuf.need);
        pmtBuf = null;
        if (section[0] === 0x02 && section.length >= 16 && crc32(section) === 0) {
          return { video: videoStream(section), audio: audioStreams(section), subtitles: subtitleStreams(section) };
        }
      }
    }
    return null;
  };
}

// ---------------------------------------------------------------------------------------------------------
// Feeds: one multicast membership per channel, shared by all connections to it
// ---------------------------------------------------------------------------------------------------------

function localIpv4() {
  try {
    var nets = os.networkInterfaces() || {};
    var names = Object.keys(nets);
    for (var i = 0; i < names.length; i++) {
      var list = nets[names[i]] || [];
      for (var j = 0; j < list.length; j++) {
        var item = list[j];
        if ((item.family === 'IPv4' || item.family === 4) && !item.internal && item.address) return item.address;
      }
    }
  } catch (e) {
    // no interface information
  }
  return null;
}

function join(feed) {
  var ip = localIpv4();
  if (ip) {
    try {
      feed.sock.addMembership(feed.group, ip);
      return true;
    } catch (e) {
      stats.lastError = 'addMembership(' + ip + '): ' + e;
    }
  }
  try {
    feed.sock.addMembership(feed.group);
    return true;
  } catch (e2) {
    stats.lastError = 'addMembership: ' + e2;
    return false;
  }
}

function leave(feed) {
  try {
    var ip = localIpv4();
    if (ip) feed.sock.dropMembership(feed.group, ip);
    else feed.sock.dropMembership(feed.group);
  } catch (e) {
    try {
      feed.sock.dropMembership(feed.group);
    } catch (e2) {
      // never joined
    }
  }
}

function feedList() {
  return Object.keys(feeds).map(function (k) {
    return feeds[k];
  });
}

function openFeed(group, port) {
  var key = group + ':' + port;
  var feed = feeds[key];
  if (feed) {
    clearTimeout(feed.idle);
    feed.idle = null;
    return feed;
  }
  feed = {
    key: key,
    group: group,
    port: port,
    sock: null,
    packets: 0,
    pmt: null,
    pmtScanner: createPmtScanner(),
    pmtWaiters: [],
    clients: [],
    stale: [], // clients from before a rejoin, ended when the packets come back
    idle: null,
    watch: null,
    rejoins: 0,
    rcvbuf: 0,
    joined: false,
    opened: Date.now(),
  };
  feeds[key] = feed;
  attachSocket(feed, bindToGroup);
  watchSilence(feed);
  return feed;
}

function onMessage(feed, buf) {
  stats.packets++;
  stats.bytes += buf.length;
  feed.packets++;
  var data = payload(buf);
  if (feed.stale.length) {
    var stale = feed.stale;
    feed.stale = [];
    stale.forEach(function (c) {
      c.end('rejoined');
    });
  }
  for (var i = 0; i < feed.clients.length; i++) feed.clients[i].send(data);
  if (!feed.pmt && feed.pmtScanner) {
    var pmt = feed.pmtScanner(data);
    if (pmt) {
      feed.pmt = pmt;
      feed.pmtScanner = null;
      var waiters = feed.pmtWaiters;
      feed.pmtWaiters = [];
      waiters.forEach(function (w) {
        w(pmt);
      });
      checkIdle(feed);
    }
  }
}

// Binding to the group address keeps other groups on the same port out of this socket. A runtime that
// refuses it gets a socket bound to the port only, from then on for every feed (one channel plays at a time,
// so nothing else arrives there).
function attachSocket(feed, toGroup) {
  var sock;
  try {
    sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  } catch (e) {
    sock = dgram.createSocket('udp4');
  }
  feed.sock = sock;
  var bound = false;
  sock.on('message', function (buf) {
    if (feed.sock === sock) onMessage(feed, buf);
  });
  sock.on('error', function (e) {
    if (feed.sock !== sock) return;
    if (!bound && toGroup) {
      bindToGroup = false;
      try {
        sock.close();
      } catch (e2) {
        // not open
      }
      attachSocket(feed, false);
      return;
    }
    stats.lastError = String(e);
    closeFeed(feed, stats.lastError);
  });
  var onBound = function () {
    bound = true;
    if (feed.sock !== sock || feeds[feed.key] !== feed) return;
    try {
      sock.setRecvBufferSize(UDP_RCVBUF_BYTES);
      feed.rcvbuf = sock.getRecvBufferSize();
    } catch (e) {
      // old runtime: keeps the default buffer
    }
    feed.joined = join(feed);
    if (!feed.joined) closeFeed(feed, stats.lastError);
  };
  try {
    if (toGroup) sock.bind({ port: feed.port, address: feed.group, exclusive: false }, onBound);
    else sock.bind(feed.port, onBound);
  } catch (e) {
    if (toGroup) {
      bindToGroup = false;
      attachSocket(feed, false);
      return;
    }
    stats.lastError = 'bind: ' + e;
    setTimeout(function () {
      closeFeed(feed, stats.lastError);
    }, 0);
  }
}

// Leaves an unused feed after IDLE_MS.
function checkIdle(feed) {
  if (feed.clients.length || feed.pmtWaiters.length || feed.idle || feeds[feed.key] !== feed) return;
  feed.idle = setTimeout(function () {
    closeFeed(feed, 'idle');
  }, IDLE_MS);
}

function watchSilence(feed) {
  var seen = 0;
  var silent = 0;
  feed.watch = setInterval(function () {
    if (feed.packets !== seen) {
      seen = feed.packets;
      silent = 0;
      return;
    }
    if (!seen || !feed.clients.length) return;
    silent++;
    if (silent >= SILENT_CHECKS && (silent - SILENT_CHECKS) % REJOIN_CHECKS === 0) rejoin(feed);
  }, SILENCE_CHECK_MS);
}

// The player would continue unevenly across the gap, so its connection is ended once the packets are back;
// the app then reloads the channel.
function rejoin(feed) {
  feed.rejoins++;
  feed.stale = feed.clients.slice();
  leave(feed);
  feed.joined = join(feed);
}

function closeFeed(feed, reason) {
  if (feeds[feed.key] !== feed) return;
  delete feeds[feed.key];
  clearTimeout(feed.idle);
  clearInterval(feed.watch);
  leave(feed);
  try {
    feed.sock.close();
  } catch (e) {
    // already closed
  }
  var waiters = feed.pmtWaiters;
  feed.pmtWaiters = [];
  waiters.forEach(function (w) {
    w(null, reason || 'feed closed');
  });
  feed.clients.slice().forEach(function (c) {
    c.end(reason || 'feed closed');
  });
}

function removeClient(feed, client) {
  var i = feed.clients.indexOf(client);
  if (i >= 0) feed.clients.splice(i, 1);
  var j = feed.stale.indexOf(client);
  if (j >= 0) feed.stale.splice(j, 1);
  checkIdle(feed);
}

function backlog(res) {
  if (typeof res.writableLength === 'number') return res.writableLength;
  return (res.socket && res.socket.bufferSize) || 0;
}

// ---------------------------------------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------------------------------------

function parseAddr(url, prefix) {
  var m = new RegExp('^/' + prefix + '/(\\d{1,3}(?:\\.\\d{1,3}){3}):(\\d{1,5})(?:[/?]|$)').exec(url || '');
  if (!m) return null;
  var octets = m[1].split('.').map(Number);
  // Only IPv4 multicast groups, so the relay can't be pointed at a unicast address.
  if (octets[0] < 224 || octets[0] > 239 || octets.some(function (o) { return o > 255; })) return null;
  var port = Number(m[2]);
  return port > 0 && port < 65536 ? { group: m[1], port: port } : null;
}

function replyJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache',
  });
  res.end(JSON.stringify(body));
}

function serveUdp(target, req, res) {
  // Only one channel plays at a time: leave every other group at once.
  feedList().forEach(function (f) {
    if (f.key !== target.group + ':' + target.port) closeFeed(f, 'switched');
  });
  var feed = openFeed(target.group, target.port);
  var open = true;
  // Headers go out at once, so AVPlay doesn't give up while a cold join waits for its first packet.
  res.writeHead(200, {
    'Content-Type': 'video/mp2t',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache, no-store',
    Connection: 'close',
  });
  if (typeof res.flushHeaders === 'function') {
    try {
      res.flushHeaders();
    } catch (e) {
      // headers are sent with the first data instead
    }
  }
  if (req.socket && typeof req.socket.setNoDelay === 'function') {
    try {
      req.socket.setNoDelay(true);
    } catch (e) {
      // not supported
    }
  }
  stats.clients++;
  var client = {
    send: function (data) {
      if (!open) return;
      if (backlog(res) > MAX_BACKLOG) {
        stats.dropped++;
        stats.lastError = 'client too slow, dropped ' + feed.key;
        client.end('dropped');
        try {
          res.destroy();
        } catch (e) {
          // already gone
        }
        return;
      }
      try {
        res.write(data);
      } catch (e) {
        client.end('write failed');
      }
    },
    end: function (reason) {
      if (!open) return;
      open = false;
      stats.clients--;
      removeClient(feed, client);
      try {
        res.end();
      } catch (e) {
        // already closed
      }
    },
  };
  feed.clients.push(client);
  var gone = function () {
    client.end('client closed');
  };
  req.on('close', gone);
  req.on('aborted', gone);
  res.on('close', gone);
  res.on('error', gone);
}

// GET /info/<group>:<port>: video and audio streams of the playing channel's PMT. Never joins a group of its own.
function describe(target, res) {
  var feed = feeds[target.group + ':' + target.port];
  if (!feed) return replyJson(res, 200, { video: null, audio: null, error: 'not playing' });
  if (feed.pmt) return replyJson(res, 200, feed.pmt);
  var done = false;
  var finish = function (pmt, reason, silent) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    var i = feed.pmtWaiters.indexOf(finish);
    if (i >= 0) feed.pmtWaiters.splice(i, 1);
    if (!silent) replyJson(res, 200, pmt || { video: null, audio: null, error: reason || 'no PMT' });
    checkIdle(feed);
  };
  var timer = setTimeout(function () {
    finish(null, 'PMT timeout');
  }, INFO_WAIT_MS);
  feed.pmtWaiters.push(finish);
  res.on('close', function () {
    finish(null, 'closed', true);
  });
}

function handle(req, res) {
  stats.requests++;
  var url = req.url || '/';
  if (url.indexOf('/status') === 0) {
    return replyJson(res, 200, {
      status: 'ok',
      service: 'Init7TVApp.UdpxyService',
      port: LISTEN_PORT,
      clients: stats.clients,
      localIp: localIpv4(),
      nodeVersion: typeof process !== 'undefined' ? process.version : 'unknown',
    });
  }
  if (url.indexOf('/stats') === 0) {
    var body = {};
    Object.keys(stats).forEach(function (k) {
      body[k] = stats[k];
    });
    body.now = Date.now();
    body.feeds = feedList().map(function (f) {
      return {
        channel: f.key,
        clients: f.clients.length,
        idle: !!f.idle,
        packets: f.packets,
        joined: f.joined,
        rejoins: f.rejoins,
        rcvbuf: f.rcvbuf,
        ageMs: Date.now() - f.opened,
      };
    });
    return replyJson(res, 200, body);
  }
  var info = parseAddr(url, 'info');
  if (info) return describe(info, res);
  var target = parseAddr(url, 'udp') || parseAddr(url, 'rtp');
  if (target) return serveUdp(target, req, res);
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
}

function start() {
  if (server) return;
  server = http.createServer(handle);
  server.on('error', function (err) {
    stats.lastError = String(err);
    console.error('[relay] server error: ' + err);
    // Port taken, e.g. by a previous instance that is still closing: try again shortly.
    if (err && err.code === 'EADDRINUSE') {
      server = null;
      setTimeout(start, 1000);
    }
  });
  server.listen(LISTEN_PORT, LISTEN_HOST, function () {
    console.log('[relay] listening on http://' + LISTEN_HOST + ':' + LISTEN_PORT);
  });
}

function stop() {
  feedList().forEach(function (f) {
    closeFeed(f, 'relay stopped');
  });
  if (server) {
    try {
      server.close();
    } catch (e) {
      // not listening
    }
    server = null;
  }
}

module.exports.onStart = start;
module.exports.onRequest = start;
module.exports.onStop = stop;
module.exports.onExit = stop;

// For the unit tests (test/relay.test.js); not used on the TV.
module.exports._test = {
  payload: payload,
  crc32: crc32,
  createPmtScanner: createPmtScanner,
  parseAddr: parseAddr,
  start: start,
  stop: stop,
  port: LISTEN_PORT,
};
