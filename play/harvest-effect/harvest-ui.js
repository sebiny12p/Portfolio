/* The Harvest Effect — native HTML5/Canvas UI over the TeaVM-compiled Java engine. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var S = null;               // latest engine state snapshot
  var audioOn = true;
  var gridView = false;
  var rtTimer = null;
  var hover = null;
  var nodePos = [];
  var CLIMATE_COL = { GARDEN: '#10b981', ARID: '#d97706', METHANE: '#eab308', VOLCANIC: '#ef4444', BARREN: '#64748b' };
  var TERRAFORM = ['GARDEN', 'ARID', 'METHANE', 'VOLCANIC'];
  var MUTATING = { seed: 1, sequence_genome: 1, terraform: 1, advance: 1, harvest: 1, batch_harvest: 1, relay: 1, deploy_unit: 1, move_unit: 1, dismantle_unit: 1, recharge_unit: 1, jump_flagship: 1, unlock_tech: 1, upgrade_citadel: 1, lockdown_citadel: 1, buy_item: 1, sell_cargo: 1, decode_signal: 1, resolve_dilemma: 1 };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* ---------------- WebAudio synth ---------------- */
  var ac = null, master = null, ambTimer = null;
  function ctx() {
    if (!ac) {
      try { ac = new (window.AudioContext || window.webkitAudioContext)(); master = ac.createGain(); master.gain.value = 0.5; master.connect(ac.destination); } catch (e) { return null; }
    }
    if (ac.state === 'suspended') ac.resume();
    return ac;
  }
  function tone(freq, dur, type, vol, when, slide) {
    var a = ctx(); if (!a) return;
    var t = a.currentTime + (when || 0);
    var o = a.createOscillator(), g = a.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol || 0.2, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  function noise(dur, vol) {
    var a = ctx(); if (!a) return;
    var n = Math.floor(a.sampleRate * dur), b = a.createBuffer(1, n, a.sampleRate), d = b.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var s = a.createBufferSource(), g = a.createGain(); s.buffer = b; g.gain.value = vol || 0.08;
    s.connect(g); g.connect(master); s.start();
  }
  var CHORDS = [[73.42, 146.83, 220, 261.63], [58.27, 146.83, 220, 293.66], [65.41, 130.81, 196, 261.63], [49, 146.83, 233.08, 293.66]];
  var chordIdx = 0;
  function ambienceStep() {
    if (!audioOn) return;
    var c = CHORDS[chordIdx++ % 4];
    c.forEach(function (f) { tone(f, 8.5, 'sine', 0.035); tone(f * 1.004, 8.5, 'triangle', 0.018); });
    [440, 523.25, 587.33, 659.25].forEach(function (f, i) { tone(f * (1 + chordIdx % 2 * 0.12), 1.4, 'sine', 0.03, 1 + i * 2); });
  }
  function ambienceStart() { if (ambTimer || !audioOn) return; ambienceStep(); ambTimer = setInterval(ambienceStep, 8000); }
  function ambienceStop() { clearInterval(ambTimer); ambTimer = null; }
  window.__harvestSfx = function (type, ms) {
    if (!audioOn && type.indexOf('ambience') !== 0) return;
    switch (type) {
      case 'ambience_on': ambienceStart(); break;
      case 'ambience_off': ambienceStop(); break;
      case 'reaper_horn': tone(65, 1.2, 'sawtooth', 0.22, 0, 55); tone(130, 1.2, 'sine', 0.16); tone(98, 1.1, 'square', 0.05); break;
      case 'relay_chime': tone(660, 0.4, 'sine', 0.16); tone(990, 0.45, 'sine', 0.12, 0.12); break;
      case 'seed_pulse': tone(300, 0.28, 'sine', 0.18, 0, 620); break;
      case 'epoch_tick': tone(880, 0.12, 'square', 0.07); tone(660, 0.14, 'square', 0.06, 0.08); break;
      case 'error_buzz': tone(150, 0.3, 'sawtooth', 0.14, 0, 90); break;
      case 'radio_static': noise((ms || 400) / 1000, 0.09); break;
      case 'decryption_chime': [523, 659, 784, 1047].forEach(function (f, i) { tone(f, 0.35, 'sine', 0.13, i * 0.1); }); break;
    }
  };
  window.toggleAudio = function () {
    audioOn = !audioOn;
    var b = $('btn-audio'); b.textContent = 'Audio: ' + (audioOn ? 'ON' : 'OFF'); b.classList.toggle('active', audioOn);
    if (audioOn) ambienceStart(); else ambienceStop();
  };
  window.toggleFullscreen = function () {
    if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
  };

  /* ---------------- Engine calls ---------------- */
  function call(action, s1, s2, i1, i2, i3, i4) {
    var raw = window.__harvestEngine(action, s1 || '', s2 || '', i1 | 0, i2 | 0, i3 | 0, i4 | 0);
    if (action === 'export_save') return raw;
    var res = JSON.parse(raw);
    if (res.state) S = res.state;
    (res.logs || []).forEach(function (l) { log(l, /REJECTED/.test(l) ? 'log-err' : (/COMPLETE|RESTORED|LOCKED|UNLOCKED/.test(l) ? 'log-hi' : '')); });
    if (!res.ok && res.message && (res.logs || []).length === 0) log('[DIRECTIVE REJECTED] ' + res.message, 'log-err');
    if (res.ok && MUTATING[action]) writeSave(0);
    render();
    if (res.modal) showStoryModal(res.modal);
    return res;
  }
  function log(msg, cls) {
    var box = $('comm-log'), d = document.createElement('div');
    if (cls) d.className = cls; d.textContent = msg; box.appendChild(d);
    while (box.children.length > 120) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  }

  /* ---------------- Saves (localStorage) ---------------- */
  function writeSave(slot) {
    try {
      var data = window.__harvestEngine('export_save', '', '', 0, 0, 0, 0);
      localStorage.setItem('harvest_slot_' + slot, JSON.stringify({ t: Date.now(), epoch: S ? S.epoch : 0, eezo: S ? S.eezo : 0, bio: S ? S.biomass : 0, act: S ? S.actTitle : '', data: data }));
      return true;
    } catch (e) { return false; }
  }
  function readSave(slot) { try { return JSON.parse(localStorage.getItem('harvest_slot_' + slot)); } catch (e) { return null; } }
  function mostRecentSlot() {
    var best = -1, bt = 0;
    for (var i = 0; i <= 5; i++) { var s = readSave(i); if (s && s.t > bt) { bt = s.t; best = i; } }
    return best;
  }
  function refreshMenu() { $('btn-menu-continue').disabled = mostRecentSlot() < 0; }
  window.continueCampaign = function () {
    var slot = mostRecentSlot(); if (slot < 0) return;
    loadSlot(slot);
  };
  function loadSlot(slot) {
    var s = readSave(slot); if (!s) return;
    var r = call('import_save', s.data);
    if (r.ok) { closeModal(); enterGame(); }
  }
  window.openSaveLoadModal = function (mode) {
    var h = '<div class="modal-grid">';
    for (var i = (mode === 'save' ? 1 : 0); i <= 5; i++) {
      var s = readSave(i), name = i === 0 ? 'AUTO-SAVE' : 'SLOT ' + i;
      h += '<div class="item-box ' + (s ? 'unlocked' : '') + '"><h4>' + name + '</h4>' +
        (s ? '<div>' + esc(s.act) + '<br>Epoch ' + s.epoch + ' &middot; ' + s.eezo + ' Eezo &middot; ' + s.bio + ' Bio<br><small>' + new Date(s.t).toLocaleString() + '</small></div>' : '<div>Empty slot</div>') +
        '<button class="act-btn ' + (mode === 'save' ? 'green' : 'blue') + '" ' + (mode === 'load' && !s ? 'disabled' : '') + ' onclick="' + (mode === 'save' ? 'doSave(' + i + ')' : 'loadSlotUI(' + i + ')') + '">' + (mode === 'save' ? 'Save here' : 'Load') + '</button></div>';
    }
    openModal(mode === 'save' ? 'Save Campaign' : 'Load Saved Campaign', h + '</div>');
  };
  window.doSave = function (i) { if (writeSave(i)) { log('Campaign saved to Slot ' + i + '.', 'log-hi'); closeModal(); } else log('[SAVE FAILED] Browser storage unavailable.', 'log-err'); };
  window.loadSlotUI = function (i) { loadSlot(i); };

  /* ---------------- Screens ---------------- */
  function enterGame() {
    $('menu-screen').classList.remove('active'); $('game-screen').classList.add('active');
    setTimeout(function () { sizeCanvas(); render(); }, 30);
    setupRealTime();
  }
  window.showMainMenu = function () {
    $('game-screen').classList.remove('active'); $('menu-screen').classList.add('active');
    refreshMenu(); clearInterval(rtTimer); rtTimer = null;
  };
  window.promptNewCampaign = function () {
    openModal('Choose Simulation Time Flow',
      '<div>Select the galaxy time flow. You can switch at any time during play.</div>' +
      '<div class="modal-grid"><div class="item-box"><h4>Turn-Based Mode</h4><div>Classic strategic pace — advance epochs manually.</div><button class="act-btn blue" onclick="startNew(\'TURN_BASED\')">Begin Turn-Based</button></div>' +
      '<div class="item-box"><h4>Real-Time Mode</h4><div>Living galaxy — epochs advance automatically every few seconds.</div><button class="act-btn purple" onclick="startNew(\'REAL_TIME\')">Begin Real-Time</button></div></div>');
  };
  window.startNew = function (mode) {
    closeModal(); $('comm-log').innerHTML = '';
    call('new_game', mode); enterGame();
  };
  function setupRealTime() {
    clearInterval(rtTimer); rtTimer = null;
    if (!S || S.growthMode !== 'REAL_TIME') return;
    rtTimer = setInterval(function () {
      if (!$('game-screen').classList.contains('active') || $('modal-backdrop').classList.contains('open')) return;
      if (S && !S.crucibleDefeat) call('advance');
    }, Math.max(2, S.tickSeconds) * 1000);
  }
  window.toggleTimeMode = function () {
    call('set_growth_mode', S.growthMode === 'REAL_TIME' ? 'TURN_BASED' : 'REAL_TIME'); setupRealTime();
  };

  /* ---------------- Modals ---------------- */
  function openModal(title, html) {
    $('modal-title').textContent = title; $('modal-body').innerHTML = html;
    $('modal-backdrop').classList.add('open');
    ctx();
  }
  window.closeModal = function () { $('modal-backdrop').classList.remove('open'); };
  function showStoryModal(m) {
    var extra = '<button class="act-btn blue" onclick="closeModal()">Acknowledge Directive</button>';
    if (m.type === 'victory' || m.type === 'defeat') extra = '<div class="modal-grid"><button class="act-btn blue" onclick="closeModal()">Continue Observing</button><button class="act-btn purple" onclick="closeModal();promptNewCampaign()">Start New Campaign</button></div>';
    openModal(m.title, '<div class="pre-brief">' + esc(m.body) + '</div>' + extra);
  }
  window.openMissionBriefing = function () { if (S) openModal(S.missionTitle, '<div class="pre-brief">' + esc(S.missionBriefing) + '</div><div><b>Current task:</b> ' + esc(S.missionTask) + '</div><div class="pre-brief">' + esc(S.storyBriefing) + '</div>'); };
  window.openCreditsModal = function () {
    openModal('Transmission Credits', '<div class="pre-brief">THE HARVEST EFFECT\nA Sebiny Labs production.\n\nDesign, engine &amp; story: Sebastian Paris (@sebiny12p)\nJava 8 OOP simulation engine · 613-assertion integration suite\nBrowser build: engine compiled with TeaVM · HTML5 Canvas &amp; WebAudio UI\n\nNon-commercial fan tribute. Mass Effect and related IP belong to BioWare / Electronic Arts.</div>');
  };
  window.openCodexModal = function () {
    var sp = S ? S.species : null;
    if (!sp) { call('get_state'); sp = S.species; }
    var h = '<div class="modal-grid">' + sp.map(function (s) {
      return '<div class="item-box"><h4>' + esc(s.name) + '</h4><div><b>Homeworld:</b> ' + esc(s.homeworld) + '</div><div><b>Trait:</b> ' + esc(s.trait) + '</div><div><i>&ldquo;' + esc(s.quote) + '&rdquo;</i></div></div>';
    }).join('') + '</div>';
    openModal('Reaper Codex — 15 Species', h);
  };
  window.openAlmanacModal = function () {
    var cl = ['GARDEN', 'ARID', 'METHANE', 'VOLCANIC', 'BARREN'], seen = {};
    S.systems.forEach(function (s) { seen[s.climate] = s; });
    openModal('Crop Almanac — Planetary Biomes', '<div class="modal-grid">' + cl.map(function (c) {
      var s = seen[c];
      return '<div class="item-box"><h4 style="color:' + CLIMATE_COL[c] + '">' + esc(s ? s.climateName : c) + '</h4><div>' + esc(s ? s.climateDesc : '') + '</div><div><b>Ideal:</b> ' + esc(s ? s.favorable : '') + '</div></div>';
    }).join('') + '</div>');
  };
  window.openChronicleModal = function () {
    openModal('Ascension Chronicle', '<div class="pre-brief">' + esc(
      'Epoch: ' + S.epoch + ' (' + S.season + ')\nPhenomenon: ' + S.phenomenonTitle + '\nAct: ' + S.actTitle + '\nObjective: ' + S.actObjective +
      '\nCivilizations reaped: ' + S.reaped + '\nEezo: ' + S.eezo + ' (+' + S.passiveDividends + '/epoch)\nBiomass: ' + S.biomass +
      '\nCitadel: ' + S.nexus.tierName + '\nCrucible threat: ' + S.crucibleProgress + '%\nTech researched: ' + S.techs.filter(function (t) { return t.unlocked; }).length + '/' + S.techs.length +
      '\nSignals decoded: ' + S.scanner.signals.filter(function (t) { return t.decoded; }).length + '/' + S.scanner.signals.length) + '</div>');
  };
  window.openTerraformModal = function () {
    var sys = curSys();
    openModal('Terraform ' + sys.name, '<div>Reshape the biome for 75 Eezo.</div><div class="modal-grid">' + TERRAFORM.map(function (c) {
      return '<button class="act-btn ' + (c === sys.climate ? '' : 'green') + '" ' + (c === sys.climate ? 'disabled' : '') + ' onclick="closeModal();doTerraform(\'' + c + '\')">' + c.charAt(0) + c.slice(1).toLowerCase() + '</button>';
    }).join('') + '</div>');
  };
  window.doTerraform = function (c) { call('terraform', c, '', S.selectedSector, S.selectedCluster); };
  window.openTechTreeModal = function () {
    var by = {};
    S.techs.forEach(function (t) { (by[t.branch] = by[t.branch] || []).push(t); });
    var h = Object.keys(by).map(function (b) {
      return '<h4 style="color:var(--cyan)">' + esc(b) + '</h4><div class="modal-grid">' + by[b].map(function (t) {
        var why = t.unlocked ? 'Researched' : (!t.available ? 'Requires ' + t.reqCycle : '');
        return '<div class="item-box ' + (t.unlocked ? 'unlocked' : '') + '"><h4>' + esc(t.name) + '</h4><div>' + esc(t.desc) + '</div><small>' + t.eezo + ' Eezo · ' + t.bio + ' Bio' + (t.pods ? ' · ' + t.pods + ' cargo pod(s)' : '') + (t.prereq ? ' · needs ' + esc(t.prereq) : '') + '</small>' +
          '<button class="act-btn purple" ' + (t.unlocked || !t.available ? 'disabled' : '') + ' onclick="doTech(\'' + t.id + '\')">' + (why || 'Research') + '</button></div>';
      }).join('') + '</div>';
    }).join('');
    openModal('Armada Tech Tree', h);
  };
  window.doTech = function (id) { call('unlock_tech', id); openTechTreeModal(); };
  window.openBioBanksModal = function () {
    openModal('Reaper Bio-Banks — Genome Sequencing', '<div class="modal-grid">' + S.species.map(function (s) {
      return '<div class="item-box ' + (s.sequenced ? 'unlocked' : '') + '"><h4>' + esc(s.name) + '</h4><small>' + esc(s.trait) + '</small>' +
        (s.sequenced ? '<div>Genome sequenced ✔</div>' : '<div>' + s.seqEezo + ' Eezo · ' + s.seqBio + ' Bio' + (s.seqPods ? ' · ' + s.seqPods + ' biomass pod' : '') + '</div><button class="act-btn purple" onclick="doSeq(\'' + s.name + '\')">Sequence</button>') + '</div>';
    }).join('') + '</div>');
  };
  window.doSeq = function (n) { call('sequence_genome', n); openBioBanksModal(); };
  window.openCitadelModal = function () {
    var n = S.nexus;
    var h = '<div class="item-box ' + (n.tier >= 5 ? 'unlocked' : '') + '"><h4>' + esc(n.tierName) + '</h4><div>' + esc(n.tierDesc) + '</div><div>Dividend: +' + n.dividend + ' Eezo/epoch</div>' +
      (n.tier < 5 ? '<button class="act-btn purple" ' + (n.canUpgrade ? '' : 'disabled') + ' onclick="doUpgradeCitadel()">Upgrade (' + n.nextEezo + ' Eezo, ' + n.nextBio + ' Bio)</button>' : '<div>Maximum tier reached.</div>') + '</div>' +
      '<h4 style="color:var(--cyan)">Requisition Exchange (stationing dispatches use the selected system)</h4><div class="modal-grid">' + n.catalog.map(function (c) {
        return '<div class="item-box"><h4>' + esc(c.key) + '</h4><button class="act-btn blue" ' + (S.eezo < c.cost ? 'disabled' : '') + ' onclick="doBuy(\'' + c.key + '\')">' + c.cost + ' Eezo</button></div>';
      }).join('') + '</div>';
    openModal('Citadel Nexus', h);
  };
  window.doUpgradeCitadel = function () { call('upgrade_citadel'); openCitadelModal(); };
  window.doBuy = function (k) { call('buy_item', k); openCitadelModal(); };
  window.triggerLockdown = function () { call('lockdown_citadel'); };
  window.openCargoModal = function () {
    var c = S.cargo;
    openModal('Flagship Cargo Hold (' + c.used + '/' + c.cap + ')', '<div>Specimens: ' + c.specimens + ' · Fleet armor integrity: ' + c.armor + '</div><div class="modal-grid">' + (c.items.length ? c.items.map(function (i) {
      return '<div class="item-box"><h4>' + esc(i.name) + '</h4><small>' + i.cat + ' · ' + i.mass + ' mass</small><button class="act-btn amber" onclick="doSell(' + i.index + ')">Liquidate (+' + i.eezo + ' Eezo)</button></div>';
    }).join('') : '<div>Cargo hold is empty. Harvest a civilization or requisition items at the Citadel.</div>') + '</div>');
  };
  window.doSell = function (i) { call('sell_cargo', '', '', i); openCargoModal(); };
  window.openScannerModal = function () {
    var sg = S.scanner.signals;
    var h = '<div>Tune the sub-space dial to lock carrier waves (±1.5 MHz).</div><div class="item-box"><input type="range" id="freq-range" min="90" max="900" step="0.1" value="250" style="width:100%" oninput="document.getElementById(\'freq-val\').textContent=this.value"><div><b id="freq-val">250</b> MHz <button class="act-btn purple" onclick="doDecode()">Attempt Lock</button></div><div id="decode-fb" class="sub-meta"></div></div><div class="modal-grid">' + sg.map(function (s) {
      return '<div class="item-box ' + (s.decoded ? 'unlocked' : '') + '"><h4>' + (s.discovered || s.decoded ? esc(s.title) : 'Unknown Carrier') + '</h4><small>' + (s.discovered || s.decoded ? esc(s.source) + '<br>' + esc(s.clue) : 'Undiscovered signal') + '</small>' + (s.decoded ? '<div class="pre-brief">' + esc(s.content) + '</div>' : '') + '</div>';
    }).join('') + '</div>';
    openModal('Sub-Space Frequency Tuner', h);
  };
  window.doDecode = function () {
    var f = $('freq-range').value, r = call('decode_signal', '', f);
    if ($('decode-fb') && !r.modal) $('decode-fb').textContent = r.message;
  };
  window.openDilemmaModal = function () {
    var d = S.dilemma; if (!d) return;
    openModal(d.title, '<div class="pre-brief"><b>' + esc(d.speaker) + '</b>\n' + esc(d.text) + '</div><div class="modal-grid">' +
      '<div class="item-box"><h4>' + esc(d.aLabel) + '</h4><div>' + esc(d.aDesc) + '</div><button class="act-btn blue" onclick="doDilemma(\'' + d.actId + '\',\'A\')">Choose</button></div>' +
      '<div class="item-box"><h4>' + esc(d.bLabel) + '</h4><div>' + esc(d.bDesc) + '</div><button class="act-btn purple" onclick="doDilemma(\'' + d.actId + '\',\'B\')">Choose</button></div></div>');
  };
  window.doDilemma = function (id, ch) { var r = call('resolve_dilemma', id, ch); closeModal(); if (r.ok) log(r.message, 'log-hi'); };

  /* ---------------- Actions ---------------- */
  function curSys() { return S.systems[S.selectedSector * 6 + S.selectedCluster]; }
  function selSpecies() { var n = $('sel-species').value; return S.species.filter(function (s) { return s.name === n; })[0] || S.species[0]; }
  window.onSpeciesSelectChange = function () { render(); };
  window.doSeedOrSequence = function () { var sp = selSpecies(); call('seed', sp.name, '', S.selectedSector, S.selectedCluster); };
  window.doAdvanceEpoch = function () { call('advance'); };
  window.doHarvest = function () { call('harvest', '', '', S.selectedSector, S.selectedCluster); };
  window.doBatchHarvest = function () { call('batch_harvest'); };
  window.doDeployRelay = function () { call('relay', '', '', S.selectedSector, S.selectedCluster); };
  window.doDeployUnit = function () { call('deploy_unit', $('sel-unit').value, '', S.selectedSector, S.selectedCluster); };
  window.doJumpFlagship = function () { call('jump_flagship', '', '', S.selectedSector, S.selectedCluster); };
  window.openUnitActionModal = function () {
    var sys = curSys();
    if (!sys.unit) { log('[DIRECTIVE REJECTED] No swarm construct stationed on the selected system.', 'log-err'); return; }
    var dests = S.systems.filter(function (s) { return !s.unit && S.sectors[s.sector].unlocked && !(s.sector === sys.sector && s.cluster === sys.cluster); });
    openModal('Manage ' + sys.unit.name, '<div>Core: ' + sys.unit.energy + '/' + sys.unit.cap + ' EP</div><div class="modal-grid">' +
      '<button class="act-btn green" onclick="closeModal();call2(\'recharge_unit\')">Recharge Core</button>' +
      '<button class="act-btn crimson" onclick="closeModal();call2(\'dismantle_unit\')">Dismantle (salvage)</button></div>' +
      '<div class="item-box"><h4>Relocate</h4><select id="sel-move" class="ui-select">' + dests.map(function (d) { return '<option value="' + d.sector + ',' + d.cluster + '">' + esc(d.name) + ' [' + d.sector + ',' + d.cluster + ']</option>'; }).join('') + '</select><button class="act-btn blue" onclick="doMove()">Relocate Unit</button></div>');
  };
  window.call2 = function (a) { call(a, '', '', S.selectedSector, S.selectedCluster); };
  window.doMove = function () { var v = $('sel-move').value.split(','); closeModal(); call('move_unit', '', '', S.selectedSector, S.selectedCluster, +v[0], +v[1]); };
  window.toggleGalaxyView = function () {
    gridView = !gridView; $('grid-matrix-view').classList.toggle('show', gridView);
    $('galaxy-canvas').style.visibility = gridView ? 'hidden' : 'visible';
    $('map-legend').style.display = gridView ? 'none' : 'flex';
    $('btn-toggle-view').textContent = gridView ? 'Galaxy Radar Map' : '4×6 Grid Matrix';
    render();
  };
  function selectSys(sec, cl) { call('select', '', '', sec, cl); }

  /* ---------------- Rendering ---------------- */
  function render() {
    if (!S) return;
    var sys = curSys(), sp = selSpecies ? null : null;
    $('lbl-flagship').textContent = 'THE HARVEST EFFECT // FLAGSHIP: ' + S.flagshipName + ' [Sector ' + S.flagshipSector + ', Cluster ' + S.flagshipCluster + ']';
    $('lbl-mission').textContent = S.missionTitle;
    $('lbl-task').textContent = S.allMissionsDone ? S.actObjective : S.missionTask;
    $('lbl-season').textContent = S.season;
    $('lbl-epoch').textContent = S.epoch; $('lbl-eezo').textContent = S.eezo; $('lbl-bio').textContent = S.biomass; $('lbl-reaped').textContent = S.reaped;
    $('lbl-div').textContent = S.passiveDividends ? '(+' + S.passiveDividends + '/ep)' : '';
    $('lbl-phenom').textContent = S.phenomenonTitle; $('lbl-phenom').title = S.phenomenonDesc;
    $('btn-time-mode').textContent = 'Mode: ' + (S.growthMode === 'REAL_TIME' ? 'Real-Time' : 'Turn-Based');
    $('lbl-rt-tick').textContent = S.growthMode === 'REAL_TIME' ? 'Auto every ' + S.tickSeconds + 's' : '';
    $('crucible-wrap').classList.toggle('show', S.isCrucibleWar);
    $('lbl-crucible').textContent = S.crucibleProgress + '%'; $('crucible-fill').style.width = S.crucibleProgress + '%';
    $('lbl-citadel-tier').textContent = 'CITADEL // ' + S.nexus.tierName;
    var ld = $('btn-lockdown'); ld.disabled = !S.nexus.lockdownReady; ld.textContent = S.nexus.lockdownActive ? 'Sealed (' + S.nexus.lockdownRem + ')' : (S.nexus.lockdownCd ? 'Cooldown (' + S.nexus.lockdownCd + ')' : 'Arms Lockdown');
    $('btn-dilemma-alert').style.display = S.dilemma ? '' : 'none';
    $('btn-signal-alert').style.display = S.scanner.hasPending ? '' : 'none';
    $('btn-scanner').classList.toggle('pulse-alert', S.scanner.hasPending);
    $('btn-dilemma-alert').classList.add('pulse-alert'); $('btn-signal-alert').classList.add('pulse-alert');
    $('btn-cargo').textContent = 'Cargo (' + S.cargo.used + '/' + S.cargo.cap + ')';

    var civ = sys.civ;
    $('lbl-target').innerHTML = '<strong>TARGET: ' + esc(sys.name) + ' [' + sys.sector + ',' + sys.cluster + ']</strong> &middot; ' + esc(sys.climateName) + ' &middot; ' + (civ ? esc(civ.species) + ' (' + esc(civ.stage) + ' · Pop ' + civ.pop + 'B)' : 'Uninhabited') + (sys.unit ? ' &middot; ' + esc(sys.unit.name) : '');
    $('lbl-target-extra').textContent = 'Relay: ' + (sys.relayActive ? 'ACTIVE' : 'OFFLINE') + (S.sectors[sys.sector].unlocked ? '' : ' · SECTOR LOCKED');

    // species select
    var sel = $('sel-species'), cur = sel.value;
    if (sel.options.length !== S.species.length) { sel.innerHTML = S.species.map(function (s) { return '<option>' + esc(s.name) + '</option>'; }).join(''); if (cur) sel.value = cur; }
    Array.prototype.forEach.call(sel.options, function (o, i) { var s = S.species[i]; o.textContent = s.name + (s.hasProbe ? ' ✦ probe' : (s.sequenced ? '' : ' 🔒 unsequenced')); });
    var spc = selSpecies(), unlocked = S.sectors[sys.sector].unlocked, sb = $('btn-seed');
    $('lbl-seed-affinity').textContent = spc.affinityOnSelected;
    sb.disabled = !!civ || !unlocked || sys.climate === 'BARREN';
    if (!unlocked) sb.textContent = 'Sector Locked'; else if (civ) sb.textContent = 'World Occupied'; else if (sys.climate === 'BARREN') sb.textContent = 'Barren — Terraform First';
    else if (spc.hasProbe) sb.textContent = 'Deploy ' + spc.name + ' Probe (0 E)';
    else if (!spc.sequenced) sb.textContent = 'Sequence ' + spc.name + ' (' + spc.seqEezo + 'E/' + spc.seqBio + 'B)';
    else sb.textContent = 'Plant ' + spc.name + ' (-' + spc.seedCost + ' E)';
    $('btn-terraform').disabled = !unlocked || !!civ;
    $('btn-advance').disabled = S.crucibleDefeat;
    $('btn-harvest').disabled = !civ || !civ.ripe || !unlocked;
    $('btn-batch-harvest').textContent = 'Batch Reap (' + S.ripeCount + ')'; $('btn-batch-harvest').disabled = S.ripeCount === 0;
    $('lbl-ripe-badge').textContent = S.ripeCount ? S.ripeCount + ' ripe' : '';
    $('btn-relay').disabled = !unlocked || sys.relayDeployed; $('btn-relay').textContent = sys.relayDeployed ? 'Relay Beacon Online' : 'Deploy Relay Beacon (-50 Eezo)';
    // units
    var us = $('sel-unit'), ucur = us.value; us.innerHTML = S.units.map(function (u) { return '<option value="' + esc(u.name) + '" ' + (u.unlocked ? '' : 'disabled') + '>' + esc(u.name) + ' (' + u.eezoCost + 'E' + (u.bioCost ? '/' + u.bioCost + 'B' : '') + ')' + (u.unlocked ? '' : ' 🔒') + '</option>'; }).join(''); if (ucur) us.value = ucur;
    $('btn-deploy-unit').disabled = !unlocked || !!sys.unit;
    $('btn-unit-maint').disabled = !sys.unit;
    $('btn-jump-flagship').disabled = !S.canFlagshipJump || !unlocked;
    if (gridView) renderGrid(); else drawGalaxy();
  }
  function renderGrid() {
    var g = $('grid-matrix-view');
    g.innerHTML = S.systems.map(function (s) {
      var un = S.sectors[s.sector].unlocked;
      return '<div class="tile-card ' + (s.sector === S.selectedSector && s.cluster === S.selectedCluster ? 'selected ' : '') + (un ? '' : 'locked ') + (s.civ && s.civ.ripe ? 'ripe' : '') + '" onclick="selectTile(' + s.sector + ',' + s.cluster + ')"><b style="color:' + CLIMATE_COL[s.climate] + '">' + esc(s.name) + '</b><span>[' + s.sector + ',' + s.cluster + '] ' + esc(s.climateName) + '</span><span>' + (s.civ ? esc(s.civ.species) + ' T' + s.civ.tier + (s.civ.ripe ? ' ★' : '') : 'Uninhabited') + '</span><span>' + (s.relayActive ? '⌁ Relay ' : '') + (s.unit ? '⚙ ' + esc(s.unit.name) : '') + (un ? '' : '🔒') + '</span></div>';
    }).join('');
  }
  window.selectTile = function (a, b) { selectSys(a, b); };

  var cv, cx, W = 0, H = 0, dpr = 1, stars = [];
  function sizeCanvas() {
    cv = $('galaxy-canvas'); var st = $('galaxy-stage'); dpr = window.devicePixelRatio || 1;
    W = st.clientWidth; H = st.clientHeight; cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    cx = cv.getContext('2d'); cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    stars = []; for (var i = 0; i < 90; i++) stars.push([Math.random() * W, Math.random() * H, Math.random() * 1.2 + 0.2, Math.random() * 6]);
  }
  function layout() {
    nodePos = []; var mx = W / 2, my = H / 2 + 8, rx = Math.min(W * 0.44, 470), ry = Math.min(H * 0.38, 210);
    var centers = [200, 295, 20, 110]; // degrees: core(left), attican(top), terminus(right), shadow(bottom)
    for (var s = 0; s < 4; s++) {
      for (var c = 0; c < 6; c++) {
        var ang = (centers[s] + (c - 2.5) * 13) * Math.PI / 180, ring = (c % 2 ? 0.66 : 0.9);
        nodePos.push({ x: mx + Math.cos(ang) * rx * ring, y: my + Math.sin(ang) * ry * ring, s: s, c: c });
      }
    }
    return { mx: mx, my: my };
  }
  function drawGalaxy() {
    if (!cx || !S) return; if (!W) sizeCanvas();
    var t = Date.now() / 1000, m = layout();
    cx.clearRect(0, 0, W, H);
    stars.forEach(function (s) { cx.globalAlpha = 0.25 + 0.4 * Math.abs(Math.sin(t * 0.5 + s[3])); cx.fillStyle = '#c7d2fe'; cx.fillRect(s[0], s[1], s[2], s[2]); });
    cx.globalAlpha = 1;
    // sector washes + labels
    var wash = ['rgba(34,211,238,0.07)', 'rgba(245,158,11,0.06)', 'rgba(168,85,247,0.07)', 'rgba(239,68,68,0.06)'];
    for (var s = 0; s < 4; s++) {
      var a = nodePos[s * 6], b = nodePos[s * 6 + 5], mxp = (a.x + b.x) / 2, myp = (a.y + b.y) / 2;
      var g = cx.createRadialGradient(mxp, myp, 4, mxp, myp, 150); g.addColorStop(0, wash[s]); g.addColorStop(1, 'transparent');
      cx.fillStyle = g; cx.fillRect(mxp - 160, myp - 160, 320, 320);
      cx.fillStyle = S.sectors[s].unlocked ? '#cbd5e1' : '#64748b'; cx.font = '600 10.5px Orbitron, monospace'; cx.textAlign = 'center';
      cx.fillText((S.sectors[s].unlocked ? '' : '🔒 ') + 'SECTOR ' + s + ': ' + S.sectors[s].shortName.toUpperCase(), mxp + (s === 0 ? -20 : (s === 2 ? 20 : 0)), myp + (s === 1 ? -ry0(s) : (s === 3 ? ry0(s) : -ry0(s))));
    }
    function ry0() { return Math.min(H * 0.38, 210) * 0.98; }
    // citadel links
    S.systems.forEach(function (sy, i) {
      if (!sy.relayActive) return; var p = nodePos[i];
      cx.strokeStyle = 'rgba(34,211,238,0.35)'; cx.lineWidth = 1.2; cx.setLineDash([5, 5]); cx.lineDashOffset = -t * 14;
      cx.beginPath(); cx.moveTo(m.mx, m.my); cx.lineTo(p.x, p.y); cx.stroke(); cx.setLineDash([]);
    });
    // citadel core
    var cg = cx.createRadialGradient(m.mx, m.my, 2, m.mx, m.my, 34); cg.addColorStop(0, '#e0f2fe'); cg.addColorStop(0.4, 'rgba(139,92,246,0.9)'); cg.addColorStop(1, 'rgba(139,92,246,0)');
    cx.fillStyle = cg; cx.beginPath(); cx.arc(m.mx, m.my, 34, 0, 7); cx.fill();
    cx.strokeStyle = '#a78bfa'; cx.lineWidth = 2; for (var k = 0; k < 5; k++) { var aa = t * 0.3 + k * 1.2566; cx.beginPath(); cx.moveTo(m.mx, m.my); cx.lineTo(m.mx + Math.cos(aa) * 26, m.my + Math.sin(aa) * 26); cx.stroke(); }
    cx.fillStyle = '#ddd6fe'; cx.font = '600 9.5px Orbitron, monospace'; cx.textAlign = 'center'; cx.fillText('CITADEL NEXUS', m.mx, m.my + 50);
    // nodes
    S.systems.forEach(function (sy, i) {
      var p = nodePos[i], un = S.sectors[sy.sector].unlocked, r = 15, col = CLIMATE_COL[sy.climate];
      cx.globalAlpha = un ? 1 : 0.4;
      var sel = sy.sector === S.selectedSector && sy.cluster === S.selectedCluster;
      if (sy.civ && sy.civ.ripe) { cx.fillStyle = 'rgba(253,224,71,' + (0.18 + 0.12 * Math.sin(t * 4)) + ')'; cx.beginPath(); cx.arc(p.x, p.y, r + 9, 0, 7); cx.fill(); }
      var gg = cx.createRadialGradient(p.x - 4, p.y - 4, 1, p.x, p.y, r); gg.addColorStop(0, '#fff'); gg.addColorStop(0.25, col); gg.addColorStop(1, '#0b1020');
      cx.fillStyle = gg; cx.beginPath(); cx.arc(p.x, p.y, r, 0, 7); cx.fill();
      if (sy.civ) { cx.strokeStyle = '#f8fafc'; cx.lineWidth = 2; cx.beginPath(); cx.arc(p.x, p.y, r + 3, -Math.PI / 2, -Math.PI / 2 + (sy.civ.tier + 1) * Math.PI / 2); cx.stroke(); }
      if (sy.relayActive) { cx.strokeStyle = '#22d3ee'; cx.lineWidth = 1.2; cx.beginPath(); cx.arc(p.x, p.y, r + 7, 0, 7); cx.stroke(); }
      if (sy.civ && sy.civ.barrier) { cx.strokeStyle = '#38bdf8'; cx.setLineDash([3, 3]); cx.beginPath(); cx.arc(p.x, p.y, r + 11, 0, 7); cx.stroke(); cx.setLineDash([]); }
      if (sy.civ && sy.civ.heresy) { cx.fillStyle = '#ef4444'; cx.fillRect(p.x + r - 2, p.y - r - 2, 6, 6); }
      if (sy.unit) { cx.fillStyle = sy.unit.active ? '#34d399' : '#94a3b8'; cx.fillRect(p.x - r - 4, p.y + r - 6, 8, 8); }
      if (sel) { cx.strokeStyle = '#22d3ee'; cx.lineWidth = 2; var q = r + 13 + Math.sin(t * 5); cx.strokeRect(p.x - q, p.y - q, q * 2, q * 2); }
      if (S.flagshipSector === sy.sector && S.flagshipCluster === sy.cluster) { cx.fillStyle = '#fbbf24'; cx.font = '700 9px Orbitron'; cx.fillText('◆ SOVEREIGN', p.x, p.y - r - 16); }
      cx.fillStyle = '#e2e8f0'; cx.font = '500 10.5px Inter, sans-serif'; cx.textAlign = 'center'; cx.fillText(sy.name, p.x, p.y + r + 14);
      cx.fillStyle = '#94a3b8'; cx.font = '9.5px Inter, sans-serif'; cx.fillText(sy.civ ? sy.civ.species + ' T' + sy.civ.tier : (un ? 'Uninhabited' : 'Locked'), p.x, p.y + r + 25);
      cx.globalAlpha = 1;
    });
  }
  function hit(ev) {
    var r = cv.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top, best = -1, bd = 26;
    nodePos.forEach(function (p, i) { var d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = i; } });
    return { i: best, x: x, y: y };
  }
  function tipHtml(sy) {
    var h = '<strong>' + esc(sy.name) + '</strong> [' + sy.sector + ',' + sy.cluster + ']<br>Biome: ' + esc(sy.climateName) + '<br>Favorable: ' + esc(sy.favorable) + '<br>';
    if (sy.civ) h += '<b>' + esc(sy.civ.species) + '</b> — ' + esc(sy.civ.stage) + '<br>Pop ' + sy.civ.pop + 'B · Est. yield ' + sy.civ.bioEst + ' Bio / ' + sy.civ.eezoEst + ' Eezo<br><i>' + esc(sy.civ.trait) + '</i>'; else h += 'Uninhabited';
    if (sy.unit) h += '<br>⚙ ' + esc(sy.unit.name) + ' (' + sy.unit.energy + '/' + sy.unit.cap + ' EP)';
    return h;
  }
  function initCanvasEvents() {
    var c = $('galaxy-canvas'), tip = $('map-tooltip');
    c.addEventListener('mousemove', function (e) {
      if (!S) return; var h = hit(e);
      if (h.i >= 0) { tip.innerHTML = tipHtml(S.systems[h.i]); tip.style.display = 'block'; tip.style.left = Math.min(W - 280, h.x + 16) + 'px'; tip.style.top = Math.max(40, Math.min(H - 150, h.y - 20)) + 'px'; } else tip.style.display = 'none';
    });
    c.addEventListener('mouseleave', function () { tip.style.display = 'none'; });
    c.addEventListener('click', function (e) { var h = hit(e); if (h.i >= 0) selectSys(nodePos[h.i].s, nodePos[h.i].c); });
  }

  /* ---------------- Menu backdrop ---------------- */
  function menuBg() {
    var c = $('menu-bg-canvas'), x = c.getContext('2d'), pts = [];
    function rs() { c.width = c.clientWidth; c.height = c.clientHeight; pts = []; for (var i = 0; i < 140; i++) pts.push([Math.random() * c.width, Math.random() * c.height, Math.random() * 1.4 + 0.2, Math.random() * 6]); }
    rs(); window.addEventListener('resize', rs);
    (function loop() {
      if ($('menu-screen').classList.contains('active')) {
        x.clearRect(0, 0, c.width, c.height); var t = Date.now() / 1000;
        pts.forEach(function (p) { x.globalAlpha = 0.2 + 0.6 * Math.abs(Math.sin(t * 0.6 + p[3])); x.fillStyle = p[3] > 4.5 ? '#67e8f9' : '#c4b5fd'; x.fillRect(p[0], p[1], p[2], p[2]); });
        x.globalAlpha = 1;
      }
      requestAnimationFrame(loop);
    })();
  }

  /* ---------------- Boot ---------------- */
  document.addEventListener('keydown', function (e) {
    if (!$('game-screen').classList.contains('active') || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key === 'Escape') closeModal();
    if ($('modal-backdrop').classList.contains('open')) return;
    var k = e.key.toLowerCase();
    if (k === 't') openTechTreeModal(); else if (k === 'n') openCitadelModal(); else if (k === ' ' || k === 'enter') { e.preventDefault(); doAdvanceEpoch(); }
  });
  window.addEventListener('resize', function () { if ($('game-screen').classList.contains('active')) { sizeCanvas(); render(); } });
  document.addEventListener('pointerdown', function first() { ctx(); ambienceStart(); document.removeEventListener('pointerdown', first); });

  function boot() {
    try { main([]); } catch (e) { if (window.main) window.main([]); }
    menuBg(); initCanvasEvents(); refreshMenu();
    call('get_state');
    (function anim() { if ($('game-screen').classList.contains('active') && !gridView && S) drawGalaxy(); requestAnimationFrame(anim); })();
  }
  window.call = call;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
