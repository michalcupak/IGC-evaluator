# Projektové pokyny pro Codex

## Účel a podklady

Vyvíjíme lokální nástroj pro vyhodnocení IGC s kontrolou zájmových bodů a exportem do existujícího Excelu. Komunikuj česky. Před relevantní prací čti `docs/SPEC.md`, `docs/MILESTONES.md` a související cílené dokumenty. Obecné změny dokončuj samostatně v rozsahu právě zadaného milníku.

První normativní profil je Diamond Distance / 3TP Distance se dvěma OB podle dodané ukázky. Před implementací pravidel čti `docs/FAI_RULES_REVIEW.md`; 3TP není automaticky trojúhelník a pořadí deklarace není univerzální podmínkou platnosti.

Cílový rozsah zahrnuje v M4 import kalibračních skenů podle `docs/CALIBRATION_IMPORT.md` a v M6 přehled více nároků podle `docs/MULTI_PERFORMANCE.md`. Datový model je musí umožnit; první úkol zůstává M0/M1.

## Neměnné vstupy

- Původní IGC, Excel, kalibrační PDF a dokumenty pravidel v `references/` neměň. Lze přidávat nové případy a nová vydání pravidel. Popisy, indexy a manifesty spravuj odděleně od neměnných zdrojových souborů.
- IGC otevírej jen pro čtení. Zachovej původní bajty, kódování i konce řádků. Nikdy do něj nezapisuj opravené výšky ani ruční body.
- Počítej SHA-256 z původních bajtů. Úpravy a výsledky patří do samostatného hodnocení. Shoda SHA-256 není validací podpisu loggeru.
- Referenční JSON a očekávané výsledky neměň jen proto, aby prošly testy. Zjištěnou věcnou chybu dolož původním podkladem a vysvětli změnu.

## Výpočty a předpisy

- Výpočetní jádro je deterministické a oddělené od UI a exportu. Zpracování letu nesmí záviset na volání AI ani síťové službě.
- Používej UTC, datum a uplynulé sekundy; počítej s přechodem přes půlnoc. Zachovej původní index a řádek fixu.
- Odděluj původní tlakovou výšku, GNSS výšku a kalibrovanou tlakovou výšku. Zaokrouhluj až při zobrazení nebo podle výslovně určené exportní politiky.
- Kalibrační korekce je volitelná. Nové hodnocení začíná v `pressure_raw`; `pressure_calibrated` se zapíná výslovně s potvrzenou kalibrací. Obnovení zachová uložený režim. Nevyžaduj kalibrační soubor k otevření a analýze letu; nepřeváděj vypnutí korekce na výjimku z pravidel FAI.
- Ukládej `heightCorrectionMode` a použitou revizi kalibrace, případně explicitně žádnou. Neslučuj v jednom korigovaném výsledku raw hodnoty s kalibrovanými při chybě rozsahu. Změna režimu přepočítá výškové závislosti, srážky, nároky a export; nepoužitá kalibrace nesmí ovlivnit raw výsledky.
- Rozlišuj zaznamenaný fix od interpolovaného průletu mezi dvěma fixy. Rozlišuj nalezeného kandidáta, potvrzenou událost a ruční změnu.
- Pravidla musí mít dokument, vydání, rozsah použitelnosti a ustanovení. Neodvozuj je z paměti modelu, chování jediného vzoru nebo názvu kalkulátoru.
- Původní deklaraci čti z C-záznamů; pozdější L-záznamy ji nesmějí přepsat. Zvolenou hodnocenou trať a pořadí ukládej odděleně. Geometrii zón určuje profil pravidel a zvolená trať, nikoli nastavení loggeru.
- Nepoužívej univerzální pětiletou platnost kalibrace ani automatickou náhradu tlakové výšky GNSS. Použitelnost výškového zdroje, kalibrace a loggeru závisí na druhu výkonu.
- Podle požadavku uživatele každé nové hodnocení používá nejnovější účinnou Sekci 3 a relevantní annexy k okamžiku vyhodnocení (`latest_at_evaluation`), i pro historický let. Datum letu nevybírá starší pravidla. Eviduj přesná vydání a ověření aktuálnosti podle `docs/RULES_SOURCES.md`.
- Nové PDF samo neaktualizuje algoritmus. Nové vydání nejprve vyhodnoť vůči implementaci a testům. Bez ověření aktuálnosti neoznačuj lokální sadu jako nejnovější; neúplná aktualizace nesmí vytvořit zdánlivě potvrzený výsledek.
- Původní Excel slouží jako zdroj ručních voleb a starého výsledku. Očekávaný výsledek podle nových pravidel eviduj samostatně; rozdíly dolož, nevynucuj shodu se starým výsledkem.
- Chybějící předpis či nejasný výklad označ konkrétně. Zadrž pouze dotčený závěr a pokračuj v nezávislé práci. Nepředstírej podporu všech odznaků a rekordů.
- Kontrola G-podpisu, chodu motoru a formální uznání výkonu mají samostatné stavy; nepovažuj neprovedenou kontrolu za úspěšnou.
- Každý nárok má vlastní varianty, body, podmínky a důkazy. Nepovažuj neúspěch jedné trati, neúplné hledání ani nepodporované pravidlo za prokázané nesplnění celým letem. Eviduj `satisfaction` a `searchCoverage` odděleně.
- Výsledky aktuálního letu nejsou úplnou historií pilota. Neznámé dřívější výkony nepovažuj za nesplněné; odděl odznakové podmínky od udělení odznaku.

