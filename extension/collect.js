/**
 * Reads your schedule from the crew portal with the login you already have, and returns { trips, events, scope }
 * for Importer.applyImport. Needs importer.js first. Used by the extension (content.js) and by the iPad bookmark
 * (index.html puts importer.js and this file into the bookmark, so keep both free of imports).
 * Any failed request stops the whole import: a partial schedule would remove trips that are still there.
 */
(function (global) {
'use strict';

var PERIODS_BEFORE = 1;           // the bid period before today's: its last trips get their final times
var PERIODS_TO_READ = 2;          // the bid period that holds today and the next one
var API = '/cis/gateway/';

async function get(path, headers, asText) {
  var res;
  try { res = await fetch(path, { credentials: 'include', headers: headers }); }
  catch (e) { throw new Error('No answer from the crew portal for ' + path.split('?')[0] + ' (' + e.message + ') on ' + location.href.split('?')[0]); }
  if (!res.ok) throw new Error('The crew portal answered ' + res.status + ' for ' + path.split('?')[0]);
  if (asText) return res.text();
  var body = await res.json();
  if (body.status && body.status.success === false) throw new Error('The crew portal refused ' + path.split('?')[0]);
  return body.responseData || body;
}
function query(o) { return Object.keys(o).map(function (k) { return k + '=' + encodeURIComponent(o[k]); }).join('&'); }
async function inBatches(list, size, fn) {
  var out = [];
  for (var i = 0; i < list.length; i += size) out = out.concat(await Promise.all(list.slice(i, i + size).map(fn)));
  return out;
}

/** The schedule as { trips, events, scope } for the importer. */
async function collect() {
  var token = (await get('/cis/authn/rs/o2b/token/access/pfc', {}, true)).trim();
  var H = { Authorization: 'Bearer ' + token };
  var pilotId = Importer.pilotIdFromToken(token);
  if (!pilotId) throw new Error('Could not read your employee number from the login.');
  var who = await get(API + 'static/dictionary/pilot-lite/v2/' + pilotId, H);
  var award = Importer.parseAward(who.crewPositionAward);
  if (!award) throw new Error('Could not read your base and aircraft from "' + who.crewPositionAward + '".');

  var year = new Date().getFullYear(), periods = [];
  for (var y = year - 1; y <= year + 1; y++) {
    periods = periods.concat(await get(API + 'static/dictionary/bidperiodschedule/bybaseandyear?' + query({ base: award.base, years: y }), H));
  }
  var windows = Importer.windowsFor(periods, Date.now(), PERIODS_TO_READ, PERIODS_BEFORE);
  if (!windows.length) throw new Error('Today is not in a bid period that the portal lists.');

  var unavailability = [], reserves = [], jumpseats = [], keys = {}, diag = [];
  for (var w = 0; w < windows.length; w++) {
    var win = { pilotId: pilotId, startTm: windows[w].startTm, endTm: windows[w].endTm };
    var act = await get(API + 'crew/activity/v2?' + query(Object.assign({}, win, {
      base: award.base, equipment: award.equipment, seat: award.seat, fetchLocalTime: true, allowedCheckInWindowOnly: false,
      fetchTrainingScheduleEvents: false, fetchAdditionalSegments: false })), H);
    diag.push(win.startTm.slice(0, 10) + ' ' + Object.keys(act).filter(function (k) { return Array.isArray(act[k]); })
      .map(function (k) { return k + ':' + act[k].length; }).join(' '));
    unavailability = unavailability.concat(act.unavailabilityAssignments || []);
    reserves = reserves.concat(act.reserveAssignments || []);
    (act.trips || []).forEach(function (t) { keys[t.number + ' ' + String(t.operatingDate).slice(0, 10)] = { number: t.number, date: String(t.operatingDate).slice(0, 10) }; });
    var js = await get(API + 'crew/activity/jumpseat?' + query(win), H);
    jumpseats = jumpseats.concat(js.jumpseatReservations || []);
  }
  var trips = await inBatches(Object.keys(keys).map(function (k) { return keys[k]; }), 4, async function (k) {
    try {
      return Importer.tripFromApi(await get(API + 'open-time/data-viewer/trip/bytripkey?' + query({
        base: award.base, equipment: award.equipment, operatingDate: k.date, tripNumber: k.number, clientText: 'TR_MOB' }), H));
    } catch (e) { throw new Error(e.message + ' (trip ' + k.number + ' on ' + k.date + ')'); }
  });
  return {
    trips: trips, scope: Importer.scopeOf(windows), diag: diag,
    events: Importer.eventsFromApi({ unavailabilityAssignments: unavailability, reserves: reserves, jumpseats: jumpseats }),
  };
}

global.collectSchedule = collect;
})(typeof window !== 'undefined' ? window : globalThis);
