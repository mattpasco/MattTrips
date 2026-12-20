/**
 * Runs on the crew portal after you log in. Reads your schedule (collect.js) with the login you already have,
 * hands it to background.js to copy into Matt's trips, and shows the result in a small note.
 */
(function () {
'use strict';

var MIN_GAP_MS = 30 * 60000;      // read the schedule at most every 30 minutes

function note(text, bad) {
  var el = document.createElement('div');
  el.textContent = text;
  el.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:320px;padding:10px 14px;border-radius:8px;' +
    'font:14px system-ui,sans-serif;color:#fff;box-shadow:0 2px 8px rgba(0,0,0,.3);background:' + (bad ? '#b3261e' : '#1b5e20');
  document.body.appendChild(el);
  setTimeout(function () { el.remove(); }, bad ? 15000 : 6000);
}
function describe(s) {
  var parts = [];
  if (s.tripsAdded) parts.push(s.tripsAdded + ' new trip' + (s.tripsAdded > 1 ? 's' : ''));
  if (s.tripsUpdated) parts.push(s.tripsUpdated + ' trip' + (s.tripsUpdated > 1 ? 's' : '') + ' updated');
  if (s.tripsRemoved) parts.push(s.tripsRemoved + ' trip' + (s.tripsRemoved > 1 ? 's' : '') + ' moved to Removed');
  var ev = s.eventsAdded + s.eventsUpdated + s.eventsRemoved;
  if (ev) parts.push(ev + ' calendar event' + (ev > 1 ? 's' : '') + ' changed');
  return parts.length ? "Matt's trips: " + parts.join(', ') + '.' : "Matt's trips is up to date.";
}

var running = false;
async function run(force) {
  var st = await chrome.storage.local.get(['lastRun', 'lastKey', 'syncKey']);
  // a new password is a new, empty copy of the trips: read at once, whatever the last run was
  var recent = st.lastKey === st.syncKey && Date.now() - (st.lastRun || 0) < MIN_GAP_MS;
  if (running || (!force && recent)) return;
  running = true;
  try {
    var payload = await collectSchedule();
    var reply = await chrome.runtime.sendMessage({ type: 'import', payload: payload });
    if (reply.error) throw new Error(reply.error);
    await chrome.storage.local.set({ lastRun: Date.now(), lastKey: st.syncKey });
    note(describe(reply.summary));
  } catch (e) {
    note("Matt's trips could not import: " + e.message, true);
  }
  running = false;
}

// The portal is a single page app: when a trip recap shows, read the schedule again now (no 30-minute wait),
// so the new trip comes in complete, with its hotels and ground transport.
var recapSeen = '';
function watchRecap() {
  var text = document.body.innerText;
  if (text === recapSeen || !/Trip show date & time:/i.test(text)) return;
  recapSeen = text;
  run(true);
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) { run(); setInterval(watchRecap, 2000); }
})();
