# Další vzorové lety

Více reálných případů slouží jako ověřovací sada pro parser, události, kalibraci, vzdálenosti a Excel. Pro začátek je praktických 5 až 10 různorodých případů; nejde o podmínku pro zahájení vývoje. Větší přínos má rozdílná situace než mnoho téměř stejných letů.

## Umístění

Každý další let má vlastní složku `references/cases/<case-id>/`, například `references/cases/let-002/`. Lze použít datum a stručný popis, ale ID případu má být stabilní a jednoznačné. Původní názvy souborů lze zachovat.

Do jedné složky patří:

- původní IGC beze změny,
- vyplněný Excel odpovídající tomuto letu,
- použitá kalibrační křivka pro konkrétní logger, nebo přesný odkaz na již uložený dokument,
- `case.md` s vazbami souborů a krátkou poznámkou; vzor je v `references/cases/_template/case.md`,
- případně příslušná prázdná šablona, jestliže se liší od již dodané v4-3.

Případná další šablona je podklad pro vývoj a porovnání starého vzoru. Není součástí běžného nahrávání letu v aplikaci; produkční export používá šablonu svázanou s konkrétním vydáním aplikace. U případu zaznamenat, zda původní Excel používá korekci kalibrací, nekorigované výšky, nebo tento údaj není znám. Kalibrační soubor není povinný pro případy ověřující režim bez korekce.

Více loggerů, alternativních hodnocení nebo kalibrací musí mít popsané vazby. Není vhodné spárovat je pouze podle podobného názvu. Stejnou kalibraci není nutné kopírovat opakovaně, pokud odkaz jednoznačně určuje přístroj i verzi dokumentu.

Původní první let zůstává v `references/flight/` a `references/excel/`, aby fungovaly existující odkazy. Nemusí se přesouvat ani znovu kopírovat. Případný index jej zařadí odkazem na současné cesty. Složka `_template` není datový případ.

## Co má popis obsahovat

Stačí určit soubory a hodnocený výkon. Velmi užitečné jsou navíc: logger a použitá kalibrace, zda jsou časy v Excelu UTC, způsob ruční volby vypnutí, známé sporné body, důvod případného neuznání a verze předpisu použitého pro původní Excel, pokud ji znáte. Neznámou verzi označit jako neznámou.

Doporučené rozdílné případy: jednoznačné i nejasné vypnutí, opakovaný průlet páskou, různé způsoby dosažení OB, výšková korekce, hraniční splnění, jiný logger či jiná kalibrace. Příklady mimo první podporovaný scénář se zaregistrují pro další etapy; jejich přidání samo nerozšiřuje implementovaný rozsah.

## Oddělení zdrojů a očekávání

Codex z podkladů vytvoří strukturovaná očekávaná data v `fixtures/cases/<case-id>/`. Uživatel je nemusí ručně přepisovat do JSON. Každý vstup musí mít evidovanou cestu a SHA-256. Originály se neupravují.

Očekávání rozdělit podle původu:

1. Fakta IGC: datum, fixy, souřadnice, původní výšky a deklarace.
2. Numerické výsledky s explicitní metodou a parametry: kalibrace, geodetické vzdálenosti a geometrie.
3. Původní ruční reference: vybrané body a hodnoty starého Excelu, včetně nejistot.
4. Hodnocení podle konkrétní aktuální sady pravidel: vydání, články, verze implementace a ověřený očekávaný výsledek.

Nové pravidlo může změnit výslednou vzdálenost, uznání bodu či výkonu. Původní Excel se kvůli tomu nepřepisuje a starý výsledek se nevynucuje jako nový testovací cíl. Rozdíl se doloží ustanovením a uloží jako nové očekávání. Věcná chyba vzoru se také zaznamená; příklad není automaticky neomylný.

Kalibrace a ruční volby z jednoho případu se nesmějí přenášet jako výchozí údaje do jiných letů. Syntetické hraniční testy mají být jasně označené a uložené odděleně od originálních IGC.
