# Export do šablony Excel v4-3

## Úloha exportu

Aplikace je vlastníkem vybraných událostí, geometrie, použitých pravidel a vypočtených výsledků. XLSX je kontrolovaný výstup do existujícího formuláře. Vzorce, které v sešitu zůstávají, musí po přepočtu souhlasit s příslušnými výsledky aplikace.

Zdrojová šablona: `references/excel/template-v4-3.xlsx`. Vyplněný vzor: `references/excel/reference-PROKOP-500km-v4-1.xlsx`. Vzor používá starší verzi a není definicí nového formátu. Výstup je vždy nový soubor. Originální IGC, kalibrační PDF a oba zdrojové sešity se nemění.

Prototyp v obou režimech a postup jeho kontroly popisuje M2. Export v M5 používá výsledek uloženého hodnocení a mapování `v4-3-5`. [Ověření prototypu](M2.md) · [Export hodnocení](M5.md)

Po rozšíření na více nároků se každá výstupní kopie váže na konkrétní podporovaný nárok, jeho variantu, režim výšek a případnou použitou revizi kalibrace. Celý přehled výsledků patří do aplikace a uloženého hodnocení; nevkládat další řádky nebo přepisovat jiné buňky šablony kvůli jeho zobrazení. Nový typ výkonu potřebuje ověřené významové mapování, i když používá stejná zelená pole.

## Šablona jako součást vydání aplikace

Šablona je pevně spojená s vydáním IGC Evaluatoru. Uživatel ji nenahrává ani při prvním použití, ani při každém novém letu. První distribuovaný asset musí být bajtově shodný s `references/excel/template-v4-3.xlsx`, SHA-256 `468aa43387907accafe3a3b16d633b162dd5cf90de27afcbf061d77e4d30e0cf`. Při implementaci jej začlenit do výsledného balíku aplikace, dostupného i offline; nestačí soubor v nepublikované vývojové složce.

Manifest vydání váže `appVersion`, `templateId`, `templateVersion`, `templateSha256` a `exportMappingVersion`. Tyto údaje se ukládají s každým exportem a do hodnocení. Verze aplikace se převezme ze skutečného buildu; tento starter žádné hotové vydání aplikace nepředstírá. Ověření hashe zdrojového assetu a kompatibility mapování je podmínkou exportu.

Každý export načítá čisté původní bajty do nové instance sešitu. Nepoužívat předchozí vyplněný výstup ani sdílený sešit se zbytky osobních údajů, bodů nebo kalibrace. Šablonu neaktualizovat tichým stažením externího XLSX za běhu. Nová šablona nebo nové mapování se vydá s novou verzí aplikace a odpovídajícím ověřením. Případná offline cache musí udržet šablonu, mapování a manifest jako kompatibilní celek.

Chybějící nebo poškozená přibalená šablona zablokuje pouze export a vysvětlí chybu instalace; nevyžaduje opakované nahrávání souboru uživatelem. Otevření staršího hodnocení nemění jeho uložená metadata. Nový export v aktualizované aplikaci získá nový exportní záznam se skutečně použitými verzemi. Přesná reprodukce starého exportního profilu vyžaduje jeho dostupnou kompatibilní verzi; současnou šablonu nelze vydávat za původní.

## Povolená místa zápisu

Exportér používá seznam konkrétních vstupů a identifikovanou verzi šablony. Samotná zelená barva není dostatečným oprávněním k přepsání buňky: zelené jsou také vzorce a některé pomocné oblasti.

