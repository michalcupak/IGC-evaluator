# Etapy vývoje

Každý milník má samostatně ověřitelný výsledek. Před změnou je vhodný Git checkpoint; po ověření přehledný commit. Nevyžaduje se schvalování každé rutinní změny. Nejasnost předpisu se řeší jen pro dotčenou funkci.

## M0 – audit podkladů a krátký návrh

- Přečíst zadání, manifest a dostupné podklady.
- Ověřit hash originálů a potvrdit, které dokumenty pravidel skutečně chybí.
- U ručně doplněných FAI PDF ověřit soubory proti `references/rules/registry.json`; přečíst výsledek auditu v `FAI_RULES_REVIEW.md`.
- Zaregistrovat dodané případy podle `SAMPLE_CASES.md`; odlišit původní Excelové reference od očekávání podle aktuálních pravidel.
- Zapsat rozdělení modulů a datový model; evidovat zásadní výkladové otázky.
- Přečíst `CALIBRATION_IMPORT.md` a `MULTI_PERFORMANCE.md`; připravit model pro revize kalibrací a samostatné výsledky více nároků, aniž se rozšiřuje implementační rozsah M1.
- Zvolit závislosti a vysvětlit, jak se ověří zachování XLSX.
- Zahrnout do návrhu volbu režimu výšek a pevnou vazbu vydání aplikace na přibalenou šablonu/mapování; není požadován upload šablony uživatelem.

Hotovo: konkrétní implementační plán a seznam podložených/pending pravidel. Chybějící předpisy nebrání implementaci čistého parseru, kalibrace a geodetiky.

## M1 – výpočetní základ a referenční ověření

- Založit minimální TypeScript projekt s testy a dokumentovanými npm příkazy.
- Implementovat read-only import, SHA-256, parser IGC a diagnostiku.
- Implementovat oba režimy `pressure_raw` a `pressure_calibrated`, kalibraci z číselných dvojic a geodetiku WGS84. Bez kalibrace musí být dostupný původní tlakový výškový průběh.
- Zpřístupnit jednoduchý výpis výsledků pro dodaný let bez mapového UI.
- Ověřit počet fixů, deklaraci, kalibrované výšky při explicitně zapnuté korekci, původní výšky při vypnuté korekci a délky ramen. Původní referenční fixture neměnit kvůli výchozímu raw režimu.

Hotovo: opakovatelný výpočet a spuštěné testy proti referenčnímu JSON; původní hash beze změny. Automatická detekce vypnutí se v tomto kroku netvrdí.

## M2 – časný prototyp zachování Excelu

- Na kopii šablony provést malý ověřovací zápis do několika povolených vstupů.
- Začlenit přesné bajty v4-3 jako lokální distribuovaný asset; evidovat ID, verzi a SHA-256 šablony a verzi mapování ve vazbě na vydání aplikace. Ověřit dostupnost exportu bez uživatelského nahrávání šablony.
- Ověřit, že zvolená technika neztrácí listy, vzorce, styly, kresby, grafy, názvy ani tiskové nastavení.
- Prověřit děděné styly zeleného sloupce IGC, sdílené vzorce a omezenou velikost pomocných rozsahů.
- Popsat přesné zpracování interpolovaných výšek a přepočtu cache.
- Ověřit reprezentaci režimu bez korekce podle `EXCEL_EXPORT.md`: přímé raw výšky v explicitně povolených zelených L buňkách, žádná náhradní kalibrace, podpora záporných výšek a jednoznačné označení v tisku. Novou verzi mapování odlišit od calibrated výjimek. Nepodporovaný případ této šablony nesmí blokovat analýzu ani JSON.

Hotovo: doložený způsob zachování šablony. Pokud serializer nepodporuje její prvky, změnit způsob zápisu, například cíleně měnit povolené části OOXML; neodstraňovat prvky šablony jen proto, aby export fungoval.

## M3 – události a první doložený profil pravidel

- Na základě skutečně dodaných dokumentů doplnit katalog pravidel a jejich zdroje.
- Implementovat konkrétní profil Diamond Distance / 3TP Distance podle auditu; ověřit požadované hraniční případy a odlišit původní deklaraci od hodnoceného pořadí.
- Zavést politiku `latest_at_evaluation`, kontrolu aktuálnosti, evidenci přesných vydání a nové revize přehodnocení. Datum letu nesmí automaticky vybrat starší pravidla.
- Implementovat pořadí bodů, průlety páskami, válce/sektory a potřebné korekce.
- Implementovat extrémy a vzdálenost od vybraného počátku.
- Připravit návrh vypnutí s vysvětlením, ruční volbou a stavem potvrzení.
- Uložit hodnocení nezávisle na Excelu, včetně režimu výšek a skutečně použité revize kalibrace, případně explicitně žádné.

Hotovo: nezávisle nalezené události odpovídají referenci pro shodnou geometrii a vstupy; rozdíly způsobené aktuálními pravidly jsou doložené. Hraniční testy zachytí průlety během vleku a předčasné průlety cílem. Chybějící vydání pravidel lze dočasně nahradit jen výslovným geometrickým testovacím profilem bez závěru o splnění výkonu.

## M4 – kontrolní rozhraní

