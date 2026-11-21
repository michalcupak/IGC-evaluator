Přečti AGENTS.md, README.md, docs/SPEC.md, docs/MILESTONES.md a docs/RULES_SOURCES.md. Projdi manifest a referenční podklady, které jsou potřeba pro první krok.

Při návrhu datového modelu zohledni také docs/CALIBRATION_IMPORT.md a docs/MULTI_PERFORMANCE.md: verzované potvrzené kalibrace a více samostatných nároků nad jedním IGC. OCR rozhraní patří do M4 a katalog výkonů do M6; v tomto úkolu je ještě neimplementuj.

Korekce výšek je volitelná: nové hodnocení začíná v pressure_raw bez povinného kalibračního souboru; pressure_calibrated vyžaduje explicitní volbu a potvrzená data. Oba režimy patří do číselného základu M1. Excelová šablona v4-3 je pevně přibalená k vydání aplikace, bez uploadu uživatelem; její začlenění a exportní ověření patří do M2/M5. Do návrhu zahrň verze aplikace, šablony, její hash a verzi mapování.

Dodaná pravidla byla posouzena v docs/FAI_RULES_REVIEW.md. Uživatel PDF vkládá ručně do references/rules/; jejich přesné názvy a SHA-256 jsou v references/rules/registry.json. První profil je Diamond Distance / 3TP Distance se dvěma OB. Při parseru rozliš původní C-deklaraci a pozdější L-komentáře. Ověření konkrétních sportovních pravidel a souvisejících stavů patří do M3, matematický základ nyní dokonči samostatně.

Další vzorové lety najdeš v references/cases/ podle docs/SAMPLE_CASES.md. Zaregistruj dodané případy a jejich vazby; očekávaná data odvozuj odděleně od původních souborů. Projekt používá nejnovější účinná pravidla k okamžiku hodnocení bez ohledu na datum letu (`latest_at_evaluation`). Starý vyplněný Excel není závazným očekáváním sportovního výsledku podle nové verze pravidel.

Vyvíjíme lokální aplikaci pro vyhodnocení plachtařského letu z IGC s kontrolou bodů a exportem do kopie existující excelové šablony. Originální IGC se nesmí nikdy změnit. Trvalé hodnocení má být oddělené od IGC i Excelu.

V této úloze dokonči M0 a M1: audit podkladů, stručný návrh modulů, minimální TypeScript projekt, read-only parser IGC, SHA-256, kalibraci z číselných dvojic, geodetiku WGS84 a referenční testy. Nejprve napiš krátký plán a potom ho v tomto rozsahu realizuj.

Použij fixtures/expected-559vfap1.json a fixtures/calibration-FAP-2023.json. Ověř 23 366 platných B-fixů, deklarované body, kalibrované výšky pro explicitně vybrané časy v pressure_calibrated a součet ramen přibližně 512,080770 km. Samostatně ověř pressure_raw bez kalibrace; do návrhu uloženého hodnocení zahrň zvolený režim. Plné ukládání/obnova hodnocení zůstává v M3/M4. Neměň původní kalibrované fixture. Ručně vybrané vypnutí 08:59:18 nesmí být prezentováno jako již nezávisle automaticky nalezená událost.

Pokud chybí některé PDF pravidel, zaznamenej přesně, které rozhodnutí nemůžeš zatím opřít o předpis. Pokračuj s nezávislým parserem a matematickým základem. Nevymýšlej znění pravidel ani potvrzené verze.

UI, plné hledání událostí a úplný export patří do dalších milníků. Pro tento krok připrav spustitelné ověření výpočtu a dokumentuj skutečné příkazy pro spuštění, testy, kontrolu typů a build. Na konci uveď provedené změny, výsledky spuštěných kontrol, hash originálního IGC a konkrétní otevřené otázky pro M2/M3.
