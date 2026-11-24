# Autoritativní dokumenty a vydání pravidel

## Aktuální stav balíčku

Uživatel dodal Sekci 3 (2025, účinnost 1. 10. 2025), Annex B (Edition 3, amendments 1–15, 31. 3. 2025) a Annex C (průvodce k SC3 2024a). Tyto konkrétní dokumenty byly porovnány se zadáním; závěry a články obsahuje `FAI_RULES_REVIEW.md`, identitu souborů `../references/rules/registry.json`. PDF nejsou přibalena do ZIP; uživatel je vloží ručně do `references/rules/` pod původními názvy. Při M0 ověřit jejich přítomnost a SHA-256.

Revize podkladů není implementací aplikace ani potvrzením všech formálních podmínek výkonu. Aktuálnost sady se znovu ověřuje při novém hodnocení. General Section, technická specifikace IGC a schválení konkrétního loggeru v tomto auditu dodány nebyly; příslušné kontroly zůstávají samostatně neověřené.

Uživatel stanovil politiku **`latest_at_evaluation`**: každé nové hodnocení používá nejnovější účinnou Sekci 3 a relevantní annexy k okamžiku vyhodnocení, bez ohledu na datum letu. Ukázkový let **2025-05-09** se tedy nově hodnotí podle aktuálních pravidel. Datum letu zůstává vlastností záznamu a vstupem tam, kde jej konkrétní pravidlo potřebuje; nevybírá historický profil pravidel.

Nezaměňovat datum přidání PDF na web, rok vydání a skutečnou účinnost. Předem vydaná budoucí revize se za aktuální účinné znění nepovažuje. Každý dokument se ověřuje samostatně; není nutné, aby Sekce 3 a všechny annexy měly stejný rok vydání.