| List | Buňky | Význam a omezení |
| --- | --- | --- |
| `IGC` | `B1:B[n]` | Úplný obsah IGC po řádcích, včetně hlaviček, komentářů a G záznamů. Každý řádek jako doslovný text. Zelená je zděděná ze stylu celého sloupce B. |
| `Casy` | `B[r]`, `C[r]`, `D[r]` pro níže uvedené řádky | Popis události, čas UTC a volitelné místo. Čas musí odkazovat na skutečný zaznamenaný fix, který daný lookup jednoznačně najde. |
| `Casy` | `L[r]` pro níže uvedené řádky, pouze v `pressure_raw` | Výslovná výjimka pro nekorigované výšky: číslo ze zdrojového fixu nebo interpolovaného průletu. Nepoužitou událost ponechat prázdnou, nikdy nezapisovat náhradní nulu. Podrobnosti níže. |
| `Kalib.krivka` | `A4:C13` | Indikace při stoupání, případná indikace při klesání a odpovídající etalon. Zapisovat celé dvojice, případně trojice, nikoli pouze indikace. |
| `Vyhodnoceni` | `K8`, `K9` | Délka trati a výsledná korigovaná vzdálenost v kilometrech. Výpočty vlastní aplikace. M2 zapisuje do `K9` pomlčku `—` pro dosud nevyhodnocenou vzdálenost, aby přímý odkaz v tiskovém souhrnu nezobrazil nulu. |
| `Vyhodnoceni` | `C10`, `G10`, `K10` | Jméno hodnotitele podle skutečně zadaných údajů. |
| `Údaje` | `C2`, `C3` | Kotvy sloučených buněk: aeroklub a hodnocená podmínka. Předvyplněná stříbrná podmínka ve vzoru v4-3 se musí nahradit zvoleným výkonem. |
| `Údaje` | `F6:F18` | Osobní údaje, kluzák, loggery, datum, způsob vzletu a údaje o vleku. Doplnit jen dostupné nebo uživatelem zadané hodnoty. |
| `Údaje` | `D21:D25`, `F22:F25` | Jména a čísla průkazů příslušných osob. Nevytvářet podpis ani potvrzení, které nebylo dodáno. |
| `Údaje` | `B28:B31` | Kotvy sloučených řádků s přílohami. |
| `Údaje` | `B34` | Kotva sloučené poznámky. Popsat použitou metodu, ruční volbu vypnutí a případné přesné výšky průletů. |

Řádky událostí v `Casy`:

| Řádek | Událost |
| ---: | --- |
| 3 | Vzlet (začátek rozjezdu) |
| 8 | Vypnutí |
| 13 | VBT |
| 18 | 1. OB |
| 23 | 2. OB |
| 28 | 3. OB |
| 33 | 4. OB |
| 38 | KBT |
| 43 | Přistání |
| 48 | Nízký bod pro převýšení |
| 53 | Vysoký bod pro převýšení |

Pokud má vyhodnocený úsek zvolenou koncovou hranici, čas přistání v řádku 43 musí být shodný s touto hranicí nebo pozdější. Hodnocení se zvoleným přistáním a koncem úseku používá dřívější z obou bodů. Export kontroluje také návaznost na důkaz cílového průletu a převýšení.

Zelené `Casy!L[r]` standardně obsahují kalibrační vzorce. V `pressure_calibrated` je zachovat kromě přesně vymezených výjimek L13/L38 níže. V `pressure_raw` platí nová výslovná výjimka pro všech jedenáct uvedených řádků L; jiné buňky tím nejsou povoleny. Tato změna vyžaduje samostatné nové `exportMappingVersion` oproti původnímu mapování pouze s výjimkami L13/L38. Zelené `Vyhodnoceni!F17` obsahuje pomocný vzorec `=F15+F16` a není napojeno na hlavní délku trati; zachovat jej. Exportér nemá přepisovat libovolnou zelenou buňku. Pomocné kalibrační testy `M4:M12` a `M31:M33` nepatří do běžného exportu.

První profil je Diamond Distance / 3TP Distance se dvěma OB. Označení výkonu v `Údaje!C3` musí tomu odpovídat. Přítomnost čtvrtého řádku OB v šabloně není povolením čtvrtého deklarovaného OB pro 3TP. Nevyužité řádky se zachovávají; původní C-deklarace v IGC zůstává beze změny i při jiné přípustné posloupnosti hodnocených bodů. Zvolenou posloupnost a případný rozdíl od deklarace popsat v hodnocení a poznámce.

Do `Deklarace!S24:S26` a `S30` nezapisovat jen proto, že jsou hodnoty v těchto buňkách ve starém vyplněném vzoru. Nejsou součástí povoleného vstupního rozhraní v4-3. Ramena se ukládají v hodnocení aplikace; do výsledného formuláře se zapisují povolené součty.

## Čas fixu a přesný průlet páskou

Čas ve sloupci C určuje klíč `BHHMMSS`. Šablona neumí sama dohledat interpolovaný bod mezi dvěma fixy. Zapisovat desetinné sekundy a spoléhat na `HOUR/MINUTE/SECOND` by bylo chybné.

Krajní fixy doloženého průletu mohou v IGC oddělovat záznamy se stejným časem jako některý z krajních fixů. Export ověří jejich časovou návaznost a použije interpolovanou výšku z vybraných krajních fixů. Reprezentativní fix musí mít jednoznačný klíč pro vyhledávání v šabloně.

