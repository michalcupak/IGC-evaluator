# Porovnání zadání s dodanými FAI dokumenty

## Závěr a rozsah

Základ návrhu odpovídá dodané Sekci 3 a annexům B/C: neměnný IGC, matematika WGS84, kalibrace tlakových výšek, průlety pásek, důkaz dosažení OB mezi fixy a oddělení výpočtu od formálního uznání. Dosavadní numerické výsledky ukázkového letu se nemění.

Před implementací bylo vhodné odstranit nejednoznačnosti ve výběru druhu výkonu, pořadí bodů, sektorů, průletů, deklarace a kalibrace. Tento dokument je konkretizuje pro první podporovaný profil. Nejde o audit hotového programu; aplikace ani níže uvedené testy zatím nejsou implementované.

## 1. Posouzené dokumenty

| ID | Dodaný dokument a identifikace | Strany PDF | Role |
| --- | --- | ---: | --- |
| SC3-2025 | `sc3_2025.pdf`, 2025 Edition, valid from 1 Oct 2025 | 21 | Normativní Sekce 3 |
| SC3B-AL15 | `250102_sc3b_to_amendment_list_15.pdf`, Edition 3 with amendments 1–15, 31 March 2025 | 26 | Normativní technické požadavky |
| SC3C-2024a | `sc3c_2024_0.pdf`, current to the 2024a Sporting Code, released 14 October 2024; zápatí věcných stran uvádí November 2024 | 38 | Nenormativní metodický průvodce |

Přesné SHA-256 a očekávané cesty jsou v `../references/rules/registry.json`. Uživatel vloží tyto původní soubory ručně do `references/rules/`; ZIP je neduplikuje. Odkazy na strany níže jsou fyzické strany PDF počítané od jedné. U Sekce 3 a Annexu C je tištěná věcná strana o čtyři nižší.

SC3 1.0.1c výslovně označuje Annex C jako nenormativní. Při rozdílu se vychází z normativního ustanovení, nikoli ze zjednodušeného nadpisu příručky. Například SC3 2.4.4 rozlišuje vzdálenost **více než 100 km** a **100 km nebo méně**; nadpis Annex C 3.1 „less than 100 km“ nesmí způsobit chybu přesně na hranici.

General Section, technická specifikace IGC a schvalovací dokument konkrétního loggeru nebyly v této trojici poskytnuty. Tento audit nenahrazuje příslušné formální či přístrojové kontroly. Oficiální webové kopie stejného názvu byly dohledány; průběžná záruka nejnovějšího vydání z toho neplyne. Při novém hodnocení platí kontrola aktuálnosti podle `RULES_SOURCES.md`.

## 2. Přesný první profil

- Nárok: **Diamond Distance**, SC3 2.2.3b, nejméně 500 km oficiální vzdálenosti.
- Typ trati: **3TP Distance**, SC3 1.4.2f, zde dva deklarované OB. Tento typ obecně připouští jeden až tři deklarované OB v libovolném pořadí; název neznamená povinnost použít právě tři.
- Referenční varianta: start LKCM BARAKY, OB VELKE PORICI, OB JABLUNKOV, cíl MEDLANKY; start a cíl prokazované průletem páskami.
- Start a cíl nemají stejné souřadnice. Podle SC3 1.2.11 to není uzavřená trať; z této varianty nevyvozovat automaticky diamantový cíl ani trojúhelníkový rekord.
- Znění pravidel se vybírá podle `latest_at_evaluation`. Datum letu zůstává zachováno pro podmínky, které jej výslovně používají.

MVP podporuje tuto dvoubodovou variantu a uživatelem zvolené přípustné pořadí. Nemusí hned optimalizovat všechny varianty trati. Nepodporovaná jiná legální varianta se označí jako nepodporovaná, nikoli jako neplatná.

Tabulka SC3 1.4.4 připouští pro 3TP start ve vypnutí nebo na deklarované pásce a různé cíle. Jejich pozdější implementace musí respektovat vlastní definice. Virtuální cíl je skutečný zaznamenaný fix (SC3 1.2.7, 1.2.10c); cílová poloha při přistání je místo zastavení a cílová výška je nadmořská výška místa přistání (1.2.10a, 1.3.2a). První varianta s páskami je nesmí potichu nahradit libovolným interpolovaným bodem či kalibrovanou tlakovou výškou přistávacího fixu.

## 3. Konkrétní pravidla výpočtu