Dne 23. listopadu 2026 uživatel potvrdil aktuálnost místní sady SC3-2025, SC3B-AL15 a SC3C-2024a. Otisky všech tří místních PDF souhlasí s registrem. Soubor `docs/rules-check-2026-11-23.json` zapisuje toto uživatelské potvrzení s časem zaznamenání v UTC a s oficiálním rozcestníkem FAI. Lze jej přiložit v prohlížeči nebo předat CLI volbou `--rules-check`. Aktuálnost dokládá pro den potvrzení podle stávající kontroly data a shody PDF. [Oficiální rozcestník FAI](https://www.fai.org/page/documents-0)

## Aktualizace a reprodukovatelnost

1. Před novým hodnocením zjistit nejnovější účinná vydání z oficiálního zdroje. První implementace může používat doloženou ruční kontrolu; automatizované zjišťování změn lze doplnit později.
2. Nové PDF uložit jako nový soubor s rozlišeným vydáním. Dříve použitá PDF nepřepisovat. Nevybírat nejnovější soubor podle data kopírování nebo názvu bez kontroly jeho obsahu.
3. Porovnat změněná ustanovení s implementací, upravit pravidla a ověřovací testy a zaznamenat podporu daného vydání. Samotné nahrání PDF nemění běžící algoritmus.
4. Sada pravidel musí obsahovat přesné odkazy, vydání a SHA-256 každého dokumentu, identifikátor profilu a podporovanou verzi jádra. Každé hodnocení uloží `evaluationAsOf`, `rulesCheckedAt`, zdroj/metodu kontroly a stav aktuálnosti.
5. Doporučené stavy: `verified_current`, `freshness_unverified`, `update_required`, `implementation_pending`. Bez ověření nebo dokončené implementace nevydávat výsledek za hodnocení podle nejnovějších pravidel. Počítání nezávislých veličin pokračuje.
6. Prohlížení uloženého hodnocení zachová původní výsledek a verze. Nové přehodnocení vytvoří novou revizi podle aktuálních pravidel. Historické výsledky se tiše nepřepisují.

Výpočty nad lokálními daty zůstanou offline. Bez ověření oficiálního zdroje nebo doložené ruční kontroly aplikace uvádí konkrétní lokální sadu a datum posledního ověření, nikoli záruku aktuálnosti. Při kontrole předpisů se IGC ani jiné letové podklady nikam neodesílají.

Staré vyplněné Excely jsou původními referencemi, nikoli automatickým očekáváním aktuálního sportovního výsledku. Při změně pravidla uchovat původní hodnotu a vedle ní zdokumentovat nový očekávaný výsledek a důvod rozdílu.

## Co doplnit do references/rules/

| Dokument | Účel v projektu | Priorita |
| --- | --- | --- |
| FAI Sporting Code, Section 3 – Gliding | Podmínky výkonů, definice bodů, vzdáleností a korekcí | Základ |
| Section 3, Annex B | Záznamová zařízení a prokazování výkonů | Základ |
| Section 3, Annex C | Metodika pro rozhodčí a piloty, výklad a příklady | Základ |
| Sporting Code, General Section | Společná ustanovení použitelná na hodnocení | Doplňující normativní podklad |
| Technical Specification for IGC-approved GNSS Flight Recorders | Přesný formát IGC a význam rozšíření | Parser a validace |
| Schválení konkrétního typu loggeru | Podmínky použití a příslušná validace | Pro podporovaný přístroj |
| Používaná česká metodika a formuláře, pokud existují v postupu uživatele | Místní pracovní postup a požadavky na výstup | Podle reálné praxe |

Annex A se týká soutěžních pravidel a Annex D žebříčku. Pro první odznakový scénář je není nutné implementovat; přidají se při rozšíření do příslušné oblasti.

Oficiální rozcestníky:

- https://www.fai.org/page/documents-0
- https://www.fai.org/page/igc-approved-flight-recorders

První rozcestník obsahuje aktuální i archivní dokumenty a u roku 2025 rozlišuje více revizí. Samotný soubor označený rokem proto nemusí jednoznačně určovat použitelnost.

## Registr dokumentů

Základní registr dodané trojice již existuje. Při doplnění či aktualizaci každého dokumentu zaznamenat:

- stabilní identifikátor,
- přesný název a relativní cestu PDF,
- vydání a případnou revizi,
- deklarovanou účinnost a její zdroj,
- SHA-256 původního souboru,
- jazyk a roli originálu/překladu,
- typ výkonu, na který se vztahuje,
- stav `supplied`, `reviewed` nebo `applicability_unresolved`.

Překlad použít pro orientaci; případný významový rozpor vyřešit podle doložených pravidel dokumentu, nikoli automatickou preferencí modelu. Annex C je metodický průvodce; nemá měnit pravidlo hlavního řádu.

## Katalog implementovaných pravidel

Pro každý normativní výpočet vznikne řádek s identifikátorem pravidla, dokumentem, vydáním, článkem/stranou, stručným výkladem, použitými parametry, funkcí a testem. Záznam má odlišit přímý text předpisu od implementační volby a od otázky čekající na odborné rozhodnutí.

Začít těmito tématy:

1. Definice podporovaného druhu výkonu a požadavků na deklaraci.
2. Způsob určení vypnutí a ukončení hodnoceného úseku.
3. Geometrie a směr startovní/cílové pásky; výška mezi fixy.
4. Pozorovací zóny OB, jejich pořadí, průnik segmentu a srážky.
5. Geodetický model a korekce vzdálenosti při ztrátě výšky.
6. Definice a úsek výškového zisku.
7. Použití a požadavky na kalibraci konkrétního typu výkonu.
8. Platnost záznamu, návaznost letu a samostatná kontrola podpisu.

Dokud chybí doložené pravidlo, lze testovat parser, matematiku a geometrii s explicitními testovacími parametry. Nesmí se z toho vytvořit nepravdivý stav „výkon podle FAI splněn“.

## Práce s PDF

Původní PDF uchovat nezměněné. Textový výtah pro Codex uložit vedle něj nebo do odvozených podkladů a zachovat odkazy na strany. U obrázků a tabulek ověřit původní zobrazení. U skenů provést OCR a zkontrolovat kritické hodnoty; samotné OCR není potvrzeným zněním.

Pravidla se nevkládají celá do AGENTS.md. Tento soubor má zůstat krátký a odkazovat na konkrétní podklady podle aktuálního úkolu.
