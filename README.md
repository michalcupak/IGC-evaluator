# IGC Evaluator – zadání vývoje

Tento balíček je připravené zadání a sada referenčních podkladů pro vývoj ve WebStormu s Codexem. Neobsahuje hotovou aplikaci ani vytvořený projekt npm.

## Cíl

Lokální aplikace pro načtení IGC, nalezení zájmových bodů, jejich kontrolu na mapě a barogramu a export do kopie existující excelové šablony. Originální IGC se nikdy neupravuje.

Korekce výšek je volitelná: nové hodnocení lze zpracovat s původní tlakovou výškou (`pressure_raw`) a následně výslovně zapnout potvrzenou kalibraci (`pressure_calibrated`). Režim se ukládá a je viditelný ve výsledcích i exportu; použitelnost pro jednotlivé nároky se stále posuzuje podle pravidel.

Excelová šablona je přibalená k vydané verzi aplikace. Uživatel ji nenahrává při založení ani při opakovaném hodnocení. Každý export vytvoří novou kopii čisté šablony; další verze šablony se dodává s aktualizací aplikace.

První podporovaný scénář je Diamond Distance / 3TP Distance se dvěma OB, odpovídající přiloženému letu 500 km. Zadání dále zahrnuje import kalibračních PDF/JPG/PNG s kontrolou a opakovaným použitím v M4 a přehled stříbrných/zlatých podmínek, tří diamantů a vzdálenostních diplomů v M6. Každý nárok má vlastní výpočet a konkrétní důvody splnění, nesplnění či chybějícího důkazu. Jde o plán vývoje, nikoli již hotové funkce.

Každé nové hodnocení má používat nejnovější účinnou Sekci 3 a relevantní annexy k okamžiku vyhodnocení, i pro starší let. Přesné použité verze a ověření aktuálnosti se ukládají s výsledkem. Starý vyplněný Excel zůstává referencí; rozdíly způsobené novými pravidly se vysvětlí.

## Jak začít

1. Rozbalte balíček a otevřete složku `igc-evaluator-starter` ve WebStormu.
2. Založte pro ni vlastní Git repozitář. Přiložené `.gitattributes` brání normalizaci konců řádků souborů IGC při práci s Gitem.
3. Do `references/rules/` doplňte aktuální vydání pravidel. Další dvojice IGC a vyplněného Excelu, případně kalibraci, vložte po jednotlivých letech do `references/cases/<case-id>/`. Prázdná šablona v4-3 již je v balíčku; vývoj ji začlení do distribuované aplikace. Podrobnosti jsou v `docs/RULES_SOURCES.md` a `docs/SAMPLE_CASES.md`.
4. Otevřete Codex nad stejnou složkou. Používáte-li CLI, spusťte v jejím terminálu `codex`.
5. Jako první zadání použijte `docs/FIRST_TASK.md`. První úkol zahrnuje průzkum podkladů a implementaci milníku M1. Kompletní aplikace je rozdělena do dalších etap.

## Obsah zadání

| Soubor | Účel |
| --- | --- |
| `AGENTS.md` | Trvalé projektové zásady pro Codex |
| `docs/SPEC.md` | Rozsah a chování aplikace |
| `docs/MILESTONES.md` | Postup vývoje a podmínky dokončení |
| `docs/RULES_SOURCES.md` | Autoritativní podklady a práce s vydáními pravidel |
| `docs/FAI_RULES_REVIEW.md` | Audit dodané Sekce 3 a annexů B/C, konkrétní profil a ověřovací případy |
| `docs/CALIBRATION_IMPORT.md` | Volitelná korekce výšek, import PDF/JPG/PNG, kontrola přepisu a revize kalibrací |
| `docs/MULTI_PERFORMANCE.md` | Katalog více nároků, samostatné varianty a vysvětlení výsledků |
| `references/rules/registry.json` | Identita posouzených PDF; uživatel je doplní ručně |
| `docs/SAMPLE_CASES.md` | Ukládání dalších vzorových letů a oddělení starých/nových očekávání |
| `docs/EXCEL_EXPORT.md` | Šablona svázaná s vydáním aplikace, mapování a omezení exportu obou výškových režimů |
| `docs/FIRST_TASK.md` | Úvodní zadání pro Codex |
| `fixtures/expected-559vfap1.json` | Ověřená očekávaná data pro ukázkový let |
| `fixtures/rules/sc3-2025-diamond-distance-559vfap1.json` | Vazba referenčního výsledku na konkrétní ustanovení SC3 2025 |
| `fixtures/calibration-FAP-2023.json` | Ověřený přepis kalibrační tabulky |
| `references/source-manifest.json` | Názvy, velikosti a SHA-256 přiložených originálů |

V `references/` jsou nezměněné kopie pěti původních podkladů. Dodaná trojice FAI PDF byla posouzena v auditu, ale do ZIP se nepřibaluje; uživatel ji doplní ručně podle registru. Audit zadání nepotvrzuje implementaci ani úplné formální uznání letu.

## Co je již ověřeno

- Parserem lze získat 23 366 platných B-záznamů ukázkového letu.
- Nezávisle byly reprodukovány průlety OB, dvojice fixů obklopující průlety páskami, maximum výšky, nejvzdálenější bod a geodetické délky ramen.
- Kalibrace odpovídá výpočtu ve vyplněném vzoru.
- Vzlet, vypnutí a přistání vybrané v Excelu jsou referenční ruční volby; nepovažují se za automaticky nalezené skutečnosti.
- Přesný interpolovaný průlet páskou a jeho reprezentativní sekundový fix jsou samostatné hodnoty. Export musí jejich rozdíl zachovat a popsat.

## Doporučený technický směr

TypeScript pro výpočty, React pro rozhraní a Vite jako vývojové prostředí. Výpočty, lokální import a export musí fungovat bez aplikačního serveru. Node.js je určen pro vývoj a testy. Knihovny a jejich konkrétní verze vybere vývojový úkol podle kompatibility a potřebného zachování XLSX.

Mapa musí umět zobrazit trať a zóny i bez síťového podkladu. Online mapové dlaždice jsou volitelné a nejsou podmínkou výpočtu.

Výběr bodů, matematika a kontrola pravidel jsou deterministické. Lokální OCR může používat strojové učení pouze k návrhu přepisu kalibrace; uživatel jej ověří před použitím. Běžné vyhodnocení nevyžaduje cloudový AI účet ani odeslání letu či kalibračního dokumentu.

## Zdroje k pracovnímu postupu

- Codex a projektové instrukce: https://learn.chatgpt.com/docs/agent-configuration/agents-md
- Codex CLI: https://learn.chatgpt.com/docs/cli
- Doporučení pro zadávání úkolů: https://learn.chatgpt.com/guides/best-practices
- Oficiální dokumenty FAI/IGC: https://www.fai.org/page/documents-0
- Specifikace a schválení zapisovačů: https://www.fai.org/page/igc-approved-flight-recorders

Tyto odkazy slouží k dohledání dokumentů; vyhodnocení se má vždy vázat na konkrétní uložené vydání.
