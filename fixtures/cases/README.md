# Odvozená očekávaná data

Sem patří očekávání získaná z případů v `references/cases/`, vždy do vlastní složky podle ID případu. Vytvoří je vývojový úkol po rozboru podkladů. Uživatel sem nemusí ručně převádět IGC ani Excel.

Oddělit fakta ze záznamu, numerické výpočty, ruční reference starého Excelu a výsledky vázané na konkrétní aktuální profil pravidel. Uvést zdroje, parametry, tolerance a nejistoty. Podrobnosti jsou v `../../docs/SAMPLE_CASES.md`.

Stávající `../expected-559vfap1.json` zůstává nezměněnou výchozí referencí. Jeho `conditional_scoring_scenario` není automaticky očekáváním nejnovějšího vydání FAI.

Soubory `igc.json` obsahují fakta získaná nezávislou kontrolou pevných polí IGC. Vazby na původní sešity, kalibrace a případná pravidlová očekávání uvádí `references/cases/index.json`.
