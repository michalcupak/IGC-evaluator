# Specifikace aplikace a etap vývoje

## 1. Účel a rozsah

Nahradit ruční procházení IGC při hledání bodů a přepisování časů a vzdáleností do Excelu. Uživatel načte let, zkontroluje nalezené události a získá vyplněnou kopii šablony v4-3.

První podporovaný scénář: Diamond Distance (SC3 2.2.3b), typ trati 3TP Distance (SC3 1.4.2f) se dvěma deklarovanými OB podle přiloženého 500km příkladu. Referenční start a cíl mají odlišné souřadnice; nejde o uzavřený trojúhelník. Základní referenční volba používá deklarovaný start a cíl s průletem páskami. Povolené alternativy tohoto druhu výkonu musí mít samostatnou volbu a kontrolu, nikoli se nepozorovaně zaměnit za referenční variantu. Výpočetní model má pracovat s obecným seznamem bodů; další počty a typy výkonů se zpřístupní až s doloženými pravidly a testy. Konkrétní pravidla a hranice podpory stanoví `FAI_RULES_REVIEW.md`.

Součástí první verze jsou také zobrazení výškových extrémů, největšího následného převýšení a největší vzdálenosti od explicitně zvoleného počátku. Samy o sobě nejsou tvrzením o splnění odznaku.

Plánované M6 rozšiřuje první scénář na přehled stříbrných a zlatých podmínek, tří diamantů a vzdálenostních diplomů. Pro každý nárok hledá vlastní přípustné varianty a vysvětluje splnění, nesplnění nebo chybějící důkazy podle `MULTI_PERFORMANCE.md`. Přehled je součástí cílového zadání, nikoli již implementovaná funkce prvního milníku.

Samostatné budoucí úkoly mimo tento katalog: rekordy, soutěžní bodování, automatické hledání optimálního volného rekordního přeletu, plná detekce motoru, integrace kryptografického validátoru, vlastní tiskový protokol a víceuživatelská služba.

## 2. Provoz a technologie

- Lokální webová aplikace pro macOS a Windows, české rozhraní.
- Doporučený základ: TypeScript, React a Vite. Nezavádět backend ani databázovou službu bez konkrétní potřeby.
- Vstupy se zpracují v prohlížeči. Import, výpočet, kontrola a export fungují bez připojení k externím službám.
- Excelová šablona je pevnou součástí vydané verze aplikace a jejího offline balíčku. Uživatel ji při založení ani při dalších hodnoceních nenahrává; vazbu verze aplikace, šablony a exportního mapování určuje `EXCEL_EXPORT.md`.
- Ověření aktuálnosti předpisů je samostatná operace proti oficiálnímu zdroji nebo doložená ruční kontrola. Bez ní lze offline počítat s lokální sadou, ale neprohlašovat ji za nejnovější. Při této kontrole se neposílá obsah IGC ani osobní údaje.
- Vývoj může používat npm a Node.js. Verze závislostí zvolit při implementaci a uzamknout lockfilem.
- Mapový podklad je volitelný. Trať, body a zóny musí být pro kontrolu dostupné i bez něj.
- První verze má zvládnout celý dodaný let bez zablokování ovládání. Případnou práci ve workeru zdůvodnit skutečnou potřebou.

## 3. Uživatelský postup

