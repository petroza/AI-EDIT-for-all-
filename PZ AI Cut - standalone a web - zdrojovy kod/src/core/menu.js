'use strict';
/* Hlavní menu jako data – stejné pro desktop (Electron, main.js) i web (HTML lišta, web/menubar.js).
 * Položka: { label, cmd, arg, accel, local } | '-' | { label, submenu } | { label, role } (jen desktop)
 *   local = zkratku zpracuje okno (v Electronu registerAccelerator:false), na webu se zkratka jen zobrazí.
 *   desktop / web = položka jen pro danou verzi.
 *
 * Menu je záměrně malé (Petr 10. 12.: „jen to nejnutnější, lidé se učí pracovat s tlačítky dole“). Co tu chybí, se dělá jinde:
 *   – Klip (Link, Enable, Audio Gain, Fill, Match Frame): pravý klik na klip v časové ose;
 *   – Značky (In/Out, Marker): tlačítka pod monitory Zdroj / Program a zkratky I, O, M;
 *   – Lift / Extract, Ripple Trim, další mezera, Select All…: tlačítka pod Programem a zkratky (tabulka KEYMAP v renderer.js);
 *   – jazyk: přepínač vpravo nahoře v liště okna.
 * Zkratky odebraných položek fungují dál – obsluhuje je okno (KEYMAP), ne menu. V menu zůstávají jen položky, které potřebují
 * nativní zkratku (local = false: Ctrl+S, Ctrl+O, Ctrl+I, Ctrl+M, Ctrl+N, F1, F4). */

function menuTemplate() {
  const m = (label, cmd, accel, local = true, extra = {}) => ({ label, cmd, accel, local, ...extra });
  return [
    { label: 'File', submenu: [
      m('New Project', 'newProject', 'CmdOrCtrl+Alt+N', false),
      m('Open Project…', 'openProject', 'CmdOrCtrl+O', false),
      m('Save', 'save', 'CmdOrCtrl+S', false),
      m('Save As…', 'saveAs', 'CmdOrCtrl+Shift+S', false),
      '-',
      m('Import…', 'import', 'CmdOrCtrl+I', false),
      m('New Sequence…', 'newSequence', 'CmdOrCtrl+N', false),
      '-',
      m('Export Media…', 'export', 'CmdOrCtrl+M', false),
      { desktop: true, sep: true },
      { label: 'Exit', role: 'quit', desktop: true, accel: 'CmdOrCtrl+Q' },
    ] },
    { label: 'Edit', submenu: [
      m('Undo', 'undo', 'CmdOrCtrl+Z'), m('Redo', 'redo', 'CmdOrCtrl+Shift+Z'), '-',
      m('Cut', 'cut', 'CmdOrCtrl+X'), m('Copy', 'copy', 'CmdOrCtrl+C'), m('Paste', 'paste', 'CmdOrCtrl+V'), '-',
      m('Clear', 'delete', 'Delete'), m('Ripple Delete', 'rippleDelete', 'Shift+Delete'), '-',
      m('Select All', 'selectAll', 'CmdOrCtrl+A'), m('Find…', 'find', 'CmdOrCtrl+F'),
    ] },
    { label: 'Sequence', submenu: [
      m('Add Edit', 'addEdit', 'CmdOrCtrl+K'), m('Add Marker', 'addMarkerHere', 'M'),
      m('Add Video Track', 'addVideoTrack', undefined, false), m('Add Audio Track', 'addAudioTrack', undefined, false),
      { label: 'Transitions', submenu: [
        m('Apply Video Transition (Cross Dissolve)', 'applyCross', 'CmdOrCtrl+D'), m('Apply Audio Transition', 'audioFade', 'CmdOrCtrl+Shift+D'),
        m('Apply Default Transitions to Selection', 'applyBothTransitions', 'Shift+D'),
        m('Apply Dip to Black', 'applyDipBlack', undefined, false), m('Apply Dip to White', 'applyDipWhite', undefined, false),
        m('Fade In / Fade Out Sequence', 'fadeInOut', undefined, false),
        m('Clear Transitions', 'removeTransitions', undefined, false),
        '-',
        m('Default Transition Duration…', 'transitionDuration', undefined, false),
      ] },
      '-',
      m('Snap in Timeline', 'snap', 'S'), m('Zoom to Sequence', 'zoomFit', '\\'), '-',
      { label: 'Auto Reframe Sequence', submenu: [
        m('9:16 – Reels, TikTok, Shorts', 'reframe916', undefined, false),
        m('4:5 – Instagram / Facebook post', 'reframe45', undefined, false),
        m('1:1 – Square', 'reframe11', undefined, false),
        '-',
        m('All Social Formats (9:16, 4:5, 1:1)', 'reframeAll', undefined, false),
        '-',
        m('Check Framing per Shot…', 'framingReview', undefined, false),
      ] },
      { label: 'Captions', submenu: [
        m('Create Captions from Transcript…', 'captionsFromTranscript', undefined, false),
        '-',
        m('Headline at the Top…', 'headline', undefined, false),
        m('Caption Style…', 'captionStyle', undefined, false),
        m('Edit Caption at Playhead', 'editCaptionHere', undefined, false),
        m('Delete Captions', 'clearCaptions', undefined, false),
      ] },
      '-',
      m('Sequence Settings…', 'seqSettings', undefined, false),
    ] },
    { label: 'Window', submenu: [
      m('AI Panel', 'toggleAi', 'F4', false),
      '-',
      m('Project', 'focusPanelKey', 'Shift+1', true, { arg: 'project' }), m('Source Monitor', 'focusPanelKey', 'Shift+2', true, { arg: 'source' }),
      m('Timeline', 'focusPanelKey', 'Shift+3', true, { arg: 'timeline' }), m('Program Monitor', 'focusPanelKey', 'Shift+4', true, { arg: 'program' }),
      m('Maximize Frame', 'maximizeFrame'),
      '-',
      { role: 'togglefullscreen', label: 'Full Screen', cmd: 'fullScreen', accel: 'F11' },
      { desktop: true, sep: true },
      { role: 'reload', label: 'Reload', desktop: true, accel: 'CmdOrCtrl+Shift+F5' }, { role: 'toggleDevTools', label: 'Developer Tools', desktop: true },
    ] },
    { label: 'Help', submenu: [
      m('Keyboard Shortcuts', 'help', 'F1', false),
      m('How to Make a Social Video', 'socialGuide', undefined, false),
      { label: 'Install ffmpeg', cmd: 'installFfmpeg', desktop: true },
      { label: 'Open Application Folder', cmd: 'openAppFolder', desktop: true },
      { label: 'About', cmd: 'about', about: true },
    ] },
  ];
}

const ABOUT = {
  en: (v, web) => `Version ${v}\n${web ? 'Web video editor' : 'Standalone video editor'} with the PZ AI panel (transcription, Claude, captions, 9:16).`,
  cs: (v, web) => `Verze ${v}\n${web ? 'Webový střihový program' : 'Samostatný střihový program'} s AI panelem PZ (přepis, Claude, titulky, 9:16).`,
};

module.exports = { menuTemplate, ABOUT };
