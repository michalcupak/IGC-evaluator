# IGC Evaluator

Postup od načtení letu po uložení hodnocení a export najdete v [uživatelské příručce](docs/USER_GUIDE.md).

Milníky M0 a M1 poskytují audit podkladů a lokální TypeScriptové jádro s příkazovým výpisem. M2 přidává prototyp zápisu do kopie Excelové šablony v4-3. M3 přidává detekci událostí, vyhodnocení profilu Diamond Distance / 3TP a uložení samostatného JSON. M4 zpřístupňuje kontrolu letu a knihovnu kalibrací v prohlížeči. M5 přidává export hodnocení do kopie přibalené šablony v4-3.

## Cíl

Lokální aplikace pro načtení IGC, nalezení zájmových bodů, jejich kontrolu na mapě a barogramu a export do kopie existující excelové šablony. Originální IGC se nikdy neupravuje.

Korekce výšek je volitelná: nové hodnocení lze zpracovat s původní tlakovou výškou (`pressure_raw`) a následně výslovně zapnout potvrzenou kalibraci (`pressure_calibrated`). Režim se ukládá a je viditelný ve výsledcích i exportu; použitelnost pro jednotlivé nároky se stále posuzuje podle pravidel.

Excelová šablona je přibalená k vydané verzi aplikace. Uživatel ji nenahrává při založení ani při opakovaném hodnocení. Každý export vytvoří novou kopii čisté šablony; další verze šablony se dodává s aktualizací aplikace.

První profil pro M3 je Diamond Distance / 3TP Distance se dvěma OB, podle přiloženého letu 500 km. M6 zahrnuje přehled stříbrných a zlatých podmínek, tří diamantů a vzdálenostních diplomů s vlastním výpočtem a zdůvodněním každého nároku.

Každé nové hodnocení používá vydání Sekce 3 a annexů podporovaná verzí jádra. Přesná vydání jsou vidět v aplikaci a ukládají se s výsledkem. Původní vyplněný Excel zůstává referencí pro ruční volby a dřívější výsledek.

## Spuštění a ověření

Příkazy spusťte v kořeni projektu s Node.js 24 nebo novějším.

```sh
npm ci
npm start
npm start -- --mode pressure_calibrated --calibration fixtures/calibration-FAP-2023.json
npm test
npm run typecheck
npm run build
```

`npm start` přeloží TypeScript a načte referenční let 559vfap1 v režimu `pressure_raw`. Analýza a výpis JSON fungují i bez excelové šablony. Volba `--mode pressure_calibrated` zapne korekci s ověřeným JSON přepisem kalibrace. Referenční časy, včetně ručně vybraného vypnutí v 08:59:18 UTC, pocházejí z vyplněného sešitu. Pro vlastní záznam použijte `npm start -- --igc "cesta/k/letu.igc"`. Po instalaci závislostí výpočet běží offline.

## Prototyp XLSX v M2

Pro referenční let vytvořte oba pracovní sešity do nových složek.

```sh
npm run export:prototype -- --mode pressure_raw --out-dir output/m2-raw
npm run export:prototype -- --mode pressure_calibrated --out-dir output/m2-calibrated
```

