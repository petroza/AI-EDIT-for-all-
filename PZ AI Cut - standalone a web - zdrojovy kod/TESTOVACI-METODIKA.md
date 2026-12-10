# Metodika testování střihu (PZ AI Cut)

Cíl: střih, který by udělal profesionální střihač – žádné useknuté slovo, žádný snímek cizího záběru na kraji klipu,
žádná díra, zvuk a obraz v synchronu, tempo odpovídá obsahu. „Hotovo“ znamená **změřeno**, ne „vypadá to dobře“.

## Zásady
1. **Pravda je měřitelná.** Každé kritérium má nezávislé měření (zvuk z ffmpeg, snímky z dekodéru), ne jen údaj z přepisu.
   Přepis z Whisperu v prohlížeči má časy slov o 0,1–0,6 s vedle – proto se o hranicích rozhoduje podle zvuku.
2. **Dvě nezávislé kontroly na jednu věc.** Když nástroj (build) něco hlásí, ověří to druhý měřič (audit_sequence,
   `test/audio-cuts.js`). Rozpor = chyba jednoho z nich a hledá se, který.
3. **Syntetika se známou pravdou + reálné záběry.** Syntetické médium (test/audit-seq.js, test/edge-flash.js) dokazuje,
   že měřič umí chybu vidět i nevidět. Reálné rozhovory (české ČT24, talk 28 min, taneční b-roll 50 fps, podcast) ukazují
   běžné i krajní případy (rychlý pohyb, rychlé střídání mluvčích, tichý hlas, šum v pozadí).
4. **Nepřátelské vstupy (fuzz).** Okraje klipů 1–8 snímků od střídání kamer, náhodné věty, různé fps (25/30/50).
5. **Nic se neopravuje naslepo.** Každá oprava prošla nálezem → příčina → test, který bez opravy padá. Pokus, který přidal
   slova navíc („Pak jsem“, „Aby“ – začátky dalších vět), se zamítl a v kódu je poznámka proč.
6. **Poctivé hlášení.** Zbytek, který nejde opravit bez změny obsahu, se vždy napíše do výsledku (⚠ …), nikdy mlčky.

## Vrstvy a kritéria „perfektní“
| # | Vrstva | Měření | Práh / kritérium | Nástroj |
|---|--------|--------|------------------|---------|
| L0 | Kód | syntaxe, jednotkové testy | 44/44 | `npm test` |
| L1 | Struktura sekvence | mezery, překryvy, vypnuté klipy, klip < 1 snímek | 0 | `audit_sequence` |
| L2 | Synchronizace A/V | mapování čas sekvence → zdroj (start − in) pod každým klipem obrazu | shodné, zvuk pokrývá celý obraz | `audit_sequence` |
| L3 | Kraje klipů – obraz | prvních/posledních minF+3 snímků po jednom, ostrý skok vůči okolí | žádný záběr kratší než 0,5 s na kraji | `verifyEdges`, `edge-flash.js` |
| L4 | Střih ve zvuku | hlasitost 30 ms okna v bodě střihu vůči řeči okolí (±1,5 s, horní kvartil) | ≤ −9 dB (jinak „uvnitř řeči“) | `audit_sequence`, `test/audio-cuts.js` |
| L5 | Tempo | délky záběrů (min/medián/max) | záběr < 0,7 s = nález; ostatní posoudí člověk podle žánru | `audit_sequence` |
| L6 | Obsah | souvislost vět (↳), pointa, kontext, citlivá témata | posoudí AI + člověk, shrnutí s ID vět | postup v CLAUDE.md |
| L7 | Formáty | obličej ve středu 9:16 / 4:5, titulky se přeskládají | prohlídka stillů | `reframe_sequence` |

L1–L5 jsou plně automatické a jsou v jednom nástroji **`audit_sequence`** (AI ho volá po každém sestavení; vrací buď
„✔ No issues“, nebo seznam nálezů). L6 a L7 vyžadují úsudek – audit je nenahrazuje.

## Postup před vydáním změny
1. `npm test` (musí být 44/44) a `node --check` změněných souborů.
2. `node web/build.js`, `node web/serve.js 8793` (port mimo konektor).
3. Regresní skripty: `node test/edge-flash.js`, `node test/audit-seq.js`, `node test/connector-pin.js`,
   `node test/bg-throttle.js <video>`.
4. Reálné materiály (`Downloads\cz-test`, talk 28 min): sestavit sekvenci → `audit_sequence` → porovnat s nezávislým
   měřením (`test/audio-cuts.js`, `test/cut-metric.js`). Počty nálezů musí sedět s hlášením buildu.
5. Fuzz: 6 náhodných sestřihů po 8 větách (hodnotit: edge check clean, audit nálezy ⊆ varování buildu).
6. Teprve pak commit → push → `node web/deploy.js`. Poznámky do Obsidianu (stav a nálezy).

## Poslední průchod (10. 12. 2026) – nálezy
- **Talk (Bára Šimková, 28 min), sestřih „Rozhovor 3 min v3“ (21 klipů):** audit našel 4 konce klipů ve zvuku řeči (−4 až −7 dB;
  24,52 s, 73,28 s, 97,84 s, 1271,40 s). Nezávislý `test/cut-metric.js` je potvrdil (absolutně −29…−35 dB proti −40…−67 dB u čistých
  střihů); 97,84 s leží uprostřed slova „přesně“. Build tytéž hranice varoval (`⚠ #6/#21/#25/#374`) – AI varování neřešila.
- **Hranice podle zvuku:** 27 z 137 konců vět v ČT24 Interview mělo falešné „ok“ → opraveno (midSpeech) a následně se
  hranice přichytí na nejbližší pauzu, pokud mezi ní a původním bodem neleží celé slovo (konce klipů s varováním 47 → 27).
- **Audit sám:** první verze hlásila falešný nesoulad A/V (úklid krajů posune střih kamery jen v obraze o 2 snímky) –
  synchronizace se teď posuzuje podle mapování času, ne podle shody začátků; zvuk se měří na hranicích zvukových klipů.
- **Zamítnuto:** „doříct“ klip za nejbližší pauzu (až 4 slova) – přidávalo začátky dalších vět.

## Známé limity (nutno hlídat ručně)
- Rychlé střídání mluvčích bez pauzy (moderátor → host): ve zvuku není kde stříhat, build varuje, AI musí vyměnit větu.
- Whisper v prohlížeči nedává přesné časy slov; spolehlivá oprava = forced alignment (české wav2vec2) – zatím nezavedeno.
- Tichá řeč nad šumem v pozadí (dynamika < 15 dB): práh pauzy se hlásí jako „není pauza“, i když je tam jen šum.