Aplikace musí odděleně uložit:

1. dvojici fixů před průletem a po něm,
2. interpolovaný okamžik, polohu a výšku,
3. reprezentativní zaznamenaný fix použitý v excelovém lookupu.

V `pressure_calibrated` jsou pro přesný export úzce povoleny dvě výjimky ze zachování vzorců: zelené `Casy!L13` a `Casy!L38` lze v nové výstupní kopii nahradit číselnou kalibrovanou výškou průletu. V `pressure_raw` se do těchto buněk zapíše interpolovaná původní tlaková výška bez kalibrační korekce podle raw mapování níže. V `Casy!C13/C38` v obou režimech zůstává čas skutečného reprezentativního fixu. Přepsání, režim a oba přesné časy se zaznamenají v hodnocení a vysvětlí v `Údaje!B34`. Zkontrolovat čitelnost poznámky a výsledného listu `Plachta`.

Při přesné výšce průletu 0 m zůstává v příslušné L buňce číselná nula. Zděděný detail v `Plachta` při nule zobrazí jen tlakovou výšku zaznamenaného fixu. Poznámka `Údaje!B34`, kterou přebírá `Plachta!A49`, proto u konkrétního VBT nebo KBT výslovně uvádí výšku průletu 0 m a původní tlakovou výšku použitého fixu.

Tato výšková interpolace odpovídá SC3 2.4.3b. Výstup zůstává pracovním podkladem, pokud nejsou doloženy ostatní kontroly; stav neprovedené validace podpisu či dalších rozhodných kontrol musí být zřetelný také v exportu. Nezaokrouhlovat vzdálenost před testem splnění hranice 500 km.

Příklad poznámky: „Časy VBT/KBT v tabulce označují zaznamenané fixy. Výšky VBT/KBT byly interpolovány pro průlety v 09:04:14,34 a 15:15:05,43 UTC. Vypnutí potvrzeno hodnotitelem.“ Text přizpůsobit skutečnému stavu potvrzení a nepřepisovat nepravdivě ostatní údaje.

Při regresním porovnání starého vzoru lze jeho původní fixové výšky reprodukovat samostatným testem bez těchto výjimek. Nejde o požadavek, aby přesná výška průletu musela být shodná s výškou sousedního fixu.

## Kalibrace a omezení šablony

Tato část o přepisu kalibračních bodů platí při zapnuté korekci (`pressure_calibrated`). Režim bez korekce používá samostatné mapování popsané v následující části.

V4-3 má deset vstupních řádků a výchozí etalony `[0,500,1000,1500,2000,2500,3000,4000,5000,6000]`. Kalibrace FAP potřebuje v použitém rozsahu `[0,500,1000,1500,2000,3000,4000,5000,6000,7000]`. Automat musí zapsat i zelený sloupec C.

PDF FAP obsahuje dvanáct dvojic až do etalonu 9000 m. V aplikaci uchovat všech dvanáct. Pro tento let stačí prvních deset řádků, protože všechny použité výšky leží v jejich interpolovatelném rozsahu. Export musí zaznamenat výběr podmnožiny. Pro jinou kalibraci nesmí chybějící řádky vynechat ani zjednodušit lomenou čáru bez důkazu, že zachoval všechny relevantní segmenty. Jestliže se potřebný rozsah do šablony nevejde, export této šablony označit jako nepodporovaný; samovolně nerozšiřovat nezelené vzorce.

V prvním úseku odkazuje `Kalib.krivka!J4` na pevný etalon `K3` s hodnotou 0 m. Pokud první etalon potvrzené kalibrace není nulový a některý použitý fix leží pod druhým uzlem, korigovaný export v4-3 se zastaví a uvede čas tohoto fixu. Kontrola zahrnuje oba fixy každého průletu. Kalibrace zůstává použitelná pro analýzu v jádru.

Prázdná indikace DOWN znamená chybějící měření, nikoli nulu. Přesně zadaná nula je platná hodnota. Mimo pokrytý kalibrační interval se bez doložené politiky neextrapoluje.

## Export bez kalibrační korekce

Režim `pressure_raw` má být podporovaný i v XLSX. Nevyžaduje kalibrační dokument a nevyrábí náhradní kalibraci, technickou identitní křivku ani smyšlené potvrzení. Exportní reprezentace je `raw_direct` a `appliedCalibrationRef` je prázdné/null. Výškový výsledek zůstává původní tlakovou výškou; jeho sportovní použitelnost se posuzuje samostatně.