Sestavení připraví šablonu a manifest do `dist/assets/`. Každý příkaz vytvoří `prototyp-v4-3.xlsx` a `export.json` s verzemi, použitým výškovým režimem a původem zapsaných výšek. [Postup kontroly v Excelu](docs/M2.md#opakování-kontroly-v-excelu)

## Vyhodnocení Diamond Distance v M3

```sh
npm run evaluate -- --reference --origin release --write output/m3-raw.json
npm run evaluate -- --reference --origin release --mode pressure_calibrated \
  --calibration fixtures/calibration-FAP-2023.json --write output/m3-calibrated.json
```

Příkaz pro příklad načte ruční referenční vypnutí. VBT, oba otočné body a KBT určí z IGC. Výpočet v JSON zahrnuje použitou sadu pravidel, důkazy, srážky a stav kontrol. [Volby, nové revize a použitá vydání pravidel](docs/M3.md)

## Kontrola letu a kalibrace v M4

```sh
npm ci
npm run dev
```

V prohlížeči otevřete místní adresu, kterou vypíše Vite. Například načtěte `references/flight/559vfap1.igc`, prohlédněte návrh vypnutí a potvrďte ho nebo zvolte konkrétní fix. Kliknutí na průlet v tabulce přiblíží mapu i barogram. Šipkami pod barogramem přejdete na sousední fix. Pro obnovu výsledku nejprve načtěte stejný původní IGC a potom otevřete JSON přes **Otevřít hodnocení**.

Na kartě **Kalibrace** vyberte `references/flight/calibration-FAP-2023.pdf`, otočte náhled o 90° a zvolte **Přečíst tabulku**. U jiného rozložení můžete vybrat výřez. V návrhu podle originálu zkontrolujte všech 12 řádků, identitu a jednotky. OCR může přečíst `0m` jako `Om` nebo vynechat číslici. Opravte chyby podle zdroje a poté přepis potvrďte. Pro další let stejného přístroje vyberte uloženou revizi a samostatně zapněte korekci. **Záloha JSON** uloží přepis s původem hodnot a **Originál** stáhne původní bajty. Po obnově JSON lze originál přiložit podle SHA-256.

Mapa funguje bez síťových dlaždic. PDF.js i model OCR jsou součástí sestavení v `dist/web/`. Vite je pro běh servíruje lokálně. Použitá vydání pravidel najdete v přehledu letu a v části **Zdroj a důkazy → Dokumenty a věcné kontroly**.

U vícestránkové tabulky přečtěte postupně každou stránku. Řádky se připojí do jednoho návrhu s odkazy na své stránky. Jednotky musí být slučitelné. Chybějící jednotku ověřte v originálu a zvolte ji v návrhu. Uložené hodnocení odkazuje na otisk přesného potvrzeného přepisu, takže i dvě odlišné kalibrace se stejným číslem revize lze obnovit vedle sebe. Při chybějící revizi se zobrazí uložené hodnoty a aplikace vyžádá podklad k přepočtu.

```sh
npm run build
npm run preview
npx playwright install chromium
npm run test:e2e
```

Testy prohlížeče používají sestavení z `npm run build`. `npm test` ověřuje jádro a sestavení, `npm run typecheck` kontroluje také typy rozhraní.

## Export hodnocení do Excelu v M5

Po vyhodnocení letu zvolte **Export do Excelu**. Z barogramu nebo podle indexu vyberte zaznamenané fixy vzletu a přistání a podle potřeby doplňte údaje pro formulář. **Stáhnout XLSX** vytvoří kopii v4-3 pro aktuální výškový režim. **Uložit hodnocení** uloží také vstupy a historii exportů včetně otisků a verzí.

Mapování, podmínky přenosu a postup kontroly po úplném přepočtu v Microsoft Excelu jsou v `docs/M5.md`.

## Přehled výkonů v M6

V části **Vypnutí a úsek** potvrďte vypnutí nebo je označte na barogramu. Vyberte také přistání nebo konec bezmotorového úseku. Konec úseku lze zvolit i v časovaném tlakovém fixu bez platné polohy. Pokud zadáte oba body, přehled skončí u dřívějšího z nich. Pro stříbrnou vzdálenost označte fix na začátku rozjezdu tlačítkem v části **Přehled výkonů**.

Rozbalením nároku zobrazíte jeho varianty, výpočet a stav dokladů. Kliknutí na bod přiblíží mapu a barogram k příslušnému fixu nebo interpolovanému průletu. Rozsah hledání uvádí, které varianty byly zkoumány. Excel dál používá variantu se dvěma OB a dvěma páskami z panelu **Hodnocená trať**.

```sh
npm run evaluate -- --igc LET.igc --release-fix 230 --end-fix 15600 \
  --roll-fix 58 --landing-fix 15650 --performance-finish diamond_distance:15100 --write output/m6.json
```

Indexy ve vzoru nahraďte skutečnými indexy z daného IGC. Výsledky a volby jsou v JSON. Starší revizi lze zobrazit s jejím původním obsahem a přehled získat přepočtem nové revize.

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
| `docs/M0_M1.md` | Audit podkladů, moduly, datový model a ověření M0/M1 |
| `docs/M2.md` | Přibalená šablona, zápis do OOXML a postup kontroly v Excelu |
| `docs/M3.md` | Vyhledávání událostí, výpočet Diamond Distance a samostatné hodnocení |
| `docs/M5.md` | Export podporovaného profilu a postup kontroly v Microsoft Excelu |
| `fixtures/expected-559vfap1.json` | Ověřená očekávaná data pro ukázkový let |
| `fixtures/rules/sc3-2025-diamond-distance-559vfap1.json` | Vazba referenčního výsledku na konkrétní ustanovení SC3 2025 |
| `fixtures/calibration-FAP-2023.json` | Ověřený přepis kalibrační tabulky |
| `references/source-manifest.json` | Názvy, velikosti a SHA-256 přiložených originálů |
| `references/cases/index.json` | Registr šesti případů, jejich vstupů a kontrolních součtů |

V `references/` jsou originály ze zdrojového manifestu a další vzorové lety. Audit místního projektu ověřil i dodanou trojici PDF pravidel proti registru. Další vydání a schvalovací dokumenty se doplňují podle `docs/RULES_SOURCES.md`.

## Co je již ověřeno

- Testy M1 reprodukují 23 366 platných polohových fixů a délku deklarovaných ramen 512,080770 km na WGS84.
- Pro devět referenčních výběrů souhlasí původní i kalibrované výšky. Testy interpolace pásek dostávají dvojice fixů a parametry průletu z referenčního rozboru.
- Parser byl prověřen na sedmi původních IGC v šesti případech a na syntetických případech s půlnocí, neplatnými polohami a chybějícími údaji.
- Uživatel potvrdil kontrolu otevření, přepočtu a náhledu tisku obou referenčních výstupů v Microsoft Excelu. [Schválení M2](docs/M2.md#schválení-m2)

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
