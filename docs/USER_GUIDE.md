# Uživatelská příručka IGC Evaluatoru

V aplikaci vyberete body letu, prohlédnete důkazy pro jednotlivé výkony a uložíte hodnocení jako JSON. Pro podporovanou trať můžete vytvořit také sešit Excelu. Původní IGC uchovejte společně s hodnocením pro pozdější otevření.

## Spuštění aplikace

Použijte Node.js 24 nebo novější a otevřete terminál v kořeni projektu. Při první instalaci spusťte `npm ci`. Aplikaci sestavíte a spustíte těmito příkazy.

```sh
npm run build
npm run preview
```

Otevřete v prohlížeči místní adresu z terminálu. Aplikace zpracovává let a kalibrační dokumenty lokálně.

## Vyhodnocení letu

### Načtení IGC

V části **Hodnocení letu** klikněte na **Vybrat IGC** nebo přetáhněte soubor do okna. Zkontrolujte datum a identitu loggeru. Horní karty ukazují pilota a kluzák z hlavičky IGC. Výsledky a srážky najdete v **Přehledu výkonů**. Předletovou deklaraci, diagnostiku a největší vzdálenost od zvoleného bodu najdete v části **Zdroj a důkazy**. Časy v aplikaci jsou v UTC.

### Mapa a barogram

Mapu posunete tažením. Přiblížíte ji nebo oddálíte kolečkem či tlačítky **+** a **−**. **Celý let** obnoví celkový pohled. **Okolí bodu** a otevření časovaného bodu z události či důkazu použijí měřítko mapy 1 : 20 000 a 15minutový výřez barogramu. Měřítko se vztahuje ke středu mapy a používá standardní velikost pixelu prohlížeče. U kratšího letu ukáže barogram celý záznam. Běžný výběr a krokování zachovávají zvolené přiblížení. **Celá obrazovka** zahrnuje mapu, barogram i Události. Volná výška připadne mapě.

Mapa zobrazuje startovní a cílovou pásku, trať z deklarace a zóny otočných bodů. Odškrtnutím volby **Traťové body** v záhlaví mapy skryjete názvy bodů. Když se hodnocená trať liší od deklarace, uvidíte obě. Pásky mají modrou a červenou barvu. Fialová ramena sektoru se na mapě kreslí do vzdálenosti 10 km od otočného bodu. Výpočet používá celý sektor podle pravidel. V barogramu je tlaková výška oranžovočervená a výška GNSS modrá přerušovaná. Kalibrovaná tlaková výška má fialovou čáru.

Barogram přibližujete kolečkem nebo tlačítky **+** a **−**. Přiblížený pohled posunete tažením pozadí. Fix vyberete kliknutím nebo tažením jeho svislé značky. Po kliknutí do karty vybírají šipky **←** a **→** sousední fix. Se stisknutým **Shiftem** posunou výběr o deset fixů zpět nebo vpřed, nejvýš k začátku či konci záznamu. Oranžové čáry označují události. Návrhy jsou čárkované, body ze zvolených údajů mají plnou čáru. Najetím na čáru zobrazíte celý název události.

V záhlaví barogramu uvidíte čas, původní a kalibrovanou tlakovou výšku, výšku GNSS, rychlost vůči zemi, vário a dostupný ENL a MOP. Průměrné vário ukazuje změnu tlakové nebo kalibrované výšky za posledních 60 sekund. Na ose pod grafem vyberete fix kliknutím, tažením značky nebo tlačítky po stranách. Tažením zvýrazněného pásu posunete výřez, jeho krajními úchopy změníte délku. Při překryvu má přednost značka fixu a po ní vnitřek pásu. Při posunu i změně délky výřezu zůstává fix vybraný, i když se ocitne mimo výřez. Délku výřezu lze změnit i pomocí **Shift + ↑** a **Shift + ↓** na spodní ose.

