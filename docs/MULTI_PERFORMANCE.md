# M6 – více výkonů z jednoho letu

Požadavek pro budoucí M6, nikoli hotová implementace. M0–M5 zachovávají doložený 500km profil. Rekordy, soutěže a optimalizace volných rekordních tratí jsou mimo rozsah.

Zdroje: `SC3-2025`, metodický `SC3C-2024a`; cesty a identity v `../references/rules/registry.json`. Strany jsou fyzické strany PDF. Platí `latest_at_evaluation` a aktualizace podle `RULES_SOURCES.md`.

## 1. Katalog podmínek

| Podmínka | Požadavek | SC3-2025 |
| --- | --- | --- |
| Stříbrná vzdálenost | Cílový fix nejméně 50 km od vypnutí **i** začátku rozjezdu; start ve vypnutí | 2.2.1a, str. 9 |
| Stříbrná vytrvalost | Nejméně 5 hodin | 2.2.1b, str. 9 |
| Stříbrné převýšení | Nejméně 1000 m | 2.2.1c, str. 9 |
| Zlatá vzdálenost | Nejméně 300 km, trať typu 1.4.2d–h | 2.2.2a, str. 9 |
| Zlatá vytrvalost | Nejméně 5 hodin | 2.2.2b, str. 9 |
| Zlaté převýšení | Nejméně 3000 m | 2.2.2c, str. 9 |
| Diamant na cíl | Nejméně 300 km, uzavřený návrat nebo trojúhelník; tvar trojúhelníku neomezen | 2.2.3a, str. 10 |
| Diamant na vzdálenost | Nejméně 500 km, trať typu 1.4.2d–h | 2.2.3b, str. 10 |
| Diamant za převýšení | Nejméně 5000 m | 2.2.3c, str. 10 |
| Diplomy | Od 750 km po 250 km, trať typu 1.4.2d–h; pouze nejvyšší dosažený stupeň | 2.2.4, str. 10 |

Limity vzdálenosti porovnávat s oficiální vzdáleností po příslušných srážkách, bez zobrazovacího zaokrouhlení (1.3.6–7, str. 7; 2.4.4, str. 11). Stříbrná vzdálenost vyžaduje také kontrolu ztráty výšky; samotný nejvzdálenější bod nestačí. Převýšení je vysoký bod minus předchozí nízký bod (1.3.5).

Jeden let může splnit více podmínek (2.2). Výsledek letu a historie pilota jsou oddělené. Celý stříbrný/zlatý odznak vyžaduje všechny tři podmínky; dříve uznané výkony určují, co pilotovi zbývá. Neznámá historie není prázdná. Aplikace neuděluje odznaky ani diplomy; uznání řeší NAC (2.0a, 2.2.5).

## 2. Samostatné varianty každého výkonu

Každý profil vlastní starty, cíle, úseky, pořadí OB a výškový zdroj. Vytrvalost a převýšení nepřebírají pásky vzdálenostní úlohy. Výkony mohou použít různé části letu (SC3C-2024a 2.9–2.10, str. 9–10).

Varianty respektují SC3 1.4.2d–h, 1.4.3–4 (str. 7–8): 3TP může použít 1–3 deklarované OB v libovolném pořadí; návrat/trojúhelník má vlastní omezení deklarace, uzavření a pořadí. Opakovaný waypoint vyžaduje opakovanou deklaraci. Nelze přejmenovat část úlohy na jiný typ (C 2.11). C-deklarace je neměnná; nárokovaná varianta se ukládá zvlášť.

Pro každou variantu ověřit návaznost od bezmotorového začátku, OB/cíl, orientaci sektorů/pásek, výšky a srážky. Nejbližší fix ani první průlet nejsou univerzální volba. Změna pořadí/cíle může změnit důkaz sektoru i vzdálenost (C 2.12, str. 10). Porovnávat oficiální výsledky, ne součty ramen.