V nové výstupní kopii přímo zapsat původní tlakové výšky do zelených `Casy!L3`, `L8`, `L13`, `L18`, `L23`, `L28`, `L33`, `L38`, `L43`, `L48` a `L53` pro skutečně použité události. Pro průlety páskami použít interpolovanou raw výšku, pro fixovou událost její zaznamenanou raw výšku. Nepoužité události mají prázdný vstup L; vyprázdnění je součástí této výjimky, nikoli náhrada nulou. Chybějící výšku používané události označit jako chybějící a nepředstírat platný úplný export. Všechny zápisy/vyprázdnění L evidovat v exportním záznamu se zdrojem hodnoty a původním vzorcem.

V4-3 přebírá do hlavního souhrnu přímo L13/L38 a L48/L53. Pokud je zvolený souhrn používá, nesmějí zůstat prázdné: excelový odkaz by mohl absenci zobrazit jako nulu. Chybějící údaj vyžaduje jeho doplnění nebo označení konkrétního exportního případu za nepodporovaný. Existující chyby pomocných rozsahů pro nevyužité OB se nesmějí vydávat za nově nalezené body; platí dosavadní rozlišení nepoužitých řádků.

Vyprázdnit pouze povolené vstupy `Kalib.krivka!A4:C13`, aby neobsahovaly výchozí nebo dříve použité kalibrační údaje. Nezelené odvozené oblasti a ostatní vzorce zachovat. Kalibrační pomocné oblasti v tomto režimu nejsou zdrojem výsledků a jejich nevyplněný stav se nesmí vydávat za ověřenou kalibraci. Dostupný, ale nepoužitý kalibrační dokument lze evidovat jako takový; nepřiřadit jej k aplikované korekci.

Pevné popisky originální šablony, například „Kalibrovaná výška“ a „m QNE kor.“, se mimo whitelist nemění. Proto do zeleného `Údaje!C3` připojit k hodnocenému výkonu krátké označení „BEZ KALIBRAČNÍ KOREKCE“, které se promítne do tiskového záhlaví. V `Údaje!B34` uvést, že byly použity původní tlakové výšky IGC, žádná kalibrace nebyla aplikována a zděděné popisky „kor.“ neznamenají provedenou korekci. Poznámku spojit se skutečnými údaji o interpolovaných průletech a potvrzení vypnutí; ověřit čitelnost v tisku. Samotný název souboru nebo metadata JSON nestačí.

V zelených přílohách `Údaje!B28:B31` odstranit nepravdivé výchozí tvrzení o přiložené/použité kalibraci. Je-li dokument přiložen jen pro informaci, označit jej jako nepoužitý. Nijak nevytvářet podpisy či potvrzení.

Toto úzké rozšíření mapování stále zapisuje pouze do zelených povolených polí a nemění zdrojový sešit. Je cílem M2/M5, nikoli tvrzením o již ověřeném XLSX. Ověřit záporné výšky, skutečné nuly, nepoužité události a shodu všech hlavních/tiskových výsledků s raw jádrem po přepočtu. Pokud konkrétní případ šablona nedokáže věrně zobrazit, omezit pouze tento export s přesným důvodem; analýzu a JSON zachovat.

## Kapacita, chybějící data a věrnost

- V aktuální šabloně jsou pomocné klíče v `IGC!A1:A60961`. Počítá se počet všech řádků IGC, nejen B fixů. Delší soubor nesmí být potichu zkrácen; bez podpory jiné šablony export zastavit s konkrétním důvodem.
- `Fixy` hledá pouze klíč `BHHMMSS` pomocí `VLOOKUP`. Vícedenní záznam nebo duplicitní čas může být nejednoznačný. Parser aplikace musí takové záznamy rozlišit; tuto šablonu nepoužít pro nejednoznačný vybraný klíč.
- Zachovat nevyužité OB jako nevyužité; nevymýšlet čas `00:00:00`, výšku ani vzdálenost. Neplést existující chybové hodnoty pomocných buněk pro nevyužité OB s platným výsledkem.
- Pro zvolený profil se dvěma OB zastavit export, pokud některý řádek IGC vytvoří klíč `B000000`. Zděděné vzorce v4-3 by jinak přiřadily půlnoční údaje i prázdným OB3 a OB4. Analýza a JSON zůstávají dostupné.
- Neodstranit řádky OB3/OB4 z `Plachta` jen proto, že byly odstraněny ve starém vyplněném vzoru. Rozložení listů je mimo povolené vstupy.
- Uchovat listy, styly, sloučení, tiskové oblasti, záhlaví, grafy, obrázky, názvy a vzorce mimo výslovné výjimky. Při výběru zapisovací knihovny ověřit zachování těchto vlastností na konkrétní šabloně.
- Hodnoty zapisovat jako příslušné typy; textové záznamy IGC musí zůstat doslovným textem, nikoli vzorcem nebo automaticky převedeným číslem.
- Doba vleku kluzáku nevyplňuje dobu letu vlečného letounu. Vzor obsahuje 3 min 19 s vleku, ale ručně zadaných 6 minut pro vlečné letadlo.

