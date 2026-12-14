// Loads the app's plain browser scripts (tizen/js/*.js) into a fresh VM context with a minimal window, so
// the pure parts (lineup, EPG store, details, labels) can be tested with Node without a TV or a browser.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const JS_DIR = path.resolve(__dirname, '..', '..', 'tizen', 'js');

function createStorage(initial) {
  const data = Object.assign({}, initial || {});
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
    removeItem: (k) => {
      delete data[k];
    },
    _data: data,
  };
}

// `files`: script names in load order, e.g. ['util.js', 'settings.js', 'channels.js'].
function loadApp(files, storage) {
  const localStorage = storage || createStorage();
  const window = { location: { protocol: 'file:' }, localStorage: localStorage };
  const context = vm.createContext({
    window: window,
    localStorage: localStorage,
    console: console,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    setInterval: setInterval,
    clearInterval: clearInterval,
    Promise: Promise,
    Date: Date,
    JSON: JSON,
    Math: Math,
    encodeURIComponent: encodeURIComponent,
  });
  files.forEach((f) => {
    const file = path.join(JS_DIR, f);
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  });
  return { TV: window.TV, window: window, localStorage: localStorage };
}

module.exports = { loadApp, createStorage };