**Mapový podklad** a **Terén** můžete vypnout samostatně. Při zapnutí se stahují dlaždice pro zobrazenou oblast a terénní dlaždice pod letovou stopou. IGC zůstává v prohlížeči. Bez připojení můžete dál pracovat s letovou stopou a barogramem. Horní hranice zelené plochy ukazuje přibližnou výšku terénu z digitálního modelu. Pod barogramem je hodnota pro právě vybraný zaznamenaný fix. [Mapový podklad OpenStreetMap](https://www.openstreetmap.org/copyright) · [Terénní model Mapzen](https://registry.opendata.aws/terrain-tiles/) · [Zdroje terénního modelu](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)

### Výškový režim a pravidla

Nové hodnocení používá původní tlakové výšky. Chcete-li počítat s kalibrovanými výškami, vyberte potvrzenou kalibraci pro daný logger a zapněte **Použít kalibrační korekci výšek**. Použitelnost kalibrace uvidíte v dokladech každého nároku. Pro stříbro a zlato je v **Přehledu výkonů** samostatná volba výšek GNSS ze schváleného polohového zapisovače bez použitelné barometrické výšky.

Výpočet automaticky použije vydání pravidel podporovaná verzí aplikace. Zkrácené názvy dokumentů a data jejich účinnosti nebo vydání vidíte v souhrnu **Použitá pravidla**. Přesná vydání jsou v části **Zdroj a důkazy → Dokumenty a věcné kontroly** a v uloženém hodnocení. [Podklady pro pravidla](RULES_SOURCES.md)

### Události

**Události** jsou vpravo od mapy a barogramu. Na užších obrazovkách jsou pod barogramem. Delší tabulku posouváte samostatně. Tlačítko vlevo od nadpisu ji sbalí na názvy bodů. Kliknutím na název přiblížíte vybraný fix nebo doporučený návrh. Žlutý řádek ukazuje návrh k potvrzení, světle žlutý bod odvozený z návrhů a červený chybějící nebo časově neplatnou volbu. Tlačítko s šipkou a počtem návrhů otevře jejich seznam. Volbu použijte tlačítkem **Potvrdit**, křížek ji zruší. Pro ruční volbu vyberte fix a v záhlaví mapy otevřete **Označit událost**.

Startovní a cílová páska z deklarace mají v seznamu vlastní řádky. Nalezený průlet otevře záznam v příslušném čase. U pásky bez doloženého průletu se přiblíží její poloha na mapě a výřez barogramu zůstane zachován.

- **Začátek rozjezdu** je společný pro stříbrnou vzdálenost a pole **Vzlet** v Excelu.
- **Vypnutí** označuje začátek bezmotorového úseku.
- **Konec úseku** a **Přistání** lze určit samostatně. Při zadání obou bodů končí hodnocení u dřívějšího z nich. Bez zvoleného konce nebo přistání používá uložený výpočet pro již zvolené vypnutí poslední časovaný fix.

Návrh přistání hledá první pravděpodobný dotyk po zvoleném nebo navrženém vypnutí. Posuzuje nástup zpomalování do zastavení, blízkost tlakové výšky z doby stání a dostupný ENL. U neúplného záznamu může být nutná ruční volba. Návrh konce úseku zkontrolujte v záznamu, zejména při možném spuštění pohonu. U barogramu rozbalte **Původní B-záznamy** pro zobrazení zdroje vybraného bodu. U interpolovaného průletu se zobrazí oba krajní řádky.

### Přehled výkonů a důkazy

V části **Přehled výkonů** rozbalte nárok, který vás zajímá. Porovnejte požadavek, zjištěnou hodnotu a srážky. Kliknutím na důkaz přiblížíte mapu a barogram. U vzdálenostní varianty můžete použít také **Zobrazit trať na mapě**. Jednotlivé nároky mohou používat odlišné body téhož letu.

Infobox **Volná vzdálenost** uvádí nejdelší doloženou vzdálenost po srážkách z hledání vzdálenostního diplomu i pod jeho hranicí 750 km. Delší varianta s výhradou je označena **K posouzení**.

Tabulka **Varianty tratě** uvádí start, otočné body a cíl v pořadí průletu. Štítek **Deklarace** značí přesnou původní trať z IGC. Ta se zobrazí přednostně, pokud stejně průkazně splňuje danou podmínku a u diplomu dosáhne stejného stupně. V **Důkazních bodech** označuje štítek **Deklarovaný bod** každou použitou deklarovanou pásku a každý deklarovaný otočný bod, i u odvozené varianty. Tlačítkem **Zobrazit variantu** přepnete hodnoty a důkazní body pro prohlížení. Stav podmínky dál vychází z nejlépe doložené varianty. Tlačítko **Zpět k automatickému výběru** obnoví výchozí zobrazení.

Pro zlatou vzdálenost, diamant na vzdálenost a diplom lze v důkazních bodech použít **Prověřit vybraný cílový fix**. Fix označený v mapě nebo barogramu se přidá do hledání jako další kandidát na cíl. Tlačítko **Zrušit zvolený cíl** tohoto kandidáta odebere.

Záhlaví **Předběžný výsledek** vypíše použité návrhy a jejich časy. Z nich se odvodí i dostupné body převýšení a průlety v kartě **Události**. Dosažení deklarovaného otočného bodu se zobrazí i v neúplné trati. JSON uchovává návrhy a výsledky z ručně zvolených nebo potvrzených vstupů. Excel vyžaduje výslovně zvolené body.

Štítek **bez kalibrace** označuje výsledek z původních tlakových výšek. Stav **V prohledaném úseku nesplněno** vyžaduje dostatečné pokrytí hledání. U převýšení a vzdálenosti po srážkách aplikace při odstupu od limitu menším než 100 m výrazně doporučí doplnit kalibraci. Požadavky na kalibrační doklad jsou u nároku ve **Formálních dokladech**. Společný řádek **Vytrvalost · 5 hodin** uvádí měření pro stříbrnou i zlatou podmínku.

V části **Rozsah hledání a varianty** zjistíte, co aplikace prověřila. Při stavu „Nerozhodnuto“ si přečtěte uvedený důvod a případné chybějící doklady. V části **Formální doklady** najdete stav podpisu, pohonu, kontinuity a dalších podmínek. „Výpočtem splněno“ vyjadřuje výpočtový výsledek. Formální uznání nároku se posuzuje samostatně. Známé omezení u specifického pořadí duplicit a výsledný vliv na kontrolu vytrvalosti jsou popsány v [dokumentaci M6](MULTI_PERFORMANCE.md#známé-omezení-kontroly-úplnosti).

## Přidání kalibrace

1. Na kartě **Kalibrace** zvolte **Načíst PDF nebo obrázek**, **Ruční přepis** nebo **Načíst JSON** pro obnovení uložené kalibrace.
2. U PDF nebo obrázku podle potřeby použijte **Otočit o 90°** nebo **Vybrat výřez tabulky**. Tlačítko **Přečíst tabulku** nebo **Přečíst výřez** připraví návrh přepisu. U vícestránkové tabulky přečtěte postupně všechny stránky.
3. Porovnejte přepis s originálem. Zkontrolujte logger, datum, jednotky, význam sloupců a všechny hodnoty. Vyplňte **Potvrdil(a)**, zaškrtněte potvrzení kontroly a použijte **Potvrdit a uložit**.
4. Vraťte se do **Hodnocení letu**, vyberte uloženou revizi a zapněte korekci. Tlačítkem **Záloha JSON** v knihovně si můžete uložit přepis pro obnovení na jiném zařízení.

U potvrzené revize otevře **Zobrazit křivku** graf korekce podle indikované výšky. Korekce v grafu odpovídá rozdílu etalon minus indikace. Tlačítko **Celá obrazovka** je u křivky i u otevřeného náhledu dokladu.

## Export do Excelu

Na kartě **Výstupy** otevřete **Export do Excelu**. Excel používá variantu **Diamant na vzdálenost / 3TP se dvěma otočnými body a dvěma páskami**. Přehled všech nároků je součástí JSON hodnocení.

1. Rozbalte **Trať pro Excel** a zkontrolujte pořadí otočných bodů, startovní a cílový průlet. Kliknutím na čas průletu ho otevřete na mapě a barogramu.
2. Potvrďte začátek rozjezdu a přistání v kartě **Události** nebo je zvolte u vybraného fixu. Pokud indexy zadáte v panelu **Export do Excelu**, potvrďte je tlačítkem **Použít indexy**. Pole **Vzlet** přebírá začátek rozjezdu.
3. V části **Údaje pro formulář** vyplňte dostupné údaje a zvolte **Stáhnout XLSX**. Aplikace vytvoří kopii přibalené šablony v4-3 v aktuálním výškovém režimu.
4. Po stažení sešitu použijte **Uložit hodnocení**, aby JSON obsahoval i záznam exportu. Postup kontroly přepočtu a tisku je v [návodu k exportu](M5.md#kontrola-v-microsoft-excelu).

Při zamítnutí exportu zkontrolujte vstupy a omezení šablony podle hlášení. Výpočet i uložení hodnocení zůstávají dostupné.

Pokud starší hodnocení obsahuje jen samostatný fix pro **Vzlet**, najdete jeho index v poznámce k exportu. Před vytvořením nového sešitu zvolte začátek rozjezdu.

## PDF hlášení pro rozhodčího

1. V **Přehledu výkonů** rozbalte podmínku a zaškrtněte **Zahrnout do hlášení**. Z jednoho letu můžete vybrat více podmínek. Hlášení pracuje s výsledky založenými na potvrzených nebo ručně zvolených bodech.
2. Tlačítkem **Otevřít hlášení** přejdete na kartu **Výstupy**. V části **Hlášení výkonu** zkontrolujte důkaz každé podmínky. Můžete vybrat jinou trať nebo dostupný důkazní úsek. Pokud přepočet důkaz změnil, vyberte jej znovu a zkontrolujte jeho doklady.
3. Rozbalte **Údaje pro hlášení**. Formulář přebírá dostupné údaje z hlavičky IGC, ze zvolených událostí a z údajů pro Excel. Čas a souřadnice vzletu se předvyplní podle začátku rozjezdu, údaje o přistání podle jeho zvoleného fixu. Formulář přebírá původní tlakovou výšku nebo při zapnuté kalibraci kalibrovanou tlakovou výšku. Při chybějící hodnotě zůstane pole volné k ručnímu vyplnění. Doba vleku vychází z rozdílu mezi časem vzletu a zvoleným vypnutím. Zkontrolujte skutečný čas vzletu a způsob vzletu. Pole lze upravit a tlačítkem **Doplnit z IGC, událostí a Excelu** obnovit předvyplnění vyprázdněných polí.
4. U každé podmínky můžete zapsat přezkoumané kontroly, osobu, datum a odkaz na doklad. V **Souborech k předání** přidejte přílohy do seznamu. Aplikace spočítá jejich otisky a vypíše je v PDF. Samotné soubory předejte rozhodčímu vedle PDF společně s původním IGC.
5. Zvolte **Připravit náhled PDF** a potom **Stáhnout PDF**. Soubor obsahuje formulář k ručnímu podpisu a důkazní strany jednotlivých podmínek. Chybějící údaje a otevřené kontroly jsou uvedené u příslušných částí. Po stažení uložte JSON hodnocení, aby obsahoval rozpracované hlášení a záznam o vytvořeném PDF.

U vzdáleností uvádí nabídka důkazů typ trati, zkratky traťových bodů v pořadí varianty a délku trati. Varianta odpovídající deklaraci začíná označením **Deklarace**. Sportovní odlet, otočné body a cíl jsou také na důkazních stranách. Na první straně PDF je u předvyplněných výšek uveden tlakový zdroj. Známou nadmořskou výšku letiště nebo místa můžete zadat ručně. Přesné časy interpolovaných průletů mají vazbu na oba krajní fixy.

Při vytvoření nového PDF z otevřeného JSON se podklady ověří přepočtem z původního IGC. U kalibrovaného výsledku obnovte použitou revizi kalibrace. U archivu z jiné verze jádra nejprve vytvořte novou revizi hodnocení.

## Uložení a obnovení práce

Použijte **Uložit hodnocení**. Stažený JSON obsahuje výsledek, vybrané body, výškový režim, doklady a případnou historii exportu. Uchovejte ho spolu s původním IGC a zálohou použité kalibrace, pokud jste ji použili.

Chcete-li se k letu vrátit, načtěte stejný původní IGC a pak vyberte JSON tlačítkem **Otevřít hodnocení**. Aplikace ověří otisk IGC a zobrazí uloženou revizi s jejími výsledky. Změna hodnocených bodů nebo výškového režimu vytvoří novou revizi. Pokud chybí použitá kalibrace, obnovte příslušnou revizi z knihovny nebo výslovně zvolte jiný výškový režim před přepočtem.

## První průchod na ukázkovém letu

Načtěte `references/flight/559vfap1.igc` a pro kontrolu exportu použijte referenční časy v UTC. Pro pole **Vzlet** zvolte **08:55:59**, pro vypnutí **08:59:18** a pro přistání **15:23:13**. Použijte přistání také jako konec úseku. S kalibrací můžete průchod zopakovat po ověření přepisu `references/flight/calibration-FAP-2023.pdf`. Podrobnosti a referenční hodnoty sešitu jsou v [kontrole ukázkového exportu](M5.md#kontrola-v-microsoft-excelu).