| Oblast | Požadavek pro implementaci | Pramen a strana PDF |
| --- | --- | --- |
| Deklarace | Uchovat původní C-záznamy a předletové údaje. L-záznamy a dodatečná úloha ze SeeYou je nepřepisují. Hodnocená posloupnost je samostatná. | SC3 1.1.4 a 2.3b/c, str. 5 a 10; C 9.4, str. 19 |
| Pořadí | 3TP dovoluje libovolné pořadí deklarovaných OB; chronologie dosažení se ověřuje vůči vybrané trati. | SC3 1.4.2f/h, str. 7 |
| Pásky | Celková délka 1 km, střed v bodě, kolmost na první/poslední rameno; správný směr průletu. | SC3 1.2.12, 1.3.1a, 1.3.2b, str. 6–7 |
| Výška průletu | Lineární interpolace mezi výškou posledního fixu před a prvního fixu po průletu. Reprezentativní fix pro Excel je jiný údaj. | SC3 2.4.3b, str. 11 |
| OZ | Válec o poloměru 500 m nebo vnější 90° sektor s neomezeným poloměrem a výškou. Nastavení loggeru neurčuje normativní geometrii. | SC3 1.2.6, str. 6 |
| Orientace sektoru | Použít příchozí a odchozí rameno skutečně hodnocené posloupnosti, včetně zvoleného startu/cíle. | SC3 1.2.6b; C 2.12, str. 10 |
| Dosažení OB | Fix uvnitř OZ nebo průnik přímého úseku mezi sousedními fixy s OZ. Nedostatečný důkaz kvůli výpadku musí zůstat nejistý. | SC3 2.4.2c, str. 11; C 10.8c, str. 22 |
| Vzdálenost | Geodetické délky mezi hodnocenými body na WGS84; v referenční variantě mezi deklarovanými souřadnicemi. | SC3 1.2.2–4, 1.3.7, str. 6–7 |
| Srážka OZ | Odečíst 1 km za OB dosažený pouze válcem. Platný důkaz sektoru ve zvolené chronologii srážku vylučuje; nehodnotit jen první vstup do válce. | SC3 1.3.6, str. 7 |
| Výšková ztráta | Pro barometrický odznakový výkon nad 100 km: srážka 100násobku ztráty přesahující 1000 m. Přesných 1000 m nepřináší srážku. | SC3 2.4.4, str. 11 |
| Vypnutí | Z letových dat; pokud je důkazem zatáčka/klesání, použít jeho začátek. Návrh musí být potvrditelný v okolních datech. | SC3 2.4.2a, str. 11; C 10.8b, str. 21 |
| Více průletů | Udržet všechny kandidáty a nabídnout jiný přípustný start/cíl. První průlet není univerzální pravidlo FAI. | C 4.3c, 4.4, 4.5, str. 13–14 |
| Převýšení | Vysoký bod minus předcházející nízký bod, v příslušném bezmotorovém úseku. | SC3 1.3.5, str. 7 |
| Nejvzdálenější bod | Geometrická statistika od explicitního počátku. Sama neprokazuje stříbrnou vzdálenost, která požaduje odstup od vypnutí i začátku rozjezdu. | SC3 2.2.1a, str. 9 |

Pro tuto variantu v metrech:

```text
lossOfHeight = calibratedStartHeight - calibratedFinishHeight
heightLossDeduction = 100 * max(0, lossOfHeight - 1000)
officialDistance = declaredCourseDistance - 1000 * cylinderOnlyCount - heightLossDeduction
```

Vzorec je vymezen pro barometrický odznakový výkon nad 100 km; není univerzální pro kratší lety, GNSS výškovou alternativu nebo rekordy. Porovnání s hranicí 500 km provádět před zobrazovacím zaokrouhlením. Nesmí se nejprve zkrátit ramena na fixy uvnitř válců a poté znovu odečíst 1 km za každý válec.

## 4. Kalibrace a výšky

Mapování indikace na etalon je správné: Annex B 2.1.4.1–4 (PDF 19) požaduje korekční tabulku a použití výšek z IGC. Numerickou lineární interpolaci vysvětluje Annex C 3.4 (PDF 12). Výškové rozdíly používají společnou tlakovou referenci a přístrojovou korekci; Annex C 10.5 (PDF 21) nevyžaduje dodatečnou QNH korekci pro rozdíl výšek.

Pro implementaci průletu páskou: nejprve získat kalibrované výšky obou hraničních fixů a potom je lineárně interpolovat s parametrem průletu. Tato volba přímo zachovává linearitu požadovanou SC3 2.4.3b; pořadí operací zdokumentovat. V ukázce jsou obě dvojice ve stejných kalibračních segmentech, takže výsledky souhlasí i s dosavadní rekonstrukcí. Pro dvojici přes uzel kalibrace přidat zvláštní test.

Použitelnost kalibrace je odlišná od samotného numerického výpočtu:

- Pro Diamond Distance s kalibračními daty není stanovena periodická rekalibrace; použije se nejnovější kalibrace (SC3 2.4.6b, PDF 11).
- Pětileté období před letem / dva měsíce po letu patří jiným vyjmenovaným nárokům (SC3 2.4.6c; rekordy 3.3.5; Annex B 2.1.3). Nepřenášet je plošně na diamantovou vzdálenost.
- Ověřit identitu přístroje, poslední dostupnou tabulku, doklad a pokrytí potřebného rozsahu. Přepis PDF do JSON sám nepotvrzuje certifikaci.
- Pro tento profil pod 15 000 m používat kalibrovanou tlakovou výšku. GNSS ji při výpadku nenahradí pro výškový výsledek; může samostatně dokazovat kontinuitu (Annex B 2.2.1, PDF 21). Výjimka Silver/Gold se na Diamond Distance nepřenáší.
- Jednotky jsou explicitní. Záporné indikace jsou možné; rozdíl oproti tlakovému nebo GNSS výškovému datu se nesmí skrýt označením „nadmořská výška“.