1. Uživatel vybere IGC. Zobrazí se datum, přístroj, hlavičkové údaje, deklarace a diagnostika záznamu.
2. Zvolí, zda použít korekci výšek kalibrační křivkou. Nové hodnocení začíná v režimu `pressure_raw` bez korekce a nevyžaduje kalibrační soubor. Pro `pressure_calibrated` uživatel zapne korekci a vybere potvrzenou kalibraci přístroje nebo načte PDF/JPG/PNG. V M4 se vedle originálu zobrazí návrh tabulky získaný extrakcí textu či lokálním OCR; uživatel ověří význam sloupců, hodnoty, jednotky a identifikaci a přepis potvrdí. Ruční vstup a import ověřeného JSON zůstávají dostupné. M1 implementuje nejprve číselný základ obou režimů; podrobnosti určuje `CALIBRATION_IMPORT.md`. Obnovené hodnocení zachová svůj uložený režim.
3. Zvolí podporovaný druh výkonu, od M6 také přehled implementovaného katalogu. Aplikace vybere nejnovější účinnou Sekci 3 a relevantní annexy k okamžiku vyhodnocení (`latest_at_evaluation`), bez ohledu na datum letu. Ověří aktuálnost a podporu zvolených vydání; neověřený stav je viditelný. Jednotlivé nároky používají společnou uloženou sadu pravidel, ale mohou mít různé body a časové úseky.
4. Aplikace nabídne zájmové body a vysvětlí způsob jejich nalezení. Vypnutí vyžaduje potvrzení. Nejisté odhady vzletu a přistání zůstanou označeny jako návrhy.
5. Tabulka událostí, trať a barogram jsou synchronizované. Kliknutí na událost přiblíží její okolí. Uživatel může posouvat výběr po fixech a změnu potvrdit.
6. Po změně události se znovu spočítají závislé výsledky a případně zneplatní navazující potvrzení, pokud změna ovlivnila jejich význam.
7. Uživatel uloží samostatný soubor hodnocení a může jej později znovu otevřít společně s původním IGC.
8. V přehledu M6 otevře vysvětlení jednotlivého nároku a jeho důkazy na mapě a barogramu. Pro zvolený podporovaný nárok a variantu doplní chybějící administrativní údaje a exportuje novou kopii excelové šablony přibalené k aplikaci, bez jejího nahrávání. Výstup jasně uvede režim výšek. Přehled více nároků zůstává v aplikaci a uloženém hodnocení.

## 4. Import a integrita

Původní IGC držet jako nezměněné bajty. SHA-256 se počítá před interpretací textu. Import nesmí soubor zpětně serializovat, normalizovat řádky, doplňovat chybějící fixy ani opravovat hlavičku.

Parser musí oddělit hlavičku, deklaraci, B-záznamy, definice rozšíření a doplňkové záznamy. Pracovat se specifikací formátu a podporovanou variantou deklarace, ne s pevnými pozicemi řádků tohoto jediného souboru. Neznámé nepovinné záznamy zachovat jako zdrojovou informaci.

Původní deklarace pochází z C-záznamů. Pozdější L-komentáře ani úprava úlohy v SeeYou ji nesmějí přepsat; držet zvlášť původní deklaraci, případná alternativní metadata a skutečně hodnocenou trať. U diamantového nároku musí být doložena příslušná předletová deklarace ve FR; chybějící podklad ponechat neověřený.

Neplatné polohové fixy, chyby času, duplicity, mezery a neobvyklé hodnoty mají diagnostiku. Způsob jejich použití nebo vyloučení musí být explicitní. Záporná tlaková výška není automaticky chyba. Dlouhý výpadek nesmí vzniknout jako zdánlivě jistý průlet zóny bez upozornění.

Použitelnost polohy a tlakové výšky posuzovat odděleně. Výpadek GNSS nemusí zneplatnit pokračující tlakový záznam pro kontrolu kontinuity. Mezera přes jednu minutu nebo četné menší mezery vyžadují dodatečné posouzení důkazů podle SC3 4.3.5b; nevytvářet falešně potvrzený průlet jen spojením vzdálených fixů.

Textová kopie IGC v Excelu je odvozená reprezentace. Původní soubor zůstává jediným originálem pro kontrolu podpisu.

## 5. Kalibrace a geodetika

Volba `heightCorrectionMode` je součástí hodnocení, nikoli úpravou IGC. V `pressure_raw` výpočet používá původní tlakovou výšku bez kalibrační korekce; pro průlet mezi fixy se interpolují tyto původní hodnoty. V `pressure_calibrated` používá potvrzenou kalibraci. Tlaková výška se v žádném z těchto režimů nezaměňuje za GNSS výšku. Import kalibrace není podmínkou otevření letu, geometrické analýzy, nekorigovaných výškových výpočtů ani uložení hodnocení.

Přepnutí režimu přepočítá závislé výšky, převýšení, ztrátu výšky, srážky, výběr variant závislý na těchto hodnotách a výsledky nároků. Zneplatní dotčená potvrzení a připravený export; původní geometrické průlety a nezávislé volby zachová. Režim je viditelný u výsledků i v exportu. Korekce se nezapne automaticky jen proto, že je k přístroji dostupná kalibrace.

Kalibrace obsahuje identifikaci přístroje, datum, zdroj, SHA-256 zdroje a všechny ověřené dvojice indikace–etalon. Vstupy musí tvořit použitelnou monotónní tabulku. Chybějící hodnota se nesmí nahradit nulou.

