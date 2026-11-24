# Autoritativní dokumenty a vydání pravidel

## Vydání použitá ve výpočtu

| Dokument | Implementované vydání |
| --- | --- |
| FAI Sporting Code, Section 3 – Gliding | 2025 Edition, účinnost od 1. října 2025 |
| Section 3, Annex B | Edition 3, dodatky 1–15, dokument z 31. března 2025 |
| Section 3, Annex C | Metodický průvodce k SC3 2024a |

Nové hodnocení používá sadu implementovanou ve verzi jádra (`implemented_editions`). Přehled letu uvádí identifikátory a podrobnosti zobrazují vydání dokumentů. JSON uchovává také identifikátor profilu, otisky dokumentů a verzi jádra. Původní PDF slouží jako podklady k vývoji a auditu. Samotný výpočet pracuje offline s implementovanými pravidly. [Registr s otisky PDF](../references/rules/registry.json) · [Posouzení pravidel](FAI_RULES_REVIEW.md)

## Aktualizace a reprodukovatelnost

1. Při změně podporovaných pravidel vyhledejte nové vydání v oficiálním zdroji a zaznamenejte datum jeho účinnosti.
2. Nové vydání uložte pod vlastním názvem, posuďte dotčená ustanovení a upravte implementaci i testy. Změnu vydání zaznamenejte v registru a katalogu výpočetního jádra.
3. Při otevření archivu aplikace zobrazí uložený výsledek a jeho vydání. Přepočet vytvoří novou revizi s vydáními podporovanými použitým jádrem.

Záznam `docs/rules-check-2026-11-23.json` dokumentuje dřívější ruční potvrzení uživatele ze dne 23. listopadu 2026. Starší archivy mohou obsahovat údaje tehdejší kontroly aktuálnosti. [Oficiální rozcestník IGC](https://www.fai.org/page/documents-0)

## Doplňující podklady pro další vývoj

Sekce 3, Annex B a Annex C pokrývají nynější implementované výpočty. Další dokumenty mají význam při rozšíření konkrétní funkce.

| Podklad | Kdy jej doplnit |
| --- | --- |
| Sporting Code, General Section | Při implementaci společných formálních pravidel FAI, například sportovních licencí nebo obecných podmínek rekordů. [Sporting Code](https://www.fai.org/page/sporting-code) |
| Technical Specification for IGC-approved GNSS Flight Recorders | Při rozšíření parseru, práce s novými rozšířeními záznamu nebo integraci ověřování IGC. [Technická specifikace IGC](https://www.fai.org/node/25026) |
| Schválení konkrétního typu loggeru | Při ověřování schválení pro daný výkon a podmínek pro konkrétní model, firmware a instalaci. [Schválení zapisovačů](https://www.fai.org/page/igc-approved-flight-recorders) |
| Česká metodika a formuláře | Při rozšíření o místní administrativní postup pro formální uznání. |

Výpočetní výsledek, ověření podpisu a splnění podmínek schválení konkrétního loggeru jsou samostatné údaje. Formální uznání vyžaduje příslušné doklady.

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