## Import kalibrací

- PDF/JPG/PNG a jeho bajty zachovej; OCR i úpravy náhledu vytvářejí odvozená data. Výstup OCR je návrh k ověření, nikoli potvrzená kalibrace.
- Uživatel potvrzuje význam sloupců, jednotky, hodnoty a identitu přístroje. Uchovej původ hodnot, všechny řádky a revize; změna potvrzených údajů vyžaduje novou revizi a přepočet závislých výsledků.
- Použitelnost potvrzené kalibrace posuzuj pro každý druh nároku zvlášť. Potvrzení správného přepisu samo nepotvrzuje způsobilost dokladu.
- Lokální OCR může používat model strojového učení; nesmí tím vzniknout závislost výpočetního jádra na AI. Bez výslovné volby uživatele neposílej kalibrační dokument do cloudové služby. Číselný a JSON vstup fungují i bez OCR.

## Excel a data

- Šablona XLSX je pevnou součástí vydané aplikace, dostupná offline. Nevytvářej povinný upload šablony ani pro první hodnocení. Vazbu `appVersion`, `templateId`, `templateVersion`, `templateSha256` a `exportMappingVersion` spravuj jako součást vydání.
- Exportuj novou kopii podporované šablony. Zapisuj pouze do verzovaného seznamu povolených vstupů z `docs/EXCEL_EXPORT.md`.
- Při každém exportu použij čistou přibalenou šablonu; nepřenášej údaje z předchozího hodnocení. Aktualizace šablony patří do nového vydání aplikace, ne do tichého runtime stažení.
- Excel musí odpovídat zvolenému režimu výšek a výslovně jej uvádět. Raw export přímo zapisuje výšky pouze do jedenácti výslovně povolených zelených L buněk podle nové verze mapování; nevyrábí náhradní kalibrační tabulku. Calibrated zachovává své původní výjimky L13/L38. Podrobnosti stanoví `docs/EXCEL_EXPORT.md`.
- Zachovej ostatní buňky, vzorce, listy, styly, definované názvy, obrázky, grafy a tiskové nastavení.
- Přepočet může změnit uložené výsledky závislých vzorců i mimo zelené buňky. Jejich vzorce a formát zachovej; nové výsledky ověř vůči povoleným vstupům.
- Zelená barva sama není seznamem zapisovatelných buněk. Povolené výjimky pro interpolované výšky a raw režim musí být výslovné, omezené na daný profil a popsané ve výstupu.
- Uložené hodnocení a výpočetní jádro vlastní význam údajů. Excel je exportní formát; jeho zbývající výpočty musí s jádrem souhlasit.
- Osobní údaje a ruční volby z příkladu nejsou výchozí hodnoty pro nové lety.

## Dokončení změny

- Ověř doménovou logiku referenčními a cílenými hraničními testy; netestuj pouze kopii vlastní implementace.
- Při změně exportu ověř zachování XLSX a odděl test souboru od skutečného přepočtu a tisku v Excelu.
- Po dokončení většího bloku změn, například milníku, automaticky spusť nezávislou revizi celého bloku. Každou revizi zadej samostatnému agentovi, který se nepodílel na implementaci ani opravách bloku.
- Pokud revize neprojde a zbývá další pokus, oprav zjištěné nedostatky a spusť novou nezávislou revizi upraveného bloku. Pro jeden blok spusť nejvýše čtyři revize celkem včetně první.
- Pokud neprojde ani čtvrtá revize, cyklus ukonči. Uživateli výslovně sděl, že změny revizemi neprošly, a uveď zbývající zjištění.
- Uveď, co je implementováno, jak bylo ověřeno a co zůstává neověřené. Nepiš, že test prošel, pokud se nespustil.
- Po vytvoření npm projektu doplň skutečně fungující příkazy pro spuštění, testy, kontrolu typů a build do README. Nevydávej plánované příkazy za již existující.
- Produkční publikování a změny účtů nejsou součástí tohoto zadání. Lokální implementaci, opravy a ověření zadaného milníku dokonči bez zbytečných přerušení.
