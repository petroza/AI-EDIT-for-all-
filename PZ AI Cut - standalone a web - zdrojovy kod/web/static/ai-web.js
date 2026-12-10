// AI panel webové verze: průvodce připojením (Claude Desktop / Codex), zadání s předvolbami stopáže a formátu,
// průběh, vytížení počítače. Stav mostu čte z parent.__pzAI (web/ai/bridge.js). Texty jsou česky i anglicky
// podle přepínače jazyka (při přepnutí se panel načte znovu).
try { document.documentElement.lang = parent.TN && parent.TN.lang === 'cs' ? 'cs' : 'en'; } catch (e) { /* jiný původ */ } // dřív vložený skript v ai-web.html (CSP)
(function () {
  'use strict';
  var AI = parent.__pzAI;
  var CS = !!(parent.TN && parent.TN.lang === 'cs');
  var L = function (en, cs) { return CS ? cs : en; };
  var $ = function (id) { return document.getElementById(id); };
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* bez úložiště */ } },
  };
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === 'text') el.textContent = attrs[k];
      else if (k === 'html') el.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on') el[k] = attrs[k];
      else if (attrs[k] !== undefined) el.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return el;
  }
  function copyBtn(getText, label) {
    var b = h('button', { class: 'btn small', text: label || L('Copy', 'Kopírovat') });
    b.onclick = function () {
      var t = getText();
      var done = function () { b.textContent = L('Copied ✓', 'Zkopírováno ✓'); setTimeout(function () { b.textContent = label || L('Copy', 'Kopírovat'); }, 1800); };
      try { navigator.clipboard.writeText(t).then(done, function () { parent.navigator.clipboard.writeText(t).then(done); }); } catch (e) { /* bez schránky */ }
    };
    return b;
  }

  var SITE = location.origin;
  var isMac = /Mac/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');
  var MAGIC = L('Work from the PZ AI Cut panel.', 'Pracuj z panelu PZ AI Cut.');
  /** Otevře v Claude Desktop nový chat s předvyplněnou větou MAGIC (oficiální odkaz claude://claude.ai/new?q=…,
   *  support.claude.com 14729294) – stačí Enter. Musí běžet z kliknutí (Chrome jinak externí aplikaci neotevře). */
  function openClaude() {
    var a = document.createElement('a');
    a.href = 'claude://claude.ai/new?q=' + encodeURIComponent(MAGIC);
    a.target = '_top';
    document.body.appendChild(a); a.click(); a.remove();
    window.__pzOpenedClaude = (window.__pzOpenedClaude || 0) + 1; // pro testy
  }
  /** Připojený jen Codex (ten odkaz na otevření nemá) → poradit větu pro Codex; jinak se otevírá Claude. */
  function codexOnly(S) { var c = (S && S.clients) || []; return c.length ? c.every(function (x) { return /codex/i.test(x); }) : aiKind === 'codex'; }

  /* ---------------- průvodce připojením ---------------- */
  var aiKind = store.get('pzAiKind', 'claude'); // claude | codex
  var macCmd = isMac;
  function claudeSteps() {
    return h('div', {}, [claudeList(), pluginTip()]);
  }
  function claudeList() {
    return h('ol', { class: 'steps' }, [
      h('li', {}, [L('Install ', 'Nainstaluj '), h('a', { href: 'https://claude.ai/download', target: '_blank', rel: 'noopener', text: 'Claude Desktop' }), L(' and sign in.', ' a přihlas se.')]),
      h('li', {}, [
        L('Download the connector:', 'Stáhni konektor:'),
        h('div', { class: 'act' }, [h('a', { class: 'btn primary small', href: 'pz-ai-cut.mcpb', download: 'pz-ai-cut.mcpb', text: L('Download connector', 'Stáhnout konektor') })]),
        h('div', { class: 'sub', html: L(
          'Double-click the downloaded <b>pz-ai-cut.mcpb</b> and click <b>Install</b> in Claude Desktop.<br>Nothing happens? In Claude Desktop open <b>Settings → Extensions → Advanced settings → Install Extension…</b> and choose the file (or drag it into that window).',
          'Dvakrát klikni na stažený <b>pz-ai-cut.mcpb</b> a v Claude Desktop klikni na <b>Instalovat</b>.<br>Nic se nestalo? V Claude Desktop otevři <b>Settings → Extensions → Advanced settings → Install Extension…</b> a vyber soubor (nebo ho do toho okna přetáhni).') }),
      ]),
      h('li', { html: L('Keep this tab open. When Chrome asks about <b>devices on your local network</b>, click <b>Allow</b> – that is how this page talks to Claude Desktop on your computer.',
        'Nech tuhle kartu otevřenou. Až se Chrome zeptá na <b>zařízení v místní síti</b>, klikni na <b>Povolit</b> – tak stránka mluví s Claude Desktop na tvém počítači.') }),
    ]);
  }
  function pluginTip() {
    return h('div', {}, [
      h('details', { class: 'hint', style: 'margin-top:10px' }, [
        h('summary', { style: 'cursor:pointer', text: L('Your company blocks extensions? Use the plugin instead', 'Firma blokuje rozšíření? Použij plugin') }),
        h('div', { style: 'margin-top:6px', html: L(
          '<a href="pz-ai-cut-plugin.zip" download>Download the plugin</a>, then in Claude Desktop: <b>Customize → Plugins → Add → Upload plugin</b> and choose <b>pz-ai-cut-plugin.zip</b>. The plugin works in <b>Cowork</b> (and in the Code tab), not in ordinary chat – write your tasks there.',
          '<a href="pz-ai-cut-plugin.zip" download>Stáhni plugin</a> a v Claude Desktop otevři <b>Customize → Plugins → Add → Upload plugin</b> a vyber <b>pz-ai-cut-plugin.zip</b>. Plugin funguje v <b>Cowork</b> (a v záložce Code), ne v obyčejném chatu – zadání piš tam.') }),
      ]),
    ]);
  }
  function codexSteps() {
    var cmd = macCmd ? 'curl -fsSL ' + SITE + '/codex/install.sh | sh' : 'irm ' + SITE + '/codex/install.ps1 | iex';
    return h('ol', { class: 'steps' }, [
      h('li', {}, [L('Install the ', 'Nainstaluj aplikaci '), h('a', { href: 'https://chatgpt.com/codex', target: '_blank', rel: 'noopener', text: 'Codex' }), L(' app and sign in with ChatGPT.', ' a přihlas se účtem ChatGPT.')]),
      h('li', {}, [
        h('span', { html: macCmd
          ? L('Open <b>Terminal</b> (⌘ Space → Terminal), paste this command and press Enter:', 'Otevři <b>Terminál</b> (⌘ mezerník → Terminál), vlož tenhle příkaz a stiskni Enter:')
          : L('Open <b>PowerShell</b> (Start → type PowerShell → Enter), paste this command and press Enter:', 'Otevři <b>PowerShell</b> (Start → napiš PowerShell → Enter), vlož tenhle příkaz a stiskni Enter:') }),
        h('code', { class: 'code', text: cmd }),
        h('div', { class: 'act' }, [
          copyBtn(function () { return cmd; }, L('Copy command', 'Kopírovat příkaz')),
          h('a', { href: '#', text: macCmd ? L('I have Windows', 'Mám Windows') : L('I have a Mac', 'Mám Mac'), onclick: function (e) { e.preventDefault(); macCmd = !macCmd; renderSetup(); } }),
        ]),
        h('div', { class: 'sub', text: L('It downloads the small connector into your user folder and adds it to Codex settings (a backup of the settings is kept). Nothing else is installed.',
          'Stáhne malý konektor do tvé uživatelské složky a přidá ho do nastavení Codexu (původní nastavení se zálohuje). Nic jiného se neinstaluje.') }),
      ]),
      h('li', { html: L('<b>Quit Codex completely</b> (also from the tray / menu bar) and start it again. Codex connects when you <b>start a conversation</b> in it – write e.g.: <b>' + MAGIC + '</b>',
        '<b>Ukonči Codex úplně</b> (i z lišty u hodin) a spusť ho znovu. Codex se připojí, až v něm <b>začneš konverzaci</b> – napiš třeba: <b>' + MAGIC + '</b>') }),
      h('li', { html: L('Keep this tab open. When Chrome asks about <b>devices on your local network</b>, click <b>Allow</b>.',
        'Nech tuhle kartu otevřenou. Až se Chrome zeptá na <b>zařízení v místní síti</b>, klikni na <b>Povolit</b>.') }),
    ]);
  }
  function renderSetup() {
    var box = $('setupBody');
    if (!box) return;
    box.innerHTML = '';
    box.appendChild(aiKind === 'codex' ? codexSteps() : claudeSteps());
    $('segClaude').className = aiKind === 'claude' ? 'on' : '';
    $('segCodex').className = aiKind === 'codex' ? 'on' : '';
  }
  function setKind(k) { aiKind = k; store.set('pzAiKind', k); renderSetup(); if (AI) render(AI.state); }

  /* ---------------- předvolby stopáže a formátu ---------------- */
  var DUR = [
    { v: '', en: 'Auto', cs: 'Auto' }, { v: '15', en: '15 s' }, { v: '20', en: '20 s' }, { v: '30', en: '30 s' }, { v: '45', en: '45 s' },
    { v: '60', en: '1 min' }, { v: '90', en: '90 s' }, { v: '180', en: '3 min' }, { v: '300', en: '5 min' },
  ];
  var FMT = [
    { v: '', w: 16, hh: 9, en: 'Original', cs: 'Původní', sub: { en: 'as the source', cs: 'jako zdroj' } },
    { v: '9:16', w: 9, hh: 16, en: '9:16 · 1080×1920', sub: { en: 'Reels, TikTok, Shorts, Stories', cs: 'Reels, TikTok, Shorts, Stories' } },
    { v: '4:5', w: 12, hh: 15, en: '4:5 · 1080×1350', sub: { en: 'Instagram / Facebook post', cs: 'příspěvek Instagram / Facebook' } },
    { v: '1:1', w: 14, hh: 14, en: '1:1 · 1080×1080', sub: { en: 'square feed post', cs: 'čtverec do feedu' } },
    { v: '16:9', w: 18, hh: 10, en: '16:9 · 1920×1080', sub: { en: 'YouTube, web, TV', cs: 'YouTube, web, TV' } },
  ];
  var preset = { dur: store.get('pzPresetDur', ''), fmt: store.get('pzPresetFmt', '') };
  function durText(v) { var s = +v; return s >= 60 && s % 60 === 0 ? (s / 60) + ' min' : s + ' s'; }
  function presetSuffix() {
    var parts = [];
    if (preset.dur) parts.push(L('Target length: about ', 'Cílová délka: zhruba ') + durText(preset.dur) + '.');
    if (preset.fmt) {
      var f = FMT.filter(function (x) { return x.v === preset.fmt; })[0];
      parts.push(L('Format: ', 'Formát: ') + f.en + ' (' + (CS ? f.sub.cs : f.sub.en) + ').');
    }
    return parts.join(' ');
  }
  function renderPresets() {
    var dc = $('durChips'); dc.innerHTML = '';
    DUR.forEach(function (d) {
      dc.appendChild(h('button', { class: 'chip' + (preset.dur === d.v ? ' on' : ''), text: CS && d.cs ? d.cs : d.en,
        onclick: function () { preset.dur = d.v; store.set('pzPresetDur', d.v); renderPresets(); } }));
    });
    var fc = $('fmtChips'); fc.innerHTML = '';
    FMT.forEach(function (f) {
      var s = 18 / Math.max(f.w, f.hh);
      fc.appendChild(h('button', { class: 'fmt' + (preset.fmt === f.v ? ' on' : ''), title: f.v ? L('Click = a new sequence in this format right away (from the open sequence, no AI). With a task typed in, the format is only added to the task.', 'Klik = hned nová sekvence v tomto formátu (z otevřené sekvence, bez AI). Když je napsané zadání, formát se jen připíše k němu.') : '',
        onclick: function () {
          preset.fmt = f.v; store.set('pzPresetFmt', f.v); renderPresets();
          // Petr 10. 12.: „když stisknu tohle tlačítko, ať se to hned přepracuje do nové sekvence v požadovaném formátu a už
          // nemusím psát prompt“ – s prázdným zadáním převod hned (lokálně, jako Sekvence → Auto Reframe), jinak jen předvolba
          if (f.v && !$('task').value.trim()) convertNow(f);
        } }, [
        h('span', { class: 'shape' }, [h('i', { style: 'width:' + Math.round(f.w * s) + 'px;height:' + Math.round(f.hh * s) + 'px' })]),
        h('b', { text: f.v || (CS ? 'Původní' : 'Original') }),
      ]));
    });
    var sfx = presetSuffix();
    $('adds').textContent = sfx ? L('Added to the task: ', 'Přidá se k zadání: ') + sfx : '';
    var fo = FMT.filter(function (x) { return x.v === preset.fmt; })[0];
    $('optsSum').textContent = L('Length and format', 'Stopáž a formát') + ' · ' + (preset.dur ? durText(preset.dur) : 'Auto') + ' · ' + (preset.fmt ? fo.v : (CS ? 'původní' : 'original'));
  }

  /* Okamžitý převod otevřené sekvence do formátu (bez AI): nová sekvence, původní zůstává. */
  var DIMS = { '9:16': [9, 16, 1080, 1920], '4:5': [4, 5, 1080, 1350], '1:1': [1, 1, 1080, 1080], '16:9': [16, 9, 1920, 1080] };
  var converting = false;
  var fmtTimer = 0;
  function fmtMsg(text, kind) {
    var el = $('fmtStatus'); if (!el) return;
    el.textContent = text || ''; el.className = 'fmtStatus' + (kind ? ' ' + kind : '');
    clearTimeout(fmtTimer);
    // hotovo / upozornění po chvíli samo zmizí (aby tu nezůstávala zastaralá hláška); průběžný stav (bez druhu) ne
    if (text && kind) fmtTimer = setTimeout(function () { el.textContent = ''; el.className = 'fmtStatus'; }, kind === 'ok' ? 60000 : 20000);
  }
  function convertNow(f) {
    var T = parent.TN, D = DIMS[f.v];
    if (!T || !T.app || !D || !parent.__pzReframe) return;
    if (converting) { fmtMsg(L('Still converting – wait a moment.', 'Ještě převádím – chvilku strpení.'), 'warn'); return; }
    var s = T.app.seq && T.app.seq();
    if (!s) { fmtMsg(L('Open a sequence first – the format applies to the sequence in the Program monitor.', 'Nejdřív otevři sekvenci – formát se použije na sekvenci v Programu.'), 'warn'); return; }
    var has = ['video', 'audio'].some(function (k) { return (s.tracks[k] || []).some(function (t) { return t.clips.length; }); });
    if (!has) { fmtMsg(L('The open sequence is empty.', 'Otevřená sekvence je prázdná.'), 'warn'); return; }
    var r0 = s.width / s.height, r1 = D[0] / D[1];
    if (Math.abs(r0 - r1) < 0.02) { fmtMsg(L('„' + s.name + '“ already is ' + f.v + '.', '„' + s.name + '“ už je ' + f.v + '.'), 'warn'); return; }
    if (r0 < r1) {
      fmtMsg(L('„' + s.name + '“ is narrower (' + s.width + '×' + s.height + ') – ' + f.v + ' can only be made from a wider sequence. Open the original sequence and click again.',
        '„' + s.name + '“ je užší (' + s.width + '×' + s.height + ') – ' + f.v + ' jde udělat jen ze širší sekvence. Otevři původní sekvenci a klikni znovu.'), 'warn');
      return;
    }
    converting = true;
    fmtMsg(L('Converting „' + s.name + '“ to ' + f.v + ' (following faces)…', 'Převádím „' + s.name + '“ na ' + f.v + ' (výřez podle obličejů)…'));
    Promise.resolve().then(function () { return parent.__pzReframe(s, D[0], D[1], D[2], D[3]); }).then(function (r) {
      converting = false;
      fmtMsg(L('Done: new sequence „' + r.name + '“ (' + D[2] + '×' + D[3] + '), the original stays. Check the framing: Sequence → Auto Reframe → Check Framing per Shot.',
        'Hotovo: nová sekvence „' + r.name + '“ (' + D[2] + '×' + D[3] + '), původní zůstává. Výřez zkontroluješ v Sekvence → Auto Reframe → Kontrola výřezu po záběrech.'), 'ok');
    }, function (e) {
      converting = false;
      fmtMsg((CS ? 'Převod se nepovedl: ' : 'Conversion failed: ') + (e && e.message || e), 'err');
    });
  }

  /* SOCKY: automat pro sociální sítě bez AI – 9:16, 4:5 a 1:1 otevřené sekvence, každé s titulky z přepisu (bridge.js __pzSocky). */
  function sockyNow() {
    if (!parent.__pzSocky) return;
    if (converting) { fmtMsg(L('Still converting – wait a moment.', 'Ještě převádím – chvilku strpení.'), 'warn'); return; }
    converting = true;
    fmtMsg(L('Socky: starting…', 'Socky: začínám…'));
    parent.__pzSocky(function (t) { fmtMsg(t); }).then(function (r) {
      converting = false;
      fmtMsg(L('Socky done: ' + r.names.length + ' new sequence(s) (' + r.names.join(', ') + '), ' + r.captions + ' with captions; the original stays.' + (r.notes.length ? ' ' + r.notes.join('; ') + '.' : '') + ' Check the framing: Sequence → Auto Reframe → Check Framing per Shot.',
        'Socky hotovo: ' + r.names.length + ' nové sekvence (' + r.names.join(', ') + '), ' + r.captions + ' s titulky; původní zůstává.' + (r.notes.length ? ' ' + r.notes.join('; ') + '.' : '') + ' Výřez zkontroluješ v Sekvence → Auto Reframe → Kontrola výřezu po záběrech.'), r.captions < r.names.length ? 'warn' : 'ok');
    }, function (e) {
      converting = false;
      fmtMsg((CS ? 'Socky se nepovedly: ' : 'Socky failed: ') + (e && e.message || e), 'err');
    });
  }

  /* Socky: AI sama zvolí nejvhodnější stopáž a vystřihne to, co je pro sítě ideální; formáty a titulky pak udělá aplikace (bridge.js). */
  var SOCKY_P = {
    en: 'Socky – the best cut for social media, fully automatic. From this material pick the best part and choose the length yourself according to the content (usually 20–45 s): one complete thought that stands on its own, a strong hook in the first 3 seconds, ending on a clean pause. Do not cut a word or a sentence in the middle; remove filler, slips and long pauses but let the punchline breathe. Make ONE new sequence (build_sequence_from_transcript), check it with audit_sequence and fix what it reports (swap sentences). Do NOT add captions, a headline or any graphics, and do not reframe – the app makes 9:16, 4:5 and 1:1 with captions itself once you call report_task with done. Finish with a short note: which sentences you used and why.',
    cs: 'Socky – nejlepší výsek pro sociální sítě, plně automaticky. Z tohoto materiálu vyber to nejlepší a stopáž zvol sám podle obsahu (obvykle 20–45 s): jedna celá myšlenka, která obstojí sama, silný hák v prvních 3 sekundách, konec v čisté pauze. Neutínej slovo ani větu; vyhoď vatu, přeřeknutí a dlouhé pauzy, ale nech pointě vydechnout. Udělej JEDNU novou sekvenci (build_sequence_from_transcript), zkontroluj ji přes audit_sequence a oprav, co hlásí (vyměň věty). NEPŘIDÁVEJ titulky, nadpis ani žádnou grafiku a nepřevádíš formát – 9:16, 4:5 a 1:1 s titulky udělá aplikace sama, až zavoláš report_task s done. Na konci stručně napiš, které věty jsi použil a proč.'
  };
  var sockyNext = false;
  function sockyDoneText(r, from) {
    return L('Socky done' + (from ? ' from „' + from + '“' : '') + ': ' + r.names.length + ' new sequence(s) (' + r.names.join(', ') + '), ' + r.captions + ' with captions; the original stays.' + (r.notes.length ? ' ' + r.notes.join('; ') + '.' : '') + ' Check the framing: Sequence → Auto Reframe → Check Framing per Shot.',
      'Socky hotovo' + (from ? ' z „' + from + '“' : '') + ': ' + r.names.length + ' nové sekvence (' + r.names.join(', ') + '), ' + r.captions + ' s titulky; původní zůstává.' + (r.notes.length ? ' ' + r.notes.join('; ') + '.' : '') + ' Výřez zkontroluješ v Sekvence → Auto Reframe → Kontrola výřezu po záběrech.');
  }
  var sockyShown = null;
  function showSockyMsg(m) {
    if (!m || m === sockyShown) return;
    sockyShown = m;
    if (m.phase === 'working') fmtMsg(m.text.replace(/^Socky: /, CS ? 'Socky: ' : 'Socky: '));
    else if (m.phase === 'done') fmtMsg(sockyDoneText(m.r, m.from), m.r.captions < m.r.names.length ? 'warn' : 'ok');
    else fmtMsg((CS ? 'Socky se nepovedly: ' : 'Socky failed: ') + m.text, 'err');
  }
  /* Klik na Socky: je-li AI připojená, dostane vnitřní zadání (stopáž i výběr střihu si zvolí sama) a po jeho dokončení
   * aplikace sama převede výsledek na 9:16, 4:5 a 1:1 s titulky; bez AI se jen převede otevřená sekvence. */
  function sockyClick() {
    var st = AI && AI.state;
    if (st && st.state === 'connected') {
      sockyNext = true; preset.dur = ''; preset.fmt = ''; renderPresets();
      $('task').value = CS ? SOCKY_P.cs : SOCKY_P.en;
      sendLock = 0; $('send').onclick();
      fmtMsg(L('Socky: the AI is choosing the best cut and its length; then the app makes 9:16, 4:5 and 1:1 with captions.', 'Socky: AI vybírá nejlepší výsek a jeho stopáž; pak aplikace udělá 9:16, 4:5 a 1:1 s titulky.'));
    } else {
      fmtMsg(L('The AI is not connected – Socky converts just the open sequence (picking the best cut is the AI\'s job).', 'AI není připojená – Socky převedou jen otevřenou sekvenci (výběr nejlepšího výseku dělá AI).'));
      sockyNow();
    }
  }

  var QUICK = [
    { en: 'Socials', cs: 'Socky', auto: true },
    { en: 'Teaser', cs: 'Upoutávka', dur: '20', fmt: '9:16', p: { en: 'Make a news-style teaser: 2–4 short strong beats, a hook right at the start, tension at the end. New sequence with captions and a short headline at the top.', cs: 'Udělej upoutávku ve stylu zpravodajství: 2–4 krátké silné údery, hák hned na začátku, napětí na konec. Nová sekvence s titulky a krátkým nadpisem nahoře.' } },
  ];

  /* ---------------- stavba panelu ---------------- */
  function build() {
    var pane = $('pane');
    pane.appendChild(h('div', { class: 'card', id: 'setup' }, [
      h('h3', { text: L('Connect your AI', 'Připoj svou AI') }),
      h('div', { class: 'seg' }, [
        h('button', { id: 'segClaude', text: 'Claude Desktop', onclick: function () { setKind('claude'); } }),
        h('button', { id: 'segCodex', text: 'Codex (ChatGPT)', onclick: function () { setKind('codex'); } }),
      ]),
      h('div', { id: 'setupBody' }),
      h('div', { class: 'wait', id: 'wait' }, [h('span', { class: 'dot' }), h('span', { id: 'waitText', class: 'grow' }), h('button', { class: 'btn small', text: L('Try again', 'Zkusit znovu'), onclick: function () { if (AI) AI.retry(); } })]),
    ]));
    pane.appendChild(h('div', { class: 'card hidden', id: 'start' }, [
      h('div', { id: 'startText' }),
      h('code', { class: 'code', text: MAGIC }),
      h('div', { class: 'act row', style: 'margin-top:6px' }, [copyBtn(function () { return MAGIC; }), h('span', { class: 'hint', text: L('Or write your request straight into the AI app.', 'Nebo napiš zadání rovnou do aplikace AI.') })]),
    ]));

    pane.appendChild(h('div', { class: 'label', text: L('Task', 'Zadání') }));
    pane.appendChild(h('textarea', { id: 'task', placeholder: L('E.g.: Pick the best moments and make an edit for Instagram.  (Enter = send, Shift+Enter = new line)', 'Např.: Vyber nejlepší momenty a udělej sestřih pro Instagram.  (Enter = odeslat, Shift+Enter = nový řádek)') }));
    var quick = h('div', { class: 'quick' });
    QUICK.forEach(function (q) {
      quick.appendChild(h('button', { id: q.en === 'Captions' ? 'qCap' : undefined, text: CS ? q.cs : q.en, onclick: function () {
        if (q.auto) { sockyClick(); return; }
        // bez připojené AI udělá titulky aplikace sama z přepisu (Sekvence → Titulky → Vytvořit titulky z přepisu)
        if (q.en === 'Captions' && !(AI && AI.state.state === 'connected') && parent.TN && parent.TN.app) { parent.TN.app.cmd('captionsFromTranscript'); return; }
        $('task').value = CS ? q.p.cs : q.p.en;
        if (!q.keep) { preset.dur = q.dur; preset.fmt = q.fmt; store.set('pzPresetDur', q.dur); store.set('pzPresetFmt', q.fmt); }
        else { preset.dur = ''; preset.fmt = ''; }
        renderPresets(); $('task').focus();
      } }));
    });
    pane.appendChild(quick);
    pane.appendChild(h('div', { class: 'fmtStatus', id: 'fmtStatus' }));
    pane.appendChild(h('details', { class: 'opts', id: 'opts' }, [
      h('summary', { id: 'optsSum' }),
      h('div', { class: 'optsBody' }, [
        h('div', { class: 'ttl', text: L('Length', 'Stopáž') }), h('div', { class: 'chips', id: 'durChips' }),
        h('div', { class: 'ttl', text: L('Format', 'Formát') }), h('div', { class: 'fmts', id: 'fmtChips' }),
        h('div', { class: 'adds', id: 'adds' }),
        h('div', { class: 'hint', text: L('Only for your own tasks – Socky choose the length and make all formats themselves. A format click with an empty task converts the open sequence right away.', 'Jen pro vlastní zadání – Socky si stopáž zvolí samy a udělají všechny formáty. Klik na formát s prázdným zadáním hned převede otevřenou sekvenci.') }),
      ]),
    ]));
    pane.appendChild(h('div', { class: 'queue hidden', id: 'queue' }));
    pane.appendChild(h('div', { class: 'aiNow', id: 'aiNow' }, [h('span', { class: 'ndot', id: 'aiNowDot' }), h('span', { id: 'aiNowText', class: 'grow' })]));
    pane.appendChild(h('div', { class: 'row hidden' }, [h('button', { class: 'btn primary grow', id: 'send', text: L('Send to AI', 'Poslat AI') })]));
    pane.appendChild(h('div', { class: 'row hidden', id: 'stopRow' }, [h('button', { class: 'btn grow stopbtn', id: 'stopBtn', text: L('■ Stop now', '■ Zastavit hned'), title: L('Cancels the waiting tasks and tells the AI to stop – nothing more will be changed in the project.', 'Zruší čekající zadání a řekne AI, ať přestane – v projektu se už nic dalšího nezmění.'), onclick: function () {
      var n = AI && AI.stop ? AI.stop() : 0;
      showWarn(n ? L('Stopped. The AI gets a STOP on its next step and changes nothing more; the waiting tasks are cancelled. Already finished changes stay – undo them with Ctrl+Z.', 'Zastaveno. AI dostane při dalším kroku STOP a už nic nezmění; čekající zadání jsou zrušená. Co už se stihlo, zůstává – vrať Ctrl+Z.') : L('Nothing is running.', 'Nic neběží.'));
    } })]));
    pane.appendChild(h('div', { class: 'hint warn hidden', id: 'sendWarn' }, [h('div', { id: 'sendWarnText' }), h('div', { class: 'row hidden', id: 'sendWarnAct', style: 'margin-top:6px' }, [
      h('button', { class: 'btn small', id: 'reopen', text: L('Open Claude again', 'Otevřít Claude znovu'), onclick: function () { openClaude(); } }),
      copyBtn(function () { return MAGIC; }, L('Copy the sentence', 'Zkopírovat větu')),
    ])]));

    pane.appendChild(h('div', { id: 'result', class: 'card result hidden' }, [
      h('div', { class: 'rhead' }, [h('span', { class: 'rlabel', text: L('Result', 'Výsledek') }), h('b', { id: 'resultName' })]),
      h('div', { class: 'row', style: 'margin-top:8px' }, [
        h('button', { class: 'btn small', id: 'resPlay', text: L('▶ Play', '▶ Přehrát') }),
        h('button', { class: 'btn small', id: 'resStyle', text: L('Text on video…', 'Text v obraze…') }),
        h('span', { class: 'grow' }),
        h('button', { class: 'btn small', id: 'resExportAll', text: L('Export all formats…', 'Exportovat vše…') }),
        h('button', { class: 'btn small primary', id: 'resExport', text: L('Export…', 'Exportovat…') }),
      ]),
    ]));
    pane.appendChild(h('div', { id: 'prog', class: 'card hidden' }, [h('div', { id: 'progText', class: 'dim' }), h('div', { class: 'bar' }, [h('i', { id: 'progBar' })])]));
    pane.appendChild(h('div', { class: 'card' }, [h('h3', { text: L('Activity', 'Průběh') }), h('div', { class: 'log', id: 'log' }, [h('div', { class: 'call', text: L('Nothing yet.', 'Zatím nic.') })])]));
    pane.appendChild(h('div', { class: 'card', id: 'resCard' }, [
      h('h3', { text: L('Computer load', 'Vytížení počítače') }),
      h('div', { class: 'res', id: 'res' }),
    ]));
    pane.appendChild(h('div', { class: 'row', id: 'qualityRow' }, [
      h('span', { class: 'dim grow', text: L('Speech recognition', 'Rozpoznávání řeči') }),
      h('select', { id: 'quality' }, [h('option', { value: 'accurate', text: L('Accurate – fewer mistakes', 'Přesné – méně chyb') }), h('option', { value: 'standard', text: L('Standard – faster', 'Standardní – rychlejší') })]),
    ]));
    pane.appendChild(h('label', { class: 'row', id: 'autoRow', style: 'cursor:pointer' }, [h('input', { type: 'checkbox', id: 'auto' }), h('span', { class: 'grow', text: L('Transcribe new videos automatically', 'Automaticky přepisovat nová videa') })]));
    pane.appendChild(h('div', { class: 'privacy', id: 'privacy', text: L('Your video, audio and projects stay on this computer. Speech is transcribed here, even without AI; the AI only receives the text of the transcript.',
      'Video, zvuk i projekty zůstávají na tomto počítači. Řeč se přepisuje tady, i bez AI; AI dostane jen text přepisu.') }));
  }

  /* ---------------- záložky: Zadání | Připojení ---------------- */
  var tab = null, autoSwitched = false;
  function makeTabs() {
    var pane = $('pane');
    var bar = h('div', { class: 'tabs' }, [
      h('button', { id: 'tabTask', text: L('Task', 'Zadání'), onclick: function () { showTab('task'); } }),
      h('button', { id: 'tabConn' }, [h('span', { class: 'tdot', id: 'tdot' }), L('Connection', 'Připojení')]),
    ]);
    bar.lastChild.onclick = function () { showTab('conn'); };
    var task = h('div', { class: 'tabbody', id: 'bodyTask' }), conn = h('div', { class: 'tabbody', id: 'bodyConn' });
    var connIds = ['setup', 'start', 'qualityRow', 'autoRow', 'resCard', 'privacy'];
    Array.prototype.slice.call(pane.children).forEach(function (el) { (connIds.indexOf(el.id) >= 0 ? conn : task).appendChild(el); });
    pane.appendChild(bar); pane.appendChild(task); pane.appendChild(conn);
    showTab(AI && AI.state && AI.state.state === 'connected' ? 'task' : 'conn');
  }
  function showTab(t) {
    tab = t;
    $('bodyTask').classList.toggle('hidden', t !== 'task');
    $('bodyConn').classList.toggle('hidden', t !== 'conn');
    $('tabTask').className = t === 'task' ? 'on' : '';
    $('tabConn').className = t === 'conn' ? 'on' : '';
  }

  /* ---------------- vytížení ---------------- */
  var res = { mem: null, memKind: '', cpu: null, engine: null };
  var CPU = { nominal: [0.15, L('low', 'nízké')], fair: [0.45, L('medium', 'střední')], serious: [0.75, L('high', 'vysoké')], critical: [1, L('critical', 'kritické')] };
  function gb(b) { return b >= 1e9 ? (b / 1e9).toFixed(1).replace('.', CS ? ',' : '.') + ' GB' : Math.round(b / 1e6) + ' MB'; }
  function renderRes() {
    var box = $('res'); box.innerHTML = '';
    var dm = navigator.deviceMemory; // Chrome zaokrouhluje a strop je 8 GB
    var memRow = res.memKind === 'na' ? L('not available in this browser', 'v tomto prohlížeči nejde zjistit') : res.mem == null ? L('measuring…', 'měřím…') : gb(res.mem);
    var memBar = res.mem != null && dm ? Math.min(1, res.mem / (dm * 1e9)) : null;
    box.appendChild(h('span', { class: 'k', text: L('Tab memory (RAM)', 'Paměť karty (RAM)') }));
    box.appendChild(h('div', { class: 'meter' }, [memBar == null ? null : h('div', { class: 'bar' + (memBar > .8 ? ' crit' : memBar > .55 ? ' hi' : '') }, [h('i', { style: 'width:' + Math.round(memBar * 100) + '%' })]), h('span', { text: memRow })]));
    var c = res.cpu && CPU[res.cpu];
    box.appendChild(h('span', { class: 'k', text: L('CPU load', 'Zatížení procesoru') }));
    box.appendChild(h('div', { class: 'meter' }, c ? [h('div', { class: 'bar' + (res.cpu === 'critical' ? ' crit' : res.cpu === 'serious' ? ' hi' : '') }, [h('i', { style: 'width:' + Math.round(c[0] * 100) + '%' })]), h('span', { text: c[1] + ' · ' + (navigator.hardwareConcurrency || '?') + L(' cores', ' jader') })]
      : [h('span', { text: (('PressureObserver' in window) ? L('measuring… · ', 'měřím… · ') : L('not available · ', 'nejde zjistit · ')) + (navigator.hardwareConcurrency || '?') + L(' cores', ' jader') })]));
  }
  function measureMem() {
    if (document.hidden) return;
    var P = parent.performance;
    if (parent.crossOriginIsolated && P.measureUserAgentSpecificMemory) {
      P.measureUserAgentSpecificMemory().then(function (r) { res.mem = r.bytes; res.memKind = 'all'; renderRes(); }, fallback);
    } else fallback();
    // performance.memory je v Chrome hrubě zaokrouhlené a jen za JavaScript – radši nic než zavádějící číslo
    function fallback() { res.mem = null; res.memKind = 'na'; renderRes(); }
  }
  function startRes() {
    renderRes();
    measureMem();
    setInterval(measureMem, 15000);
    try {
      if ('PressureObserver' in window) {
        var po = new PressureObserver(function (recs) { var r = recs[recs.length - 1]; if (r) { res.cpu = r.state; renderRes(); } });
        po.observe('cpu', { sampleInterval: 2000 }).catch(function () { /* nepodporováno */ });
      }
    } catch (e) { /* bez Compute Pressure */ }
  }

  /* ---------------- stav ---------------- */
  function fmtTime(t) { var d = new Date(t); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  var STATIC = {
    'AI took the task': 'AI si zadání převzala',
    'The AI is already working on this task – not sent again': 'Na tomhle zadání AI už pracuje – podruhé se neposlalo',
    'The same task is already waiting – not sent again': 'Stejné zadání už čeká – podruhé se neposlalo',
    'Waiting task cancelled': 'Čekající zadání zrušeno',
    'Claude Desktop connected': 'Claude Desktop připojen', 'Claude connected': 'Claude připojen', 'Codex connected': 'Codex připojen',
    'Claude disconnected': 'Claude odpojen', 'Codex disconnected': 'Codex odpojen', 'Claude Desktop disconnected': 'Claude Desktop odpojen',
  };
  // čekající zadání (víc odeslaných najednou / omylem): AI je udělá po jednom, každé jde zrušit
  function renderQueue(S) {
    var q = $('queue');
    if (!q) return;
    var list = S.tasks || [];
    q.classList.toggle('hidden', !list.length);
    q.innerHTML = '';
    if (!list.length) return;
    q.appendChild(h('div', { class: 'qh', text: L('Waiting for the AI (' + list.length + ')', 'Čeká na AI (' + list.length + ')') + (S.working ? L(' – after the current task', ' – až po rozdělaném') : '') }));
    list.forEach(function (t, i) {
      var txt = t.text.split('\n')[0];
      q.appendChild(h('div', { class: 'qi' }, [
        h('span', { class: 'qn', text: (i + 1) + '.' }),
        h('span', { class: 'qt', text: txt.length > 110 ? txt.slice(0, 107) + '…' : txt, title: t.text }),
        h('button', { class: 'qx', text: '✕', title: L('Cancel this task', 'Zrušit toto zadání'), onclick: function () { if (AI && AI.removeTask) AI.removeTask(t.id); } }),
      ]));
    });
    if (list.length > 1) q.appendChild(h('div', { class: 'qnote', text: L('The AI does them one by one. Sent by mistake? Cancel it with ✕.', 'AI je udělá postupně, jedno po druhém. Omylem odeslané zruš ✕.') }));
  }
  function render(S) {
    renderQueue(S);
    if ($('stopRow')) $('stopRow').classList.toggle('hidden', !((S.tasks && S.tasks.length) || S.working));
    var on = S.state === 'connected';
    var who = (S.clients && S.clients.length) ? S.clients.join(' + ') : 'AI';
    var many = S.clients && S.clients.length > 1;
    $('pill').textContent = on ? who + L(' connected', many ? ' připojeni' : ' připojen') : L('AI not connected', 'AI není připojena');
    $('pill').className = 'pill' + (on ? ' on' : '');
    $('setup').classList.toggle('hidden', on);
    $('tdot').className = 'tdot' + (on ? ' on' : '');
    // první otevření: bez připojení rovnou Připojení; jakmile se AI připojí, jednou přepnout na Zadání
    if (on && !autoSwitched && tab === 'conn') { autoSwitched = true; showTab('task'); }
    $('start').classList.toggle('hidden', !on);
    if (on && $('sendWarn')) $('sendWarn').classList.add('hidden');
    if (on) $('startText').textContent = L('To let ' + who + ' take tasks from this panel, write to ' + (many ? 'one of them' : 'it') + ' once:',
      many ? 'Úkoly z tohoto panelu si začne brát ten z nich (' + who + '), kterému jednou napíšeš:' : who + ' si začne brát úkoly z tohoto panelu, když mu jednou napíšeš:');
    if ($('sendWarn') && !(S.tasks && S.tasks.length)) $('sendWarn').classList.add('hidden'); // zadání převzato / smazána (Nový projekt) → hláška pryč
    if (on) try { localStorage.setItem('pzEverConnected', '1'); } catch (e) { /* bez úložiště */ }
    var app = codexOnly(S) ? 'Codex' : 'Claude';
    $('aiNowDot').className = 'ndot' + (S.listening ? ' on' : on ? ' idle' : '');
    $('aiNowText').textContent = S.listening ? L(app + ' is ready – send a task and it starts right away.', app + ' je připravený – po odeslání se hned pustí do práce.')
      : on ? (app === 'Codex' ? L('After sending, write in Codex: ' + MAGIC, 'Po odeslání napiš v Codexu: ' + MAGIC) : L('After sending, Claude opens with the request ready – just press Enter there.', 'Enter odešle zadání, Claude se otevře s textem – v něm stiskni Enter.'))
        : L('The AI is not connected – see the Connection tab.', 'AI není připojená – nastav ji v záložce Připojení.');
    $('aiNow').classList.toggle('hidden', !!($('fmtStatus') && $('fmtStatus').textContent) || !!(S.tasks && S.tasks.length));
    if ($('qCap')) { $('qCap').textContent = on ? L('Captions', 'Titulky') : L('Captions (no AI)', 'Titulky (bez AI)'); $('qCap').title = on ? '' : L('Creates captions from the transcript right here – no AI needed.', 'Vytvoří titulky z přepisu rovnou tady – AI není potřeba.'); }
    $('send').textContent = on && S.clients && S.clients.length === 1 ? L('Send to ' + who, 'Poslat do ' + who) : L('Send to AI', 'Poslat AI');
    var blocked = S.state === 'blocked';
    $('wait').className = 'wait' + (blocked ? ' bad' : '');
    $('waitText').textContent = blocked
      ? L('Chrome blocked the connection. Click the icon left of the address bar → Site settings → allow "Local network access", then reload the page.',
        'Chrome spojení zablokoval. Klikni na ikonu vlevo od adresy → Nastavení webu → povol „Přístup k místní síti“ a načti stránku znovu.')
      : aiKind === 'codex'
        ? L('Waiting for Codex… it connects once a conversation in Codex is running.', 'Čekám na Codex… připojí se, jakmile v něm běží konverzace.')
        : L('Waiting for the connection… it is checked automatically.', 'Čekám na připojení… zkouší se to samo.');
    showSockyMsg(S.sockyMsg);
    var res = S.result;
    $('result').classList.toggle('hidden', !res);
    if (res) {
      $('resultName').textContent = res.name;
      // „Exportovat vše“ jen když od sekvence existují další formáty (9x16 / 4x5 / 1x1)
      var base = res.name.replace(/ (9x16|4x5|1x1)( \d+)?$/, ''), seqs = (parent.TN && parent.TN.app.project.sequences) || [];
      var n = ['9x16', '4x5', '1x1'].filter(function (f) { return seqs.some(function (q) { return q.name === base + ' ' + f || q.name.indexOf(base + ' ' + f + ' ') === 0; }); }).length;
      $('resExportAll').classList.toggle('hidden', n < 2);
    }
    if (S.progress) {
      $('prog').classList.remove('hidden');
      $('progText').textContent = S.progress.text;
      $('progBar').style.width = Math.round((S.progress.p || 0) * 100) + '%';
    } else $('prog').classList.add('hidden');
    var log = $('log');
    if (S.log.length) {
      log.innerHTML = '';
      var merged = [];
      S.log.slice(-60).forEach(function (e) {
        var last = merged[merged.length - 1];
        if (last && last.kind === e.kind && last.text === e.text) { last.n++; last.t = e.t; } else merged.push({ kind: e.kind, text: e.text, t: e.t, n: 1 });
      });
      merged.forEach(function (e) {
        var txt = CS && STATIC[e.text] ? STATIC[e.text] : e.text;
        log.appendChild(h('div', { class: e.kind, text: fmtTime(e.t) + '  ' + (e.kind === 'task' ? '▶ ' : e.kind === 'ok' ? '✔ ' : e.kind === 'err' ? '✖ ' : '') + txt + (e.n > 1 ? '  ×' + e.n : '') }));
      });
      log.scrollTop = log.scrollHeight;
    }
    if ($('quality').value !== S.quality) $('quality').value = S.quality;
    $('auto').checked = !!S.auto;
  }

  build();
  if ($('collapse')) { $('collapse').title = L('Collapse the AI panel (F4)', 'Sbalit panel AI (F4)'); $('collapse').onclick = function () { if (parent.TN && parent.TN.app) parent.TN.app.cmd('toggleAi'); }; }
  makeTabs();
  renderSetup();
  renderPresets();
  startRes();
  var sendLock = 0;
  $('send').onclick = function () {
    var text = $('task').value.trim();
    if (!text) { $('task').focus(); return; }
    // dvojklik / Ctrl+Enter dvakrát rychle za sebou = jedno zadání
    if (Date.now() < sendLock) return;
    sendLock = Date.now() + 1500;
    var sfx = presetSuffix();
    if (sfx) text += '\n' + sfx;
    var st = AI && AI.state, conn = !!st && st.state === 'connected', ready = !!st && st.listening;
    var ever = false; try { ever = localStorage.getItem('pzEverConnected') === '1'; } catch (e) { /* bez úložiště */ }
    var codex = codexOnly(st);
    var added = AI ? AI.addTask(text, { socky: sockyNext }) : null;
    sockyNext = false;
    if (added && added.dup) {
      showWarn(added.working ? L('The AI is already working on this exact task – it was not sent again.', 'Na přesně tomhle zadání AI už pracuje – podruhé se neposlalo.')
        : L('The same task is already waiting – it was not sent again.', 'Stejné zadání už čeká – podruhé se neposlalo.'));
      $('task').value = '';
      return;
    }
    // Nikdo zadání z panelu nebere (neběží konverzace „Pracuj z panelu…“) → otevřít Claude s připravenou větou, stačí Enter.
    // Bez připojení jen když tu konektor už někdy běžel (Claude Desktop je vypnutý – odkaz ho spustí a konektor se připojí).
    if (!ready && !codex && (conn || ever)) {
      openClaude();
      showWarn(L('Claude is opening with the sentence „' + MAGIC + '“ ready – press Enter there. Claude then picks up your task and starts. (The first time, Chrome asks whether to open Claude – click Open.)',
        'Otevírám Claude s připravenou větou „' + MAGIC + '“ – v něm stiskni Enter. Claude si pak zadání vyzvedne a pustí se do práce. (Poprvé se Chrome zeptá, jestli otevřít Claude – klikni na Otevřít.)'), true);
    } else if (!ready && codex && conn) {
      showWarn(L('Your task is waiting. Write in Codex: ' + MAGIC, 'Zadání čeká. Napiš v Codexu: ' + MAGIC), false, true);
    } else if (!conn && !ready) {
      // AI není připojená a nikdy nebyla: úkol počká ve frontě – říct to a ukázat, jak ji připojit
      showWarn(L('The AI is not connected yet – your task is waiting. Connect it on the Connection tab; it will start then.', 'AI zatím není připojená – zadání počká. Připoj ji v záložce Připojení, pak se do něj hned pustí.'));
    }
    try { navigator.clipboard.writeText(text); } catch (e) { /* bez schránky */ }
    $('task').value = '';
  };
  function showWarn(text, reopen, copyOnly) {
    $('sendWarnText').textContent = text;
    $('sendWarnAct').classList.toggle('hidden', !reopen && !copyOnly);
    $('reopen').classList.toggle('hidden', !reopen);
    $('sendWarn').classList.remove('hidden');
  }
  // karta Výsledek: otevřít sekvenci od AI a přehrát / upravit text / exportovat
  function openResult() {
    var T = parent.TN, r = AI && AI.state.result;
    if (!T || !r) return null;
    var s = T.app.project.sequences.filter(function (x) { return x.name === r.name; })[0];
    if (!s) return null;
    T.app.openSequence(s.id);
    return T;
  }
  $('resPlay').onclick = function () { var T = openResult(); if (T) { T.app.setPlayhead(0); setTimeout(function () { T.app.program.play(1); }, 150); } };
  $('resStyle').onclick = function () { var T = openResult(); if (T) T.app.cmd('captionStyle'); };
  $('resExport').onclick = function () { var T = openResult(); if (T) T.app.cmd('export'); };
  $('resExportAll').onclick = function () { var T = openResult(); if (T) T.app.cmd('exportSocial'); };
  $('task').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('send').click(); } });
  $('quality').onchange = function () { AI.setQuality($('quality').value); };
  $('auto').onchange = function () { AI.setAuto($('auto').checked); };
  // zkratky střižny fungují i s fokusem v panelu (mimo psaní)
  window.addEventListener('keydown', function (ev) {
    var tag = (ev.target && ev.target.tagName || '').toLowerCase();
    if (tag === 'textarea' || tag === 'input' || tag === 'select') return;
    if (parent.TN && parent.TN.handleKey && parent.TN.handleKey(ev)) ev.preventDefault();
  });
  if (AI) AI.on(render);
})();