- Import IGC, volitelný import kalibrace, tabulka událostí, mapa a barogram.
- Nabídnout přepínač „Použít kalibrační korekci výšek“, pro nové hodnocení vypnutý. Po zapnutí vyžadovat potvrzenou kalibraci; po přepnutí přepočítat závislé výsledky. Obnova hodnocení zachová uloženou volbu. Nepřidávat formulář pro upload excelové šablony.
- Podle `CALIBRATION_IMPORT.md` přijmout PDF/JPG/PNG: náhled originálu, extrakce textu nebo lokální OCR tabulky, editovatelný návrh s původem hodnot, kontroly jednotek/znamének a potvrzení přepisu. Pro nečitelný podklad nabídnout ruční vstup; graf bez doložených dvojic neodhadovat.
- Potvrzenou kalibraci uložit s identitou přístroje a revizí pro další lety; umožnit zálohu a obnovu z JSON včetně vazby na uložený originál. Uchovat všechny body, nezávisle na kapacitě Excelu.
- Zobrazit odlišenou původní a kalibrovanou tlakovou výšku a GNSS výšku; dostupná data ENL/MOP nabídnout k posouzení, je-li pohon relevantní. Nezaměnit nedostupný kanál za nulovou hodnotu.
- Synchronizovaný výběr, posun po fixech a přiblížení k události.
- Potvrzení či změna vypnutí, počátku měření a dalších bodů.
- Přepočet následků změny, srozumitelné stavy a uložení/obnovení hodnocení.

Hotovo: uživatel projde dodaný let bez ručního hledání všech časů v SeeYou a zpracuje dodaný sken FAP porovnáním návrhu s originálem. Potvrzenou kalibraci obnoví a použije znovu bez opakovaného OCR. Při výpadku mapových dlaždic lze stále kontrolovat trať a barogram. Toto jsou kritéria dokončení, nikoli zpráva o provedené implementaci.

## M5 – úplný export podporovaného scénáře

- Doplnit administrativní vstupy bez přebírání cizích údajů ze vzoru.
- Zapsat povolená pole do nové kopie přibalené v4-3, se zvoleným režimem výšek a uloženými identifikátory vydání/šablony/mapování.
- Provést porovnání výsledků a ověření formulek, exportního mapování a tiskového výstupu.
- Ověřit oba podporované režimy exportu, čistou šablonu při opakovaném exportu různých letů a zachování historických metadat při aktualizaci aplikace.
- Popsat nepodporované případy, například výšku mimo rozsah zapnuté kalibrace nebo limity raw exportu a kapacity šablony. Nedostupnost konkrétního exportu neblokuje analýzu/uložení letu bez korekce.

Hotovo: doložená shoda aplikace a Excelu pro významově stejné hodnoty; rozdíl mezi fixem a interpolovaným průletem je vysvětlen ve výsledku. Originály jsou nezměněné. Zpráva obsahuje skutečně provedené kontroly a konkrétní zbývající omezení.

## M6 – přehled výkonů, odznakových podmínek a diamantů

- Implementovat katalog podle `MULTI_PERFORMANCE.md`: stříbrné a zlaté podmínky, tři diamanty a vzdálenostní diplomy. Zpřístupňovat po doložených a otestovaných profilech; zbývající uvádět jako nepodporované, nikoli nesplněné.
- Pro každý nárok vyhodnotit vlastní přípustné starty/cíle, pořadí bodů, úseky, korekce a důkazy. Vytrvalost ani převýšení nepřebírají automaticky start/cíl vzdálenostního výkonu.
- Zobrazit tabulku výsledků s požadavkem, skutečností, srážkami, rozdílem, článkem pravidel a odkazem na mapu/barogram. Odlišit prokázané nesplnění, chybějící důkaz a neúplné hledání.
- Oddělit výpočtový stav, rozsah prohledání a formální doklady. Po změně vstupu přepočítat závislé nároky a zachovat nezávislé volby.
- Oddělit výsledky tohoto letu od celého odznaku; případný seznam dříve uznaných výkonů pilota je samostatný vstup s původem.
- Rozšířit uložené hodnocení o všechny nároky a varianty. Excel exportovat pro konkrétní podporovaný nárok a variantu, pouze existujícím povoleným mapováním.

Hotovo: více reálných i cílených hraničních případů prokáže správný výběr bodů, konkrétní vysvětlení a rozdíl mezi neúspěšnou variantou a nemožností použít celý let. Splněná vzdálenost jedné trati nesmí automaticky potvrdit stříbrnou vzdálenost nebo diamant na cíl. Výstup jasně uvádí rozsah podpory a stav ostatních dokladů.

M6 byl uzavřen 24. listopadu 2026 s přijatým omezením kontroly úplnosti vytrvalosti. Podmínky reprodukce a výsledky ověření jsou v [dokumentaci M6](MULTI_PERFORMANCE.md#5-přijetí-m6).

## Následné rozšíření

Po ověření na dalších reálných letech: rekordy a soutěžní bodování, další loggerové formáty a šablony, integrace validátoru, pomocná digitalizace skutečných kalibračních grafů a obtížných/rukopisných skenů, vlastní PDF a případné úplné nahrazení Excelu. Běžný tabulkový PDF/JPG/PNG import již patří do M4.