Přepis kalibračního dokumentu má vlastní stav a revizi. Nepotvrzený výstup OCR je návrh. Potvrzení přepisu není potvrzením použitelnosti dokladu pro všechny druhy výkonů. Zdrojový dokument se nemění; upravuje se pouze odvozená tabulka. Potvrzenou kalibraci lze opakovaně použít pro shodný přístroj a zálohovat mimo prohlížeč. OCR může používat lokální model, výpočetní jádro nevyžaduje LLM ani cloud. Podrobnosti stanoví `CALIBRATION_IMPORT.md`.

V režimu `pressure_calibrated` výpočet pro tento profil používá lomenou lineární interpolaci indikované tlakové výšky na etalonovou výšku. Uchovat celý rozsah kalibrace. Hodnotu mimo něj označit; bez stanoveného pravidla neextrapolovat ani ji potichu nenahradit nekorigovanou hodnotou. Nepoužitá kalibrace v režimu `pressure_raw` neovlivňuje výpočet.

Pro Diamond Distance s kalibračními daty FR není předepsána periodická rekalibrace; použije se nejnovější kalibrace podle SC3 2.4.6b. Ověřit shodu přístroje, dostupnost dokladu, poslední dostupnou tabulku a potřebný rozsah. Tam, kde jiné pravidlo stanoví období před/po letu, počítá se vůči datu letu, nikoli datu hodnocení. Jednotka kalibrace je explicitní; záporný kalibrační bod není sám o sobě chyba.

Referenční normativní varianta prvního profilu pod 15 000 m používá kalibrovanou tlakovou výšku IGC. Režim bez korekce je dostupný pro analýzu; pro každý nárok se samostatně posoudí, zda jeho zvolený výškový zdroj a doklady vyhovují použitým pravidlům. Uživatelské vypnutí korekce nepřepisuje požadavky předpisu ani automaticky neznamená nesplnění číselného výkonu. Chybějící nebo nepoužitelnou tlakovou výšku nenahrazovat GNSS výškou. GNSS může samostatně podpořit kontinuitu. Pro rozdíl výšek se podle Annex C 10.5 používá společná tlaková reference a korekce přístrojové chyby; nepřidávat samostatné QNH korekce k oběma koncům. Kalibrovaná tlaková výška není automaticky skutečná nadmořská výška.

Vzdálenosti počítat na WGS84, v metrech uvnitř jádra. Přiložený HTML kalkulátor je referenční podklad pro numerické porovnání. Produkční implementace má mít vhodnou licenci, přesně definované jednotky a ošetřené nekonvergující nebo degenerované případy. Výběr knihovny nesmí změnit model na kouli.

## 6. Události

Každá událost uchovává nejméně:

- typ, vazbu na traťový bod a pořadí,
- index a původní řádek vybraného fixu, nebo dvojici sousedních fixů,
- zaznamenaný čas a případný interpolovaný čas průletu,
- původní tlakovou/GNSS výšku, případnou kalibrovanou výšku a výslovně zvolený výškový zdroj/režim použitý ve výsledku,
- parametry a orientaci zóny,
- metodu výpočtu a odkazy na použitá pravidla,
- stav `candidate`, `confirmed` nebo `manual_override`,
- poznámku a historii ručního zásahu.

Vyhledávání musí respektovat potvrzený začátek bezmotorového úseku a pořadí dosažení bodů. Nevybrat průlet během vleku nebo předchozí průlet cílem před oběma OB.

Při vypnutí určeném z ostré zatáčky nebo klesání se podle SC3 2.4.2a vybírá začátek tohoto manévru. Samotné minimum rychlosti nebo maximum zakřivení není definicí vypnutí. Návrh musí ukázat okolní polohu, rychlost a výšku pro potvrzení hodnotitelem.

Časová návaznost se vztahuje ke zvolené hodnocené trati. Typ 3TP Distance dovoluje deklarované OB v libovolném pořadí (SC3 1.4.2f); trojúhelník má jiná pravidla. Uchovat zvolené pořadí samostatně a podle něj orientovat sektory i pásky. MVP může začít uživatelem zvoleným pořadím bez globální optimalizace; jiné povolené pořadí nesmí označit za neplatné jen kvůli odchylce od deklarace.

Uchovat více přípustných startovních/cílových průletů a umožnit jejich volbu. První nalezený průlet je výchozí volba referenčního případu, nikoli univerzální požadavek FAI. Přepočítat časovou návaznost, geometrii, výšky a srážky po změně výběru.