## 5. Důkazy a stavy kontrol

První verze nemusí automatizovat celý proces uznání, musí ale uchovat stav neprovedených kontrol. Vedle výpočtů a potvrzených událostí evidovat:

- původ a správnost předletové deklarace; pro diamant příslušná deklarace ve FR (SC3 2.3),
- schválení loggeru a jeho podmínky; Diamond vyžaduje FR příslušné úrovně, nikoli pouze PR (SC3 2.2.6b; Annex B 1.1.3–4),
- validaci podpisu schváleným nástrojem; SHA-256 ani hlavičkové `SECURITYOK` ji nenahrazují (SC3 4.3.4a; B 1.7.1),
- použitelnost kalibrace,
- kontinuitu letu bez mezipřistání; polohová a barometrická dostupnost jsou odlišné (SC3 2.4.5; B 2.3.2.2),
- nepoužití pohonu podle schválení přístroje a instalace; nevytvářet univerzální ENL práh (SC3 2.4.7; B 1.4.2),
- ostatní potřebná potvrzení OO a okolnosti nároku, pokud nejsou z IGC zjistitelné (SC3 kap. 4).

SC3 2.4.1 požaduje nastavení záznamu alespoň jednou za minutu. Mezera přes minutu nebo četné menší mezery podle 4.3.5b vyžadují posouzení kontinuity a důkazů. Neznamená to, že každá krátká anomálie automaticky zamítá let, ani že každá dlouhá spojnice prokazuje průlet. Metodické příklady v Annex C nejsou náhradou normativní podmínky.

Neprovedená kontrola neblokuje číselný výpočet ani export pracovního podkladu, ale nesmí vytvořit tvrzení o úplném uznání výkonu. Při exportu uvést podstatné chybějící kontroly. Automatický validátor a plná detekce motoru zůstávají v pozdější etapě.

## 6. Dopad na ukázkový let

| Veličina | Očekávaná hodnota |
| --- | ---: |
| Součet deklarovaných ramen WGS84 | 512,0807699439703 km |
| Dva OB prokázané pouze válci v hodnocené variantě | −2 km |
| Interpolovaná kalibrovaná tlaková výška startu | 1321,2479124283445 m |
| Interpolovaná kalibrovaná tlaková výška cíle | 861,6839135441844 m |
| Ztráta výšky | 459,5639988841601 m |
| Výšková srážka | 0 km |
| Výsledná vzdálenost za uvedených předpokladů | **510,0807699439703 km** |

Tyto hodnoty odpovídají původnímu numerickému rozboru a pravidlům výše. Nejde o formálně potvrzený nárok: mimo jiné nebyl proveden schválený test G-podpisu a vypnutí zůstává ruční referenční volbou. Originální `fixtures/expected-559vfap1.json` se nemění. Pravidlová vazba je v novém `fixtures/rules/sc3-2025-diamond-distance-559vfap1.json`.

## 7. Cílené akceptační případy pro M3

1. Vzorek se dvěma OB reprodukuje vzdálenost výše a uchová neprovedené formální kontroly.
2. Přípustné jiné pořadí 3TP není zamítnuto pravidlem trojúhelníku; sektory se přepočtou.
3. Vstup do válce následovaný platným dosažením sektoru nezpůsobí srážku 1 km.
4. Úsek mezi sousedními fixy může protnout OZ, i když oba fixy leží mimo; velká mezera si zachová důkazní nejistotu.
5. U opakovaných startů/cílů lze vybrat jiný platný průlet; průlet během vleku či před dosažením potřebných OB není přijat.
6. Ztráta přesně 1000 m znamená nulovou srážku; ztráta 1001 m u tohoto profilu znamená 100 m srážky. Pro vzdálenost přesně 100 km se tento vzorec nepoužije.
7. Výsledek 499999,9 m neprojde hranicí 500 km ani při zobrazení „500,0 km“; přesných 500000 m numerickou podmínku splní.
8. Změněná deklarace v L-záznamech nepřepíše původní C-deklaraci ani původní IGC.
9. Kalibrace starší než pět let není u Diamond Distance zamítnuta jen pro stáří; jiné nároky použijí vlastní podmínky vůči datu letu.
10. Chybějící tlaková data nevyvolají tichý GNSS fallback; neplatná poloha sama nezahodí použitelnou tlakovou stopu kontinuity.
11. Interpolace pásky přes kalibrační uzel dodrží popsané pořadí operací a nezamění fix s průletem.
12. Neověřený podpis, schválení loggeru, deklarace nebo kontinuita nikdy nevytvoří automatické formální uznání.

Toto je seznam požadovaných testů, nikoli zpráva o jejich spuštění.