Oprava vypnutí, začátku rozjezdu, přistání či průletu přepočítá závislé nároky a zneplatní dotčená potvrzení. Uchovat nezávislé volby ostatních nároků, předchozí revizi a důvod změny. Neponechat platný OB/cíl dosažený před svým startem.

## 3. Stav, pokrytí a vysvětlení

Pole `satisfaction` hodnotí podmínku v uvedeném výpočtovém rozsahu:

- `satisfied`: existuje doložená vyhovující varianta; zobrazit „výpočtem splněno“.
- `not_satisfied`: žádná přípustná varianta nevyhovuje při úplném pokrytí, nebo existuje doložená podmínka vylučující všechny varianty.
- `undetermined`: rozhodnutí závisí na chybějícím údaji, nejasnosti nebo neúplném prohledání.
- `unsupported`: potřebný profil, varianta či pravidlo nejsou implementovány.

Samostatné `searchCoverage` popíše období, typy tratí, starty/cíle, pořadí, výluky a důvod neúplnosti. Platný kladný důkaz stačí pro `satisfied` i při neúplném hledání. Selhání vybrané 500km trati či jedné varianty neopravňuje k záporu o celém letu. Důvod rozlišuje variantu, profil a celý prohledaný rozsah.

Každý závěr obsahuje ID profilu/pravidel, požadovanou a skutečnou hodnotu, jednotku, rozdíl proti limitu, srážky a použitý předpoklad. Připojit konkrétní článek/stranu a odkazy na řádky/fixy; u interpolace oba fixy a parametr. Kladný výsledek má ověřitelnou trať/úsek jako důkaz. Zamítnuté alternativy mají konkrétní porušenou podmínku a důkaz; nejsou globálním protipříkladem samy o sobě. Chybějící údaj uvést jménem, nenahradit nulou.

## 4. Doklady a přijetí

Výsledky jednotlivých nároků uvádějí `heightCorrectionMode` a použitý výškový zdroj. Volba `pressure_raw` umožňuje analýzu bez korekce a bez kalibračního dokumentu; neposkytuje výjimku z požadavků nároku. Chybějící potřebnou kalibraci nebo záměrně nepoužitou korekci popsat konkrétně ve stavu dokladů a použitelnosti výsledku. Nezaměnit ji automaticky za nedosažený číselný limit. Změna režimu přepočítá dotčené výškové výsledky, srážky a výběr variant; geometrické důkazy nezávislé na výšce zachová.

Formální přijetí je samostatné pole, bez výchozího „uznáno“. Uchovat stav podpisu, kontinuity/pohonu, sólo letu, OO kontroly, deklarace, loggeru a potřebných dalších FR souborů (2.0, 2.2.6, 2.3–2.4, 4.3–4.4). Chybějící podstatný doklad zůstává viditelný i vedle číselně splněné podmínky. Známý rozpor musí být zobrazen, ne skryt mezi neprovedenými kontrolami.

Neexistuje globální `calibrationValid` ani tichý GNSS fallback. Každý nárok posuzuje zdroj výšky, kalibraci a přístroj podle 2.4.3/2.4.6: Silver/Gold mají specifické možnosti GNSS s bezpečnostní rezervou; diamanty je nepřebírají. Diamond Height a diplom vyžadují kalibraci do 5 let před letem nebo 2 měsíců po něm; pro vyjmenované vzdálenostní diamanty platí nejnovější kalibrace bez periodického limitu. Výjimka deklarace pro 5 hodin se nepřenáší na jiné podmínky.

## 5. Přijetí M6

Po implementaci ověřit: více výkonů s různými body; úspěšnou alternativu po selhání první; zákaz záporu z neúplného hledání; stříbrný cíl splňující jen jednu vzdálenost; nízký bod až po maximu; změnu vypnutí; různou použitelnost stejných dokladů. Katalog uvádí podporu profilů. Jde o plán testů, nikoli jejich spuštění či hodnocení celého ukázkového letu.