U OB rozlišit první fix uvnitř zóny, případný průnik segmentu mezi fixy a nejbližší přiblížení ke středu. U pásky uchovat směr a délku úsečky, oba fixy a parametr interpolace. Reprezentativní čas pro Excel není nový existující fix.

Sektor má neomezený poloměr a jeho orientace závisí na hodnocených sousedních ramenech. Srážku 1 km uplatnit jen za OB dosažený pouze válcem; první vstup do válce sám nevylučuje pozdější platný důkaz sektoru. Délku této deklarované trati počítat mezi deklarovanými souřadnicemi, nikoli mezi vstupními fixy válců. Interpolace výšky průletu páskou je požadavek SC3 2.4.3b; pravidla pro čas, výběr kandidáta a numerické řešení průniku zdokumentovat jako implementační metodu.

Převýšení hledat jako největší rozdíl vysokého a předcházejícího nízkého bodu v příslušném úseku. Při několika shodných extrémech uchovat všechny kandidáty a používat dokumentovanou volbu prvního.

Nejvzdálenější bod musí mít uložený počátek měření a prohledávaný úsek. Počátek lze zvolit jako potvrzené vypnutí, deklarovaný start nebo jiný vybraný fix.

## 7. Pravidla a stavy výsledku

Pravidla jsou verzované profily s odkazy na konkrétní dodané dokumenty. Uživatelská politika je `latest_at_evaluation`: rozhoduje okamžik vyhodnocení, nikoli datum letu. I let z roku 2025 se při novém hodnocení posuzuje podle nejnovějších účinných vydání. Datum vydání, zveřejnění a účinnost se nesmějí zaměňovat; Sekce 3 a jednotlivé annexy mohou mít různá vydání.

Před novým hodnocením ověřit oficiální zdroj nebo zaznamenat doloženou ruční kontrolu. Uchovat stav aktuálnosti, čas kontroly a přesnou sadu dokumentů. Pokud je dostupné novější účinné vydání, které implementace dosud nepokrývá, označit aktualizaci jako potřebnou. Nevybrat potichu starší profil. Offline výpočty s lokální sadou zůstanou dostupné s uvedením neověřené aktuálnosti. Postup popisuje `RULES_SOURCES.md`.

Číselný výsledek, shoda s pravidlem, potvrzení události, integrita souboru a platnost podpisu jsou různé údaje. Chybějící podklad nemá vést k zelenému výsledku „splněno“.

Samostatné stavy musí mít také předletová deklarace, schválení konkrétního loggeru pro nárok, použitelnost kalibrace, kontinuita letu a kontrola pohonu. Mohou být ručně doložené nebo neověřené. Chybějící ověření neblokuje číselnou analýzu ani pracovní export, ale nesmí vytvořit závěr o úplném uznání výkonu. Plná automatizace těchto formálních kontrol zůstává mimo první verzi.

Úplné formální uznání výkonu není závěrem první verze. Aplikace zobrazuje výpočet a stav konkrétních provedených kontrol. Nepodporovanou podmínku označí jako nevyhodnocenou.

V M6 má každý nárok vlastní `satisfaction` (`satisfied`, `not_satisfied`, `undetermined`, `unsupported`) a samostatné `searchCoverage`. Platná vyhovující varianta stačí ke kladnému výpočtovému závěru. Selhání jedné varianty nebo neúplné hledání nestačí k závěru, že na výkon nelze použít celý let. Globální zápor vyžaduje úplné pokrytí přípustných možností nebo doloženou podmínku vylučující všechny varianty. Vysvětlení obsahuje požadavek, skutečnost, rozdíl, srážky, konkrétní ustanovení a původní fixy či chybějící podklad.

Příspěvek aktuálního letu se odděluje od splnění celého odznaku. Informaci o zbývajících podmínkách lze doplnit z výslovně evidovaných dříve uznaných výkonů pilota; neznámá historie se nepovažuje za prázdnou. Aplikace sama odznaky neuděluje. Úplný katalog a pravidla vysvětlení stanoví `MULTI_PERFORMANCE.md`.

## 8. Uložení hodnocení

Samostatný JSON má mít `schemaVersion`, identifikaci IGC včetně hash, `evaluationAsOf`, politiku `latest_at_evaluation`, profil a přesné verze pravidel včetně hash dokumentů a ověření aktuálnosti, `heightCorrectionMode`, použitou revizi kalibrace nebo explicitně žádnou, potvrzené vstupy, události, původ ručních změn, použitý exportní profil a verzi výpočetního jádra. U exportu uložit také `appVersion`, `templateId`, `templateVersion`, `templateSha256` a `exportMappingVersion`. Dostupnou, ale nepoužitou kalibraci evidovat odděleně od použité.