## Odložená vada k přepracování exportu

Export v4-3 může odmítnout průlet páskou, pokud dva fixy z téže sekundy obsahují odlišné tlakové výšky. Přehled výkonů přitom může mít průlet doložený v obou interpretacích a vybranou konzervativní výšku. Výpočet pro v4-3 v tomto případě nastaví `height_time_ambiguity` a XLSX se nevytvoří. Tento případ patří do úplného přepracování exportu. [Kontrola výšek v hodnocení](../src/evaluation.ts)

Reprodukce z nezávislé revize používá trať se dvěma otočnými body `(0°, 0°) → (0°, 2°) → (2°, 2°) → (2°, 0°)`. Tabulka uvádí tři B-záznamy v okolí cíle.

| Čas UTC | Zeměpisná šířka | Zeměpisná délka | Tlaková výška |
| --- | ---: | ---: | ---: |
| 08:00:35 | 2° | +0,004° | 435 m |
| 08:00:35 | 2° | +0,002° | 445 m |
| 08:00:40 | 2° | −0,002° | 430 m |

Obě interpretace dávají stejnou vzdálenost **666 292,68 m** a konzervativní výška cílového průletu je **431,67 m**. Reprezentativní fix v **08:00:40 UTC** má jednoznačný klíč.

Při přepracování ověřit skutečný výstup XLSX v obou pořadích záznamů z 08:00:35. Výstup má použít stejnou vybranou variantu, vzdálenost a interpolovanou výšku jako hodnocení. Vazba na oba původní krajní fixy musí zůstat dohledatelná.

## Ověření hotového exportu

1. Porovnat zdrojovou šablonu a výstup po buňkách a prvcích sešitu. Povolit uvedené vstupy, doložené výjimky L13/L38 v calibrated nebo všech jedenáct uvedených L v raw, technická metadata nutná pro přepočet a přepočtené cache výsledků závislých vzorců. Výjimky řídit konkrétní verzí mapování a uloženým režimem; nezobecnit je na celý sloupec L. U chráněných buněk se zachovává vzorec a formát; jeho uložený vypočtený výsledek se může změnit jako důsledek povolených vstupů. Změny cache ověřit podle závislostí a výsledků, nepovolovat je libovolně. Změna stylu nebo tiskového rozložení není automaticky povolená.
2. Otevřít výstup v cílovém Excelu, přepočítat a ověřit výsledky v `Vyhodnoceni` a tiskový list `Plachta`. Pouhé vložení `fullCalcOnLoad` není provedený přepočet.
3. Uložené cache vzorců nejsou důkaz správnosti. Po exportu nesmějí staré cache v prohlížeči souborů předstírat aktuální výsledky. Pokud přepočet nebyl v prostředí dostupný, tuto skutečnost výslovně uvést.
4. Ověřit, že původní IGC a zdrojová šablona mají stále původní SHA-256. Kontrolní součet není validací podpisu G.
5. Porovnat raw a calibrated export stejného letu, včetně přesných průletů, převýšení a výškových srážek. Raw export nesmí vyžadovat kalibrační soubor ani být omezen nulou jako dolní hranicí kalibrační tabulky; přesná nula a záporná raw hodnota jsou samostatné případy.
6. Exportovat dva různé lety za sebou z přibalené šablony bez jejího uploadu. Ověřit, že se nepřenášejí osobní údaje, IGC, poznámky ani kalibrace. Ověřit dostupnost stejného assetu offline a řízené selhání při nesouladu hashe/mapování.

Podklady této specifikace jsou strukturální rozbor obou přiložených sešitů a numerická analýza IGC. Konkrétní sportovní pravidla a jejich vydání se potvrzují podle `RULES_SOURCES.md`, pokud je v zadání uveden, a dodaných primárních dokumentů.