Model od počátku umožňuje více výsledků. V M6 ukládá varianty, vybrané body, pokrytí hledání, důvody a doklady samostatně pro každý nárok; použitá kalibrace se odkazuje na konkrétní potvrzenou revizi. Změna události, režimu výšek nebo použité revize kalibrace přepočítá pouze závislé výsledky a zneplatní dotčená potvrzení.

Při otevření ověřit příslušnost ke stejnému IGC a zobrazit uložený výsledek s původními verzemi. Otevření archivu není nové vyhodnocení. Nové přehodnocení používá aktuální pravidla a vytváří novou revizi; původní výsledek zůstává dohledatelný. Pro reprodukční kontrolu lze přepočítat uložené vstupy původní verzí jádra a profilu, jsou-li dostupné. U změny pravidel či algoritmu umožnit porovnání výsledků.

## 9. Excel jako výstup

Podrobnosti určuje `EXCEL_EXPORT.md`. Aplikace vlastní význam a původ údajů; Excel je adaptér pro známý formulář. Zachované vzorce mají souhlasit s výpočetním jádrem.

Konkrétní vydání aplikace obsahuje konkrétní neměnnou šablonu a odpovídající mapování. První zdroj je `references/excel/template-v4-3.xlsx`. Každý export začíná z jejích čistých bajtů; nepoužívá poslední vyplněný výstup. Šablona se aktualizuje s novým vydáním aplikace, nikoli nahráním uživatelem či tichým stažením jiné verze během exportu. Změna šablony nepřepočítává sama sportovní výsledek ani nemění verzi pravidel.

Přesné interpolované výšky startu/cíle nesmějí být ztraceny jen kvůli sekundovým časům vzoru. Pro tento účel lze v nové kopii použít výslovně mapované zelené buňky s výškou průletu ve zvoleném režimu a vysvětlující poznámkou. Nekorigovaná hodnota se nesmí vydávat za výsledek kalibrace. Ostatní vzorce se zachovávají; omezení exportu režimu bez korekce do v4-3 určuje `EXCEL_EXPORT.md`.

Původní ručně vyplněný vzor slouží k porovnání. Jeho časy vzletu, vypnutí a přistání nejsou důkazem univerzálního algoritmu detekce. Jeho zaokrouhlené výsledky nejsou náhradou přesného výpočtu.

Při změně pravidel se mohou sportovní výsledky od původního Excelu lišit. Zachovat starý výsledek jako referenci, rozdíl doložit konkrétním pravidlem a aktuální očekávání evidovat odděleně.

## 10. Ověření

Referenční let je definován v `fixtures/expected-559vfap1.json`. Tolerance v testech vyjadřují numerickou shodu implementací, nikoli přesnost měření přístroje.

Dosavadní očekávané kalibrované hodnoty používat při explicitním `pressure_calibrated` s kalibrací FAP; jejich fixture neměnit kvůli novému výchozímu režimu. Doplnit samostatné ověření `pressure_raw`, přepnutí režimu, obnovy uloženého nastavení a neovlivnění raw výsledku změnou nepoužité kalibrace. U exportu ověřit oba podporované režimy a absenci nutnosti nahrávat šablonu.

Další reálné případy ukládat podle `SAMPLE_CASES.md`. Oddělit data IGC, numerické výpočty, ruční reference a očekávání závislá na konkrétní sadě pravidel. Podmíněný výsledek v původním JSON není automatickým očekáváním nejnovějšího předpisu.

Vedle reálného letu použít malé syntetické případy pro půlnoc, záporné výšky a hemisféry, zónu protnutou mezi fixy, opakované průlety, shodná maxima, neplatné fixy a kalibraci mimo rozsah.

Konkrétní ověřovací případy k dodanému SC3 2025 a podmíněnému výsledku obsahuje `FAI_RULES_REVIEW.md`; jejich seznam není tvrzení, že už je aplikace či testy implementované.

Zachování XLSX je samostatné kritérium. Otevření bez oprav, skutečný přepočet a vzhled tisku ověřit v Excelu; pokud prostředí Excel nemá, tento krok označit jako neprovedený a předat přesný kontrolní postup.
